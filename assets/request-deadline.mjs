export async function withRequestDeadline(signal, timeoutMs, read) {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const controller = new AbortController();
  let abort;
  let timer;
  const stopped = new Promise((_, reject) => {
    abort = () => {
      reject(new DOMException("Aborted", "AbortError"));
      controller.abort();
    };
    signal?.addEventListener("abort", abort, { once: true });
    timer = setTimeout(() => {
      reject(new Error("Request timed out"));
      controller.abort();
    }, timeoutMs);
  });
  try {
    return await Promise.race([read(controller.signal), stopped]);
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
