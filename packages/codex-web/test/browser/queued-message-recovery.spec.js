import { test, expect } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

for (const clipboardWorks of [true, false]) {
  test(`queued text is recoverable with clipboard ${clipboardWorks ? 'available' : 'denied'}`, async ({ page }, info) => {
    test.skip(!['desktop', 'mobile-portrait'].includes(info.project.name));
    const text = '/goal 还有一些问题（你控制我手机，去 hevy 看看它们是如何做的）：\n' + '训练、休息、历史记录 <script>literal</script> & details\n'.repeat(400);
    await page.addInitScript(({ text, clipboardWorks }) => {
      localStorage.setItem('codexWebToken', 'queued-text-recovery');
      localStorage.setItem('codexWebLanguage', 'zh-CN');
      localStorage.setItem('codexWebQueuedMessages', JSON.stringify({ sessions: [{
        sessionId: 'session_browser_fixture', messages: [{ id: 'queued_recovery', text, createdAt: new Date().toISOString() }],
      }] }));
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async value => {
        if (!clipboardWorks) throw new Error('Clipboard permission denied');
        globalThis.__copiedQueuedText = value;
      } } });
      if (!clipboardWorks) document.execCommand = () => false;
    }, { text, clipboardWorks });
    const writes = [];
    page.on('request', request => { if (request.method() === 'POST') writes.push(request.url()); });
    await page.goto('/');
    await page.locator('button[data-session-id="session_browser_fixture"]').click();
    await page.getByRole('button', { name: '展开待发送消息' }).click();
    const content = page.getByRole('textbox', { name: '待发送消息全文' });
    await expect(content).toHaveValue(text.trim());
    await page.locator('[data-queued-copy]').click();
    if (clipboardWorks) {
      await expect(page.locator('[data-queued-copy]')).toHaveText('已复制');
      expect(await page.evaluate(() => globalThis.__copiedQueuedText)).toBe(text.trim());
    } else {
      await expect(page.locator('[data-queued-copy]')).toHaveText('请选择文字复制');
      expect(await content.evaluate(node => node.selectionEnd - node.selectionStart)).toBe(text.trim().length);
    }
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('codexWebQueuedMessages')).sessions[0].messages[0].text)).toBe(text);
    expect(writes).toEqual([]);
    await page.screenshot({ path: info.outputPath('queued-text-expanded.png') });
  });
}
