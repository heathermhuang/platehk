import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {mapStaticRow} from '../cloudflare-worker/src/auction-data.mjs';
import {handleResults} from '../cloudflare-worker/src/auction-api.mjs';

const unsafe = ['javascript:', 'https://untrusted.invalid/file', 'http://www.td.gov.hk/file',
  '//untrusted.invalid/file', 'https://www.td.gov.hk.untrusted.invalid/', 'https://user@plate.hk/test'];
const trusted = ['./data/example.xlsx', '/auction-sources/example.pdf', 'https://www.td.gov.hk/file',
  'https://plate.hk/auction-sources/example.pdf', 'https://e-auction.td.gov.hk/file'];

test('rows and issue links use the selected source only when trusted', () => {
  const context = vm.createContext({window:{}, URL});
  for (const file of ['auction-source.js', 'index.present.js']) {
    const path = new URL('../assets/' + file, import.meta.url);
    vm.runInContext(readFileSync(path, 'utf8'), context);
  }
  const links = context.window.createPlateIndexSourceResolver(() => 'en');
  for (const url of [...unsafe, ...trusted]) {
    const expected = trusted.includes(url) ? url : '';
    assert.equal(links.forRow({pdf_url_en:url}).href, expected);
    assert.equal(links.forRow({source_url:url}).href, expected);
    assert.equal(links.forIssue({archived_pdf_url:url}).href, expected);
  }
});

test('Worker row mapping validates values from rows and metadata', () => {
  for (const url of [...unsafe, ...trusted]) {
    const expected = trusted.includes(url) ? url : null;
    const row = mapStaticRow({pdf_url:url}, 'pvrm', {source_url:url});
    assert.equal(row.pdf_url, expected);
    assert.equal(row.source_url, expected);
  }
});

test('aggregate presets cannot skip validation', async () => {
  const row = {pdf_url:unsafe[0], source_url:unsafe[1], single_line:'AB'};
  const env = {ASSETS:{fetch: async req => Response.json(req.url.includes('preset') ? [row] : {total_rows:1})}};
  const response = await handleResults(new Request('https://fixture.invalid/api/results?dataset=all&sort=amount_desc'), env);
  assert.deepEqual((await response.json()).rows, [{...row, pdf_url:null, source_url:null}]);
});

test('static publication strips unsafe links from issue data and compact metadata', async t => {
  const {mkdtemp, writeFile, readFile, rm} = await import('node:fs/promises');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const {execFileSync} = await import('node:child_process');
  const dir = await mkdtemp(join(tmpdir(), 'sources-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const meta = Array(7).fill(null).concat(unsafe[0], trusted[0]);
  const file = join(dir, 'meta.json');
  await writeFile(file, JSON.stringify({issues:[{pdf_url:unsafe[1]}], row_metadata:[meta]}));
  execFileSync(process.execPath, ['scripts/sanitize_auction_sources.mjs', dir]);
  meta[7] = null;
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), {issues:[{pdf_url:null}], row_metadata:[meta]});
});
