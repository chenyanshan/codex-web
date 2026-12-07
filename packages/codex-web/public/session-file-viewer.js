// Optional-view copy follows the view instead of the startup bundle.
Object.assign((globalThis.CodexWebOptionalCopy ||= {})['zh-CN'] ||= {}, {
  "This file is too large to preview.": "文件过大，请下载后查看。",
  "Preview truncated. Download the complete file.": "预览已截断，请下载完整文件。",
  "File not loaded.": "文件尚未加载。",
  "Copy text": "复制文本", "Copy path": "复制路径",
  "File preview": "文件预览",
  "Loading file...": "正在加载文件...",
  "File unavailable. Check the path and session access.": "无法访问文件，请检查路径和会话权限。",
  "File access denied.": "无法访问此文件。",
  "This file cannot be previewed.": "此文件无法预览。",
  "This file is too large to open.": "文件过大，无法打开。",
  "File preview is busy. Try again.": "文件预览繁忙，请重试。"
});
(function install(globalScope) {
  const SESSION_FILE_HTML_CSP = "default-src 'none'; base-uri 'none'; form-action 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:";
  const TEXT_PREVIEW_BYTES = 256 * 1024;
  const BUFFERED_FILE_BYTES = 8 * 1024 * 1024;
  const EMBEDDED_IMAGE_BYTES = 2 * 1024 * 1024;
  const EMBEDDED_DOCUMENT_BYTES = 16 * 1024 * 1024;
  const IMAGE_PIXELS = 16 * 1024 * 1024;
  const EMBEDDED_DOCUMENT_PIXELS = 32 * 1024 * 1024;
  const DOWNLOAD_FEEDBACK = {
    preparing: { en: 'Preparing download…', 'zh-CN': '正在准备下载…' },
    submitted: { en: 'Download sent to the browser.', 'zh-CN': '下载已交给浏览器。' },
    error: { en: 'Download failed. Try again.', 'zh-CN': '下载失败，请重试。' },
  };

  function cancelBody(body) {
    void body?.cancel().catch(() => {});
  }

  async function readBoundedFile(response, limit, signal, type = response.headers.get('Content-Type') || '') {
    const reader = response.body?.getReader();
    if (!reader) return new Blob([], { type });
    let closed = false;
    let buffer = new Uint8Array(0);
    let length = 0;
    let chunks = 0;
    const cancel = () => {
      if (closed) return;
      closed = true;
      cancelBody(reader);
    };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      signal.throwIfAborted();
      if (Number(response.headers.get('Content-Length')) > limit) return null;
      for (;;) {
        const { done, value } = await reader.read();
        signal.throwIfAborted();
        if (done) {
          closed = true;
          return new Blob([buffer.subarray(0, length)], { type });
        }
        const next = length + value.byteLength;
        if (next > limit) return null;
        // Grow bytes, not a list of chunks. A fragmented response cannot
        // retain one object per chunk or an oversized backing buffer.
        if (next > buffer.length) {
          const resized = new Uint8Array(Math.min(limit, Math.max(next, 4096, buffer.length * 2)));
          resized.set(buffer);
          buffer = resized;
        }
        buffer.set(value, length);
        length = next;
        if (++chunks % 32 === 0) {
          await new Promise(resolve => setTimeout(resolve, 0));
          signal.throwIfAborted();
        }
      }
    } finally {
      signal.removeEventListener('abort', cancel);
      cancel();
      // Cancellation closes pending reads without waiting for source cleanup.
      reader.releaseLock();
    }
  }

  function pixelCount(width, height) {
    if (width <= 0 || height <= 0) return 0;
    return width > 16384 || height > 16384 ? Infinity : width * height;
  }

  function jpegPixels(data) {
    if (data.getUint16(0) !== 0xffd8) return 0;
    let offset = 2;
    while (offset + 3 < data.byteLength && data.getUint8(offset++) === 0xff) {
      while (offset < data.byteLength && data.getUint8(offset) === 0xff) offset++;
      if (offset + 3 > data.byteLength) return 0;
      const marker = data.getUint8(offset++);
      const size = data.getUint16(offset);
      if (size < 2 || offset + size > data.byteLength || marker === 0xda) return 0;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return size >= 8 ? pixelCount(data.getUint16(offset + 5), data.getUint16(offset + 3)) : 0;
      }
      offset += size;
    }
    return 0;
  }

  function webpPixels(data) {
    if (data.byteLength < 30 || data.getUint32(0) !== 0x52494646 || data.getUint32(8) !== 0x57454250) return 0;
    switch (data.getUint32(12)) {
      case 0x56503858: // VP8X
        return pixelCount(1 + (data.getUint32(23, true) >>> 8), 1 + (data.getUint32(26, true) >>> 8));
      case 0x5650384c: { // VP8L
        if (data.getUint8(20) !== 0x2f) return 0;
        const packed = data.getUint32(21, true);
        return pixelCount((packed & 0x3fff) + 1, ((packed >>> 14) & 0x3fff) + 1);
      }
      case 0x56503820: // VP8
        if (data.getUint8(23) !== 0x9d || data.getUint16(24) !== 0x012a) return 0;
        return pixelCount(data.getUint16(26, true) & 0x3fff, data.getUint16(28, true) & 0x3fff);
      default: return 0;
    }
  }

  function avifPixels(data) {
    // Read the spatial extents in the AVIF item properties. Use the largest
    // extent when the container also describes tiles or auxiliary images.
    let pixels = 0;
    function visit(offset, end, depth) {
      while (offset + 8 <= end) {
        const size = data.getUint32(offset);
        const type = data.getUint32(offset + 4);
        if (size < 8 || offset + size > end) break;
        const start = offset + 8;
        if (depth === 0 && type === 0x6d657461) visit(start + 4, offset + size, 1); // meta
        if (depth === 1 && type === 0x69707270) visit(start, offset + size, 2); // iprp
        if (depth === 2 && type === 0x6970636f) visit(start, offset + size, 3); // ipco
        if (depth === 3 && type === 0x69737065 && size >= 20) { // ispe
          pixels = Math.max(pixels, pixelCount(data.getUint32(start + 4), data.getUint32(start + 8)));
        }
        offset += size;
      }
    }
    if (data.getUint32(4) === 0x66747970) visit(0, data.byteLength, 0); // ftyp
    return pixels;
  }

  async function tiffPixels(blob, data, signal) {
    const endian = data.getUint16(0);
    const little = endian === 0x4949;
    if ((!little && endian !== 0x4d4d) || data.getUint16(2, little) !== 42) return 0;
    const offset = data.getUint32(4, little);
    if (offset < 8 || offset + 2 > blob.size) return 0;
    const directory = new DataView(await blob.slice(offset, offset + 2 + 512 * 12).arrayBuffer());
    signal?.throwIfAborted();
    const count = directory.getUint16(0, little);
    if (count > 512 || 2 + count * 12 > directory.byteLength) return 0;
    let width = 0, height = 0;
    for (let index = 2; index < 2 + count * 12; index += 12) {
      const tag = directory.getUint16(index, little);
      if (tag !== 256 && tag !== 257 || directory.getUint32(index + 4, little) !== 1) continue;
      const type = directory.getUint16(index + 2, little);
      const value = type === 3 ? directory.getUint16(index + 8, little) : type === 4 ? directory.getUint32(index + 8, little) : 0;
      if (tag === 256) width = Math.max(width, value);
      else height = Math.max(height, value);
    }
    return pixelCount(width, height);
  }

  async function rasterPixels(blob, signal) {
    // Inspect dimensions before mounting the preview's browser image decoder.
    const data = new DataView(await blob.slice(0, 256 * 1024).arrayBuffer());
    signal?.throwIfAborted();
    if (data.byteLength < 10) return 0;
    switch (blob.type) {
      case 'image/png':
        return data.byteLength >= 33 && data.getUint32(0) === 0x89504e47 && data.getUint32(4) === 0x0d0a1a0a
          && data.getUint32(8) === 13 && data.getUint32(12) === 0x49484452 ? pixelCount(data.getUint32(16), data.getUint32(20)) : 0;
      case 'image/jpeg': return jpegPixels(data);
      case 'image/gif':
        return data.getUint32(0) === 0x47494638 && [0x3761, 0x3961].includes(data.getUint16(4))
          ? pixelCount(data.getUint16(6, true), data.getUint16(8, true)) : 0;
      case 'image/webp': return webpPixels(data);
      case 'image/bmp': {
        if (data.byteLength < 26 || data.getUint16(0) !== 0x424d) return 0;
        const size = data.getUint32(14, true);
        if (size === 12) return pixelCount(data.getUint16(18, true), data.getUint16(20, true));
        return size >= 40 && blob.size >= 14 + size
          ? pixelCount(data.getInt32(18, true), Math.abs(data.getInt32(22, true))) : 0;
      }
      case 'image/avif': return avifPixels(data);
      case 'image/tiff': return tiffPixels(blob, data, signal);
      default: return 0;
    }
  }

  function readFileDataUrl(blob, signal) {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const reader = new FileReader();
      const cleanup = () => {
        signal.removeEventListener('abort', abort);
        reader.onload = reader.onerror = null;
      };
      const abort = () => {
        cleanup();
        reader.abort();
        reject(signal.reason);
      };
      signal.addEventListener('abort', abort, { once: true });
      reader.onload = () => { cleanup(); resolve(String(reader.result)); };
      reader.onerror = () => { cleanup(); reject(reader.error); };
      try { reader.readAsDataURL(blob); } catch (error) { cleanup(); reject(error); }
    });
  }

  function createRenderer(context) {
    const { localizeFragment, localizeElement, state, fileNameFromPath, t, sessionActivityState, escapeAttribute, escapeHtml, formatAttachmentSize, renderMarkdown,
      apiFetch, copyTextToClipboard, loadIsCurrent, getOwner, isShareContext, render, onAuthError, listen } = context;
    let fullDownload, downloadFrame, downloadObjectUrl, downloadObjectUrlTimer, documentCache;
function renderDownloadButtonIcon() {
  return globalScope.CodexWebUi.icon('download', { className: 'button-icon button-icon-download' });
}

function renderDesktopSessionFileOverlay() {
  return localizeFragment(`
    <section class="desktop-overlay desktop-session-file-overlay" role="dialog" aria-modal="true" aria-label="File preview" data-focus-scope="session-file">
      <div class="desktop-overlay-card desktop-session-file-card">
        ${renderSessionFileViewerContent()}
      </div>
    </section>
  `);
}

function renderSessionFileViewer() {
  const shell = document.createElement('div');
  shell.className = 'shell';
  shell.innerHTML = localizeFragment(`
    <div class="screen page-screen session-file-screen">
      ${renderSessionFileViewerContent()}
    </div>
  `);
  return localizeElement(shell);
}

function renderSessionFileViewerContent(file = state.currentSessionFile) {
  const title = file?.name || fileNameFromPath(state.currentSessionFilePath) || t('File');
  const fullDownloadPrompt = file?.previewUnavailable || (file?.previewTruncated ? 'Preview truncated. Download the complete file.' : '');
  const canDownload = Boolean(state.currentSessionFileObjectUrl && file && !fullDownloadPrompt);
  const activityState = sessionActivityState(state.currentSession);
  const activityLabel = activityState === 'waiting_approval'
    ? 'Needs approval'
    : activityState === 'running'
      ? 'Working'
      : '';
  return `
    <header class="topbar page-topbar session-file-topbar">
      <div class="page-nav">
        ${globalScope.CodexWebUi.closeButton('close-session-file-button')}
        <div class="session-file-title-stack">
          <div class="page-title" data-i18n-skip title="${escapeAttribute(title)}">${escapeHtml(title)}</div>
          ${activityLabel ? `<span class="session-file-activity" data-state="${escapeAttribute(activityState)}">${escapeHtml(t(activityLabel))}</span>` : ''}
        </div>

        ${canDownload
          ? `<a class="ghost page-nav-action session-file-download" id="session-file-download" href="${escapeAttribute(state.currentSessionFileObjectUrl)}" download="${escapeAttribute(title)}" aria-label="Download" title="Download">${renderDownloadButtonIcon()}</a>`
          : `<button class="ghost page-nav-action session-file-download" type="button" aria-label="Download" title="Download" disabled>${renderDownloadButtonIcon()}</button>`}
      </div>
      <div class="session-file-copy-actions">${file && ['text', 'markdown'].includes(file.kind) ? `<button class="ghost compact-button" type="button" id="copy-session-file-text"${state.currentSessionFileLoading || state.currentSessionFileError ? ' disabled' : ''}>${escapeHtml(t('Copy text'))}</button><button class="ghost compact-button" type="button" id="copy-session-file-path">${escapeHtml(t('Copy path'))}</button>` : ''}</div>
    </header>
    <main class="session-file-viewer">
      ${fullDownloadPrompt ? renderFullDownloadPanel(file, fullDownloadPrompt) : ''}
      ${renderSessionFileViewerBody(file)}
    </main>
  `;
}

function renderSessionFileViewerBody(file = state.currentSessionFile) {
  if (file?.previewUnavailable) return '';
  if (state.currentSessionFileLoading) {
    return localizeFragment('<div class="empty-state session-file-loading">Loading file...</div>');
  }
  if (state.currentSessionFileError) {
    return `
      <div class="session-file-error" role="alert">
        <strong>${escapeHtml(t(sessionFileErrorMessage(state.currentSessionFileError)))}</strong>
        <button class="ghost compact-button" type="button" id="retry-session-file-button">${escapeHtml(t('Retry'))}</button>
      </div>
    `;
  }
  if (!file) {
    return `<div class="empty-state">${escapeHtml(t('File not loaded.'))}</div>`;
  }
  return renderSessionFileDocument(file);
}

function renderFullDownloadPanel(file, prompt) {
  const download = currentDownload(file);
  const busy = download?.phase === 'preparing';
  const size = file.totalBytes ?? file.sizeBytes;
  return `
    <div class="history-load-error" role="status"><span>${escapeHtml(t(prompt))}${size > 0 ? ` (${escapeHtml(formatAttachmentSize(size))})` : ''}</span>
      <button class="ghost" id="download-full-session-file" type="button"${busy ? ' disabled' : ''}>${escapeHtml(t('Download'))}</button>
    </div>
    <div class="session-file-download-feedback history-load-error" id="session-file-download-feedback" data-phase="${download?.phase || ''}"${download ? '' : ' hidden'}>
      <span id="session-file-download-status" role="status">${escapeHtml(downloadMessage(download))}</span>
      <button class="ghost" id="cancel-session-file-download" type="button"${busy ? '' : ' hidden'}>${escapeHtml(t('Cancel'))}</button>
    </div>
  `;
}

function renderSessionFileDocument(file) {
  if (!['text', 'markdown', 'html'].includes(file.kind)) return renderFileDocument(file);
  const content = state.currentSessionFileContent || '', owner = getOwner?.();
  if (documentCache && documentCache.id === file.id && documentCache.name === file.name && documentCache.kind === file.kind && documentCache.owner === owner && documentCache.content === content) return documentCache.html;
  const html = renderFileDocument(file);
  documentCache = { id: file.id, name: file.name, kind: file.kind, owner, content, html };
  return html;
}
function renderFileDocument(file) {
  if (file.kind === 'html') {
    return `<iframe class="session-file-frame session-file-html" title="${escapeAttribute(file.name || t('File'))}" sandbox="" referrerpolicy="no-referrer" srcdoc="${escapeAttribute(sandboxedSessionFileHtml(state.currentSessionFileContent || ''))}"></iframe>`;
  }
  if (file.kind === 'pdf' && state.currentSessionFileObjectUrl) {
    return `<iframe class="session-file-frame session-file-pdf" title="${escapeAttribute(file.name || t('File'))}" src="${escapeAttribute(state.currentSessionFileObjectUrl)}"></iframe>`;
  }
  if (file.kind === 'image' && state.currentSessionFileObjectUrl) {
    return `<div class="session-file-image-stage"><img class="session-file-image" src="${escapeAttribute(state.currentSessionFileObjectUrl)}" alt="${escapeAttribute(file.name || t('File'))}"></div>`;
  }
  if (file.kind === 'file') {
    return `
      <div class="session-file-generic">
        <strong data-i18n-skip>${escapeHtml(file.name || t('File'))}</strong>
        <span class="meta" data-i18n-skip>${escapeHtml(sessionFileMetadata(file))}</span>
        ${state.currentSessionFileObjectUrl ? `<a class="primary compact-button" href="${escapeAttribute(state.currentSessionFileObjectUrl)}" download="${escapeAttribute(file.name || 'download')}">${escapeHtml(t('Download'))}</a>` : ''}
      </div>
    `;
  }
  return `<div class="session-file-document markdown-body" data-i18n-skip>${renderMarkdown(state.currentSessionFileContent || '', true)}</div>`;
}

function sandboxedSessionFileHtml(content) {
  return `<meta http-equiv="Content-Security-Policy" content="${SESSION_FILE_HTML_CSP}">${String(content || '')}`;
}

// Only raster images are embedded; HTML scripts and external resources remain blocked.
async function embedSessionFileImages(content, documentPath, readImage, signal, { timeoutMs = 12000, requestTimeoutMs = 4000 } = {}) {
  const template = document.createElement('template');
  template.innerHTML = content;
  const images = template.content.querySelectorAll('img[src]');
  const imageCount = Math.min(images.length, 64);
  const cache = new Map();
  const { bounded } = globalThis.CodexWebNetworkRecovery;
  let remainingBytes = EMBEDDED_DOCUMENT_BYTES;
  let remainingPixels = EMBEDDED_DOCUMENT_PIXELS;
  let next = 0, changed = false;
  function reserve(bytes, pixels) {
    if (bytes > remainingBytes || pixels > remainingPixels) return false;
    remainingBytes -= bytes;
    remainingPixels -= pixels;
    return true;
  }
  try {
    await bounded(async batchSignal => {
      async function embed(image) {
        const src = String(image.getAttribute('src') || '').trim();
        if (!src || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/iu.test(src)) return;
        let imagePath;
        try {
          const local = decodeURIComponent(src.split(/[?#]/u)[0]);
          imagePath = local.startsWith('/') ? local : documentPath.slice(0, documentPath.lastIndexOf('/') + 1) + local;
        } catch { return; }
        const firstPlacement = !cache.has(imagePath);
        if (firstPlacement) {
          const pending = bounded(async imageSignal => {
            const limit = Math.min(EMBEDDED_IMAGE_BYTES, remainingBytes);
            if (limit <= 0 || remainingPixels <= 0) return null;
            const blob = await readImage(imagePath, limit, imageSignal);
            imageSignal.throwIfAborted();
            if (!blob || blob.size > limit || !/^image\/(?:png|jpeg|gif|webp|bmp|avif)$/u.test(blob.type)) return null;
            const pixels = await rasterPixels(blob, imageSignal);
            if (!pixels || pixels > IMAGE_PIXELS || !reserve(blob.size, pixels)) return null;
            try {
              return { dataUrl: await readFileDataUrl(blob, imageSignal), bytes: blob.size, pixels };
            } catch (error) {
              remainingBytes += blob.size;
              remainingPixels += pixels;
              throw error;
            }
          }, { signal: batchSignal, timeoutMs: requestTimeoutMs }).catch(error => {
            if (error?.status === 401) throw error;
            return null;
          });
          cache.set(imagePath, pending);
        }
        const imageData = await cache.get(imagePath);
        batchSignal.throwIfAborted();
        if (imageData && (firstPlacement || reserve(imageData.bytes, imageData.pixels))) {
          changed = true;
          image.setAttribute('src', imageData.dataUrl);
          image.removeAttribute('srcset');
          if (image.parentElement?.tagName === 'PICTURE') image.parentElement.querySelectorAll('source').forEach(source => source.remove());
        }
      }
      async function worker() {
        while (next < imageCount) {
          batchSignal.throwIfAborted();
          await embed(images[next++]);
        }
      }
      await Promise.all([worker(), worker(), worker()]);
    }, { signal, timeoutMs });
  } catch (error) {
    signal?.throwIfAborted();
    if (error?.name !== 'TimeoutError') throw error;
    // Keep images already loaded when the batch budget expires.
  }
  signal?.throwIfAborted();
  return changed ? template.innerHTML : content;
}

function captureFileOwner(file) {
  const key = getOwner();
  const { currentSessionFilePath: path, token } = state;
  const principalId = state.authSession?.principal?.userId;
  return { file, path, token, isCurrent: () => state.currentSessionFile === file && state.currentSessionFilePath === path
    && state.token === token && getOwner() === key && state.authSession?.principal?.userId === principalId };
}

async function fetchFile(url, token, signal, range) {
  const response = await fetch(url.pathname + url.search, {
    headers: { Accept: '*/*', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(range ? { Range: range } : {}) },
    redirect: 'error',
    signal,
  });
  if (signal.aborted) {
    cancelBody(response.body);
    signal.throwIfAborted();
  }
  if (!range && response.status === 206) {
    cancelBody(response.body);
    throw sessionFileProtocolError();
  }
  const emptyRange = range && response.status === 416 && response.headers.get('Content-Range') === 'bytes */0';
  if (!response.ok && !emptyRange) {
    const errorBody = await readBoundedFile(response, 16 * 1024, signal);
    throw await globalScope.CodexWebNetworkRecovery.buildApiError({
      status: response.status, json: async () => JSON.parse(await errorBody?.text() || '{}'),
    });
  }
  return response;
}

function completePreview(blob, content) {
  revokeSessionFileObjectUrl();
  state.currentSessionFileBlob = blob;
  state.currentSessionFileObjectUrl = createSessionFileObjectUrl(blob);
  state.currentSessionFileContent = content;
  state.currentSessionFileLoading = false;
  state.currentSessionFileError = '';
  render();
}

async function loadResolvedSessionFile(file, controller) {
  const owner = captureFileOwner(file);
  const current = () => owner.isCurrent() && loadIsCurrent(controller);
  const textual = file.kind === 'html' || file.kind === 'markdown';
  const { bounded } = globalScope.CodexWebNetworkRecovery;
  try {
    if (!current()) return;
    const url = sessionFileContentUrl(file.contentUrl);
    if (!url) throw sessionFileProtocolError();
    if (!textual && file.sizeBytes > BUFFERED_FILE_BYTES) {
      file.previewUnavailable = 'This file is too large to preview.';
      completePreview(null, '');
      return;
    }
    url.searchParams.set('preview', '1');
    const { body, truncated, totalBytes } = await bounded(async signal => {
      const response = await fetchFile(url, owner.token, signal);
      const rawSize = response.headers.get('X-Content-Total-Bytes');
      const totalBytes = rawSize !== null ? Number(rawSize) : NaN;
      return {
        body: await readBoundedFile(response, textual ? TEXT_PREVIEW_BYTES : BUFFERED_FILE_BYTES, signal, file.mimeType || undefined),
        truncated: response.headers.get('X-Content-Truncated') === 'true',
        totalBytes: Number.isSafeInteger(totalBytes) && totalBytes >= 0 ? totalBytes : null,
      };
    }, { signal: controller.signal });
    if (!current()) return;
    file.totalBytes = totalBytes ?? file.sizeBytes;
    if (!body) {
      file.previewUnavailable = 'This file is too large to preview.';
      file.requiresNativeDownload = !textual;
      completePreview(null, '');
      return;
    }
    file.previewTruncated = truncated || (totalBytes !== null && totalBytes > body.size);
    if (file.kind === 'image') {
      const pixels = await rasterPixels(body, controller.signal);
      if (!current()) return;
      if (!pixels || pixels > IMAGE_PIXELS) {
        file.previewUnavailable = pixels ? 'This file is too large to preview.' : 'This file cannot be previewed.';
        completePreview(null, '');
        return;
      }
    }
    const content = textual ? await body.text() : '';
    if (!current()) return;
    // Keep the original bytes for downloads and show HTML before optional images.
    completePreview(file.previewTruncated ? null : body, content);
    if (file.kind !== 'html' || !current()) return;
    const resolveUrl = url.pathname.replace(/\/[^/]+\/content$/u, '/resolve');
    const embedded = await embedSessionFileImages(content, owner.path, async (imagePath, limit, signal) => {
      if (!current()) return null;
      const payload = await apiFetch(resolveUrl, { method: 'POST', body: { path: imagePath }, signal });
      if (!current()) return null;
      const image = normalizeSessionFile(payload?.file, imagePath);
      if (!image || image.kind !== 'image' || image.sizeBytes > limit) return null;
      const imageUrl = sessionFileContentUrl(image.contentUrl);
      if (!imageUrl) return null;
      const response = await fetchFile(imageUrl, owner.token, signal);
      return readBoundedFile(response, limit, signal, image.mimeType || undefined);
    }, controller.signal);
    if (current() && embedded !== content) {
      state.currentSessionFileContent = embedded;
      render();
    }
  } catch (error) {
    if (current()) throw error;
  }
}

function currentDownload(file = state.currentSessionFile) {
  return fullDownload && fullDownload.owner.file === file && fullDownload.owner.isCurrent() ? fullDownload : null;
}

function downloadMessage(download) {
  const labels = DOWNLOAD_FEEDBACK[download?.phase];
  return labels?.[state.language] || labels?.en || '';
}

function updateDownloadFeedback() {
  const button = document.querySelector('#download-full-session-file');
  const feedback = document.querySelector('#session-file-download-feedback');
  const status = document.querySelector('#session-file-download-status');
  const cancel = document.querySelector('#cancel-session-file-download');
  if (!button || !feedback || !status || !cancel) return;
  const download = currentDownload();
  const busy = download?.phase === 'preparing';
  const focused = document.activeElement;
  feedback.hidden = !download;
  feedback.dataset.phase = download?.phase || '';
  status.textContent = downloadMessage(download);
  cancel.hidden = !busy;
  button.disabled = busy;
  if (busy && focused === button) cancel.focus({ preventScroll: true });
  if (!busy && focused === cancel) button.focus({ preventScroll: true });
}

function bindFullDownload() {
  for (const kind of ['text', 'path']) {
    const control = document.querySelector(`#copy-session-file-${kind}`);
    if (control) listen(control, 'click', async event => {
    const owner = getOwner(), button = event.currentTarget;
    const value = kind === 'text' ? state.currentSessionFileContent : state.currentSessionFilePath;
    if (await copyTextToClipboard(value || '') && owner === getOwner()) button.textContent = t('Copied');
    });
  }
  const button = document.querySelector('#download-full-session-file');
  if (!button || !state.currentSessionFile) return;
  const owner = captureFileOwner(state.currentSessionFile);
  listen(button, 'click', () => void startFullDownload(owner));
  listen(document.querySelector('#cancel-session-file-download'), 'click', () => {
    if (!owner.isCurrent() || currentDownload()?.phase !== 'preparing') return;
    discardFullDownload();
    updateDownloadFeedback();
  });
}

function discardFullDownload() {
  documentCache = null;
  if (downloadObjectUrl) URL.revokeObjectURL(downloadObjectUrl);
  downloadObjectUrl = '';
  clearTimeout(downloadObjectUrlTimer);
  const previous = fullDownload;
  fullDownload = null;
  previous?.controller?.abort();
}

function clickDownload(url, name) {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.hidden = true;
  document.body.appendChild(anchor);
  try { anchor.click(); } finally { anchor.remove(); }
}

function saveBufferedDownload(blob, name) {
  if (downloadObjectUrl) {
    clearTimeout(downloadObjectUrlTimer);
    URL.revokeObjectURL(downloadObjectUrl);
  }
  downloadObjectUrl = createSessionFileObjectUrl(blob);
  if (!downloadObjectUrl) throw sessionFileProtocolError();
  // The browser may open the URL after the click handler returns.
  downloadObjectUrlTimer = setTimeout(() => {
    URL.revokeObjectURL(downloadObjectUrl);
    downloadObjectUrl = '';
  }, 60000);
  clickDownload(downloadObjectUrl, name);
}

function submitNativeDownload(url, token) {
  if (!token) throw sessionFileProtocolError();
  if (!downloadFrame) {
    downloadFrame = document.createElement('iframe');
    downloadFrame.name = 'codex-web-file-download';
    downloadFrame.hidden = true;
    document.body.appendChild(downloadFrame);
  }
  const form = document.createElement('form');
  form.method = 'POST';
  form.enctype = 'application/x-www-form-urlencoded';
  form.action = url.pathname.replace(/\/content$/u, '/download');
  form.target = downloadFrame.name;
  form.hidden = true;
  const field = document.createElement('input');
  field.type = 'hidden';
  field.name = 'access_token';
  field.value = token;
  form.appendChild(field);
  document.body.appendChild(form);
  // Leave the single target alive across app renders and session navigation.
  // The browser owns the transfer once it accepts the attachment.
  try { form.submit(); } finally { form.remove(); }
}

async function startFullDownload(owner) {
  if (!owner.isCurrent() || currentDownload()?.phase === 'preparing') return;
  discardFullDownload();
  const operation = { owner, controller: new AbortController(), phase: 'preparing' };
  const current = () => operation === fullDownload && owner.isCurrent();
  fullDownload = operation;
  updateDownloadFeedback();
  try {
    const { file, token } = owner;
    if (isShareContext() && file.downloadUrl) {
      clickDownload(file.downloadUrl, file.name);
    } else {
      const url = sessionFileContentUrl(file.contentUrl);
      if (!url) throw sessionFileProtocolError();
      const size = file.totalBytes ?? file.sizeBytes;
      const body = await globalScope.CodexWebNetworkRecovery.bounded(async signal => {
        if (file.requiresNativeDownload || size == null || size > BUFFERED_FILE_BYTES) {
          const response = await fetchFile(url, token, signal, 'bytes=0-0');
          await readBoundedFile(response, 1, signal);
          return null;
        }
        const response = await fetchFile(url, token, signal);
        return readBoundedFile(response, BUFFERED_FILE_BYTES, signal);
      }, { signal: operation.controller.signal });
      if (!current()) return;
      if (body) saveBufferedDownload(body, file.name);
      else submitNativeDownload(url, token);
    }
    operation.phase = 'submitted';
  } catch (error) {
    if (!current()) return;
    if (error?.status === 401) {
      discardFullDownload();
      onAuthError(error);
    } else {
      operation.phase = 'error';
    }
  } finally {
    operation.controller = null;
    if (current()) updateDownloadFeedback();
  }
}

function normalizeSessionFile(file, fallbackPath = '') {
  if (!file || typeof file !== 'object') {
    return null;
  }
  const name = typeof file.name === 'string' && file.name.trim()
    ? file.name.trim()
    : fileNameFromPath(fallbackPath || file.id) || 'file';
  const kind = normalizeSessionFileKind(file.kind, name || fallbackPath);
  return {
    id: typeof file.id === 'string' ? file.id : '',
    name,
    kind,
    mimeType: typeof file.mimeType === 'string' ? file.mimeType : '',
    sizeBytes: Number.isSafeInteger(file.sizeBytes) && file.sizeBytes >= 0 ? file.sizeBytes : null,
    updatedAt: typeof file.updatedAt === 'string' ? file.updatedAt : '',
    source: typeof file.source === 'string' ? file.source : '',
    contentUrl: typeof file.contentUrl === 'string' ? file.contentUrl : '',
    downloadUrl: typeof file.downloadUrl === 'string' ? file.downloadUrl : '',
  };
}

function sessionFilePlaceholder(filePath) {
  return normalizeSessionFile({
    name: fileNameFromPath(filePath),
    kind: sessionFileKindFromPath(filePath),
  }, filePath);
}

function normalizeSessionFileKind(kind, filePath = '') {
  const normalized = String(kind || '').toLowerCase();
  if (['markdown', 'html', 'pdf', 'image', 'file'].includes(normalized)) {
    return normalized;
  }
  return sessionFileKindFromPath(filePath);
}

function sessionFileKindFromPath(filePath) {
  const normalized = String(filePath || '').split(/[?#]/u)[0].toLowerCase();
  if (/\.(?:md|markdown)$/u.test(normalized)) {
    return 'markdown';
  }
  if (/\.html?$/u.test(normalized)) {
    return 'html';
  }
  if (/\.pdf$/u.test(normalized)) {
    return 'pdf';
  }
  if (/\.(?:png|jpe?g|gif|webp|bmp|avif|tiff?)$/u.test(normalized)) {
    return 'image';
  }
  return 'file';
}

function sessionFileMetadata(file) {
  return [
    file?.mimeType || '',
    Number(file?.sizeBytes) > 0 ? formatAttachmentSize(file.sizeBytes) : '',
  ].filter(Boolean).join(' · ');
}

function sessionFileContentUrl(value) {
  const contentUrl = String(value || '').trim();
  const origin = String(window.location?.origin || '').trim();
  if (!contentUrl || !origin) {
    return null;
  }
  try {
    const resolved = new URL(contentUrl, `${origin}/`);
    const allowed = resolved.origin === origin
      && !resolved.username
      && !resolved.password
      && /^\/api\/(?:admin\/)?sessions\/[^/]+\/files\/[^/]+\/content$/u.test(resolved.pathname);
    if (!allowed) return null;
    resolved.search = resolved.hash = '';
    return resolved;
  } catch (_error) {
    return null;
  }
}

function sessionFileProtocolError() {
  const error = new Error('Could not open this file.');
  error.payload = { error: 'invalid_file_response' };
  return error;
}

function sessionFileErrorCode(error) {
  return String(error?.payload?.error || error?.message || 'file_error');
}

function sessionFileErrorMessage(code) {
  if (code === 'file_not_found') {
    return 'File unavailable. Check the path and session access.';
  }
  if (code === 'file_access_denied') {
    return 'File access denied.';
  }
  if (code === 'unsupported_file') {
    return 'This file cannot be previewed.';
  }
  if (code === 'file_too_large') {
    return 'This file is too large to open.';
  }
  if (code === 'file_busy') {
    return 'File preview is busy. Try again.';
  }
  return 'Could not open this file.';
}

function decodeSessionFilePath(value) {
  try {
    return decodeURIComponent(String(value || '')).trim();
  } catch (_error) {
    return String(value || '').trim();
  }
}

function createTextFileBlob(content, mimeType = '') {
  if (typeof Blob === 'undefined') {
    return null;
  }
  return new Blob([String(content || '')], { type: mimeType || 'text/plain;charset=utf-8' });
}

function createSessionFileObjectUrl(blob) {
  if (!blob || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return '';
  }
  return URL.createObjectURL(blob);
}

function revokeSessionFileObjectUrl() {
  documentCache = null;
  const objectUrl = state.currentSessionFileObjectUrl;
  state.currentSessionFileObjectUrl = '';
  if (!objectUrl || typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') {
    return;
  }
  URL.revokeObjectURL(objectUrl);
}


    return { loadResolvedSessionFile, bindFullDownload, discardFullDownload, embedSessionFileImages, renderDesktopSessionFileOverlay, renderSessionFileViewer, renderSessionFileViewerContent, renderSessionFileViewerBody, renderSessionFileDocument, sandboxedSessionFileHtml, normalizeSessionFile, sessionFilePlaceholder, normalizeSessionFileKind, sessionFileKindFromPath, sessionFileMetadata, sessionFileProtocolError, sessionFileErrorCode, sessionFileErrorMessage, decodeSessionFilePath, createTextFileBlob, createSessionFileObjectUrl, revokeSessionFileObjectUrl };
  }
  globalScope.CodexWebFileViewer = { createRenderer };
}(globalThis));
