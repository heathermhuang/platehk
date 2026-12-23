import { execFileSync } from "node:child_process";
import { isBuiltin } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as vm from "node:vm";

async function collectModulePaths(entry) {
  const { staticImports } = await import("../../scripts/browser_module_assets.mjs");
  const modules = new Set();

  function visit(filename) {
    if (modules.has(filename)) return;
    modules.add(filename);
    for (const specifier of staticImports(filename)) {
      if (isBuiltin(specifier) || specifier === "cloudflare:workers") continue;
      if (!specifier.startsWith("./") && !specifier.startsWith("../")) {
        throw new Error(`Cannot load non-relative Worker module ${specifier} from ${filename}`);
      }
      const target = new URL(specifier, pathToFileURL(filename));
      if (target.search || target.hash) {
        throw new Error(`Cannot load a Worker module URL with a query or fragment: ${target.href}`);
      }
      visit(fileURLToPath(target));
    }
  }

  visit(entry);
  return [...modules];
}

export async function workerdModules(entry) {
  const filename = fileURLToPath(entry);
  // The full suite enables VM modules. Standalone tests can use the same parser.
  const paths = typeof vm.SourceTextModule === "function"
    ? await collectModulePaths(filename)
    : JSON.parse(execFileSync(process.execPath, [
      "--experimental-vm-modules", fileURLToPath(import.meta.url), filename,
    ], { encoding: "utf8" }));
  return paths.map(path => ({ type: "ESModule", path }));
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  console.log(JSON.stringify(await collectModulePaths(process.argv[2])));
}
