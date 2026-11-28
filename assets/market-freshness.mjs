export function freshMarketSignalDeadline(signal, now = Date.now()) {
  if (signal?.availability_detected !== true || typeof signal.fresh_until !== "string") return null;
  const deadline = Date.parse(signal.fresh_until);
  return Number.isFinite(deadline) && deadline > now ? deadline : null;
}

export function watchMarketExpiry(deadline, onExpiry) {
  let timer;
  function schedule() {
    const delay = Math.min(Math.max(0, deadline - Date.now()), 2_147_483_647);
    timer = setTimeout(() => {
      if (Date.now() >= deadline) onExpiry();
      else schedule();
    }, delay);
  }
  schedule();
  return () => clearTimeout(timer);
}
