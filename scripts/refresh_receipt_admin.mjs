// Operator-only. Uses the installed Wrangler and its configured D1/R2 account.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {unstable_readConfig} from 'wrangler';
import {controlSnapshotSql, receiptObjectKey, rollbackReceiptSql, legacyHandbackSql} from '../refresh-worker/src/receipt-store.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const config = resolve(root, 'refresh-worker/wrangler.jsonc');
const args = process.argv.slice(2);
let location = ['--remote'];
if (args[0] === '--local') {
  if (!args[1]) throw Error('A local persistence directory is required');
  location = ['--local', '--persist-to', resolve(args[1])];
  args.splice(0, 2);
}
const [mode = 'inspect', rawEpoch, current, previous] = args;
const epoch = Number(rawEpoch);
const settings = unstable_readConfig({config});
const bucket = settings.r2_buckets.find(item => item.binding === 'STORE').bucket_name;
const run = argv => execFileSync(process.execPath, [resolve(root,'node_modules/wrangler/bin/wrangler.js'), ...argv,
  ...location,'--config',config], {cwd:root,maxBuffer:16*1024*1024,timeout:120000});
const query = sql => JSON.parse(run(['d1','execute','DB','--json','--command',sql]))[0];
const read = () => query(controlSnapshotSql).results[0];
const object = key => run(['r2','object','get',bucket+'/'+key,'--pipe']);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function verify(expected) {
  if (!/^[0-9a-f]{64}$/.test(expected)) throw Error('Invalid immutable receipt digest');
  const bytes = object(receiptObjectKey(expected));
  if (hash(bytes) !== expected) throw Error('Immutable receipt digest mismatch');
  return JSON.parse(bytes);
}

if (!((mode==='inspect' && args.length<=1) || (mode==='rollback' && args.length===4) ||
      (mode==='handback' && args.length===3))) {
  throw Error('Usage: refresh_receipt_admin.mjs inspect | rollback EPOCH CURRENT_DIGEST PREVIOUS_DIGEST | handback EPOCH CURRENT_DIGEST');
}
const before = read();
if (before.receipt_digest || before.last_run_id) {
  const receipt = before.receipt_digest ? verify(before.receipt_digest) : JSON.parse(object('published.json'));
  if ((receipt?.run_id ?? null)!==before.last_run_id || (receipt?.published_at ?? null)!==before.last_published_at) {
    throw Error('D1 and immutable receipt metadata disagree');
  }
}
if (mode==='inspect') {
  console.log(JSON.stringify({epoch:before.receipt_epoch,current:before.receipt_digest,previous:before.previous_digest,
    run_id:before.last_run_id,active_probe:before.pending_id,receipt_suspended:before.receipt_suspended}));
} else {
  if (before.pending_id || before.receipt_epoch!==epoch || before.receipt_digest!==current) throw Error('Receipt changed or refresh in flight');
  let sql;
  if (mode==='rollback') {
    if (before.previous_digest!==previous) throw Error('Previous receipt changed');
    const receipt = verify(previous);
    if ((receipt?.run_id ?? null)!==before.previous_run_id || (receipt?.published_at ?? null)!==before.previous_published_at) {
      throw Error('Previous receipt metadata mismatch');
    }
    sql = rollbackReceiptSql(epoch,current,previous);
  } else {
    const legacy = JSON.parse(object('published.json'));
    if (hash(JSON.stringify(legacy))!==current) throw Error('Legacy object differs from active receipt; handback held');
    sql = legacyHandbackSql(epoch,current);
  }
  // A network error can arrive after COMMIT. Read the pointer before any retry.
  let writeError;
  try { query(sql); } catch (error) { writeError = error; }
  const after = read();
  const verified = after.receipt_epoch===epoch+1 && (mode==='rollback'
    ? after.receipt_digest===previous && !after.rollback_ready
    : after.receipt_slot===null && after.receipt_suspended===1);
  if (!verified) throw writeError || Error('Operation did not commit at the expected epoch');
  console.log(JSON.stringify({operation:mode,epoch:after.receipt_epoch,current:after.receipt_digest,run_id:after.last_run_id}));
}
