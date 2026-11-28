import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export async function writePrivateFile(path, content) {
  const parent = dirname(path);
  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(join(parent, ".private-write-"));
  const pending = join(staging, "contents");
  try {
    await writeFile(pending, content, { flag: "wx", mode: 0o600 });
    await rename(pending, path);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
