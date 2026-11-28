import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {existsSync,readFileSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {CONTROL_REPOSITORY,CONTROL_URL} from './refresh_controller_config.mjs';

const ROOT=fileURLToPath(new URL('../',import.meta.url));
const OBSERVER_CONFIG = 'refresh-worker/wrangler.jsonc';
const SHARED_SOURCE_PATHS = [
  'config/market-snapshot.json', 'config/market-snapshot.mjs',
  'config/refresh-controller.json', 'scripts/refresh_controller_config.mjs',
  'lib/bounded-body.mjs',
];
export const SOURCE_PATHS=['refresh-worker/migrations','refresh-worker/src',OBSERVER_CONFIG,'scripts/deploy_refresh_worker.mjs','package.json','package-lock.json',...SHARED_SOURCE_PATHS];
const REPOSITORY=`https://github.com/${CONTROL_REPOSITORY}.git`;

function readSource(root, files) {
  return new Map([...files].sort().map(file => [file, readFileSync(resolve(root, file))]));
}

function revisionOf(source) {
  const hash=createHash('sha256');
  for (const [file, bytes] of source) hash.update(file+'\0').update(bytes).update('\0');
  return hash.digest('hex');
}

export function sourceRevision(root,files) {
  return revisionOf(readSource(root, files));
}

export async function deployObserver({root=ROOT,ensure=false,run,fetcher=fetch,pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}) {
  run ||= (file,args,capture=false)=>execFileSync(file,args,{cwd:root,encoding:'utf8',stdio:capture ? 'pipe':'inherit',timeout:300000})?.trim() || '';
  const git=args=>run('git',args,true);
  const remote=git(['ls-remote',REPOSITORY,'refs/heads/main']).split(/\s/)[0];
  if (!/^[a-f0-9]{40}$/.test(remote)) throw new Error('Cannot verify canonical main; observer deployment blocked.');
  if (git(['rev-parse','HEAD'])!==remote) git(['fetch','--depth','1',REPOSITORY,remote]);
  if (git(['status','--porcelain','--',...SOURCE_PATHS]) || git(['diff','--name-only',remote,'--',...SOURCE_PATHS])) {
    throw new Error('Stale or modified observer source: use the clean current-main files before deployment.');
  }
  const files=git(['ls-files','--',...SOURCE_PATHS]).split('\n').filter(Boolean);
  if (![OBSERVER_CONFIG, 'refresh-worker/src/index.mjs', 'refresh-worker/src/probe.mjs', ...SHARED_SOURCE_PATHS].every(file => files.includes(file))) throw new Error('Incomplete observer source checkout.');
  const source = readSource(root, files);
  const revision = revisionOf(source);
  let lastHealth={state:'not_checked'};
  const health=async()=>{
    try {
      const response=await fetcher(`${CONTROL_URL}/health`,{redirect:'error',signal:AbortSignal.timeout(10000)});
      lastHealth={http_status:response.status};
      if (!response.ok) return false;
      const value=await response.json();
      lastHealth={http_status:response.status,revision_match:value.source_revision===revision,service_match:value.service==='platehk-refresh',observer_enabled:value.observer_enabled===true,eauction_enabled:value.eauction_enabled===true,dispatch_enabled:value.dispatch_enabled===true};
      return value.ok===true && value.service==='platehk-refresh' && value.observer_enabled===true && value.eauction_enabled===true && value.dispatch_enabled===false && value.source_revision===revision;
    } catch (error) {lastHealth={error:error.name};return false;}
  };
  if (ensure && await health()) return {deployed:false,source_revision:revision};
  const wrangler=resolve(root,'node_modules/wrangler/bin/wrangler.js');
  if (!existsSync(wrangler)) run('npm',['ci']);
  const directory=mkdtempSync(join(tmpdir(),'platehk-observer-release-'));
  try {
    const bundle=join(directory,'index.js');
    const uploadConfig = join(directory, 'upload.wrangler.jsonc');
    writeFileSync(uploadConfig, source.get(OBSERVER_CONFIG), {flag:'wx'});
    run(process.execPath,[wrangler,'deploy','--dry-run','--outdir',directory,'--config',OBSERVER_CONFIG,'--define',`__REFRESH_SOURCE_REVISION__:${JSON.stringify(revision)}`]);
    // Publish the bundle and configuration captured by the same source revision.
    if (git(['status','--porcelain','--',...SOURCE_PATHS]) || sourceRevision(root,files)!==revision) throw new Error('Observer source changed during bundling; deployment blocked.');
    const latest=git(['ls-remote',REPOSITORY,'refs/heads/main']).split(/\s/)[0];
    if (!/^[a-f0-9]{40}$/.test(latest)) throw new Error('Cannot verify canonical main before publication.');
    if (latest!==remote) {
      git(['fetch','--depth','1',REPOSITORY,latest]);
      if (git(['diff','--name-only',latest,'--',...SOURCE_PATHS])) throw new Error('Observer source on main advanced during preparation; retry from current main.');
    }
    let failure;
    try {run(process.execPath,[wrangler,'deploy',bundle,'--no-bundle','--config',uploadConfig,'--keep-vars','--message',`Verified observer source ${revision}`]);}
    catch (error) {failure=error;}
    for (let attempt=0;attempt<6;attempt++) {
      if (await health()) return {deployed:true,source_revision:revision};
      if (attempt<5) await pause(5000);
    }
    throw failure || new Error(`Observer deployment did not expose the expected source revision: ${JSON.stringify(lastHealth)}`);
  } finally {
    rmSync(directory,{recursive:true,force:true});
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  if (process.argv.slice(2).some(arg=>arg!=='--ensure-current')) throw new Error('Unknown observer deployment option');
  try {console.log(JSON.stringify(await deployObserver({ensure:process.argv.includes('--ensure-current')})));}
  catch (error) {
    console.error('::error::SOURCE_OBSERVATION_UNAVAILABLE: observer release verification failed before source collection; publication held.');
    throw error;
  }
}
