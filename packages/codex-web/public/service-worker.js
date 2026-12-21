const BUILD_ID = '__CODEX_WEB_BUILD_ID__';
const STATIC_CACHE_PREFIX = 'codex-web-static-';
const STATIC_CACHE = 'codex-web-static-__CODEX_WEB_BUILD_ID__';
const APP_SHELL_URL = '/';
// Keep this list in index.html order. The build replaces it with the emitted bundle.
const STARTUP_SCRIPT_PATHS = [
  '/pwa-pull-refresh.js',
  '/ui-copy.js',
  '/ui-kit.js',
  '/attachment-upload.js',
  '/attachment-utils.js',
  '/markdown-renderer.js',
  '/ui-localization.js',
  '/request-context.js',
  '/session-reading.js',
  '/session-history-window.js',
  '/timeline-reconciliation.js',
  '/timeline-model.js',
  '/lazy-feature.js',
  '/session-loader.js',
  '/network-recovery.js',
  '/submission-identity.js',
  '/submission-delivery.js',
  '/session-attention.js',
  '/draft-store.js',
  '/session-pagination.js',
  '/approval-ui.js',
  '/settings-ui.js',
];
const VERSIONED_STATIC_ASSET_PATHS = new Set([
  '/boot-recovery.js',
  '/theme-init.js',
  '/boot-dependencies.js',
  '/styles.css',
  '/approval-ui.css',
  '/settings-ui.css',
  '/admin-ui.css',
  '/approval-ui.js',
  '/settings-ui.js',
  '/app-settings-view.js',
  '/pwa-pull-refresh.js',
  '/ui-copy.js',
  '/ui-kit.js',
  '/attachment-utils.js',
  '/attachment-upload.js',
  '/markdown-renderer.js',
  '/admin-ui.js',
  '/work-details-view.js',
  '/work-details-view.css',
  '/message-preview.js',
  '/reply-actions.js',
  '/reply-actions.css',
  '/reply-image.js',
  '/message-preview.css',
  '/runtime-settings.js',
  '/user-input-view.js',
  '/user-input-view.css',
  '/ui-localization.js',
  '/session-file-viewer.js',
  '/session-file-viewer.css',
  '/webhook-settings.js',
  '/request-context.js',
  '/admin-editor.js',
  '/admin-data.js',
  '/draft-store.js',
  '/session-rename.js',
  '/session-attention.js',
  '/network-recovery.js',
  '/submission-delivery.js',
  '/submission-identity.js',
  '/session-loader.js',
  '/session-reading.js',
  '/session-history-window.js',
  '/timeline-reconciliation.js',
  '/timeline-model.js',
  '/lazy-feature.js',
  '/session-pagination.js',
  '/app.js',
  '/manifest.webmanifest',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
]);
const versionedUrl = (pathname) => `${pathname}?v=${encodeURIComponent(BUILD_ID)}`;
const CRITICAL_STATIC_ASSETS = [
  APP_SHELL_URL,
  ...[
    '/boot-recovery.js',
    '/theme-init.js',
    '/styles.css',
    '/approval-ui.css',
    '/settings-ui.css',
    '/app-settings-view.js',
    '/admin-ui.css',
    '/session-file-viewer.js',
    '/session-file-viewer.css',
    '/webhook-settings.js',
  '/session-rename.js',
    ...STARTUP_SCRIPT_PATHS,
    '/app.js',
  ].map(versionedUrl),
];
// Historical shells did not depend on the new typed state modules. Preserve
// their own dependency contract while an updated build is only partly cached.
const LEGACY_CRITICAL_STATIC_ASSETS = [
  APP_SHELL_URL, '/theme-init.js', '/styles.css', '/pwa-pull-refresh.js',
  '/ui-copy.js', '/ui-kit.js', '/attachment-utils.js', '/markdown-renderer.js',
  '/admin-ui.js', '/session-pagination.js', '/app.js',
];
async function criticalAssetsForBuild(cacheName, buildId) {
  if (buildId === BUILD_ID) return CRITICAL_STATIC_ASSETS;
  const shell = await caches.match(APP_SHELL_URL, { cacheName });
  if (shell) {
    const html = await shell.clone().text();
    const dependencies = [...html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="([^"]+)"[^>]*>/giu)]
      .map((match) => match[1])
      .filter((url) => /^\/[^/].*\.(?:js|css)(?:\?|$)/u.test(url));
    if (dependencies.length) return [APP_SHELL_URL, ...dependencies];
  }
  return LEGACY_CRITICAL_STATIC_ASSETS.map((pathname) => pathname === APP_SHELL_URL
    ? pathname : `${pathname}?v=${encodeURIComponent(buildId)}`);
}

const buildIdFromCacheName = (cacheName) => cacheName.startsWith(STATIC_CACHE_PREFIX)
  ? cacheName.slice(STATIC_CACHE_PREFIX.length)
  : '';

async function isBuildCacheComplete(cacheName, buildId) {
  if (!cacheName || !buildId) {
    return false;
  }
  const versionedMatches = await Promise.all(
    (await criticalAssetsForBuild(cacheName, buildId)).map((asset) => caches.match(asset, { cacheName })),
  );
  if (versionedMatches.every(Boolean)) {
    return true;
  }
  if (buildId === BUILD_ID) return false;
  const legacyMatches = await Promise.all(
    LEGACY_CRITICAL_STATIC_ASSETS.map((asset) => caches.match(asset, { cacheName })),
  );
  return legacyMatches.every(Boolean);
}

async function fillMissingCurrentCriticalAssets() {
  const cache = await caches.open(STATIC_CACHE);
  const matches = await Promise.all(CRITICAL_STATIC_ASSETS.map(asset => cache.match(asset)));
  const missing = CRITICAL_STATIC_ASSETS.filter((_asset, index) => !matches[index]);
  if (missing.length) {
    await Promise.allSettled(missing.map((asset) => cacheCurrentAsset(cache, asset)));
  }
}

async function pruneOldStaticCachesIfCurrentComplete() {
  if (!await isBuildCacheComplete(STATIC_CACHE, BUILD_ID)) {
    return;
  }
  const keys = await caches.keys();
  await Promise.all(
    keys
      .filter((key) => key.startsWith(STATIC_CACHE_PREFIX) && key !== STATIC_CACHE)
      .map((key) => caches.delete(key)),
  );
}

async function matchBestAppShell() {
  if (await isBuildCacheComplete(STATIC_CACHE, BUILD_ID)) {
    const current = await caches.match(APP_SHELL_URL, { cacheName: STATIC_CACHE });
    if (current) {
      return current;
    }
  }
  const keys = (await caches.keys())
    .filter((key) => key.startsWith(STATIC_CACHE_PREFIX) && key !== STATIC_CACHE)
    .reverse();
  for (const key of keys) {
    const buildId = buildIdFromCacheName(key);
    if (!await isBuildCacheComplete(key, buildId)) {
      continue;
    }
    const cached = await caches.match(APP_SHELL_URL, { cacheName: key });
    if (cached) {
      return cached;
    }
  }
  return caches.match(APP_SHELL_URL, { cacheName: STATIC_CACHE });
}

async function shellMatchesBuild(response) {
  try {
    const html = await response.clone().text();
    const assets = [...html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="([^"<>]+)"[^>]*>/giu)]
      .map(([, src]) => new URL(src, self.location.origin))
      .filter(url => /\.(?:js|css)$/iu.test(url.pathname));
    return assets.some(url => /\.js$/iu.test(url.pathname)) && assets.every(url =>
      url.origin === self.location.origin && url.searchParams.get('v') === BUILD_ID);
  } catch { return false; }
}

async function cacheCurrentAsset(cache, asset) {
  if (asset !== APP_SHELL_URL) return cache.add(asset);
  const response = await fetch(asset, { cache: 'no-cache' });
  if (response.ok && await shellMatchesBuild(response)) await cache.put(APP_SHELL_URL, response);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => Promise.allSettled(
      CRITICAL_STATIC_ASSETS.map((asset) => cacheCurrentAsset(cache, asset)),
    )),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    fillMissingCurrentCriticalAssets()
      .then(() => pruneOldStaticCachesIfCurrentComplete()),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }
  const isAppShellNavigation = request.mode === 'navigate'
    && (url.pathname === '/' || url.pathname === '/index.html' || /^\/share\/[^/]+$/u.test(url.pathname));
  if (isAppShellNavigation) {
    const networkResponse = fetch(request).then(async (response) => {
      if (response.ok && await shellMatchesBuild(response)) {
        const cache = await caches.open(STATIC_CACHE);
        await cache.put(APP_SHELL_URL, response.clone());
        await fillMissingCurrentCriticalAssets();
        await pruneOldStaticCachesIfCurrentComplete();
      }
      return response;
    });
    event.waitUntil(networkResponse.then(() => undefined).catch(() => undefined));
    event.respondWith(
      matchBestAppShell()
        .then((cached) => cached || networkResponse)
        .catch(() => networkResponse.catch(() => Response.error())),
    );
    return;
  }
  const assetBuildId = url.searchParams.get('v');
  const isVersionedAsset = Boolean(assetBuildId)
    && [...url.searchParams.keys()].length === 1
    && VERSIONED_STATIC_ASSET_PATHS.has(url.pathname);
  const isLegacyCachedAsset = !url.search && VERSIONED_STATIC_ASSET_PATHS.has(url.pathname);
  if (!isVersionedAsset && !isLegacyCachedAsset) {
    return;
  }
  event.respondWith(
    caches.match(request).then(async (cached) => {
      if (cached) {
        return cached;
      }
      try {
        const response = await fetch(request);
        if (response.ok && isVersionedAsset && assetBuildId === BUILD_ID) {
          const cache = await caches.open(STATIC_CACHE);
          await cache.put(request, response.clone());
        }
        return response;
      } catch (_error) {
        return Response.error();
      }
    }),
  );
});
