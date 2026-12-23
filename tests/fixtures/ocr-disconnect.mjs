export function installOcrDisconnectProbe(worker) {
  const calls = {
    openai: { started: 0, aborted: 0 },
    workers_ai: { started: 0, aborted: 0 },
  };

  function waitForDisconnect(provider, signal) {
    calls[provider].started++;
    return new Promise((_, reject) => {
      const cancelled = () => {
        calls[provider].aborted++;
        reject(new Error("fixture inference cancelled"));
      };
      if (signal.aborted) cancelled();
      else signal.addEventListener("abort", cancelled, { once: true });
    });
  }

  const originalFetch = worker.fetch;
  worker.fetch = (request, env) => {
    const url = new URL(request.url);
    if (url.pathname === "/fixture/ocr-disconnect") return Response.json(calls);
    return originalFetch(request, {
      ...env,
      VISION_GUARD: {idFromName:n=>n, get:()=>({fetch:async()=>Response.json({ok:true,id:crypto.randomUUID()})})},
      VISION_PROVIDER: url.searchParams.get("fixture-provider") || "openai",
      AI: { run(_model, _input, { signal }) { return waitForDisconnect("workers_ai", signal); } },
    });
  };
  globalThis.fetch = (url, { signal }) => {
    if (url !== "https://api.openai.com/v1/responses") throw new Error("unexpected outbound fixture request");
    return waitForDisconnect("openai", signal);
  };
}
