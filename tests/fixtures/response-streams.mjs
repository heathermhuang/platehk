export function installResponseStreamProbes(worker) {
  const gate = Promise.withResolvers();
  const abort = Promise.withResolvers();
  const fail = Promise.withResolvers();
  const head = { pulls: 0, cancelled: false };
  const burst = { bytes: 0 };
  const chunk = new Uint8Array(64 * 1024);
  const burstSize = 32 * 1024 * 1024;
  const headers = { "content-type": "text/plain", "x-fixture": "streamed" };
  const encoder = new TextEncoder();
  const originalFetch = worker.fetch;

  worker.fetch = async (request, env) => {
    const path = new URL(request.url).pathname;
    if (path === "/fixture/release") {
      gate.resolve();
      return new Response(null, { status: 204 });
    }
    if (path === "/fixture/head-state") return Response.json(head);
    if (path === "/fixture/burst-state") return Response.json({ ...burst, size: burstSize });
    if (path === "/fixture/burst-cancelled") {
      await abort.promise;
      return Response.json(burst);
    }
    if (path === "/fixture/fail") {
      fail.resolve();
      return new Response(null, { status: 204 });
    }
    if (path === "/fixture/burst") {
      const body = new ReadableStream({
        pull(controller) {
          burst.bytes += chunk.length;
          controller.enqueue(chunk);
          if (burst.bytes === burstSize) controller.close();
        },
        cancel() { abort.resolve(); },
      }, { highWaterMark: 0 });
      return new Response(body, { headers: { ...headers, "content-length": String(burstSize) } });
    }
    if (path === "/fixture/gated" || path === "/fixture/broken") {
      let first = true;
      const isHead = request.method === "HEAD";
      const body = new ReadableStream({
        async pull(controller) {
          if (isHead) head.pulls++;
          if (first) {
            first = false;
            controller.enqueue(encoder.encode("first "));
            return;
          }
          if (path === "/fixture/broken") {
            await fail.promise;
            controller.error(new Error("fixture response source failed"));
            return;
          }
          await gate.promise;
          controller.enqueue(encoder.encode("last"));
          controller.close();
        },
        cancel() { if (isHead) head.cancelled = true; },
      }, { highWaterMark: 0 });
      return new Response(body, { status: 200, statusText: "Fixture stream", headers: { ...headers, "content-length": "10" } });
    }
    return originalFetch(request, env);
  };
}
