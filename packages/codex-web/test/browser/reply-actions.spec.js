import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test.use({ serviceWorkers: 'block' });
const session = { id: 'session_browser_history', title: 'Private session', cwd: '/private/project', settings: {}, activeTurnId: null };
const reply = [
  '## 本周进展', '', '已完成 **三项** 检查，详见 [说明](/private/notes.md)。', '',
  '| 项目 | 结果 |', '| --- | --- |', '| 弱网重试 | 正常 |', '| 合并测试 | 全部通过 |', '',
  '```js', 'const name = "a_long_example_value_that_should_wrap";', '```', '', '末尾 ✅',
].join('\n');
const final = { id: 'answer', kind: 'message', role: 'assistant', text: reply, meta: 'final', lifecycle: 'completed' };
const copy = '[data-reply-copy]';
const more = '[data-reply-more]';

async function saveImage(page) {
  await page.locator(more).click();
  await page.getByRole('menuitem', { name: '存为图片' }).click();
}

async function openChat(page, last = final) {
  const items = [
    { ...final, id: 'earlier', text: 'Earlier reply' },
    { id: 'user', kind: 'message', role: 'user', text: 'Private question' },
    { ...final, id: 'summary', meta: 'reasoning-summary', text: 'Private reasoning' },
    last,
  ];
  await page.addInitScript(() => {
    localStorage.setItem('codexWebToken', 'reply-fixture');
    localStorage.setItem('codexWebLanguage', 'zh-CN');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async text => { globalThis.copied = text; },
    } });
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = function () {
      if (this.src.startsWith('data:image/svg+xml')) globalThis.exportSource = decodeURIComponent(this.src);
      return decode.call(this);
    };
  });
  await page.route('**/api/sessions/session_browser_history/**', route => {
    const url = new URL(route.request().url());
    return route.fulfill({ json: url.pathname.endsWith('/status') ? { session }
      : url.searchParams.get('limit') === '1' ? { session, anchorFound: true, items: [final] }
        : { session, items, hasMore: false } });
  });
  await page.goto('/');
  await page.locator('button[data-session-id="session_browser_history"]').click();
  await expect(page.locator('#timeline')).toContainText('Private question');
}

test('only the final reply copies Markdown and exports a standalone PNG', async ({ page }, info) => {
  const requests = [];
  page.on('request', request => { if (request.url().includes('/reply-image.js')) requests.push(request.url()); });
  await openChat(page);
  await expect(page.locator('#timeline .message-card.assistant + #reply-actions')).toHaveCount(1);
  await expect(page.locator(more)).toBeInViewport();
  await page.screenshot({ path: info.outputPath('actions.png') });
  await page.locator('#prompt-input').fill('Unsent draft');
  await page.locator(copy).click();
  await expect(page.locator(copy)).toHaveText('已复制');
  expect(await page.evaluate(() => globalThis.copied)).toBe(reply);
  expect(requests).toHaveLength(0);
  const mobile = info.project.use.hasTouch;
  await page.evaluate(() => Object.defineProperty(navigator, 'share', { value: undefined }));
  const download = page.waitForEvent('download');
  await saveImage(page);
  const dialog = page.locator('#reply-actions dialog');
  if (mobile) {
    await expect(dialog).toBeVisible();
    await page.screenshot({ path: info.outputPath('preview.png') });
    await dialog.getByRole('link', { name: '下载' }).click();
  }
  const file = await download;
  expect(file.suggestedFilename()).toBe('codex-reply.png');
  const png = await readFile(await file.path());
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  expect(png.readUInt32BE(16)).toBe(840);
  expect(png.readUInt32BE(20)).toBeGreaterThan(600);
  expect(png.length).toBeGreaterThan(10000);
  await file.saveAs(info.outputPath('codex-reply.png'));
  const source = await page.evaluate(() => globalThis.exportSource);
  expect(source).toContain('末尾');
  expect(source).toContain('<table>');
  expect(source).not.toMatch(/Private|earlier|Unsent|\/private\//iu);
  if (mobile) {
    await dialog.getByRole('button', { name: '关闭' }).click();
    await expect(dialog).toHaveCount(0);
  }
  await expect(page.locator('#prompt-input')).toHaveValue('Unsent draft');
  expect(requests).toHaveLength(1);
});

test('cached snippets require full text and HTTP copy fallback releases its field', async ({ page }) => {
  await openChat(page, { ...final, contentPreview: true, text: 'Cached snippet' });
  await expect(page.locator('#reply-actions')).toHaveCount(0);
  await page.locator('[data-load-full-message]').click();
  await page.evaluate(() => {
    delete navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', { value: undefined });
    document.execCommand = command => {
      globalThis.legacyCopy = document.activeElement.value;
      return command === 'copy';
    };
  });
  await page.locator(copy).click();
  await expect(page.locator(copy)).toHaveText('已复制');
  expect(await page.evaluate(() => globalThis.legacyCopy)).toBe(reply);
  await expect(page.locator('#reply-actions textarea')).toHaveCount(0);
});

test('partial output has no actions', async ({ page }) => {
  await openChat(page, { ...final, lifecycle: 'delta', streaming: true });
  await expect(page.locator('#reply-actions')).toHaveCount(0);
});

test('oversized output stays copyable without a partial PNG', async ({ page }) => {
  const text = 'long text '.repeat(3000) + 'last line';
  await openChat(page, { ...final, text });
  await saveImage(page);
  await expect(page.locator('#reply-actions [role=status]')).toContainText('回复过长');
  await page.locator(copy).click();
  expect(await page.evaluate(() => globalThis.copied)).toBe(text);
});

test('sharing only sends the image and cancelling does not open a second prompt', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile-portrait');
  await page.addInitScript(() => {
    localStorage.setItem('codexWebSessionLayout', 'console');
    localStorage.setItem('codexWebTheme', 'dark-gold');
    navigator.canShare = () => true;
    navigator.share = async data => {
      const [file] = data.files;
      globalThis.shared = [Object.keys(data), file.name, file.type, file.size];
      throw new DOMException('cancelled', 'AbortError');
    };
  });
  await openChat(page);
  await saveImage(page);
  await expect.poll(() => page.evaluate(() => globalThis.shared)).toEqual([['files'], 'codex-reply.png', 'image/png', expect.any(Number)]);
  await expect(page.locator(more)).toBeEnabled();
  await expect(page.locator('#reply-actions dialog')).toHaveCount(0);
  await expect(page.locator('#reply-actions [role=status]')).toBeEmpty();
  await page.screenshot({ path: info.outputPath('console.png') });
});

test('a delayed image export is discarded on session change', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  let resume;
  const paused = new Promise(resolve => { resume = resolve; });
  await page.route('**/reply-image.js*', async route => { await paused; await route.continue(); });
  const downloads = [];
  page.on('download', file => downloads.push(file.suggestedFilename()));
  await openChat(page);
  const started = page.waitForRequest('**/reply-image.js*');
  await saveImage(page);
  await started;
  await expect(page.locator(more)).toBeDisabled();
  await page.locator('button[data-session-id="session_browser_idle"]').click();
  await expect(page.locator('#reply-actions')).toHaveCount(0);
  resume();
  await page.waitForFunction(() => Boolean(globalThis.CodexWebReplyImage));
  expect(await page.evaluate(() => globalThis.exportSource)).toBeUndefined();
  expect(downloads).toEqual([]);
});

test('the action bar follows a streamed answer only after completion', async ({ page }) => {
  await page.route('**/app.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}\nglobalThis.turnEvent = event => applyTurnEvent({ turnId: 'live', ...event }, null);` });
  });
  await openChat(page);
  await expect(page.locator(copy)).toBeVisible();
  const next = 'Latest **answer**';
  await page.evaluate(() => {
    globalThis.turnEvent({ type: 'turn.started' });
    globalThis.turnEvent({ type: 'assistant.delta', itemId: 'live-reply', text: 'Writing' });
  });
  await expect(page.locator('#timeline')).toContainText('Writing');
  await expect(page.locator(copy)).toHaveCount(0);
  await page.evaluate(text => {
    globalThis.turnEvent({ type: 'assistant.final', itemId: 'live-reply', text });
    globalThis.turnEvent({ type: 'turn.completed', status: 'completed' });
  }, next);
  await page.locator(copy).click();
  expect(await page.evaluate(() => globalThis.copied)).toBe(next);
  await expect(page.locator('#reply-actions')).toHaveCount(1);
});

test('image failures leave the reply usable and the export retryable', async ({ page }) => {
  await openChat(page);
  await page.evaluate(() => {
    const encode = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback) {
      HTMLCanvasElement.prototype.toBlob = encode;
      callback(null);
    };
  });
  await saveImage(page);
  await expect(page.locator('#reply-actions [role=status]')).toContainText('图片生成失败');
  await expect(page.locator(more)).toBeEnabled();
  await page.locator(copy).click();
  expect(await page.evaluate(() => globalThis.copied)).toBe(reply);
});

test('reply icons have accessible labels, hover hints and a dismissible export menu', async ({ page }, info) => {
  await page.addInitScript(() => {
    localStorage.setItem('codexWebTheme', 'dark-gold');
    localStorage.setItem('codexWebSessionLayout', 'console');
  });
  await openChat(page, { ...final, text: '已完成检查。\n\n- 状态：本地运行正常\n- 文件：`test.js`' });
  const button = page.locator(copy);
  const trigger = page.locator(more);
  const entry = page.getByRole('menuitem', { name: '存为图片' });
  await expect(button).toHaveAccessibleName('复制');
  await expect(trigger).toHaveAccessibleName('更多操作');
  await expect(entry).toHaveCount(0);
  await expect(button.locator('.reply-tip')).toBeHidden();
  await expect(button).toHaveCSS('border-top-width', '0px');
  if (info.project.use.hasTouch) {
    for (const control of [button, trigger]) {
      const box = await control.boundingBox();
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
  } else {
    await button.hover();
    await expect(button.locator('.reply-tip')).toBeVisible();
    const box = await button.boundingBox();
    await page.screenshot({ path: info.outputPath('hover.png'), clip: {
      x: Math.floor(box.x - 20), y: Math.floor(box.y - 90), width: 250, height: 145,
    } });
  }
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(entry).toBeFocused();
  await expect(entry).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('menu.png') });
  await page.keyboard.press('Escape');
  await expect(entry).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await trigger.press('Enter');
  await expect(entry).toBeVisible();
  await page.locator('#prompt-input').click();
  await expect(entry).toHaveCount(0);
});
