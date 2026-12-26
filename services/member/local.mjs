import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startLocalMember } from './local-runtime.mjs';
import { runClaimJobs } from './src/claims.mjs';

const mailbox = await mkdtemp(join(tmpdir(), 'platehk-test-inbox-'));
try {
  const deliver = async message => {
    await writeFile(join(mailbox, message.email + '.json'), JSON.stringify(message, null, 2), { mode: 0o600 });
  };
  const { runtime, db } = await startLocalMember(deliver);
  const evidence = await runtime.getR2Bucket('EVIDENCE');
  const mailer = { async fetch(_url, request) {
    await deliver(JSON.parse(request.body));
    return new Response(null, { status: 204 });
  } };
  let tick = Promise.resolve();
  const timer = setInterval(() => {
    tick = tick.then(() => runClaimJobs({ DB: db, EVIDENCE: evidence, MAILER: mailer }, Math.floor(Date.now() / 1000)))
      .catch(() => console.error('Some synthetic claim jobs will be retried.'));
  }, 60_000);
  console.log('Synthetic My Garage is listening at ' + await runtime.ready);
  console.log('Member accounts are alice@example.test, bob@example.test, buyer@example.test and challenger@example.test.');
  console.log('Staff accounts are reviewer@example.test, identity@example.test and seller-review@example.test.');
  console.log('Test inbox directory: ' + mailbox);
  await new Promise(resolve => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
  clearInterval(timer);
  await tick;
  await runtime.dispose();
} finally {
  await rm(mailbox, { recursive: true, force: true });
}
