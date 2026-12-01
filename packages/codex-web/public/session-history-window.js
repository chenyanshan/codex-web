// @ts-check
/** @typedef {{id?: string, clientMessageId?: string, text?: string, timeline?: {id?: string, aliases?: readonly string[]}}} HistoryItem */
/** @typedef {'before' | 'after'} HistoryDirection */
/** @typedef {string | number | null} HistoryCursor */
/** @template {HistoryItem} Item @typedef {{items: readonly Item[], nextBefore?: HistoryCursor, nextAfter?: HistoryCursor, generation?: string | null, resetRequired?: boolean, anchorFound?: boolean}} HistoryPage */
/** @template {HistoryItem} Item @typedef {{items: readonly Item[], nextBefore: string | null, nextAfter: string | null, generation: string | null, textBytes: number}} RetainedPage */

(function installSessionHistoryWindow() {
  /** @param {HistoryCursor | undefined} cursor */
  const cursorValue = cursor => cursor == null ? null : String(cursor);

  /** @param {string | null} cursor @param {string | null} generation */
  function canRefetch(cursor, generation) {
    // `tl1.` is the generation-bound cursor format recognized by the endpoint.
    // Keep its payload opaque. Legacy index cursors cannot authorize eviction.
    return Boolean(generation && cursor?.startsWith('tl1.'));
  }

  /** @param {HistoryItem} item @param {string} anchor */
  function matchesAnchor(item, anchor) {
    return item.id === anchor || item.clientMessageId === anchor || item.timeline?.id === anchor
      || item.timeline?.aliases?.includes(anchor);
  }

  /**
   * Owns one contiguous set of verified history pages. The caller guards read
   * ownership, supplies read-only item records, and retains live/optimistic
   * records independently of this window.
   * @template {HistoryItem} Item
   * @param {{maxPages?: number, maxTextBytes?: number}} [options]
   */
  function createWindow({ maxPages = 6, maxTextBytes = 8 * 1024 * 1024 } = {}) {
    /** @type {RetainedPage<Item>[]} */
    let pages = [];

    /** @param {HistoryPage<Item>} page @returns {RetainedPage<Item>} */
    function retain(page) {
      return {
        items: Object.freeze(page.items.slice()),
        nextBefore: cursorValue(page.nextBefore),
        nextAfter: cursorValue(page.nextAfter),
        generation: page.generation ?? null,
        // Estimate the UTF-16 text without encoding or copying any strings.
        textBytes: page.items.reduce((total, item) => total + (item.text?.length ?? 0) * 2, 0),
      };
    }

    /** @param {number} textBytes */
    function publish(textBytes) {
      return Object.freeze({
        items: pages.length === 1 ? pages[0].items : Object.freeze(pages.flatMap(page => page.items)),
        nextBefore: pages[0]?.nextBefore ?? null,
        nextAfter: pages.at(-1)?.nextAfter ?? null,
        generation: pages[0]?.generation ?? null,
        pageCount: pages.length,
        textBytes,
        overBudget: pages.length > maxPages || textBytes > maxTextBytes,
      });
    }

    let current = publish(0);

    function reset() {
      pages = [];
      current = publish(0);
    }

    /** @param {HistoryPage<Item>} page */
    function replace(page) {
      if (page.resetRequired || page.anchorFound === false) return false;
      const next = retain(page);
      pages = [next];
      current = publish(next.textBytes);
      return true;
    }

    /**
     * Extend the edge used by the request. Independent latest/anchor reads
     * replace the window even if their items happen to overlap it.
     * @param {HistoryPage<Item>} page
     * @param {{direction: HistoryDirection, cursor: HistoryCursor, anchors?: readonly string[]}} request
     */
    function extend(page, { direction, cursor, anchors = [] }) {
      const before = direction === 'before';
      const expected = before ? current.nextBefore : current.nextAfter;
      if ((!before && direction !== 'after') || expected === null || cursorValue(cursor) !== expected || page.resetRequired
        || (page.generation ?? null) !== current.generation
        || cursorValue(before ? page.nextBefore : page.nextAfter) === expected) return false;

      /** @type {RetainedPage<Item> | undefined} */
      let readingPage;
      for (const anchor of anchors) {
        readingPage = pages.find(candidate => candidate.items.some(item => matchesAnchor(item, anchor)));
        if (readingPage) break;
      }

      const next = retain(page);
      const adjacent = before ? [next, ...pages] : [...pages, next];
      let textBytes = current.textBytes + next.textBytes;
      while (adjacent.length > 1 && (adjacent.length > maxPages || textBytes > maxTextBytes)) {
        const edge = before ? adjacent.at(-1) : adjacent[0];
        const neighbor = before ? adjacent.at(-2) : adjacent[1];
        if (!edge || !neighbor || !canRefetch(before ? neighbor.nextAfter : neighbor.nextBefore, neighbor.generation)) break;
        if (edge === readingPage) {
          // Keep a necessary adjacent reading page. If the reader moved far
          // from the requested edge, leave their existing window in place.
          if (adjacent.length > 2) return false;
          break;
        }
        if (before) adjacent.pop();
        else adjacent.shift();
        textBytes -= edge.textBytes;
      }
      pages = adjacent;
      current = publish(textBytes);
      return true;
    }

    return { reset, replace, extend, snapshot: () => current };
  }

  Object.assign(globalThis, { CodexWebSessionHistoryWindow: { createWindow } });
}());
