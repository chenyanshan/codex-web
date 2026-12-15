import { expect, test } from '@playwright/test';

export async function expectRunningStop(page) {
  await expect(page.locator('#composer-form #visible-stop-button')).toHaveCount(0);
  await expect(page.locator('#send-button')).toBeVisible();
  if (!test.info().project.use.isMobile) {
    const stop = page.locator('.chat-header-actions > #visible-stop-button');
    await expect(stop).toBeVisible();
    await expect(stop).toHaveAccessibleName('Stop');
    await expect(page.locator('#visible-stop-button + #settings-toggle')).toBeVisible();
    const box = await stop.boundingBox();
    const more = await page.locator('#settings-toggle').boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(more.x);
    expect(Math.abs(box.y + box.height / 2 - more.y - more.height / 2)).toBeLessThanOrEqual(1);
    return;
  }
  await expect(page.locator('#visible-stop-button')).toHaveCount(0);
  await page.locator('#settings-toggle').tap();
  const stop = page.locator('.settings-drawer #stop-button');
  await expect(stop).toBeVisible();
  await expect(stop).toBeEnabled();
  await expect(stop).toHaveAccessibleName('Stop current turn');
  await expect(stop).toHaveText('Stop');
  const box = await stop.boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  await page.locator('#settings-drawer-close').tap();
  await expect(stop).toHaveCount(0);
}
