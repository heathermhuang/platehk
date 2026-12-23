import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,readdir,rm,mkdir,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readFileSync, writeFileSync} from 'node:fs';
import {deployObserver,sourceRevision} from '../scripts/deploy_refresh_worker.mjs';
import {CONTROL_URL, CONTROL_REPOSITORY} from '../scripts/refresh_controller_config.mjs';
import {writePrivateFile} from '../scripts/private_file.mjs';

test('an interrupted private handoff preserves the previous file and cleans up', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'platehk-private-write-test-'));
  try {
    const target = join(dir, 'source-probe.json');
    await writePrivateFile(target, '{"complete":true}');
    async function* interrupted() {
      yield '{"partial":';
      throw new Error('fixture interrupted write');
    }
    await assert.rejects(writePrivateFile(target, interrupted()), /fixture interrupted write/);
    assert.equal(await readFile(target, 'utf8'), '{"complete":true}');
    assert.deepEqual(await readdir(dir), ['source-probe.json']);
    await writePrivateFile(target, '{"complete":"retry"}');
    assert.equal(await readFile(target, 'utf8'), '{"complete":"retry"}');
    assert.equal((await stat(target)).mode & 0o777, 0o600);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

async function run(responses,{base=CONTROL_URL,fresh=false,probeId=''}={}) {
  const dir=await mkdtemp(join(tmpdir(),'platehk-control-test-'));
  try {
    const hook=join(dir,'hook.mjs'),calls=join(dir,'calls.jsonl'),output=join(dir,'output');
    await writeFile(hook,`import {appendFileSync} from 'node:fs';let responses=${JSON.stringify(responses)};globalThis.fetch=async(url,options)=>{appendFileSync(${JSON.stringify(calls)},JSON.stringify({path:new URL(url).pathname,body:options.body&&JSON.parse(options.body)})+'\\n');const next=responses.shift();if(!next)throw Error('Unexpected request');return Response.json(next.payload,{status:next.status||200});};`);
    const result=spawnSync(process.execPath,['--import',hook,fileURLToPath(new URL('../scripts/refresh_control.mjs', import.meta.url)),'plan'],{cwd:dir,env:{...process.env,REFRESH_CONTROL_URL:base,REFRESH_PUBLISH_TOKEN:'test-fixture',REFRESH_SCOPE:'check',REFRESH_FRESH_OBSERVATION:fresh ? 'true':'false',REFRESH_FORCE:'false',REFRESH_PROBE_ID:probeId,REFRESH_RETRY_DELAY_MS:'0',GITHUB_OUTPUT:output},encoding:'utf8',timeout:10000});
    return {...result,calls:(await readFile(calls,'utf8').catch(()=>'' )).trim().split('\n').filter(Boolean).map(JSON.parse),output:await readFile(output,'utf8').catch(()=>'' ),probe:await readFile(join(dir,'.tmp/source-probe.json'),'utf8').then(JSON.parse).catch(()=>null)};
  } finally {await rm(dir,{recursive:true,force:true});}
}

test('partial source failure gets one fresh retry and fails before expensive steps',async()=>{
  const failure={payload:{run:false,outcome:'source_unavailable',source_error_count:1}};
  const result=await run([failure,failure]);assert.equal(result.status,1);
  assert.equal(result.calls.length,2);assert.equal(result.calls[1].body.refresh,true);assert.equal(result.calls[1].body.force,false);
  assert.match(result.output,/run=false/);assert.match(result.output,/outcome=source_unavailable/);assert.match(result.stderr,/SOURCE_OBSERVATION_UNAVAILABLE/);
});
test('a transient failure recovers through a fresh check without forcing a build',async()=>{
  const result=await run([{payload:{run:false,outcome:'source_unavailable',source_error_count:1}},{payload:{run:false,outcome:'unchanged',source_error_count:0}}]);
  assert.equal(result.status,0);assert.match(result.output,/run=false/);assert.match(result.output,/outcome=unchanged/);assert.equal(result.calls[1].body.force,false);
});
test('controller HTTP failure also receives a bounded retry and operator attention',async()=>{
  const result=await run([{status:503,payload:{error:'unavailable'}},{status:503,payload:{error:'unavailable'}}]);
  assert.equal(result.status,1);assert.equal(result.calls.length,2);assert.match(result.stderr,/SOURCE_OBSERVATION_UNAVAILABLE/);
});
test('source-shape failures preserve the cause and official page in workflow evidence',async()=>{
  const source='https://www.td.gov.hk/en/public_services/vehicle_registration_mark_n/ca/index.html';
  const failure={status:503,payload:{error:'refresh_failed',cause:'calendar_index_empty',source_url:source}};
  const result=await run([failure,failure]);
  assert.equal(result.status,1);assert.equal(result.calls.length,2);
  assert.match(result.stdout,/calendar_index_empty/);assert(result.stdout.includes(source));
});
test('HTTP diagnostics do not print arbitrary server errors or untrusted source URLs',async()=>{
  for (const payload of [{cause:'private-secret',source_url:'https://evil.test/private'},
    {cause:'calendar_index_empty',source_url:'https://evil.test/private'}]) {
    const failure={status:503,payload};const result=await run([failure,failure]);
    assert.equal(result.status,1);assert.doesNotMatch(result.stdout,/private-secret|evil\.test/);
  }
});
test('an unchanged successful check does not retry',async()=>{
  const result=await run([{payload:{run:false,outcome:'unchanged',source_error_count:0}}]);
  assert.equal(result.status,0);assert.equal(result.calls.length,1);
});

test('market restore and store share the private snapshot filenames', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'platehk-market-files-test-'));
  try {
    const hook = join(dir, 'hook.mjs');
    const calls = join(dir, 'calls.jsonl');
    const snapshot = {source: '28car', schema_version: 1, coverage: {complete: true}, scraped_at: '2026-11-05T00:00:00Z'};
    const contacts = {scraped_at: snapshot.scraped_at, contacts: {}};
    const eligibility = {scraped_at: snapshot.scraped_at, eligible: {}};
    await writeFile(hook, [
      "import { appendFileSync } from 'node:fs';",
      'const fixtures = ' + JSON.stringify({'/v1/market': snapshot, '/v1/market-eligibility': eligibility, '/v1/market-contacts': {stored:true}}) + ';',
      'globalThis.fetch = async (url, options) => {',
      '  const path = new URL(url).pathname;',
      "  if (options.headers.Authorization !== (options.method==='PUT'?'Bearer fixture-writer':'Bearer fixture-reader')) throw Error('wrong role');",
      '  appendFileSync(' + JSON.stringify(calls) + ', JSON.stringify({path, method: options.method, body: options.body && JSON.parse(options.body)}) + "\\n");',
      "  return Response.json(options.method === 'PUT' ? {stored:true} : fixtures[path]);",
      '};',
    ].join('\n'));
    const controller = fileURLToPath(new URL('../scripts/refresh_control.mjs', import.meta.url));
    const runMarket = command => spawnSync(process.execPath, ['--import', hook, controller, command], {
      cwd: dir, env: {...process.env, REFRESH_CONTROL_TOKEN: command==='restore-market'?'fixture-reader':'', REFRESH_MARKET_WRITE_TOKEN: command==='store-market'?'fixture-writer':'', REFRESH_CONTROL_URL: ''},
      encoding: 'utf8', timeout: 10000,
    });

    const restored = runMarket('restore-market');
    assert.equal(restored.status, 0, restored.stderr);
    assert.deepEqual(JSON.parse(await readFile(join(dir, 'data/market/28car.active.json'))), snapshot);
    await assert.rejects(readFile(join(dir, 'data/market/28car.active.contacts.json')), {code:'ENOENT'});
    assert.deepEqual(JSON.parse(await readFile(join(dir, 'data/market/28car.active.eligibility.json'))), eligibility);
    await writeFile(join(dir, 'data/market/28car.active.contacts.json'), JSON.stringify(contacts));
    const stored = runMarket('store-market');
    assert.equal(stored.status, 0, stored.stderr);
    const requests = (await readFile(calls, 'utf8')).trim().split('\n').map(JSON.parse);
    assert.deepEqual(requests, [
      {path: '/v1/market', method: 'GET'},
      {path: '/v1/market-eligibility', method: 'GET'},
      {path: '/v1/market-contacts', method: 'PUT', body: contacts},
      {path: '/v1/market', method: 'PUT', body: snapshot},
    ]);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

const fixtureProbeId = 'a'.repeat(36);

async function runAcknowledgement({probe, receipt, expectedId = fixtureProbeId, scope = 'official', runId = '123', ambiguous}) {
  const dir = await mkdtemp(join(tmpdir(), 'platehk-ack-handoff-'));
  try {
    const files = join(dir, '.tmp');
    await mkdir(files);
    await writeFile(join(files, 'source-probe.json'), JSON.stringify(probe));
    if (receipt) await writeFile(join(files, 'source-catalog.json'), JSON.stringify(receipt));
    const git = join(dir, 'git');
    await writeFile(git, `#!/bin/sh\necho ${'c'.repeat(40)}\n`, {mode: 0o700});
    const calls = join(dir, 'calls');
    const hook = join(dir, 'hook.mjs');
    await writeFile(hook, `import {writeFileSync} from 'node:fs';
      globalThis.fetch = async (url, options) => {
        const path = new URL(url).pathname;
        if (path==='/v1/status') {
          const p=globalThis.submitted;
          const {createHash}=await import('node:crypto');
          return Response.json({last_run_id:p.run_id,receipt_probe_id:p.probe_id,receipt_ack_digest:
            ${JSON.stringify(ambiguous)}==='match'?createHash('sha256').update(JSON.stringify(p)).digest('hex'):'different'});
        }
        const body = JSON.parse(options.body);
        globalThis.submitted=body;
        writeFileSync(${JSON.stringify(calls)}, JSON.stringify({path,body}));
        if (${JSON.stringify(Boolean(ambiguous))}) throw Error('fixture lost response');
        return Response.json({published: true});
      };`);
    const controller = fileURLToPath(new URL('../scripts/refresh_control.mjs', import.meta.url));
    const result = spawnSync(process.execPath, ['--import', hook, controller, 'ack'], {
      cwd: dir, encoding: 'utf8', timeout: 10000,
      env: {...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_RUN_ID: runId,
        REFRESH_PUBLISH_TOKEN: 'test-fixture', REFRESH_CONTROL_URL: '', REFRESH_PROBE_ID: expectedId, REFRESH_SCOPE: scope},
    });
    return {...result, call: await readFile(calls, 'utf8').then(JSON.parse).catch(() => null)};
  } finally { await rm(dir, {recursive: true, force: true}); }
}

test('acknowledgement sends only the expected lease and current workflow catalog', async () => {
  const probe = {probe_id: fixtureProbeId, scope: 'official'};
  const sources = {'https://www.td.gov.hk/filemanager/result.pdf': {sha256: 'a'.repeat(64)}};
  const receipt = {probe_id: fixtureProbeId, run_id: '123', sources};
  for (const [overrides, reason] of [
    [{expectedId: 'b'.repeat(36)}, /probe handoff/i],
    [{scope: 'events'}, /probe handoff/i],
    [{runId: ''}, /workflow run id/i],
    [{receipt: {...receipt, run_id: '122'}}, /source catalog/i],
    [{receipt: {...receipt, probe_id: 'b'.repeat(36)}}, /source catalog/i],
    [{receipt: sources}, /source catalog/i],
  ]) {
    const rejected = await runAcknowledgement({probe, receipt, ...overrides});
    assert.notEqual(rejected.status, 0);
    assert.equal(rejected.call, null);
    assert.match(rejected.stderr, reason);
  }
  const accepted = await runAcknowledgement({probe, receipt});
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.deepEqual(accepted.call, {path: '/v1/ack', body: {
    probe_id: fixtureProbeId, run_id: '123', commit_sha: 'c'.repeat(40), sources,
  }});
});

test('an ambiguous acknowledgement requires the exact committed payload on readback', async () => {
  for (const ambiguous of ['match','mismatch']) {
    const result=await runAcknowledgement({scope:'market',probe:{probe_id:fixtureProbeId,scope:'market'},ambiguous});
    if (ambiguous==='match') {
      assert.equal(result.status,0,result.stderr);
      assert.match(result.stdout,/confirmed_by_readback/);
    } else {
      assert.notEqual(result.status,0);
      assert.match(result.stderr,/fixture lost response/);
    }
  }
});

test('event and market acknowledgements need the expected probe but no source catalog', async () => {
  for (const scope of ['events', 'market']) {
    const accepted = await runAcknowledgement({probe: {probe_id: fixtureProbeId, scope}, scope});
    assert.equal(accepted.status, 0, accepted.stderr);
    assert.deepEqual(accepted.call, {path: '/v1/ack', body: {
      probe_id: fixtureProbeId, run_id: '123', commit_sha: 'c'.repeat(40),
    }});
  }
});

test('a claim that cannot hand off its probe is released before reporting failure', async () => {
  const claim = {payload: {run:true, scope:'official', probe_id:fixtureProbeId, source_error_count:0}};
  const missing = {status:503, payload:{error:'refresh_failed'}};
  const result = await run([claim, missing, {payload:{released:true}}]);
  assert.equal(result.status, 1);
  assert.deepEqual(result.calls.map(call => call.path), ['/v1/claim', '/v1/probe', '/v1/release']);
  assert.deepEqual(result.calls[2].body, {probe_id:fixtureProbeId});
  assert.equal(result.probe, null);
  assert.match(result.stderr, /returned HTTP 503/);
});

test('a failed handoff release exposes an owned cleanup handle without authorizing a build', async () => {
  const claim = {payload: {run:true, scope:'official', probe_id:fixtureProbeId, source_error_count:0}};
  const missing = {status:503, payload:{error:'refresh_failed'}};
  const result = await run([claim, missing, missing]);
  assert.equal(result.status, 1);
  assert.match(result.output, /^run=false$/m);
  assert.match(result.output, new RegExp(`^cleanup_probe_id=${fixtureProbeId}$`, 'm'));
  assert.equal(result.probe, null);
});

test('a pending decision cannot expose another lease as a cleanup handle', async () => {
  const result = await run([{payload: {run:false, outcome:'pending', probe_id:fixtureProbeId}}]);
  assert.equal(result.status, 0);
  assert.match(result.output, new RegExp(`^probe_id=${fixtureProbeId}$`, 'm'));
  assert.match(result.output, /^cleanup_probe_id=$/m);
  assert.deepEqual(result.calls.map(call => call.path), ['/v1/claim']);
});

test('a transient dispatched probe read retries the same probe before writing it', async () => {
  const probe = {probe_id:fixtureProbeId, scope:'check', source_errors:[]};
  const result = await run([
    {status:503, payload:{error:'refresh_failed'}}, {payload:probe},
  ], {probeId:fixtureProbeId});
  assert.equal(result.status, 0);
  assert.deepEqual(result.calls.map(call => call.path), ['/v1/probe', '/v1/probe']);
  assert.deepEqual(result.probe, probe);
  assert.match(result.output, /^run=true$/m);
  assert.match(result.output, new RegExp(`^cleanup_probe_id=${fixtureProbeId}$`, 'm'));
});

async function deploymentFixture(check,{stale=false,dirty=false,advanced=false,dataOnly=false,timeout=false,confirm=true,healthy=false,tamper=false,oldFingerprint=false,settleChecks=0,coverageDisabled=false,missingSchema=false}={}) {
  const root=await mkdtemp(join(tmpdir(),'platehk-deploy-test-'));
  try {
    const files=[
      'refresh-worker/migrations/0001_refresh_control.sql','refresh-worker/src/index.mjs','refresh-worker/src/probe.mjs',
      'refresh-worker/wrangler.jsonc','scripts/deploy_refresh_worker.mjs','package.json','package-lock.json',
      'config/market-snapshot.json','config/market-snapshot.mjs',
      'config/refresh-controller.json','scripts/refresh_controller_config.mjs',
      'lib/bounded-body.mjs',
    ];
    for (const file of files) {await mkdir(join(root,file,'..'),{recursive:true});await writeFile(join(root,file),file);}
    const revision=sourceRevision(root,files),calls=[],pauses=[];
    let current=healthy,coverageEnabled=!coverageDisabled,remoteCalls=0,healthChecks=0;
    const run=(command,args)=>{
      calls.push({command,args});
      if (command==='git') {
        if (args[0]==='ls-remote') return `${advanced && ++remoteCalls>1 ? 'b':'a'}`.repeat(40)+'\trefs/heads/main';
        if (args[0]==='rev-parse') return 'a'.repeat(40);
        if (args[0]==='status') return dirty ? ' M refresh-worker/src/probe.mjs' : '';
        if (args[0]==='diff') return stale || (advanced && !dataOnly && args[2]==='b'.repeat(40)) ? 'refresh-worker/src/probe.mjs' : '';
        if (args[0]==='ls-files') return files.join('\n');
      }
      if (command===process.execPath && args.includes('d1')) {
        return JSON.stringify([{results:missingSchema?[]:[{name:'0003_receipt_authority.sql'}]}]);
      }
      if (command===process.execPath && args.includes('--dry-run')) {
        if (tamper) writeFileSync(join(root,'refresh-worker/src/probe.mjs'),'changed during bundling');
      } else if (command===process.execPath) {current=confirm;coverageEnabled=true;if(timeout)throw Error('Cloudflare activation timed out');}
      return '';
    };
    const fetcher=async(url,init)=>{
      if(url.endsWith('/v1/status'))return new Response(null,{status:503});
      assert.ok(init.headers?.Authorization);
      assert.equal(init.redirect,'error');
      return Response.json({ok:true,service:'platehk-refresh',observer_enabled:true,eauction_enabled:coverageEnabled,dispatch_enabled:false,...(current && ++healthChecks>settleChecks ? {source_revision:revision}:oldFingerprint ? {source_revision:'0'.repeat(64)}:{})});};
    await check({root,files,revision,calls,pauses,options:{root,ensure:true,run,fetcher,controlToken:'fixture-observer',pause:async(ms)=>pauses.push(ms)}});
  } finally {await rm(root,{recursive:true,force:true});}
}

test('stale or dirty observer inputs cannot reach deployment',async()=>{
  for (const condition of [{stale:true},{dirty:true}]) await deploymentFixture(async({options,calls})=>{
    await assert.rejects(deployObserver(options),/Stale or modified observer/);
    assert(calls.every(call=>call.command==='git'));
  },condition);
});
test('observer upload is held until the receipt schema is ready',async()=>{
  await deploymentFixture(async({options,calls})=>{
    await assert.rejects(deployObserver(options),/Receipt schema missing/);
    assert(!calls.some(call=>call.args.includes('--no-bundle')));
  },{missingSchema:true});
});
test('authenticated receipt schema preflight uses existing workflow access and holds an in-flight legacy lease',async()=>{
  for (const pending of [null,'legacy-writer']) await deploymentFixture(async({options,calls})=>{
    const checked=[];
    const fetcher=async(url,init)=>{
      if (url.endsWith('/v1/status')) {
        checked.push([url,init.redirect,init.headers.Authorization]);
        return Response.json({receipt_epoch:0,receipt_slot:null,receipt_suspended:0,pending_id:pending});
      }
      return options.fetcher(url,init);
    };
    const release=deployObserver({...options,fetcher,controlToken:'fixture'});
    if (pending) await assert.rejects(release,/legacy lease/);
    else assert.equal((await release).deployed,true);
    assert.equal(checked.length,1);
    assert.equal(checked[0][1],'error');
    assert.equal(checked[0][2],'Bearer fixture');
    assert(!calls.some(call=>call.args.includes('d1')));
    assert.equal(calls.some(call=>call.args.includes('--no-bundle')),!pending);
  });
});
test('a healthy observer fingerprint skips installation and deployment',async()=>{
  await deploymentFixture(async({options,calls,revision})=>{
    assert.deepEqual(await deployObserver(options),{deployed:false,source_revision:revision});
    assert(calls.every(call=>call.command==='git'));
  },{healthy:true});
});
test('missing or stale deployment provenance restores current source and verifies it',async()=>{
  for (const oldFingerprint of [false,true]) await deploymentFixture(async({options,calls,revision})=>{
    assert.deepEqual(await deployObserver(options),{deployed:true,source_revision:revision});
    const build=calls.find(call=>call.command===process.execPath && call.args.includes('--dry-run'));
    const deployment=calls.find(call=>call.command===process.execPath && call.args.includes('--no-bundle'));
    assert(build.args.includes(`__REFRESH_SOURCE_REVISION__:${JSON.stringify(revision)}`));
    assert(deployment.args.includes('--keep-vars'));
    assert.equal(deployment.args[2],join(build.args[build.args.indexOf('--outdir')+1],'index.js'));
  },{oldFingerprint});
});
test('an activation timeout is accepted only when live provenance confirms success',async()=>{
  await deploymentFixture(async({options})=>assert.equal((await deployObserver(options)).deployed,true),{timeout:true});
  await deploymentFixture(async({options})=>assert.rejects(deployObserver(options),/activation timed out/),{timeout:true,confirm:false});
  await deploymentFixture(async({options})=>assert.rejects(deployObserver(options),/did not expose/),{confirm:false});
});
test('post-deploy settling retries remain bounded and require the exact live fingerprint',async()=>{
  await deploymentFixture(async({options,pauses})=>{
    assert.equal((await deployObserver(options)).deployed,true);
    assert.deepEqual(pauses,[5000,5000,5000,5000]);
  },{settleChecks:4});
  await deploymentFixture(async({options,pauses})=>{
    await assert.rejects(deployObserver(options),/revision_match.*false/);
    assert.equal(pauses.length,5);
  },{settleChecks:6});
});
test('a source release advancing during preparation blocks the older deployment',async()=>{
  await deploymentFixture(async({options,calls})=>{
    await assert.rejects(deployObserver(options),/main advanced/);
    assert(!calls.some(call=>call.command===process.execPath && call.args.includes('--no-bundle')));
  },{advanced:true});
});
test('an unrelated data commit advancing main does not block the verified observer',async()=>{
  await deploymentFixture(async({options})=>assert.equal((await deployObserver(options)).deployed,true),{advanced:true,dataOnly:true});
});
test('editing the source during bundling cannot publish a false fingerprint',async()=>{
  await deploymentFixture(async({options,calls})=>{
    await assert.rejects(deployObserver(options),/source changed during bundling/);
    assert(!calls.some(call=>call.command===process.execPath && call.args.includes('--no-bundle')));
  },{tamper:true});
});

test('observer upload keeps the verified configuration if the checkout changes after the final check', async () => {
  await deploymentFixture(async ({root, options}) => {
    const sourceConfig = 'refresh-worker/wrangler.jsonc';
    let remoteReads = 0;
    let uploadedConfig;
    const run = (file, args, capture) => {
      if (file === 'git' && args[0] === 'ls-remote' && ++remoteReads === 2) {
        writeFileSync(join(root, sourceConfig), 'changed after the source check');
      }
      if (file === process.execPath && args.includes('--no-bundle')) {
        uploadedConfig = readFileSync(resolve(root, args[args.indexOf('--config') + 1]), 'utf8');
      }
      return options.run(file, args, capture);
    };
    assert.equal((await deployObserver({...options, run})).deployed, true);
    assert.equal(uploadedConfig, sourceConfig);
  });
});
test('the source fingerprint changes for runtime changes but excludes generated data',async()=>{
  await deploymentFixture(async({root,files,revision})=>{
    await mkdir(join(root,'data'));await writeFile(join(root,'data/events.json'),'new events');
    assert.equal(sourceRevision(root,files),revision);
    await writeFile(join(root,'refresh-worker/src/probe.mjs'),'changed source');
    assert.notEqual(sourceRevision(root,files),revision);
  });
});


test('changing the controller destination cannot forward its bearer token', async()=>{
  for (const base of ['https://evil.test','http://platehk-refresh.measurable.workers.dev','https://platehk-refresh.measurable.workers.dev.evil.test','https://user@platehk-refresh.measurable.workers.dev','https://platehk-refresh.measurable.workers.dev/path']) {
    const result=await run([{payload:{run:false,outcome:'unchanged'}}],{base});
    assert.equal(result.status,1);assert.equal(result.calls.length,0);
    assert.match(result.stderr,/canonical REFRESH_CONTROL_URL/);
  }
});

test('deployment git and health checks use the shared controller identity', async () => {
  await deploymentFixture(async ({root, options, calls, files, revision}) => {
    const urls = [];
    const fetcher = (url, ...args) => {
      urls.push(url);
      return options.fetcher(url, ...args);
    };
    assert.equal((await deployObserver({...options, fetcher})).source_revision, revision);
    assert.deepEqual(urls, [`${CONTROL_URL}/health`]);
    assert.ok(calls.find(call => call.args[0] === 'ls-remote').args.includes(`https://github.com/${CONTROL_REPOSITORY}.git`));
    assert.ok(calls.find(call => call.args[0] === 'ls-files').args.includes('config/refresh-controller.json'));
    await writeFile(join(root, 'config/refresh-controller.json'), 'updated controller identity');
    assert.notEqual(sourceRevision(root, files), revision);
  }, {healthy: true});
});
test('changing a migration changes the observer deployment fingerprint', async()=>{
  await deploymentFixture(async({root,files,revision})=>{
    await writeFile(join(root,'refresh-worker/migrations/0001_refresh_control.sql'),'changed migration');
    assert.notEqual(sourceRevision(root,files),revision);
  });
});

test('the observer requires and fingerprints the shared body reader', async () => {
  await deploymentFixture(async ({root, files, revision, options, calls}) => {
    const path = 'lib/bounded-body.mjs';
    assert.equal((await deployObserver(options)).source_revision, revision);
    assert.ok(calls.find(call => call.args[0] === 'ls-files').args.includes(path));
    await writeFile(join(root, path), 'changed transport');
    assert.notEqual(sourceRevision(root, files), revision);
    const run = (command, args, capture) => command === 'git' && args[0] === 'ls-files'
      ? files.filter(file => file !== path).join('\n')
      : options.run(command, args, capture);
    await assert.rejects(deployObserver({...options, run}), /Incomplete observer source checkout/);
    assert.ok(!calls.some(call => call.command === process.execPath));
  }, {healthy: true});
});

test('the observer source check includes both forms of the market contract', async () => {
  await deploymentFixture(async ({root, files, revision, options, calls}) => {
    assert.equal((await deployObserver(options)).source_revision, revision);
    const manifest = calls.find(call => call.args[0] === 'ls-files');
    for (const path of ['config/market-snapshot.json', 'config/market-snapshot.mjs']) {
      assert.ok(manifest.args.includes(path));
    }
    await writeFile(join(root, 'config/market-snapshot.json'), 'changed policy');
    assert.notEqual(sourceRevision(root, files), revision);
  }, {healthy: true});
});


test('a matching fingerprint cannot hide a disabled E-Auction collector',async()=>{
  await deploymentFixture(async({options,calls})=>{
    assert.equal((await deployObserver(options)).deployed,true);
    assert(calls.some(call=>call.command===process.execPath && call.args.includes('--no-bundle')));
  },{healthy:true,coverageDisabled:true});
});


test('collection requests a fresh observation after posting platform evidence',async()=>{
  const result=await run([{payload:{run:false,outcome:'unchanged',source_error_count:0}}],{fresh:true});
  assert.equal(result.status,0);assert.equal(result.calls[0].body.refresh,true);assert.equal(result.calls[0].body.force,false);
});

test('unsupported controller fields cannot become workflow outputs', async () => {
  for (const field of [{scope:'other'}, {outcome:'other'}, {probe_id:'other'}, {run:'false'}]) {
    const result = await run([{payload:{run:false, outcome:'pending', ...field}}]);
    assert.notEqual(result.status, 0);
    assert.equal(result.output, '');
  }
});

test('observer release refuses missing authentication before any deployment', async () => {
  await deploymentFixture(async ({options, calls}) => {
    await assert.rejects(deployObserver({...options,controlToken:''}),/REFRESH_CONTROL_TOKEN/);
    assert.equal(calls.length, 0);
  });
});
