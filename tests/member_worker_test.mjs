import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { deflateSync, crc32 } from 'node:zlib';
import apexWorker from '../cloudflare-worker/src/index.mjs';
import { runClaimJobs } from '../services/member/src/claims.mjs';
import memberWorker from '../services/member/src/index.mjs';
import { inspectClaimPhoto } from '../services/member/src/document-check.mjs';
import { staffAccess } from '../services/member/src/staff.mjs';
import { startLocalMember } from '../services/member/local-runtime.mjs';

const require = createRequire(import.meta.url);
const origin = 'http://localhost';

async function launchMemberBrowser() {
  const { chromium } = require('playwright');
  const executable = process.env.PLATEHK_MEMBER_BROWSER;
  return chromium.launch(executable === 'bundled' ? {} : { executablePath: executable });
}

async function fixture(t) {
  const mail = [];
  const { runtime: mf, db } = await startLocalMember(message => { mail.push(message); });
  t.after(() => mf.dispose());
  const browser = () => {
    const cookies = new Map();
    const request = async (path, method = 'GET', body, headers = {}) => {
      const raw = body instanceof Uint8Array;
      const response = await mf.dispatchFetch(origin + path, {
        method,
        headers: {
          Origin: origin,
          'X-PlateHK-Request': '1',
          Cookie: [...cookies.values()].join('; '),
          ...(body === undefined ? {} : { 'Content-Type': raw ? 'image/png' : 'application/json' }),
          ...headers,
        },
        body: body === undefined || raw ? body : JSON.stringify(body),
      });
      for (const cookie of response.headers.getSetCookie()) {
        const pair = cookie.split(';')[0];
        cookies.set(pair.split('=')[0], pair);
      }
      return response;
    };
    const start = async email => {
      assert.equal((await request('/api/auth/start', 'POST', { email })).status, 202);
      return new URLSearchParams(new URL(mail.at(-1).url).hash.slice(1)).get('signIn');
    };
    const confirm = signIn => request('/api/auth/confirm', 'POST', { signIn });
    const login = async email => assert.equal((await confirm(await start(email))).status, 200);
    return { cookies, request, start, confirm, login };
  };
  return { mf, db, browser, mail };
}

test('passwordless sign-in, private favourites and explicit import', async t => {
  const { browser, db } = await fixture(t);
  const alice = browser();
  const bob = browser();
  const otherDevice = browser();
  const anonymous = await alice.request('/api/favourites');
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.headers.get('Cache-Control'), 'private, no-store');
  const secret = await alice.start('alice@example.test');
  assert.equal((await alice.request('/')).status, 200);
  assert.equal((await bob.confirm(secret)).status, 400);
  assert.equal((await alice.confirm(secret)).status, 200);
  assert.match(alice.cookies.get('__Host-platehk-session'), /^__Host-platehk-session=[a-f0-9]{64}$/);
  assert.equal((await alice.confirm(secret)).status, 400);

  const expired = await bob.start('bob@example.test');
  await db.prepare("UPDATE sign_in_links SET expires=0 WHERE email='bob@example.test'").run();
  assert.equal((await bob.confirm(expired)).status, 400);
  await bob.login('bob@example.test');
  await otherDevice.login('alice@example.test');

  const list = async client => (await (await client.request('/api/favourites')).json()).marks;
  assert.deepEqual(await list(alice), []);
  assert.equal((await alice.request('/api/favourites/import', 'POST', { marks: ['AB12'] })).status, 422);
  assert.equal((await alice.request('/api/favourites', 'POST', { mark: 'CD3' }, { Origin: 'https://plate.hk' })).status, 403);
  assert.equal((await alice.request('/api/favourites/import', 'POST', { marks: ['AB 12', 'AB12', 'Q12'], confirm: true })).status, 200);
  assert.deepEqual(await list(otherDevice), ['AB12', 'Q12']);
  assert.deepEqual(await list(bob), []);
  assert.equal((await otherDevice.request('/api/favourites/AB12', 'DELETE')).status, 200);
  assert.deepEqual(await list(alice), ['Q12']);

  const old = alice.cookies.get('__Host-platehk-session');
  const rotated = await alice.confirm(await alice.start('alice@example.test'));
  assert.match(rotated.headers.get('Set-Cookie'), /Path=\/; Secure; HttpOnly; SameSite=Lax/);
  assert.notEqual(alice.cookies.get('__Host-platehk-session'), old);
  assert.equal((await alice.request('/api/member', 'GET', undefined, { Cookie: old })).status, 401);
  const revoked = alice.cookies.get('__Host-platehk-session');
  assert.equal((await alice.request('/api/auth/logout', 'POST')).status, 200);
  assert.equal((await alice.request('/api/member', 'GET', undefined, { Cookie: revoked })).status, 401);
  assert.deepEqual(await list(otherDevice), ['Q12']);
});

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const result = Buffer.alloc(body.length + 8);
  result.writeUInt32BE(data.length);
  body.copy(result, 4);
  result.writeUInt32BE(crc32(body), result.length - 4);
  return result;
};

const photo = (tone, metadata = 'fictional private metadata') => Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])),
  chunk('tEXt', Buffer.from('Comment\0' + metadata)),
  chunk('IDAT', deflateSync(Buffer.from([0, tone, 24, 32]))),
  chunk('IEND', Buffer.alloc(0)),
]);

const png = photo(8);
const photos = new Map(['registration', 'vehicle', 'retention', 'receipt', 'memorandum', 'authorisation']
  .map((slot, index) => [slot, photo(index + 8)]));

async function json(response, expected = 200) {
  const body = await response.json();
  assert.equal(response.status, expected, JSON.stringify(body));
  return body;
}

const begin = (client, mark, route, representative = false) => client.request('/api/claims', 'POST',
  { mark, route, representative, confirm: true });
const putPhoto = (client, base, slot, version, bytes = photos.get(slot) ?? png) => client.request(base + '/evidence/' + slot,
  'PUT', bytes, { 'X-Claim-Version': String(version) });

test('vehicle claim from two devices, frozen submission, assigned document review and purge', async t => {
  const { browser, db, mf, mail } = await fixture(t);
  const alice = browser(), phone = browser(), bob = browser(), reviewer = browser();
  await alice.login('alice@example.test');
  await phone.login('alice@example.test');
  await bob.login('bob@example.test');
  await reviewer.login('reviewer@example.test');
  const before = Math.floor(Date.now() / 1000);
  const draft = await json(await begin(alice, 'AB 1234', 'vehicle'), 201);
  const base = '/api/claims/' + draft.id;
  const reviewPath = '/api/review/' + draft.id;
  assert.equal(draft.code, null);
  assert.equal(draft.generation, 0);
  assert.ok(draft.deadline >= before + 7 * 86400);
  assert.equal((await bob.request(base)).status, 404);
  assert.equal((await reviewer.request(reviewPath)).status, 404);
  assert.equal((await begin(alice, 'AO 1234', 'vehicle')).status, 422);
  const attempts = await Promise.all([
    alice.request(base + '/challenges', 'POST', { version: draft.version }),
    phone.request(base + '/challenges', 'POST', { version: draft.version }),
  ]);
  assert.deepEqual(attempts.map(response => response.status).sort(), [200, 409]);
  const challenge = await json(attempts.find(response => response.ok));
  assert.match(challenge.code, /^[23456789ABCDEFGHJKLMNPRSTUVWXYZ]{6}$/);
  assert.equal(challenge.display, 'AB 1234');
  assert.deepEqual(await json(await phone.request(base)), challenge);
  assert.equal((await db.prepare('SELECT expires-issued AS duration FROM challenges').first()).duration, 86400);
  assert.equal((await putPhoto(alice, base, 'registration', challenge.version)).status, 200);
  const early = await json(await phone.request(base));
  const submitHeaders = { 'Idempotency-Key': crypto.randomUUID() };
  const attempt = { version: early.version, consent: true, notice: early.notice };
  assert.equal((await phone.request(base + '/submit', 'POST', attempt, submitHeaders)).status, 422);
  assert.equal((await putPhoto(phone, base, 'vehicle', early.version, Buffer.from('not a PNG'))).status, 422);
  assert.deepEqual(await json(await putPhoto(phone, base, 'vehicle', early.version,
    photo(8, 'changed metadata')), 422), { error: 'duplicate_photo' });
  assert.equal((await putPhoto(phone, base, 'vehicle', early.version)).status, 200);

  const image = await phone.request(base + '/evidence/registration');
  assert.equal(image.headers.get('Content-Type'), 'image/png');
  assert.equal(image.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(Buffer.from(await image.arrayBuffer()).includes('fictional private metadata'), false);
  assert.equal((await bob.request(base + '/evidence/registration')).status, 404);
  const complete = await json(await alice.request(base));
  assert.equal(complete.ready.length, 2);
  attempt.version = complete.version;
  const saved = await db.prepare("SELECT object_key FROM evidence WHERE claim_id=? AND slot='vehicle' AND status='ready'").bind(draft.id).first();
  const testBucket = await mf.getR2Bucket('EVIDENCE');
  await testBucket.delete(saved.object_key);
  assert.deepEqual(await json(await alice.request(base + '/submit', 'POST', attempt, submitHeaders), 422),
    { error: 'missing_photo' });
  const replacement = await json(await putPhoto(phone, base, 'vehicle', complete.version));
  attempt.version = replacement.version;
  const [first, replay] = await Promise.all([
    alice.request(base + '/submit', 'POST', attempt, submitHeaders),
    phone.request(base + '/submit', 'POST', attempt, submitHeaders),
  ]);
  assert.deepEqual([first.status, replay.status].sort(), [200, 201]);
  assert.deepEqual(await first.json(), await replay.json());
  assert.equal((await phone.request(base + '/submit', 'POST', { ...attempt, consent: false }, submitHeaders)).status, 422);
  assert.equal((await putPhoto(alice, base, 'vehicle', complete.version)).status, 409);
  const final = await json(await alice.request(base));
  assert.equal(final.code, null);

  const aliceId = (await db.prepare("SELECT id FROM members WHERE email='alice@example.test'").first()).id;
  const reviewerId = (await db.prepare("SELECT id FROM members WHERE email='reviewer@example.test'").first()).id;
  await db.prepare('INSERT INTO reviewer_assignments VALUES(?,?)').bind(draft.id, aliceId).run();
  assert.equal((await alice.request(reviewPath)).status, 404);
  await db.prepare('UPDATE reviewer_assignments SET reviewer_id=? WHERE claim_id=?').bind(reviewerId, draft.id).run();
  const queue = await json(await reviewer.request('/api/review'));
  assert.equal(queue.cases.length, 1);
  assert.equal(Object.hasOwn(queue.cases[0], 'display'), false);
  const review = await json(await reviewer.request(reviewPath));
  assert.equal(review.code, challenge.code);
  assert.equal((await reviewer.request(reviewPath + '/evidence/vehicle')).status, 200);
  assert.equal((await reviewer.request(reviewPath + '/decision', 'POST', {
    decision: 'reviewed', reason: 'matching_evidence', version: review.version,
  })).status, 200);
  const reviewed = await json(await phone.request(base));
  assert.equal(reviewed.state, 'reviewed');
  assert.equal(reviewed.reason, 'matching_evidence');
  assert.equal(Object.hasOwn(reviewed, 'sellerEligible'), false);
  assert.equal((await alice.request(base + '/evidence/registration')).status, 410);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM review_audit').first()).n, 3);
  const bucket = await mf.getR2Bucket('EVIDENCE');
  assert.equal((await bucket.list()).objects.length, 2);
  await runClaimJobs({ DB: db, EVIDENCE: bucket }, before + 7 * 86400 + 60);
  assert.equal((await bucket.list()).objects.length, 0);
  assert.equal((await db.prepare('SELECT sealed_code FROM challenges').first()).sealed_code, null);
  assert.equal(mail.filter(message => message.kind === 'challenge-reminder').length, 0);
});

test('retained and representative routes, draft and code clocks, opt-in jobs and withdrawal', async t => {
  const { browser, db, mf, mail } = await fixture(t);
  const alice = browser();
  await alice.login('alice@example.test');
  const now = Math.floor(Date.now() / 1000);
  const draft = await json(await begin(alice, 'HK 88', 'retained'), 201);
  const base = '/api/claims/' + draft.id;
  assert.deepEqual(draft.slots, ['retention']);
  const challenge = await json(await alice.request(base + '/challenges', 'POST', { version: 1 }));
  assert.equal((await putPhoto(alice, base, 'vehicle', challenge.version)).status, 422);
  assert.equal((await putPhoto(alice, base, 'retention', challenge.version)).status, 200);
  const firstEvidence = await json(await alice.request(base));
  assert.equal((await alice.request(base + '/reminder', 'POST', { version: firstEvidence.version, enabled: true })).status, 200);
  const bucket = await mf.getR2Bucket('EVIDENCE');
  const mailer = { fetch: async (_url, request) => {
    mail.push(JSON.parse(request.body));
    return new Response(null, { status: 204 });
  } };
  const jobs = timestamp => runClaimJobs({ DB: db, EVIDENCE: bucket, MAILER: mailer }, timestamp);
  await jobs(challenge.expires - 7201);
  assert.equal(mail.length, 1);
  await jobs(challenge.expires - 7200);
  await jobs(challenge.expires - 7199);
  assert.equal(mail.length, 2);
  assert.equal(mail[1].url, 'https://my.plate.hk/');
  const beforeReplace = await json(await alice.request(base));
  assert.equal((await alice.request(base + '/challenges', 'POST', { version: beforeReplace.version })).status, 409);
  const replacement = await json(await alice.request(base + '/challenges', 'POST', {
    version: beforeReplace.version, replace: true,
  }));
  assert.notEqual(replacement.code, challenge.code);
  assert.deepEqual(replacement.ready, []);
  assert.equal(replacement.reminder, false);
  await jobs(now);
  assert.equal((await bucket.list()).objects.length, 0);
  assert.equal((await putPhoto(alice, base, 'retention', replacement.version)).status, 200);
  const complete = await json(await alice.request(base));
  const receipt = await json(await alice.request(base + '/submit', 'POST', {
    version: complete.version, consent: true, notice: complete.notice,
  }, { 'Idempotency-Key': crypto.randomUUID() }), 201);
  assert.match(receipt.receipt, /^[a-f0-9-]{36}$/);
  const submitted = await json(await alice.request(base));
  assert.equal((await alice.request(base + '/withdraw', 'POST', { version: submitted.version })).status, 200);
  assert.equal((await alice.request(base + '/evidence/retention')).status, 410);
  await jobs(now);
  assert.equal((await bucket.list()).objects.length, 0);

  const auction = await json(await begin(alice, 'XX 10', 'auction', true), 201);
  const next = '/api/claims/' + auction.id;
  assert.deepEqual(auction.slots, ['receipt', 'memorandum', 'authorisation']);
  await db.prepare('UPDATE claims SET deadline=? WHERE id=?').bind(now + 100, auction.id).run();
  assert.equal((await alice.request(next + '/challenges', 'POST', { version: 1 })).status, 409);
  const fresh = await json(await alice.request(next + '/restart', 'POST', { version: 1, confirm: true }), 201);
  assert.notEqual(auction.id, fresh.id);
  assert.equal(fresh.code, null);
  assert.deepEqual(fresh.slots, auction.slots);
  const freshBase = '/api/claims/' + fresh.id;
  const issued = await json(await alice.request(freshBase + '/challenges', 'POST', { version: 1 }));
  await db.prepare('UPDATE challenges SET expires=? WHERE claim_id=?').bind(now, fresh.id).run();
  assert.equal((await putPhoto(alice, freshBase, 'receipt', issued.version)).status, 410);
  await db.prepare('UPDATE claims SET deadline=? WHERE id=?').bind(now, fresh.id).run();
  assert.equal((await json(await alice.request(freshBase))).state, 'expired');
});

test('browser sign-in, shortlist opt-in and a retained-mark upload', {
  skip: !process.env.PLATEHK_MEMBER_BROWSER,
}, async t => {
  const { mf, mail } = await fixture(t);
  const chrome = await launchMemberBrowser();
  t.after(() => chrome.close());
  const desktop = await chrome.newContext();
  const phone = await chrome.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  const page = await desktop.newPage();
  const mobile = await phone.newPage();
  page.setDefaultTimeout(10000);
  mobile.setDefaultTimeout(10000);
  const url = (await mf.ready).href;
  const signIn = async (client, suffix, language) => {
    await client.goto(url + suffix);
    const en = language === 'en';
    await client.getByLabel(en ? 'Email address' : '電郵地址').fill('alice@example.test');
    const previous = mail.length;
    await client.getByRole('button', { name: en ? 'Send sign-in link' : '發送登入連結' }).click();
    await client.getByRole('status').filter({ hasText: en ? 'Check your test inbox' : '請在測試信箱' }).waitFor();
    assert.equal(mail.length, previous + 1);
    assert.equal(await client.getByLabel(en ? 'Email address' : '電郵地址').count(), 0);
    const emailLink = mail.at(-1).url;
    await client.goto(emailLink);
    const confirm = client.getByRole('button', { name: en ? 'Confirm sign-in' : '確認登入' });
    await confirm.waitFor();
    assert.equal(await client.getByLabel(en ? 'Email address' : '電郵地址').count(), 0);
    assert.equal(await client.getByRole('button', { name: en ? 'Send sign-in link' : '發送登入連結' }).count(), 0);
    await client.getByRole('button', { name: en ? 'Confirm sign-in' : '確認登入' }).click();
    await client.getByRole('heading', { name: en ? 'Favourites' : '收藏' }).waitFor();
    return emailLink;
  };
  const usedLink = await signIn(page, '?lang=en#shortlist=HK88', 'en');
  assert.equal(new URL(page.url()).hash, '');
  const privacy = await desktop.newPage();
  const notice = await privacy.goto(url + 'privacy.html');
  assert.equal(notice.status(), 200);
  assert.equal(notice.headers()['cache-control'], 'private, no-store');
  await privacy.getByRole('heading', { name: 'My Garage privacy notice' }).waitFor();
  await privacy.close();
  await page.getByText('No favourites yet.').waitFor();
  await page.getByRole('button', { name: 'Import into my favourites' }).click();
  await page.getByRole('link', { name: 'HK88', exact: true }).waitFor();
  const replay = await desktop.newPage();
  await replay.goto(usedLink);
  await replay.getByRole('button', { name: 'Confirm sign-in' }).click();
  await replay.getByRole('heading', { name: 'This link can’t sign you in' }).waitFor();
  assert.equal(await replay.getByLabel('Email address').count(), 0);
  assert.equal(await replay.getByRole('button', { name: 'Confirm sign-in' }).count(), 0);
  await replay.getByRole('button', { name: 'Request a fresh link' }).click();
  await replay.getByLabel('Email address').waitFor();
  assert.equal(await replay.getByRole('button', { name: 'Confirm sign-in' }).count(), 0);
  await replay.close();
  await page.getByLabel('Plate number').fill('AB 77');
  await page.getByRole('button', { name: 'Open claim draft' }).click();
  await page.getByText(/The code lasts 24 hours/).waitFor();
  await page.getByRole('button', { name: 'Generate code' }).click();
  await page.getByText('TD 26 photo and privacy guide', {exact:true}).click();
  const officialSample = page.getByRole('link', { name: 'Open the Transport Department sample (TD 26)' });
  await officialSample.waitFor();
  assert.equal(await officialSample.getAttribute('href'),
    'https://www.td.gov.hk/filemanager/tc/content_4732/TNIS2%20VRD%20Sample.pdf#page=1');
  await page.getByRole('heading', { name: 'Cover', exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Leave visible', exact: true }).waitFor();
  await page.getByText('Identity Document No. in the yellow owner section near the bottom left.').waitFor();
  await page.getByRole('heading', { name: 'Put the handwritten code beside the page' }).waitFor();
  const documentCode = await page.locator('.code').textContent();
  assert.match(documentCode, /^[A-Z0-9]{6}$/);
  assert.equal(await page.locator('.document-code-note').textContent(), documentCode);
  const guide = page.getByRole('img', { name: /handwritten code on white paper/ });
  await page.locator('summary').filter({ hasText: 'Vehicle photo example' }).click();
  await guide.waitFor();
  await guide.evaluate(image => image.decode());
  assert.equal(await guide.evaluate(image => image.naturalWidth > 0), true);
  const uploads = page.locator('input[type=file]');
  await uploads.first().setInputFiles({name:'registration.png',mimeType:'image/png',buffer:photos.get('registration')});
  await uploads.nth(1).setInputFiles({name:'vehicle.png',mimeType:'image/png',buffer:photos.get('vehicle')});
  const ownerChecks = page.getByLabel('I checked the preview and masked unnecessary details');
  await ownerChecks.nth(1).check();
  await ownerChecks.first().check();
  await page.getByRole('button',{name:'Upload this photo'}).first().click();
  await page.getByRole('link',{name:'View saved photo'}).waitFor();
  assert.equal(await uploads.nth(1).evaluate(el=>el.files[0]?.name),'vehicle.png');
  assert.equal(await ownerChecks.isChecked(),true);
  await page.getByRole('button', {name: 'Back to My Garage'}).click();

  await page.getByLabel('Plate number').fill('HK 88');
  await page.getByLabel('Registration status').selectOption('retained');
  await page.getByRole('button', { name: 'Open claim draft' }).click();
  await page.getByRole('heading', { name: 'Before you generate the code' }).waitFor();
  assert.equal(await officialSample.count(), 0);
  assert.equal(await page.getByRole('list', { name: 'Claim progress' }).locator('[aria-current="step"]').textContent(), 'Get your code');
  await page.getByRole('button', { name: 'Generate code' }).click();
  await page.locator('.claim-steps [aria-current="step"]').filter({ hasText: 'Take and upload photos' }).waitFor();
  const code = await page.locator('.code').textContent();
  await signIn(mobile, '?lang=zh', 'zh');
  await mobile.getByRole('button', { name: 'HK 88 · 草稿' }).click();
  assert.equal(await mobile.locator('.code').textContent(), code);
  await mobile.getByLabel('選擇相片').setInputFiles({ name: 'sample.png', mimeType: 'image/png', buffer: png });
  await mobile.getByText('以數字設定範圍', {exact:true}).click();
  await mobile.getByLabel('寬度 %').fill('25');
  await mobile.getByLabel('高度 %').fill('25');
  await mobile.getByRole('button', { name: '遮蓋範圍' }).click();
  await mobile.getByLabel('我已檢查預覽並遮蓋不必要的資料').check();
  await mobile.getByRole('button', { name: '上傳此相片' }).click();
  await mobile.getByRole('link', { name: '查看已儲存相片' }).waitFor();
  await mobile.getByLabel('我獲授權提交此虛構證明').check();
  await mobile.getByRole('button', { name: '提交審核' }).click();
  await mobile.getByRole('heading', { name: 'HK 88 · 已提交審核' }).waitFor();
  await page.getByRole('button', { name: 'Back to My Garage' }).click();
  await page.getByRole('button', { name: 'HK 88 · Submitted for review' }).waitFor();
});

test('independent identity, seller permission, publication, enquiries and dispute shutdown', async t => {
  const { browser, db, mf, mail } = await fixture(t);
  const holder = browser(), delegate = browser(), buyer = browser(), challenger = browser();
  const documents = browser(), identity = browser(), eligibility = browser();
  for (const [client, name] of [[holder,'alice'],[delegate,'bob'],[buyer,'buyer'],[challenger,'challenger'],
    [documents,'reviewer'],[identity,'identity'],[eligibility,'seller-review']]) await client.login(name + '@example.test');
  const m = (client, action, id, body = {}) => client.request('/api/market/' + action + (id ? '/' + id : ''), 'POST', body);
  const guest = browser();
  const publicOffers = async () => (await json(await guest.request('/api/market/public'))).offers;
  const apexListings = async () => json(await apexWorker.fetch(new Request('https://plate.hk/api/listings?prefix=AB88',{
    headers:{Origin:'https://plate.hk','CF-Connecting-IP':'192.0.2.1'},
  }),{
    MEMBER_MARKET:{fetch:(url,options) => memberWorker.fetch(new Request(url,options),{
      DB:db, MEMBER_MODE:'production', MARKET_WORKFLOW:'true', MARKET_PUBLIC:'true',
    })},
  },{}));
  async function reviewRegistration(client, mark, route, representative = false) {
    const draft = await json(await begin(client, mark, route, representative), 201);
    const base = '/api/claims/' + draft.id;
    const code = await json(await client.request(base + '/challenges', 'POST', { version: 1 }));
    let version = code.version;
    for (const slot of code.slots) version = (await json(await putPhoto(client, base, slot, version))).version;
    await json(await client.request(base + '/submit', 'POST', {
      version, consent: true, notice: code.notice,
    }, { 'Idempotency-Key': crypto.randomUUID() }), 201);
    const queue = await json(await documents.request('/api/review/unassigned'));
    assert.ok(queue.cases.some(item => item.id === draft.id));
    const path = '/api/review/' + draft.id;
    await json(await documents.request(path + '/assign', 'POST', {}));
    const review = await json(await documents.request(path));
    await json(await documents.request(path + '/decision', 'POST', {
      decision:'reviewed', reason:'matching_evidence', version: review.version,
    }));
    return draft.id;
  }
  const expires = Math.floor(Date.now() / 1000) + 86400;
  const matched = { decision:'verified', identityMatch:true, registrationCurrent:true, documentExpires:expires };
  const offer = { offer:'vehicle_included', price:18000 };
  const eligible = { decision:'eligible', registrationClass:'ordinary', vehicleIncluded:true,
    currentAuthority:true, transactionPathConfirmed:true, expectedPrice:offer.price };
  const consent = { consent:true, expectedPrice:offer.price };
  const holderClaim = await reviewRegistration(holder,'AB 88','vehicle');
  assert.equal((await m(holder,'request-listing',holderClaim,offer)).status,409);
  const holderCheck = await json(await m(holder,'request-identity',holderClaim,{consent:true}),201);
  assert.deepEqual(await json(await m(holder,'request-identity',holderClaim,{consent:true})),holderCheck);
  const appointment = await db.prepare('SELECT event,mark,price FROM member_ops WHERE entity=?').bind(holderCheck.id).all();
  assert.deepEqual(appointment.results,[{event:'Identity appointment requested',mark:'AB88',price:null}]);
  assert.equal((await documents.request('/api/market/staff/identity')).status,404);
  assert.equal((await holder.request('/api/market/staff/identity')).status,404);
  const identityQueue = await json(await identity.request('/api/market/staff/identity'));
  assert.equal(identityQueue.cases.find(item=>item.id===holderCheck.id).appointment_email,'alice@example.test');
  assert.equal((await m(documents,'identity-decision',holderCheck.id,matched)).status,404);
  assert.equal((await m(holder,'identity-decision',holderCheck.id,matched)).status,404);
  assert.equal((await m(identity,'identity-decision',holderCheck.id,{...matched,registrationCurrent:false})).status,422);
  assert.equal((await json(await m(identity,'identity-decision',holderCheck.id,matched))).state,'verified');
  await db.prepare("UPDATE identity_checks SET reason='td_portal_observation' WHERE id=?").bind(holderCheck.id).run();
  await db.prepare(`INSERT INTO automated_authority (holding_id,proof_digest,registration_class,verified_at,source)
    VALUES (?,?,'ordinary',unixepoch(),'supervised_td_portal')`).bind(holderCheck.id,'fixture-supervised-proof').run();
  const supervisedListing = await json(await m(holder,'request-listing',holderClaim,offer),201);
  assert.equal((await db.prepare('SELECT state FROM listings WHERE id=?').bind(supervisedListing.id).first()).state,'pending');
  assert.equal((await m(holder,'publish',supervisedListing.id,consent)).status,409);
  const freshClaim = await reviewRegistration(holder,'AB 88','vehicle');
  const freshCheck = await json(await m(holder,'request-identity',freshClaim,{consent:true}),201);
  assert.equal((await json(await m(identity,'identity-decision',freshCheck.id,matched),409)).error,'authority_in_use');
  assert.equal((await db.prepare('SELECT revoked FROM holdings WHERE id=?').bind(holderCheck.id).first()).revoked,null);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM disputes').first()).n,0);
  await json(await m(holder,'stop',supervisedListing.id));
  assert.equal((await json(await m(identity,'identity-decision',freshCheck.id,matched))).state,'verified');
  assert.ok((await db.prepare('SELECT revoked FROM holdings WHERE id=?').bind(holderCheck.id).first()).revoked);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM disputes').first()).n,0);
  assert.equal((await m(holder,'request-listing',freshClaim,{offer:'standalone',price:1})).status,422);
  const listing = await json(await m(holder,'request-listing',freshClaim,offer),201);
  assert.equal((await m(holder,'publish',listing.id,consent)).status,409);
  assert.equal((await m(eligibility,'listing-decision',listing.id,{...eligible,registrationClass:'special'})).status,422);
  await json(await m(eligibility,'listing-decision',listing.id,eligible));
  const edit = { price:22000, expectedPrice:offer.price };
  assert.equal((await m(challenger,'change-listing-price',listing.id,edit)).status,409);
  assert.deepEqual(await json(await m(holder,'change-listing-price',listing.id,edit)),{state:'pending'});
  assert.equal((await m(holder,'change-listing-price',listing.id,edit)).status,409);
  assert.equal((await m(eligibility,'listing-decision',listing.id,eligible)).status,409);
  assert.equal((await m(holder,'publish',listing.id,consent)).status,409);
  await json(await m(eligibility,'listing-decision',listing.id,{...eligible,expectedPrice:edit.price}));
  assert.equal((await m(holder,'publish',listing.id,consent)).status,409);
  const reviewedConsent = {...consent,expectedPrice:edit.price};
  assert.deepEqual(await publicOffers(),[]);
  const beforeConsent = await apexListings();
  assert.equal(beforeConsent.memberAvailable,true);
  assert.deepEqual(beforeConsent.items,[]);
  assert.equal((await m(holder,'publish',listing.id,{})).status,422);
  if (process.env.PLATEHK_MEMBER_BROWSER) {
    const chrome = await launchMemberBrowser();
    try {
      const sellerPage = await chrome.newPage();
      const buyerPage = await chrome.newPage();
      sellerPage.setDefaultTimeout(10000);
      buyerPage.setDefaultTimeout(10000);
      const runtimeURL = (await mf.ready).href;
      const signIn = async (page, email) => {
        await page.getByLabel('Email address').fill(email);
        await page.getByRole('button',{name:'Send sign-in link'}).click();
        await page.getByRole('status').filter({hasText:'Check your test inbox'}).waitFor();
        await page.goto(mail.at(-1).url);
        await page.getByRole('button',{name:'Confirm sign-in'}).click();
      };
      await sellerPage.goto(runtimeURL + '?lang=en');
      await signIn(sellerPage, 'alice@example.test');
      await sellerPage.getByRole('button',{name:'Publish and accept enquiries'}).click();
      const preview = sellerPage.getByRole('dialog',{name:'Review public listing'});
      await preview.getByText('HK$22,000',{exact:true}).waitFor();
      await preview.getByRole('button',{name:'Cancel'}).click();
      assert.deepEqual(await publicOffers(),[]);
      await sellerPage.getByRole('button',{name:'Publish and accept enquiries'}).click();
      await preview.getByRole('button',{name:'Confirm and publish'}).click();
      await sellerPage.getByText('AB 88 · Published',{exact:true}).waitFor();

      await buyerPage.goto(runtimeURL + '?lang=en&offer=' + listing.id);
      await buyerPage.getByRole('heading',{name:'AB 88',exact:true}).waitFor();
      await buyerPage.getByRole('button',{name:'Sign in to enquire'}).click();
      await signIn(buyerPage, 'buyer@example.test');
      await buyerPage.getByRole('button',{name:'Submit private enquiry'}).click();
      await buyerPage.getByText('Your enquiry is in My Garage.').waitFor();

      await sellerPage.reload();
      await sellerPage.getByText('AB88 · Received · Awaiting response',{exact:true}).waitFor();
      await sellerPage.getByRole('button',{name:'Send private response'}).click();
      await sellerPage.getByText('AB88 · Received · Available',{exact:true}).waitFor();
    } finally { await chrome.close(); }
  } else {
    await json(await m(holder,'publish',listing.id,reviewedConsent));
  }
  assert.deepEqual((await db.prepare('SELECT event FROM member_ops WHERE entity IN (?,?) ORDER BY seq')
    .bind(freshClaim,listing.id).all()).results.map(r=>r.event),
    ['Claim started','Claim submitted','Claim verified','Listing created · pending','Listing eligible','Listing pending','Listing published']);
  const [published] = await publicOffers();
  assert.deepEqual(Object.keys(published).sort(),['expires','id','mark','mark_display','offer','price_hkd','reviewed','seller_role']);
  assert.equal(published.mark_display,'AB 88');
  assert.deepEqual((await apexListings()).items,[{
    mark:'AB88', price:edit.price, seen:published.reviewed*1000, expires:published.expires*1000,
    member:listing.id, eligible:false,
  }]);
  assert.equal((await m(holder,'enquire',listing.id,{topic:'availability'})).status,409);
  const enquiry = await json(await m(buyer,'enquire',listing.id,{topic:'availability'}),
    process.env.PLATEHK_MEMBER_BROWSER ? 200 : 201);
  assert.deepEqual(await json(await m(buyer,'enquire',listing.id,{topic:'availability'})),enquiry);
  assert.equal((await m(challenger,'respond',enquiry.id,{state:'available'})).status,409);
  if (!process.env.PLATEHK_MEMBER_BROWSER) await json(await m(holder,'respond',enquiry.id,{state:'available'}));
  const buyerInbox = await json(await buyer.request('/api/market'));
  assert.equal(buyerInbox.enquiries[0].state,'available');
  assert.equal(buyerInbox.enquiries[0].received,0);

  const delegateClaim = await reviewRegistration(delegate,'AB 88','vehicle',true);
  const delegateCheck = await json(await m(delegate,'request-identity',delegateClaim,{consent:true}),201);
  assert.equal((await m(identity,'identity-decision',delegateCheck.id,matched)).status,422);
  assert.equal((await json(await m(identity,'identity-decision',delegateCheck.id,{
    ...matched,holderConfirmed:true,mandateExpires:expires - 100,
  }))).state,'verified');
  const delegateListing = await json(await m(delegate,'request-listing',delegateClaim,{...offer,price:null}),201);
  await json(await m(eligibility,'listing-decision',delegateListing.id,{...eligible,expectedPrice:null}));
  const delegateConsent = {...consent,expectedPrice:null};
  assert.equal((await m(delegate,'publish',delegateListing.id,delegateConsent)).status,409);
  await json(await m(holder,'stop',listing.id));
  await json(await m(delegate,'publish',delegateListing.id,delegateConsent));
  const [representativeOffer] = await publicOffers();
  assert.equal(representativeOffer.seller_role,'representative');
  assert.equal(representativeOffer.price_hkd,null);
  await json(await m(holder,'revoke-mandate',delegateCheck.id));
  assert.deepEqual(await publicOffers(),[]);

  const retained = await reviewRegistration(buyer,'HK 88','retained');
  const retainedCheck = await json(await m(buyer,'request-identity',retained,{consent:true}),201);
  const adverse = await json(await m(identity,'identity-decision',retainedCheck.id,{decision:'declined',reason:'identity_mismatch'}));
  assert.equal(adverse.state,'declined');
  assert.equal((await m(buyer,'request-listing',retained,offer)).status,409);
  const appeal = await json(await m(buyer,'appeal',retained,{reason:'identity'}),201);
  assert.equal((await m(documents,'appeal-decision',appeal.id,{outcome:'fresh_evidence'})).status,409);
  await json(await m(eligibility,'appeal-decision',appeal.id,{outcome:'fresh_evidence'}));
  assert.equal((await json(await buyer.request('/api/market'))).appeals[0].outcome,'fresh_evidence');

  const unassigned = await reviewRegistration(buyer,'HK 89','auction');
  const auctionCheck = await json(await m(buyer,'request-identity',unassigned,{consent:true}),201);
  await json(await m(identity,'identity-decision',auctionCheck.id,matched));
  assert.equal((await m(buyer,'request-listing',unassigned,offer)).status,409);

  const relisting = await json(await m(holder,'request-listing',freshClaim,offer),201);
  const staged = await m(eligibility,'listing-decision',relisting.id,eligible);
  await json(staged);
  await json(await m(holder,'publish',relisting.id,consent));
  const complaint = await json(await m(buyer,'disputes',null,{mark:'AB88',reason:'authority'}),201);
  assert.equal((await publicOffers()).length,1);
  await json(await m(documents,'dispute-decision',complaint.id,{decision:'freeze'}));
  assert.deepEqual(await publicOffers(),[]);
  assert.deepEqual((await apexListings()).items,[]);
  assert.equal((await m(buyer,'enquire',relisting.id,{topic:'viewing'})).status,409);
  assert.equal((await m(documents,'dispute-decision',complaint.id,{decision:'retain',freshEvidence:true})).status,409);
  await json(await m(eligibility,'dispute-decision',complaint.id,{decision:'retain',freshEvidence:true}));
  assert.deepEqual(await publicOffers(),[]);
  assert.equal((await m(holder,'publish',relisting.id,consent)).status,409);

  const competing = await reviewRegistration(challenger,'AB88','vehicle');
  const competitor = await json(await m(challenger,'request-identity',competing,{consent:true}),201);
  assert.equal((await json(await m(identity,'identity-decision',competitor.id,matched))).state,'conflict');
  const queue = await json(await documents.request('/api/market/staff/dispute'));
  const conflict = queue.cases.find(item=>item.reason==='competing_claim');
  assert.ok(conflict);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM holdings WHERE mark='AB88' AND revoked IS NULL").first()).n,1);
  await json(await m(documents,'dispute-decision',conflict.id,{decision:'retain',freshEvidence:true}));
  const third = await json(await m(holder,'request-listing',freshClaim,offer),201);
  await json(await m(eligibility,'listing-decision',third.id,eligible));
  await json(await m(holder,'publish',third.id,consent));
  await db.prepare('UPDATE listings SET expires=unixepoch() WHERE id=?').bind(third.id).run();
  assert.deepEqual(await publicOffers(),[]);
  assert.equal((await m(buyer,'enquire',third.id,{topic:'viewing'})).status,409);
  await json(await m(holder,'close-account',null,{confirm:true}));
  assert.equal((await holder.request('/api/member')).status,401);
  assert.equal((await holder.confirm(await holder.start('alice@example.test'))).status,400);
  assert.deepEqual(await publicOffers(),[]);
});

test('production switches and provider adapters fail closed with no live services', async t => {
  const { db } = await fixture(t);
  const sent = [];
  const env = {
    DB:db, MEMBER_MODE:'production', PRIVATE_SECRET:'synthetic production adapter fixture only',
    MEMBER_EMAIL_ALLOWLIST:'pilot@example.test', EMAIL_FROM:'members@plate.hk',
    EMAIL:{ send:async message => { sent.push(message); } },
    STAFF_ORIGIN:'https://staff.example.test', SYNTHETIC_REVIEWERS:'pilot@example.test',
  };
  const production = 'https://my.plate.hk';
  const invoke = (path, method = 'GET', body, cookie, hostname = production) => memberWorker.fetch(new Request(hostname + path,{
    method, headers:{ Origin:hostname, 'X-PlateHK-Request':'1',
      ...(body ? {'Content-Type':'application/json'} : {}), ...(cookie ? {Cookie:cookie} : {}) },
    body:body ? JSON.stringify(body) : undefined,
  }),env);
  assert.equal((await invoke('/api/features','GET',undefined,undefined,'https://staff.example.test')).status,403);
  assert.equal((await invoke('/api/features','GET',undefined,undefined,'https://preview.example.test')).status,404);
  assert.deepEqual(await json(await invoke('/api/features')),{
    synthetic:false, signIn:true, claims:false, market:false, marketplace:false, privacyUrl:null,
  });
  assert.equal((await invoke('/api/market/public')).status,404);
  assert.equal((await invoke('/api/auth/start','POST',{email:'outsider@example.test'})).status,202);
  assert.equal(sent.length,0);
  const start = await invoke('/api/auth/start','POST',{email:'pilot@example.test'});
  assert.equal(start.status,202);
  assert.equal(sent.length,1);
  assert.equal(sent[0].to,'pilot@example.test');
  const loginURL = new URL(sent[0].text.split('\n').at(-1));
  assert.equal(loginURL.origin,production);
  const browser = start.headers.get('Set-Cookie').split(';')[0];
  const signIn = new URLSearchParams(loginURL.hash.slice(1)).get('signIn');
  const verified = await invoke('/api/auth/confirm','POST',{signIn},browser);
  assert.equal(verified.status,200);
  const session = verified.headers.get('Set-Cookie').split(';')[0];
  assert.equal((await json(await invoke('/api/member','GET',undefined,session))).reviewer,false);
  assert.equal((await invoke('/api/review','GET',undefined,session)).status,404);
  assert.equal((await invoke('/api/claims','POST',{mark:'AB88',route:'vehicle',representative:false,confirm:true},session)).status,404);
  Object.assign(env,{
    CLAIMS_INTAKE:'true', CLAIMS_NOTICE_VERSION:'pilot-fixture', CLAIMS_PRIVACY_URL:'/privacy.html',
    AI_DOCUMENT_CHECK:'true', AI:{ async run(){ throw new Error('Unexpected fixture call'); } },
    MEMBER_EMAIL_ALLOWLIST:'pilot@example.test,another@example.test',
  });
  const draft = {mark:'AB88',route:'vehicle',representative:false,confirm:true};
  assert.equal((await invoke('/api/claims','POST',draft,session)).status,404);
  env.CLAIM_PILOT_EMAIL = 'pilot@example.test';
  assert.equal((await json(await invoke('/api/features'))).claims,false);
  const pilotFeatures = await json(await invoke('/api/features','GET',undefined,session));
  assert.equal(pilotFeatures.claims,true);
  assert.equal(pilotFeatures.privacyUrl,'/privacy.html');
  assert.equal(pilotFeatures.marketplace,false);
  const claim = await json(await invoke('/api/claims','POST',draft,session),201);
  const next = await invoke('/api/auth/start','POST',{email:'another@example.test'});
  const secondBrowser = next.headers.get('Set-Cookie').split(';')[0];
  const secondUrl = new URL(sent.at(-1).text.split('\n').at(-1));
  const secondCode = new URLSearchParams(secondUrl.hash.slice(1)).get('signIn');
  const second = await invoke('/api/auth/confirm','POST',{signIn:secondCode},secondBrowser);
  assert.equal(second.status,200);
  const otherSession = second.headers.get('Set-Cookie').split(';')[0];
  assert.equal((await json(await invoke('/api/features','GET',undefined,otherSession))).claims,false);
  assert.equal((await invoke('/api/claims','POST',draft,otherSession)).status,404);
  for (const path of ['submit','ai-document-check']) {
    assert.equal((await invoke('/api/claims/'+claim.id+'/'+path,'POST',{consent:true},otherSession)).status,404);
  }
  delete env.CLAIM_PILOT_EMAIL;
  assert.equal((await json(await invoke('/api/features','GET',undefined,session))).claims,false);
  assert.equal((await invoke('/api/claims/'+claim.id+'/challenges','POST',{version:1},session)).status,404);

});

test('staff identity requires a valid signature, specific app audience and allowlisted role', async t => {
  const { publicKey, privateKey } = await crypto.subtle.generateKey({
    name:'RSASSA-PKCS1-v1_5', modulusLength:2048, publicExponent:new Uint8Array([1,0,1]), hash:'SHA-256',
  },true,['sign','verify']);
  const key = { ...(await crypto.subtle.exportKey('jwk',publicKey)),kid:'test-key',alg:'RS256' };
  const issuer = 'https://synthetic-team.cloudflareaccess.com';
  const now = Math.floor(Date.now()/1000);
  const env = { STAFF_ACCESS_ISSUER:issuer, STAFF_ACCESS_AUD:'members-staff-test',
    STAFF_DOCUMENT_EMAILS:'staff@example.test' };
  const claims = { aud:[env.STAFF_ACCESS_AUD],email:'staff@example.test',iss:issuer,nbf:now-1,exp:now+300,type:'app' };
  const base64 = body => Buffer.from(JSON.stringify(body)).toString('base64url');
  const sign = async payload => {
    const input = base64({alg:'RS256',kid:key.kid}) + '.' + base64(payload);
    const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5',privateKey,new TextEncoder().encode(input));
    return input + '.' + Buffer.from(signature).toString('base64url');
  };
  const verify = assertion => staffAccess(new Request('https://staff.example.test/', {
    headers:{'Cf-Access-Jwt-Assertion':assertion},
  }),env,now,async url => {
    assert.equal(url,issuer+'/cdn-cgi/access/certs');
    return Response.json({keys:[key]});
  });
  assert.deepEqual(await verify(await sign(claims)),{email:'staff@example.test',roles:['document']});
  for (const invalid of [{aud:['other']},{iss:'https://other.example.test'},{exp:now},{email:'buyer@example.test'},{nbf:now+1}]) {
    assert.equal(await verify(await sign({...claims,...invalid})),null);
  }
  const parts = (await sign(claims)).split('.');
  parts[1] = base64({...claims,exp:now+900});
  assert.equal(await verify(parts.join('.')),null);

  const { Miniflare, convertV4MiniflareOptions } = await import('miniflare');
  const { fileURLToPath } = await import('node:url');
  const modulePath = fileURLToPath(new URL('../services/member/src/staff.mjs', import.meta.url));
  const outbound = [];
  let certResponse = () => Response.json({keys:[key]});
  const runtime = new Miniflare(convertV4MiniflareOptions({
    compatibilityDate:'2026-03-01',
    bindings:env,
    modules:[
      {type:'ESModule',path:modulePath + '.test.mjs',contents:`
        import {staffAccess} from './staff.mjs';
        export default {async fetch(request,env) {
          return Response.json(await staffAccess(request,env,Math.floor(Date.now()/1000)));
        }};`},
      {type:'ESModule',path:modulePath},
    ],
    outboundService:request => {
      outbound.push(request.url);
      return certResponse();
    },
  }));
  t.after(() => runtime.dispose());
  const dispatch = async () => (await runtime.dispatchFetch('http://localhost/',{
    headers:{'Cf-Access-Jwt-Assertion':await sign(claims)},
  })).json();
  const certsUrl = issuer + '/cdn-cgi/access/certs';
  assert.deepEqual(await dispatch(),{email:'staff@example.test',roles:['document']});
  assert.deepEqual(outbound,[certsUrl]);
  certResponse = () => Response.redirect('https://other.example.test/certs');
  assert.equal(await dispatch(),null);
  assert.deepEqual(outbound,[certsUrl,certsUrl]);
});

test('native production reminder attempts one private message across overlapping jobs', async t => {
  const { browser, db, mf } = await fixture(t);
  const alice = browser();
  await alice.login('alice@example.test');
  const draft = await json(await begin(alice,'HK 99','retained'),201);
  const path = '/api/claims/' + draft.id;
  const challenge = await json(await alice.request(path + '/challenges','POST',{version:draft.version}));
  await json(await alice.request(path + '/reminder','POST',{enabled:true,version:challenge.version}));
  const sent = [];
  const job = {
    DB:db, EVIDENCE:await mf.getR2Bucket('EVIDENCE'), EMAIL_FROM:'no-reply@example.test',
    EMAIL:{ send:async message => { sent.push(message); } },
  };
  const due = challenge.expires - 7200;
  await Promise.all([runClaimJobs(job,due),runClaimJobs(job,due)]);
  await runClaimJobs(job,due+1);
  assert.equal(sent.length,1);
  assert.equal(sent[0].to,'alice@example.test');
  assert.match(sent[0].text,/https:\/\/my\.plate\.hk\/$/);
  assert.ok(!sent[0].text.includes(challenge.code));
  assert.ok(!sent[0].text.includes(draft.display));
});


test('AI reads literal fields and retains only a private assessment', async t => {
  const { mf, db, browser, mail } = await fixture(t);
  const owner = browser(), other = browser();
  await owner.login('alice@example.test');
  await other.login('bob@example.test');
  const claim = await json(await begin(owner, 'AB 88', 'vehicle'), 201);
  const path = '/api/claims/' + claim.id;
  const challenge = await json(await owner.request(path + '/challenges', 'POST', {version:1}));
  let version = challenge.version;
  for (const slot of challenge.slots) version = (await json(await putPhoto(owner, path, slot, version))).version;
  await json(await owner.request(path + '/submit', 'POST', {version, consent:true, notice:challenge.notice},
    {'Idempotency-Key':crypto.randomUUID()}), 201);
  let calls = 0;
  const fakeAi = { async run(_model, input) {
    const [system,user] = input.messages;
    assert.ok(!system.content.includes('AB88') && !system.content.includes(challenge.code));
    assert.match(user.content[0].image_url.url, /^data:image\/png;base64,/);
    assert.equal(input.store, false);
    calls++;
    return {response: JSON.stringify(calls === 1
      ? {kind:'registration',mark:'AB 88',code:challenge.code}
      : {kind:'vehicle',mark:'AB BO',code:null})};
  } };
  const bindings = await mf.getBindings();
  const env = {...bindings, DB:db, EVIDENCE:await mf.getR2Bucket('EVIDENCE'), SYNTHETIC_MODE:'local',
    AI_DOCUMENT_CHECK:'true', AI:fakeAi};
  const invoke = (client, endpoint, body) => memberWorker.fetch(new Request(origin + endpoint, {
    method:body === undefined ? 'GET' : 'POST',
    headers:{ Origin:origin,'X-PlateHK-Request':'1',
      'Content-Type':'application/json',Cookie:[...client.cookies.values()].join('; ') },
    body:body === undefined ? undefined : JSON.stringify(body),
  }),env);
  const checkPath = path + '/ai-document-check';
  assert.equal((await invoke(other,checkPath,{consent:true})).status,404);
  assert.equal((await invoke(owner,checkPath,{consent:false})).status,422);
  assert.equal(calls,0);
  const result = await json(await invoke(owner,checkPath,{consent:true}));
  assert.deepEqual(result, {status:'complete',canRetry:false,findings:[
    {slot:'registration',kind:'match',mark:'match',code:'match'},
    {slot:'vehicle',kind:'match',mark:'different',code:'unclear'},
  ]});
  assert.deepEqual(await json(await invoke(owner,checkPath,{consent:true})),result);
  assert.equal(calls,2);
  const privateClaim = await json(await invoke(owner,path));
  assert.equal(privateClaim.state,'submitted');
  assert.equal(privateClaim.code,null);
  assert.deepEqual(privateClaim.aiCheck,result);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM holdings').first()).n,0);
  const written = await db.prepare('SELECT findings FROM ai_document_checks WHERE claim_id=?').bind(claim.id).first();
  assert.ok(!written.findings.includes('AB BO') && !written.findings.includes(challenge.code));
  if (process.env.PLATEHK_MEMBER_BROWSER) {
    const chromium = await launchMemberBrowser();
    try {
      const url = (await mf.ready).href;
      const context = await chromium.newContext({viewport:{width:390,height:844}});
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      // Feed the real classified result into the browser while the local runner has no AI credentials.
      await page.route(address => address.pathname === path, route => route.fulfill({json:privateClaim}));
      await page.goto(url + '?lang=en');
      await page.getByLabel('Email address').fill('alice@example.test');
      await page.getByRole('button',{name:'Send sign-in link'}).click();
      await page.getByRole('status').filter({hasText:'Check your test inbox'}).waitFor();
      await page.goto(mail.at(-1).url);
      await page.getByRole('button',{name:'Confirm sign-in'}).click();
      await page.getByRole('button',{name:'AB 88 · Submitted for review'}).click();
      await page.getByRole('heading',{name:'AI document check'}).waitFor();
      await page.getByText(/Vehicle Registration Document · Type matches · Mark matches · Code matches/).waitFor();
      await page.getByText(/Mark differs · Code could not read/).waitFor();
      assert.equal(await page.getByText(challenge.code,{exact:true}).count(),0);
    } finally { await chromium.close(); }
  }
  await assert.rejects(inspectClaimPhoto({async run() {
    return {response:'{"kind":"vehicle","mark":"AB88","code":null,"owner":"sensitive"}'};
  }}, new Uint8Array(png), 'vehicle', {mark:'AB88',code:challenge.code}), /ai_check_unavailable/);
});


test('only trusted automated authority unlocks a consented listing and buyer enquiry', async t => {
  const { mf, db, browser } = await fixture(t);
  const owner = browser(), buyer = browser();
  await owner.login('alice@example.test');
  await buyer.login('buyer@example.test');
  const claim = await json(await begin(owner,'AB 821','vehicle'),201);
  assert.equal(claim.state,'draft');
  assert.equal(claim.code,null);
  assert.deepEqual(claim.ready,[]);
  let mark = 'AB822';
  let calls = 0;
  let starts = 0;
  let pending = true;
  let reference;
  const env = {...await mf.getBindings(), DB:db, EVIDENCE:await mf.getR2Bucket('EVIDENCE'),
    SYNTHETIC_MODE:'local', AUTOMATED_AUTHORITY:'true', AUTHORITY_VERIFIER_ORIGIN:'https://verification.example.test',
    AUTHORITY_VERIFIER:{async fetch(url, options) {
      const request=JSON.parse(options.body);
      if (url.pathname==='/start') {
        assert.match(request.reference,/^[a-f0-9-]{36}$/);
        assert.equal(request.returnTo,origin+'/?lang=en&verificationClaim='+claim.id);
        if (starts++===0) {
          reference=request.reference;
          return Response.json({}, {status:503});
        }
        assert.equal(request.reference,reference);
        return Response.json({reference,url:'https://verification.example.test/continue'});
      }
      assert.equal(request.reference,reference);
      assert.equal(request.mark,'AB821');
      assert.equal(request.claimId,claim.id);
      calls++;
      if (pending) return Response.json({status:'pending'});
      const now=Math.floor(Date.now()/1000);
      return Response.json({...request, mark, status:'verified', assertionId:'issuer_test_assertion_01',
        role:'registered_holder', identityMatched:true, currentRegistration:true, transactionPathConfirmed:true,
        registrationClass:'ordinary', verifiedAt:now, expiresAt:now+86400});
    }}};
  const invoke = (client, path, body) => memberWorker.fetch(new Request(origin + path,{
    method:body===undefined ? 'GET' : 'POST',
    headers:{Origin:origin,'X-PlateHK-Request':'1','Content-Type':'application/json',
      Cookie:[...client.cookies.values()].join('; ')},
    body:body===undefined ? undefined : JSON.stringify(body),
  }),env);
  const verify='/api/market/verify-authority/'+claim.id;
  const start='/api/market/start-authority/'+claim.id;
  const consent={consent:true,lang:'en'};
  assert.equal((await invoke(buyer,start,consent)).status,404);
  assert.equal((await invoke(owner,verify,{})).status,409);
  assert.equal((await invoke(owner,start,consent)).status,502);
  assert.deepEqual(await json(await invoke(owner,start,consent)),{url:'https://verification.example.test/continue'});
  assert.equal(starts,2);
  assert.equal((await invoke(buyer,verify,{})).status,404);
  assert.deepEqual(await json(await invoke(owner,verify,{}),202),{state:'pending'});
  pending=false;
  assert.deepEqual(await json(await invoke(owner,verify,{}),422),{error:'authority_not_verified'});
  assert.equal((await db.prepare('SELECT count(*) AS n FROM holdings').first()).n,0);
  mark='AB821';
  assert.deepEqual(await json(await invoke(owner,verify,{}),201),{state:'verified'});
  assert.deepEqual(await json(await invoke(owner,verify,{})),{state:'verified'});
  assert.equal(calls,3);
  const listing=await json(await invoke(owner,'/api/market/request-listing/'+claim.id,
    {offer:'vehicle_included',price:18000}),201);
  const before=await json(await invoke(owner,'/api/market'));
  assert.equal(before.listings[0].state,'eligible');
  assert.equal(before.authority[0].automated,1);
  assert.deepEqual((await json(await invoke(buyer,'/api/market/public'))).offers,[]);
  assert.equal((await invoke(owner,'/api/market/publish/'+listing.id,{})).status,422);
  await json(await invoke(owner,'/api/market/publish/'+listing.id,{consent:true,expectedPrice:18000}));
  await json(await invoke(buyer,'/api/market/enquire/'+listing.id,{topic:'availability'}),201);
  const draft = await json(await begin(owner, 'AB 821', 'vehicle'), 201);
  assert.equal(draft.state, 'draft');
  assert.notEqual(draft.id, claim.id);
  assert.equal((await json(await begin(owner, 'AB 821', 'vehicle'))).id, draft.id);
  assert.equal((await json(await invoke(owner, '/api/claims/' + claim.id))).state, 'reviewed');
  const after = await json(await invoke(owner, '/api/market'));
  assert.deepEqual(after.authority, before.authority);
  assert.equal(after.listings[0].state, 'published');
  assert.equal(after.enquiries[0].received, 1);
  assert.deepEqual((await db.prepare("SELECT event FROM member_ops WHERE mark='AB821' ORDER BY seq").all()).results.map(r=>r.event),
    ['Claim started','Claim verified','Listing created · eligible','Listing published','Claim started']);
});

test('ops captures commits once, ignores retries and recovers private delivery', async t => {
  const { deliverOps } = await import('../services/member/src/ops.mjs');
  const { browser, db } = await fixture(t);
  const alice = browser();
  await alice.login('alice@example.test');
  await alice.login('alice@example.test');
  assert.equal((await db.prepare('SELECT count(*) n FROM member_ops').first()).n,1);
  const env = {DB:db,TELEGRAM_CHAT_ID:'123',TELEGRAM_BOT_TOKEN:'mock'};
  await deliverOps(env,async () => Response.json({ok:false,parameters:{retry_after:300}},{status:429}));
  assert.ok((await db.prepare('SELECT due-unixepoch() n FROM member_ops').first()).n>290);
  await alice.login('alice@example.test');
  await db.prepare('UPDATE member_ops SET due=0').run();
  const messages=[];
  const send = async (_,options) => {
    assert.equal(options.redirect, 'manual');
    messages.push(JSON.parse(options.body).text);
    return Response.json({ok:true,result:{message_id:42,chat:{id:123}}});
  };
  await Promise.all([deliverOps(env,send),deliverOps(env,send)]);
  assert.equal(messages.length,1);
  assert.match(messages[0],/Registered.*\n.*HKT/);
  assert.doesNotMatch(messages[0],/alice|example|@|signIn/);
  assert.equal((await db.prepare('SELECT receipt FROM member_ops').first()).receipt,42);
});

test('workerd sends ops requests without following redirects',async t=>{
  const { Miniflare, convertV4MiniflareOptions } = await import('miniflare');
  const { fileURLToPath } = await import('node:url');
  const modulePath = fileURLToPath(new URL('../services/member/src/ops.mjs',import.meta.url));
  const messages = [];
  const mf = new Miniflare(convertV4MiniflareOptions({
    compatibilityDate:'2026-03-01',
    modules:[
      {type:'ESModule',path:modulePath+'.test.mjs',contents:`
        import {deliverOps} from './ops.mjs';
        export default {async fetch() {
          let row = {seq:1,event:'Registered',entity:'qa-fixture',member_ref:'qa',created:1700000000,attempts:1};
          let receipt;
          const DB = {prepare:()=>({
            run(){}, bind(id){receipt=id;return this;},
            first(){const result=row;row=null;return result;}
          })};
          await deliverOps({DB,TELEGRAM_CHAT_ID:'123',TELEGRAM_BOT_TOKEN:'mock'});
          return Response.json({receipt});
        }};`},
      {type:'ESModule',path:modulePath},
    ],
    outboundService:async request=>{
      messages.push(await request.json());
      return Response.json({ok:true,result:{message_id:1234,chat:{id:123}}});
    },
  }));
  t.after(()=>mf.dispose());
  assert.deepEqual(await (await mf.dispatchFetch('http://localhost/')).json(),{receipt:1234});
  assert.equal(messages.length,1);
  assert.match(messages[0].text,/^\[QA\] Plate.hk · Registered/);
});
