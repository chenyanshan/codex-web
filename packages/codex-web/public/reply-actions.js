(function installReplyActions() {
  const paths = {
    copy: '<rect x="3" y="8" width="13" height="13" rx="3"/><path d="M8 8V6a3 3 0 0 1 3-3h7a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-2"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m4 18 5-5 3 3 4-5 5 6"/>',
    busy: '<path d="M21 12a9 9 0 1 1-9-9"/>',
  };
  const icon = name => !paths[name] ? globalThis.CodexWebUi.icon(name)
    : `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;

  function createRenderer({ state, t, owner, version, writeClipboard, legacyCopyText, markdown }) {
    const image = globalThis.CodexWebLazyFeature.createFeature({
      globalName: 'CodexWebReplyImage', path: '/reply-image.js' + version,
      getOwner: owner, context: { markdown },
    });
    const label = (en, zh) => state.language === 'zh-CN' ? zh : en;

    function mount(slot, text, current) {
      const saveLabel = label('Save as image', '存为图片');
      const menu = globalThis.CodexWebUi.createPopoverController();
      slot.innerHTML = `
        <button type="button" class="ghost" data-reply-copy aria-live="polite"></button>
        <button type="button" class="ghost" data-reply-more aria-haspopup="menu" aria-expanded="false"></button>
        <span role="status"></span>`;
      const copy = slot.querySelector('[data-reply-copy]');
      const more = slot.querySelector('[data-reply-more]');
      const status = slot.querySelector('[role=status]');
      let reset, feedback, release;
      function setAction(button, symbol, name) {
        button.setAttribute('aria-label', name);
        button.innerHTML = icon(symbol) + `<span class="reply-tip">${name}</span>`;
      }
      function copyState(copied) {
        copy.classList.toggle('copied', copied);
        setAction(copy, copied ? 'check' : 'copy', t(copied ? 'Copied' : 'Copy'));
      }
      function imageState(busy) {
        more.disabled = busy;
        setAction(more, busy ? 'busy' : 'more', busy ? label('Creating…', '生成中…') : t('More actions'));
      }
      function notify(message) {
        clearTimeout(feedback);
        status.textContent = message;
        feedback = setTimeout(() => { status.textContent = ''; }, 4000);
      }
      copyState(false);
      imageState(false);
      function fallbackCopy() {
        if (!current()) return false;
        // LAN HTTP often lacks navigator.clipboard. Only create the temporary
        // selection if needed, and remove it before yielding control.
        const buffer = document.createElement('textarea');
        buffer.id = 'reply-copy-buffer';
        buffer.value = text;
        buffer.readOnly = true;
        slot.append(buffer);
        try {
          return legacyCopyText(text, '#reply-copy-buffer');
        } finally {
          buffer.remove();
        }
      }
      copy.onclick = async () => {
        if (!current()) return;
        clearTimeout(reset);
        copy.disabled = true;
        try {
          const copied = await writeClipboard(text, fallbackCopy);
          if (!current()) return;
          copyState(copied);
          if (copied) reset = setTimeout(() => copyState(false), 1800);
          else notify(label('Copy failed. Select the text to copy it.', '复制失败，请长按正文选择复制。'));
        } finally {
          copy.disabled = false;
          if (current() && document.activeElement === document.body) copy.focus({ preventScroll: true });
        }
      };
      more.onclick = () => {
        if (!current()) return;
        const popup = menu.open(more,
          `<button type="button" class="ghost" role="menuitem" data-reply-image>${icon('image')}${saveLabel}</button>`,
          more.getBoundingClientRect().top > 80);
        if (popup) popup.querySelector('[data-reply-image]').onclick = saveImage;
      };
      async function saveImage() {
        menu.close(true);
        if (!current()) return;
        imageState(true);
        try {
          const renderer = await image.ensure();
          if (!current()) return;
          const blob = await renderer.png(text, current);
          if (!current()) return;
          if (!blob) {
            notify(label('Too long for one image. Copy the full reply instead.', '回复过长，无法生成单张图片，请复制全文。'));
            return;
          }
          const mobile = matchMedia('(pointer: coarse)').matches;
          const filename = 'codex-reply.png';
          if (mobile && navigator.share && navigator.canShare) {
            try {
              const data = { files: [new File([blob], filename, { type: blob.type })] };
              if (navigator.canShare(data)) {
                await navigator.share(data);
                return;
              }
            } catch (error) {
              if (error.name === 'AbortError' || !current()) return;
              // Some browsers expire the share gesture while encoding the PNG.
            }
          }
          release?.();
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.download = filename;
          link.href = url;
          link.textContent = t('Download');
          if (!mobile) {
            const timer = setTimeout(() => release?.(), 1500);
            release = () => { clearTimeout(timer); URL.revokeObjectURL(url); release = null; };
            link.click();
            return;
          }
          const dialog = document.createElement('dialog');
          const hint = label('Touch and hold the image to save it', '长按图片保存');
          dialog.setAttribute('aria-label', saveLabel);
          dialog.innerHTML = `<strong>${hint}</strong><div><img alt="${saveLabel}"></div>
            <form method="dialog"><button type="submit" class="ghost">${t('Close')}</button></form>`;
          dialog.querySelector('img').src = url;
          dialog.querySelector('form').prepend(link);
          slot.append(dialog);
          release = () => { dialog.remove(); URL.revokeObjectURL(url); release = null; };
          dialog.onclose = () => {
            release?.();
            if (current()) more.focus({ preventScroll: true });
          };
          dialog.showModal();
        } catch {
          release?.();
          if (current()) notify(label('Could not create the image. Try again.', '图片生成失败，请重试。'));
        } finally {
          if (current()) imageState(false);
        }
      }
      return () => {
        menu.close();
        clearTimeout(reset);
        clearTimeout(feedback);
        release?.();
      };
    }
    return { mount };
  }
  globalThis.CodexWebReplyActions = { createRenderer };
}());
