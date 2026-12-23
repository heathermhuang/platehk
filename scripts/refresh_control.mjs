import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {join, parse} from 'node:path';
import {isMarketSnapshot} from '../config/market-snapshot.mjs';
import {sourceErrorDetails} from '../refresh-worker/src/source-error.mjs';
import {readJsonBody} from '../refresh-worker/src/http.mjs';

import {CONTROL_URL} from './refresh_controller_config.mjs';
import {writePrivateFile} from './private_file.mjs';

const command = process.argv[2];
const base = process.env.REFRESH_CONTROL_URL || CONTROL_URL;
const secretName = ['plan','ack','release'].includes(command) ? 'REFRESH_PUBLISH_TOKEN'
  : ['store-market','check-market-writer'].includes(command) ? 'REFRESH_MARKET_WRITE_TOKEN' : 'REFRESH_CONTROL_TOKEN';
const token = process.env[secretName] || '';
if (![CONTROL_URL, `${CONTROL_URL}/`].includes(base) || !token) throw new Error(`Configure the canonical REFRESH_CONTROL_URL and ${secretName}`);
async function request(path,method='GET',payload) {
  const response = await fetch(new URL(path,base),{method,redirect:'error',signal:AbortSignal.timeout(240000),headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:payload === undefined ? undefined : JSON.stringify(payload)});
  if (!response.ok) {
    let detail='';
    try {
      const value=await readJsonBody(response,8192);
      const evidence = sourceErrorDetails(value?.cause, value?.source_url);
      if (evidence) detail = ` (${evidence.cause}${evidence.source_url ? `; source: ${evidence.source_url}` : ''})`;
    } catch {} // Preserve the HTTP failure even when its body is malformed or oversized.
    const error = new Error(`Refresh control ${path.split('?')[0]} returned HTTP ${response.status}${detail}`); error.status = response.status; throw error;
  }
  if (response.status === 204 && path === '/v1/market-check') return true;
  return readJsonBody(response,32*1024*1024);
}
const PROBE_PATH = '.tmp/source-probe.json';
const PROBE_ID = /^[a-f0-9-]{36}$/;
const marketFiles = JSON.parse(await fs.readFile(new URL('./market_snapshot_files.json', import.meta.url), 'utf8'));
const marketPath = parse(marketFiles.signals);
const marketContactsPath = join(marketPath.dir, marketPath.name + marketFiles.contacts_suffix);

async function restoreEligibility(snapshot) {
  const eligibility = await request('/v1/market-eligibility?at=' + encodeURIComponent(snapshot.scraped_at));
  await writeEligibility(snapshot, eligibility);
}

async function writeEligibility(snapshot, eligibility) {
  if (eligibility.scraped_at !== snapshot.scraped_at || !eligibility.eligible || eligibility.contacts) {
    throw new Error('Invalid market eligibility projection');
  }
  await fs.rm(marketContactsPath, {force:true});
  await writePrivateFile(join(marketPath.dir, marketPath.name + '.eligibility.json'), JSON.stringify(eligibility));
}

async function readClaimedProbe(id, scope) {
  if (!PROBE_ID.test(id || '')) throw new Error('Invalid probe ID');
  const probe = await request(`/v1/probe?id=${id}`);
  if (probe?.probe_id !== id) throw new Error('Controller did not return the claimed probe');
  if (probe.scope !== scope) throw new Error('Probe scope does not match workflow input');
  return probe;
}

async function releaseClaim(id) {
  try {
    await request('/v1/release', 'POST', {probe_id: id});
    return true;
  } catch {
    console.warn(`Unable to release refresh probe ${id}; retained for workflow cleanup.`);
    return false;
  }
}

async function writeDecisionOutputs(decision, cleanupProbeId = '') {
  const scope = decision.scope ?? 'check';
  const outcome = decision.outcome ?? 'changed';
  const probeId = decision.probe_id ?? '';
  if (typeof decision.run !== 'boolean'
      || !['check', 'events', 'official', 'market'].includes(scope)
      || !['changed', 'unchanged', 'pending', 'source_unavailable', 'probe_handoff_failed'].includes(outcome)
      || ![probeId, cleanupProbeId].every(id => id === '' || (typeof id === 'string' && PROBE_ID.test(id)))) {
    throw new Error('Invalid refresh decision');
  }
  if (!process.env.GITHUB_OUTPUT) return;
  await fs.appendFile(process.env.GITHUB_OUTPUT, [
    `run=${decision.run ? 'true' : 'false'}`,
    `scope=${scope}`,
    `probe_id=${probeId}`,
    `outcome=${outcome}`,
    `cleanup_probe_id=${cleanupProbeId}`,
    '',
  ].join('\n'));
}

async function removeLocalProbe(id) {
  try {
    const probe = JSON.parse(await fs.readFile(PROBE_PATH, 'utf8'));
    if (probe.probe_id === id) await fs.unlink(PROBE_PATH);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

if (command === 'plan') {
  const scope = process.env.REFRESH_SCOPE || 'official', probeId = process.env.REFRESH_PROBE_ID || '';
  if (probeId && !PROBE_ID.test(probeId)) throw new Error('Invalid probe ID');
  const force=process.env.REFRESH_FORCE==='true' || process.env.REFRESH_MODE==='full';
  let decision, selectedProbe = probeId, probe, cleanupProbeId = '';
  for (let attempt=0;attempt<2;attempt++) {
    try {
      if (selectedProbe) {
        probe = await readClaimedProbe(selectedProbe, scope);
        decision={run:true,scope:probe.scope,probe_id:selectedProbe,source_error_count:probe.source_errors?.length || 0};
      } else decision=await request('/v1/claim','POST',{scope,force,refresh:attempt>0 || process.env.REFRESH_FRESH_OBSERVATION==='true'});
    } catch (error) {
      if (error.message==='Probe scope does not match workflow input') throw error;
      decision={run:false,outcome:'source_unavailable',source_error_count:1,control_error:error.message};
    }
    if (decision.outcome!=='source_unavailable' && !(decision.source_error_count>0)) break;
    if (decision.run === true && typeof decision.probe_id === 'string' && PROBE_ID.test(decision.probe_id)) {
      if (!await releaseClaim(decision.probe_id)) {
        cleanupProbeId = decision.probe_id;
        decision = {...decision, run: false, outcome: 'source_unavailable'};
        break;
      }
      selectedProbe = '';
      probe = undefined;
    }
    decision={...decision,run:false,outcome:'source_unavailable'};
    if (attempt===0) {
      console.warn('Source observation incomplete; retrying one fresh bounded check before installing dependencies.');
      const configured=Number(process.env.REFRESH_RETRY_DELAY_MS ?? 10000);
      await new Promise(resolve=>setTimeout(resolve,Number.isFinite(configured) ? Math.max(0,Math.min(10000,configured)) : 10000));
    }
  }

  // The ID returned with a pending decision belongs to another job.
  if (decision.run === true && typeof decision.probe_id === 'string' && PROBE_ID.test(decision.probe_id)) cleanupProbeId = decision.probe_id;
  try {
    if (decision.run === true) {
      probe ??= await readClaimedProbe(decision.probe_id, decision.scope);
      await writePrivateFile(PROBE_PATH, JSON.stringify(probe));
    }
    await writeDecisionOutputs(decision, cleanupProbeId);
  } catch (error) {
    if (decision.run && cleanupProbeId) {
      const released = await releaseClaim(cleanupProbeId);
      try {
        await removeLocalProbe(cleanupProbeId);
      } catch {
        console.warn('Unable to remove the failed local probe handoff.');
      }
      if (!released) {
        try {
          await writeDecisionOutputs({run: false, outcome: 'probe_handoff_failed', probe_id: cleanupProbeId}, cleanupProbeId);
        } catch {
          console.warn('Unable to write the workflow lease cleanup handle.');
        }
      }
    }
    throw error;
  }
  console.log(JSON.stringify(decision));
  if (decision.outcome==='source_unavailable' || decision.source_error_count>0) {
    console.error('::error::SOURCE_OBSERVATION_UNAVAILABLE: incomplete official-source check after bounded retry; publication held for operator attention.');
    process.exitCode=1;
  }
} else if (command === 'restore-market') {
  const snapshot = await request('/v1/market');
  if (!isMarketSnapshot(snapshot) || snapshot.coverage?.complete !== true) throw new Error('Invalid stored market snapshot');
  await writePrivateFile(marketFiles.signals, JSON.stringify(snapshot));
  await restoreEligibility(snapshot);
  console.log(`Restored complete private market snapshot, observed ${snapshot.scraped_at}`);
} else if (command === 'check-market-writer') {
  if (await request('/v1/market-check','POST') !== true) throw new Error('Market credential not accepted');
  console.log('Market write access verified without changing the snapshot.');
} else if (command === 'store-market') {
  const snapshot = JSON.parse(await fs.readFile(marketFiles.signals,'utf8'));
  const contacts=JSON.parse(await fs.readFile(marketContactsPath,'utf8'));
  if (contacts.scraped_at !== snapshot.scraped_at) throw new Error('Contact snapshot timestamp mismatch');
  const uploaded = await request('/v1/market-contacts','PUT',contacts);
  if (uploaded.stored !== true) throw new Error('Contact persistence not confirmed');
  const stored = await request('/v1/market','PUT',snapshot);
  if (stored.stored !== true) throw new Error('Market persistence not confirmed');
  await writeEligibility(snapshot, {
    schema_version:contacts.schema_version, source:contacts.source, scraped_at:contacts.scraped_at,
    coverage:{complete:true}, eligible:Object.fromEntries(Object.entries(contacts.contacts).map(([id,item])=>[id,item.plate])),
  });
  console.log('Market snapshot stored.');
} else if (command === 'ack') {
  const expectedId = process.env.REFRESH_PROBE_ID;
  const scope = process.env.REFRESH_SCOPE;
  const runId = process.env.GITHUB_RUN_ID;
  if (!/^\d+$/.test(runId || '')) throw new Error('Invalid workflow run ID for acknowledgement');
  const probe = JSON.parse(await fs.readFile(PROBE_PATH,'utf8'));
  if (!PROBE_ID.test(expectedId || '') || !['official', 'events', 'market'].includes(scope)
      || probe?.probe_id !== expectedId || probe.scope !== scope) {
    throw new Error('Local probe handoff does not match the workflow lease');
  }
  const payload = {probe_id: expectedId, run_id: runId};
  if (scope === 'official') {
    const receipt = JSON.parse(await fs.readFile('.tmp/source-catalog.json','utf8'));
    const sources = receipt?.sources;
    if (receipt?.probe_id !== expectedId || receipt.run_id !== runId
        || !sources || typeof sources !== 'object' || Array.isArray(sources) || !Object.keys(sources).length) {
      throw new Error('Local source catalog does not match the workflow lease and run');
    }
    payload.sources = sources;
  }
  payload.commit_sha = execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
  try {
    console.log(JSON.stringify(await request('/v1/ack','POST',payload)));
  } catch (error) {
    if (error.status && error.status < 500 && error.status !== 409) throw error;
    const state = await request('/v1/status').catch(() => null);
    const ackHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    if (state?.last_run_id !== runId || state.receipt_probe_id !== expectedId || state.receipt_ack_digest !== ackHash) throw error;
    console.log(JSON.stringify({published: true, confirmed_by_readback: true}));
  }
} else if (command === 'release') {
  const probeId = process.env.REFRESH_PROBE_ID || '';
  if (probeId) {
    console.log(JSON.stringify(await request('/v1/release','POST',{probe_id:probeId})));
    await removeLocalProbe(probeId);
  }
} else if (command === 'status') console.log(JSON.stringify(await request('/v1/status'),null,2));
else throw new Error('Unknown refresh control command');
