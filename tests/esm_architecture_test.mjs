import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  CHILD_DATASETS, DATASET_KEYS, issueLookupKey, issueShardPath, validIssueId,
} from "../assets/auction-datasets.mjs";
import { validDataset } from "../cloudflare-worker/src/auction-data.mjs";
import { staticImports } from "../scripts/browser_module_assets.mjs";
import { SOURCE_PATHS } from "../scripts/deploy_refresh_worker.mjs";
import { workerdModules } from "./fixtures/worker-modules.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

test("Workerd fixtures follow imports and re-exports from the entry module", async t => {
  const directory = await mkdtemp(join(tmpdir(), "platehk-module-graph-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const sources = {
    "index.mjs": 'import "node:crypto"; import "./side.mjs"; export { value } from "./middle.mjs";',
    "side.mjs": 'import "./leaf.mjs";',
    "middle.mjs": 'export { value } from "./leaf.mjs";',
    "leaf.mjs": "export const value = 1;",
    "unused.mjs": 'import "./missing.mjs";',
  };
  await Promise.all(Object.entries(sources).map(([filename, source]) => writeFile(join(directory, filename), source)));
  const modules = await workerdModules(pathToFileURL(join(directory, "index.mjs")));
  assert.deepEqual(modules, ["index.mjs", "side.mjs", "leaf.mjs", "middle.mjs"].map(filename => ({
    type: "ESModule", path: join(directory, filename),
  })));
});

test("observer provenance covers the entire static Worker dependency graph", async () => {
  const modules = await workerdModules(new URL("../refresh-worker/src/index.mjs", import.meta.url));
  const files = modules.map(({ path }) => relative(root, path).split(sep).join("/"));
  const uncovered = files.filter(file => !SOURCE_PATHS.some(path => file === path || file.startsWith(`${path}/`)));
  assert.deepEqual(uncovered, []);
});

test("published issue manifests use the shared identity and shard path", () => {
  for (const dataset of DATASET_KEYS) {
    const manifest = JSON.parse(readFileSync(resolve(root, "api/v1", dataset, "issues.manifest.json"), "utf8"));
    for (const issue of manifest.issues) {
      const key = issueLookupKey(dataset, issue);
      assert.ok(validIssueId(dataset, key), `${dataset} ${key}`);
      assert.equal(issue.file, issueShardPath(dataset, key));
    }
  }
});
const productionRoots = [
  "assets",
  "config",
  "lib",
  "cloudflare-worker/src",
  "refresh-worker/src",
  "scripts",
  "services/whatsapp-introductions/src",
];

test("production ES modules have no relative static import cycles", () => {
  const entries = productionRoots.flatMap(dir => {
    const folder = resolve(root, dir);
    return readdirSync(folder, { withFileTypes: true, recursive: true })
      .filter(entry => entry.isFile() && entry.name.endsWith(".mjs"))
      .map(entry => resolve(entry.parentPath, entry.name));
  });
  const visiting = new Set();
  const visited = new Set();

  function visit(filename) {
    if (visited.has(filename)) return;
    if (visiting.has(filename)) {
      const trace = [...visiting, filename].map(path => relative(root, path)).join(" -> ");
      assert.fail(`ES module import cycle: ${trace}`);
    }
    visiting.add(filename);
    for (const specifier of staticImports(filename)) {
      if (specifier.startsWith(".")) {
        visit(fileURLToPath(new URL(specifier, pathToFileURL(filename))));
      }
    }
    visiting.delete(filename);
    visited.add(filename);
  }

  for (const filename of entries) visit(filename);
});

function assertDependencies(dir, rules) {
  for (const [name, allowed] of rules) {
    const filename = resolve(dir, name);
    const imports = staticImports(filename);
    const disallowed = imports.filter(specifier => !specifier.startsWith(".")
      || !allowed.some(target => resolve(dirname(filename), specifier) === resolve(dir, target)));
    assert.deepEqual(disallowed, [], `${name} imports outside its boundary`);
  }
}

test("Worker modules keep their dependency direction", () => {
  assertDependencies(resolve(root, "cloudflare-worker/src"), [
    ["static-assets.mjs", []],
    ["listings.mjs", ["contact-unlock.mjs", "http.mjs", "static-assets.mjs", "../../config/market-snapshot.mjs"]],
    ["market-snapshot.mjs", ["static-assets.mjs"]],
    ["market-signal.mjs", ["contact-unlock.mjs", "market-snapshot.mjs", "http.mjs", "plate-input.mjs", "../../config/market-snapshot.mjs", "../../assets/market-request.mjs"]],
    ["contact-unlock.mjs", ["market-snapshot.mjs", "http.mjs", "plate-input.mjs", "../../config/market-snapshot.mjs"]],
    ["auction-search.mjs", []],
    ["auction-data.mjs", ["../../assets/auction-source.mjs", "auction-result-index.mjs", "public-result-contract.mjs", "static-assets.mjs", "../../assets/auction-datasets.mjs"]],
    ["auction-result-index.mjs", ["http.mjs", "public-result-contract.mjs", "static-assets.mjs"]],
    ["public-result-contract.mjs", []],
    ["auction-index.mjs", ["../../assets/auction-source.mjs", "auction-search.mjs", "static-assets.mjs", "compact-search-contract.mjs"]],
    ["compact-search-contract.mjs", []],
    ["auction-api.mjs", ["../../assets/auction-source.mjs", "auction-data.mjs", "auction-index.mjs", "auction-search.mjs", "http.mjs", "public-result-contract.mjs", "static-assets.mjs", "../../assets/auction-datasets.mjs", "../../assets/auction-comparisons.mjs", "../../assets/auction-filters.mjs", "../../assets/search-key.mjs"]],
    ["vision-guard.mjs", ["http.mjs"]],
    ["oauth-api.mjs", ["vision-guard.mjs", "http.mjs", "vision-auth.mjs"]],
    ["vision-api.mjs", ["vision-guard.mjs", "http.mjs", "plate-input.mjs", "vision-auth.mjs", "vision-openai.mjs"]],
    ["api.mjs", ["listings.mjs", "auction-api.mjs", "http.mjs", "market-signal.mjs", "oauth-api.mjs", "vision-api.mjs"]],
    ["mcp.mjs", ["api.mjs", "http.mjs", "../../assets/auction-datasets.mjs", "../../assets/auction-tools.mjs"]],
    ["http.mjs", ["../../lib/bounded-body.mjs"]],
    ["plate-input.mjs", []],
    ["vision-auth.mjs", ["http.mjs"]],
    ["vision-openai.mjs", ["http.mjs"]],
  ]);
});

test("refresh transport and market storage remain independent of observation and lease state", () => {
  assertDependencies(resolve(root, "refresh-worker/src"), [
    ["http.mjs", ["../../lib/bounded-body.mjs"]],
    ["eauction.mjs", ["http.mjs"]],
    ["market-store.mjs", ["http.mjs", "../../config/market-snapshot.mjs"]],
    ["control-store.mjs", ["receipt-store.mjs"]],
    ["receipt-store.mjs", ["digest.mjs"]],
    ["digest.mjs", []],
    ["observation.mjs", ["control-store.mjs", "eauction.mjs", "http.mjs", "probe.mjs"]],
    ["publication.mjs", ["control-store.mjs", "eauction.mjs", "http.mjs", "observation.mjs", "probe.mjs"]],
    ["probe.mjs", ["digest.mjs", "eauction.mjs", "http.mjs"]],
    ["source-error.mjs", ["probe.mjs"]],
  ]);
});

test("shared bounded body reader has no Worker or domain dependencies", () => {
  assertDependencies(resolve(root, "lib"), [["bounded-body.mjs", []]]);
});

test("refresh clients read controller identity independently of the deploy command", () => {
  const scripts = resolve(root, "scripts");
  for (const filename of ["refresh_control.mjs", "eauction_source.mjs"]) {
    const imports = staticImports(resolve(scripts, filename));
    assert.ok(imports.includes("./refresh_controller_config.mjs"));
    assert.ok(!imports.includes("./deploy_refresh_worker.mjs"));
  }
});

test("refresh lease rows and controller object keys have one storage owner", () => {
  const directory = resolve(root, "refresh-worker/src");
  for (const name of readdirSync(directory).filter(name => name.endsWith(".mjs") && !["control-store.mjs", "receipt-store.mjs"].includes(name))) {
    const source = readFileSync(resolve(directory, name), "utf8");
    assert.doesNotMatch(source, /refresh_control|refresh_pending_sources|published\.json|observed\.json|probes\/\$/);
  }
});

test("shared auction rules have no platform imports", () => {
  assertDependencies(resolve(root, "assets"), [
    ["auction-calendar.mjs", ["auction-event-range.mjs"]],
    ["auction-event-range.mjs", []],
    ["auction-comparisons.mjs", ["search-key.mjs", "auction-filters.mjs"]],
    ["auction-filters.mjs", ["search-key.mjs"]],
    ["decision-core.mjs", ["auction-calendar.mjs", "auction-comparisons.mjs", "auction-filters.mjs", "search-key.mjs"]],
    ["buyer.mjs", ["verified-marks.mjs", "search-key.mjs"]],
    ["verified-marks.mjs", []],
    ["market-request.mjs", ["request-deadline.mjs"]],
    ["market-freshness.mjs", []],
    ["decision.js", ["buyer.mjs", "market-request.mjs", "market-freshness.mjs", "auction-source.mjs", "auction-calendar.mjs", "auction-event-feed.mjs", "auction-event-range.mjs", "auction-filters.mjs", "auction-outcomes.js", "auction-result-page.mjs", "decision-shortlist.mjs", "request-deadline.mjs", "search-key.mjs"]],
    ["decision-shortlist.mjs", ["search-key.mjs"]],
    ["auction-result-page.mjs", []],
    ["auction-event-feed.mjs", []],
  ]);
  assert.deepEqual(staticImports(resolve(root, "assets/search-key.mjs")), []);
  assert.deepEqual(staticImports(resolve(root, "assets/auction-tools.mjs")), []);
  assert.deepEqual(staticImports(resolve(root, "assets/auction-datasets.mjs")), []);
});


test("the Worker and generated auction catalog expose the same ordered datasets", () => {
  const catalog = JSON.parse(readFileSync(resolve(root, "api/v1/index.json"), "utf8"));
  assert.deepEqual(Object.keys(catalog.datasets), DATASET_KEYS);
  assert.deepEqual(DATASET_KEYS.filter((key) => validDataset(key)), CHILD_DATASETS);
  assert.ok(DATASET_KEYS.every((key) => validDataset(key, true)));
  assert.equal(validDataset("not_a_dataset", true), false);
});
