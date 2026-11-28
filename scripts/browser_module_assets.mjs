import { readFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { SourceTextModule } from "node:vm";

export function staticImports(filename) {
  const module = new SourceTextModule(readFileSync(filename, "utf8"), { identifier: filename });
  return module.moduleRequests?.map(request => request.specifier) ?? module.dependencySpecifiers;
}

function moduleAssets(root, entrypoints) {
  const origin = "https://publish.invalid";
  const seen = new Set();
  const assets = resolve(root, "assets");
  function visit(url, importer) {
    const key = `.${url.pathname}${url.search}`;
    const edge = importer ? `${importer} imports ${url.href}` : url.href;
    if (url.origin !== origin) throw new Error(`Offline module must be same-origin: ${edge}`);
    if (!url.pathname.startsWith("/assets/") || !/\.(?:mjs|js)$/.test(url.pathname)) {
      throw new Error(`Offline module must be JavaScript under /assets/: ${edge}`);
    }
    if (seen.has(key)) return;
    const filename = resolve(root, "." + decodeURIComponent(url.pathname));
    const relativePath = relative(assets, filename);
    if (relativePath === ".." || relativePath.startsWith(`..${sep}`)) {
      throw new Error(`Module outside the asset tree: ${edge}`);
    }
    seen.add(key);
    let imports;
    try {
      imports = staticImports(filename);
    } catch (error) {
      const message = error.code === "ENOENT" ? "missing file" : error.message;
      throw new Error(`Cannot resolve offline module (${message}): ${edge}`);
    }
    for (const specifier of imports) {
      if (!/^(?:\.\.?\/|\/|[a-z][a-z0-9+.-]*:)/i.test(specifier)) {
        throw new Error(`Bare offline module specifier in ${key}: ${specifier}`);
      }
      visit(new URL(specifier, url), key);
    }
  }
  for (const entry of entrypoints) visit(new URL(entry, origin));
  return [...seen].sort();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    console.log(JSON.stringify(moduleAssets(process.argv[2], JSON.parse(readFileSync(0, "utf8")))));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
