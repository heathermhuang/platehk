import { workerdModules } from "./worker-modules.mjs";

const entry = new URL("../../cloudflare-worker/src/index.mjs", import.meta.url);
export const plateWorkerModules = await workerdModules(entry);
