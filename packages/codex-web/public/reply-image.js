(function installReplyImage() {
  const WIDTH = 420;
  const MAX_HEIGHT = 8192;

  function stylesheet() {
    const theme = getComputedStyle(document.documentElement);
    const color = name => theme.getPropertyValue('--' + name).trim();
    return `
      .sheet {
        width: ${WIDTH}px; box-sizing: border-box; padding: 20px;
        background: ${color('bg')}; color: ${color('text')};
        font: 16px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        overflow-wrap: anywhere; text-align: left; -webkit-text-size-adjust: none;
      }
      article {
        padding: 20px; border: 1px solid ${color('border')}; border-radius: 16px;
        background: ${color('msg-sys-bg')};
      }
      article * { margin: 0; }
      article > * + * { margin-top: 12px; }
      h1,h2,h3,h4,h5,h6 { font-size: 18px; line-height: 1.4; }
      h1 { font-size: 21px; }
      blockquote { border-left: 3px solid ${color('border')}; padding-left: 10px; }
      hr { border: 0; border-top: 1px solid ${color('border')}; }
      ul,ol { padding-left: 1.5em; }
      li + li, li > * + * { margin-top: 5px; }
      a { color: ${color('info')}; text-decoration: underline; }
      code { font: 14px/1.55 ui-monospace, Menlo, Consolas, monospace; white-space: pre-wrap; }
      :not(pre) > code { padding: 2px 4px; border-radius: 4px; background: ${color('code-inline-bg')}; color: ${color('code-inline-text')}; }
      pre { padding: 12px; border-radius: 8px; background: ${color('code-bg')}; color: ${color('code-text')}; white-space: pre-wrap; tab-size: 2; }
      table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 14px; }
      th, td { padding: 6px; border: 1px solid ${color('border')}; vertical-align: top; }
      th { background: ${color('panel-2')}; }
    `;
  }

  function layout(html) {
    // Measure the exact same isolated XHTML used by the SVG. Start from the
    // Markdown renderer, never the conversation DOM or the current reader page.
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;top:0;left:0;visibility:hidden;pointer-events:none';
    const root = host.attachShadow({ mode: 'closed' });
    const sheet = document.createElement('div');
    sheet.className = 'sheet';
    const style = document.createElement('style');
    style.textContent = stylesheet();
    const body = document.createElement('article');
    body.innerHTML = html;
    for (const link of body.querySelectorAll('a')) {
      for (const name of link.getAttributeNames()) link.removeAttribute(name);
    }
    sheet.append(style, body);
    root.append(sheet);
    document.body.append(host);
    try {
      const height = Math.ceil(sheet.getBoundingClientRect().height);
      if (height > MAX_HEIGHT || body.scrollWidth > body.clientWidth + 1) return null;
      const scale = Math.min(2, MAX_HEIGHT / height);
      const width = Math.floor(WIDTH * scale);
      const pixels = Math.ceil(height * width / WIDTH);
      const content = new XMLSerializer().serializeToString(sheet);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${pixels}" viewBox="0 0 ${WIDTH} ${height}">
        <foreignObject width="${WIDTH}" height="${height}">${content}</foreignObject></svg>`;
      return { svg, width, height: pixels };
    } finally {
      host.remove();
    }
  }

  function createRenderer({ markdown }) {
    async function png(text, current) {
      // Respect the chat's Markdown render bounds even for full source readers.
      const html = markdown(text);
      if (!html) return null;
      const page = layout(html);
      if (!page) return null;
      const image = new Image();
      image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(page.svg);
      await image.decode();
      if (!current()) return null;
      const canvas = document.createElement('canvas');
      canvas.width = page.width;
      canvas.height = page.height;
      try {
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('PNG encoding failed');
        return blob;
      } finally {
        canvas.width = canvas.height = 0;
      }
    }
    return { png };
  }
  globalThis.CodexWebReplyImage = { createRenderer };
}());
