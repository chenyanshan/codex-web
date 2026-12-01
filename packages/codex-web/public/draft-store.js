// @ts-check
/** @typedef {{prompt: string, attachments: object[], updatedAt: number}} Draft */
(function installDraftStore() {
  const MAX_DRAFTS = 50;
  const MAX_DRAFT_STORE_UNITS = 1000000;
  const MAX_STORED_DRAFT_UNITS = 200000;
  /** @param {unknown} value @returns {object[]} */
  function normalizeAttachments(value) {
    if (!Array.isArray(value)) return [];
    return value.slice(0, 20).filter((entry) => entry && typeof entry.id === 'string'
      && entry.status === 'ready' && typeof entry.uploaded?.localPath === 'string'
      && entry.uploaded.localPath.length <= 4096).map((entry) => ({
      id: entry.id.slice(0, 512), status: 'ready',
      fileName: String(entry.fileName || entry.uploaded.fileName || 'upload').slice(0, 1024),
      sizeBytes: Math.max(0, Number(entry.sizeBytes) || 0), mimeType: String(entry.mimeType || '').slice(0, 128),
      uploaded: Object.fromEntries(['id', 'localPath', 'fileName', 'mimeType', 'kind', 'url'].filter((key) => typeof entry.uploaded[key] === 'string').map((key) => [key, entry.uploaded[key].slice(0, 4096)])),
    }));
  }
  /** @param {Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>} storage */
  function createStore(storage) {
    /** @type {Map<string, {owner: string, draft: Draft|null, units: number}>} */
    const recovery = new Map();
    let recoveryUnits = 0;
    /** @param {string} owner */
    const key = (owner) => `codexWebPromptDrafts:${owner}`;
    /** @param {string} owner @param {string} id */
    const recoveryKey = (owner, id) => JSON.stringify([owner, id]);
    /** @param {string} key */
    function forgetRecovery(key) {
      recoveryUnits -= recovery.get(key)?.units || 0;
      recovery.delete(key);
    }
    /** @param {string} owner @param {string} id @param {Draft | null} draft */
    function remember(owner, id, draft) {
      if (!owner || !id || (draft?.prompt.length || 0) > MAX_DRAFT_STORE_UNITS) return false;
      const key = recoveryKey(owner, id);
      const normalized = draft ? { ...draft, attachments: normalizeAttachments(draft.attachments) } : null;
      const units = key.length + JSON.stringify(normalized).length;
      const previous = recovery.get(key);
      // Do not evict another owner's unsaved draft to make this write fit.
      if ((!previous && recovery.size >= MAX_DRAFTS) || recoveryUnits - (previous?.units || 0) + units > MAX_DRAFT_STORE_UNITS) return false;
      recoveryUnits += units - (previous?.units || 0);
      recovery.set(key, { owner, draft: normalized, units });
      return true;
    }
    /** @param {string} owner @param {string} id */
    function recovered(owner, id) { return recovery.get(recoveryKey(owner, id))?.draft; }
    /** @param {string} owner @returns {Record<string, Draft>} */
    function read(owner) {
      if (!owner) return {};
      try {
        const data = JSON.parse(storage.getItem(key(owner)) || '{}');
        if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
        return Object.fromEntries(Object.entries(data).filter(([id, value]) => {
          const draft = /** @type {Draft | null} */ (value);
          return id.length < 1024 && draft && typeof draft.prompt === 'string'
            && draft.prompt.length <= MAX_STORED_DRAFT_UNITS && Date.now() - draft.updatedAt < 30 * 86400000;
        }).sort((a, b) => /** @type {Draft} */(b[1]).updatedAt - /** @type {Draft} */(a[1]).updatedAt).slice(0, MAX_DRAFTS).map(([id, value]) => [id, { .../** @type {Draft} */(value), attachments: normalizeAttachments(/** @type {Draft} */(value).attachments) }]));
      } catch { return {}; }
    }
    /** @param {string} owner @param {string} id @param {Draft | null} draft */
    function write(owner, id, draft) {
      if (!owner || !id || (draft?.prompt.length || 0) > MAX_STORED_DRAFT_UNITS) return false;
      const drafts = read(owner);
      if (draft && (draft.prompt || draft.attachments.length)) drafts[id] = { ...draft, attachments: normalizeAttachments(draft.attachments) };
      else delete drafts[id];
      const bounded = Object.fromEntries(Object.entries(drafts).sort((a,b) => b[1].updatedAt - a[1].updatedAt).slice(0, MAX_DRAFTS));
      let serialized = JSON.stringify(bounded);
      for (const oldest of Object.keys(bounded).reverse()) {
        if (serialized.length <= MAX_DRAFT_STORE_UNITS) break;
        if (oldest === id) continue;
        delete bounded[oldest];
        serialized = JSON.stringify(bounded);
      }
      if (serialized.length > MAX_DRAFT_STORE_UNITS) return false;
      try { storage.setItem(key(owner), serialized); forgetRecovery(recoveryKey(owner, id)); return true; }
      catch { return false; }
    }
    /** @param {string} owner */
    function clear(owner) {
      for (const [key, entry] of recovery) if (entry.owner === owner) forgetRecovery(key);
      try { if (owner) storage.removeItem(key(owner)); } catch { /* Authentication teardown must still proceed. */ }
    }
    return { read, write, clear, remember, recovered };
  }
  Object.assign(globalThis, { CodexWebDrafts: { createStore } });
}());
