/** A connection-owned cache. Invalidation is synchronous, including during an outstanding check. */
export function createStreamAuthorization(check: () => Promise<boolean>, deadline?: number, now = Date.now, revision?: () => string | undefined) {
  let generation = 0, validUntil = 0;
  let pending: { generation: number; promise: Promise<boolean> } | undefined;
  let observedRevision: string | undefined;
  function refreshRevision() {
    if (!revision) return;
    const current = revision();
    // Custom stores without a synchronous revision retain per-frame checking.
    if (current === undefined) validUntil = 0;
    if (current !== observedRevision) { observedRevision = current; generation++; validUntil = 0; }
  }
  const expired = () => deadline !== undefined && now() >= deadline;
  async function authorized(): Promise<boolean> {
    refreshRevision();
    if (expired()) return false;
    if (now() < validUntil) return true;
    const started = generation;
    if (!pending || pending.generation !== started) pending = { generation: started, promise: Promise.resolve().then(check).catch(() => false) };
    const valid = await pending.promise;
    refreshRevision();
    if (started !== generation) return authorized();
    pending = undefined;
    if (valid) validUntil = now() + 500;
    return valid && !expired();
  }
  return { authorized, expired, get generation() { refreshRevision(); return generation; }, invalidate() { generation++; validUntil = 0; } };
}
