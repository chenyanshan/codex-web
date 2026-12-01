import { test, expect } from '@playwright/test';
import { installAdminFixture, openAdminConsole, navigateAdmin } from './helpers/admin-fixture.js';

test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ page }, info) => {
  test.skip(!['desktop', 'mobile-portrait', 'mobile-compact'].includes(info.project.name));
  await installAdminFixture(page);
});

test('direct management navigation and collapsible filters leave records visible and preserve filter state', async ({ page }, info) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await openAdminConsole(page, info.project.name);
  await expect(page.locator('#admin-page-select')).toHaveCount(0);
  await expect(page.locator('[data-admin-page]')).toHaveCount(5);
  await expect(page.locator('#admin-session-state-filter')).toBeVisible();
  await expect(page.locator('#admin-session-user-filter')).toBeHidden();
  const first = await page.locator('.admin-session-row').first().boundingBox();
  expect(first.y).toBeLessThan(330);
  const disclosure = page.locator('.admin-filter-disclosure');
  await disclosure.locator('summary').focus(); await page.keyboard.press('Enter');
  await expect(page.locator('#admin-session-user-filter')).toBeVisible();
  await page.locator('#admin-session-user-filter').selectOption('user_writer');
  await expect(page.locator('.admin-filter-count')).toHaveText('1');
  await expect(page.locator('#admin-session-clear-filters')).toBeVisible();
  await disclosure.locator('summary').click();
  await expect(page.locator('#admin-session-user-filter')).toBeHidden();
  const navigation = await page.locator('.admin-navigation').boundingBox();
  await navigateAdmin(page, 'projects');
  if (info.project.name === 'desktop') expect((await page.locator('.admin-navigation').boundingBox()).width).toBe(navigation.width);
  await navigateAdmin(page, 'sessions');
  await expect(page.locator('#admin-session-user-filter')).toHaveValue('user_writer');
  await expect(page.locator('#admin-session-user-filter')).toBeHidden();
  await page.locator('#admin-session-clear-filters').click();
  await expect(page.locator('.admin-filter-count')).toHaveCount(0);
  await expect(page.locator('#admin-session-user-filter')).toHaveValue('');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('admin navigation hints track the visible edges and keep keyboard focus within the strip', async ({ page }, info) => {
  await openAdminConsole(page, info.project.name);
  const navigation = page.locator('.admin-navigation');
  const sidebar = navigation.locator('.admin-sidebar');
  const edge = direction => `data-can-scroll-${direction}`;
  const buttons = ['sessions', 'projects', 'roles', 'users', 'system'].map(name => sidebar.locator(`button[data-admin-page="${name}"]`));
  await expect(sidebar.locator('button')).toHaveCount(5);
  if (info.project.name === 'desktop') {
    await expect(navigation).not.toHaveAttribute(edge('left'));
    await expect(navigation).not.toHaveAttribute(edge('right'));
    const row = page.locator('.admin-session-row').first();
    const border = async () => row.evaluate(el => {
      const { borderLeftWidth, borderLeftColor, boxShadow } = getComputedStyle(el);
      return { borderLeftWidth, borderLeftColor, boxShadow };
    });
    expect((await border()).borderLeftWidth).toBe('1px');
    expect((await border()).borderLeftColor).not.toBe('rgba(0, 0, 0, 0)');
    await row.locator('.admin-session-open').click();
    await expect(row).toHaveAttribute('data-selected', 'true');
    expect((await border()).borderLeftWidth).toBe('1px');
    expect((await border()).boxShadow).toContain('inset');
    await navigateAdmin(page, 'projects');
    await expect(page.locator('.admin-project-row').first()).toHaveCSS('align-items', 'center');
    return;
  }

  await expect(navigation).not.toHaveAttribute(edge('left'));
  await expect(navigation).toHaveAttribute(edge('right'), '');
  const screen = page.locator('.admin-console-screen');
  const scrollTop = await screen.evaluate(el => el.scrollTop);
  await sidebar.evaluate(el => { el.scrollLeft = el.scrollWidth; });
  await expect(navigation).toHaveAttribute(edge('left'), '');
  await expect(navigation).not.toHaveAttribute(edge('right'));
  expect(await screen.evaluate(el => el.scrollTop)).toBe(scrollTop);

  await buttons[0].focus();
  for (const button of buttons.slice(1)) {
    await page.keyboard.press('Tab');
    await expect(button).toBeFocused();
    await expect.poll(() => button.evaluate(el => {
      const style = getComputedStyle(el);
      const buttonRect = el.getBoundingClientRect();
      const navRect = el.closest('nav').getBoundingClientRect();
      const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      return buttonRect.height >= 44 && ring >= 4 && buttonRect.left - ring >= navRect.left - 1
        && buttonRect.right + ring <= navRect.right + 1;
    })).toBe(true);
  }
  await page.keyboard.press('Enter');
  await expect(buttons.at(-1)).toHaveAttribute('aria-current', 'page');
  await expect(buttons.at(-1)).toBeFocused();
  await expect(navigation).not.toHaveAttribute(edge('right'));
  for (const button of buttons.slice(0, -1).reverse()) {
    await page.keyboard.press('Shift+Tab');
    await expect(button).toBeFocused();
  }
  await page.keyboard.press('Enter');
  await expect(buttons[0]).toHaveAttribute('aria-current', 'page');
  await expect(navigation).not.toHaveAttribute(edge('left'));
  await expect(navigation).toHaveAttribute(edge('right'), '');
});

test('the mobile editor keeps the focused last field clear of its sticky actions', async ({ page }, info) => {
  test.skip(info.project.name === 'desktop');
  await openAdminConsole(page, info.project.name);
  await navigateAdmin(page, 'users');
  await page.locator('[data-admin-edit-user="user_writer"]').click();
  const form = page.locator('#admin-user-form');
  const enabled = form.locator('input[name="enabled"]');
  const role = form.locator('select[name="roleId"]');
  const actions = form.locator('.admin-form-actions');
  await expect(enabled).toHaveCSS('margin-left', '0px');
  await expect(form.locator('..').locator('h3')).toHaveCSS('font-size', '15px');
  await expect(actions).toHaveCSS('border-top-width', '1px');
  await enabled.focus();
  await page.keyboard.press('Tab');
  await expect(role).toBeFocused();
  await expect.poll(() => role.evaluate(el => {
    const field = el.getBoundingClientRect();
    const actions = el.closest('form').querySelector('.admin-form-actions').getBoundingClientRect();
    const style = getComputedStyle(el);
    const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    return field.height >= 44 && style.fontSize === '16px' && field.bottom + ring <= actions.top + 1;
  })).toBe(true);
  await expect(actions.getByRole('button', { name: 'Save' })).toBeInViewport();
  await expect(actions.getByRole('button', { name: 'Cancel' })).toBeInViewport();
});

test('an unavailable editor dependency has local recovery and an enabled cancel action', async ({ page }, info) => {
  let failed = true;
  await page.route('**/api/admin/roles', route => failed
    ? route.fulfill({ status: 503, json: { message: 'Roles temporarily unavailable' } }) : route.fallback());
  await openAdminConsole(page, info.project.name);
  await navigateAdmin(page, 'users');
  await page.locator('[data-admin-edit-user="user_writer"]').click();
  const form = page.locator('#admin-user-form');
  await expect(form.locator('.admin-editor-dependency')).toContainText('Roles temporarily unavailable');
  await expect(form.locator('button[type="submit"]')).toBeDisabled();
  await expect(page.locator('#admin-user-edit-cancel')).toBeEnabled();
  await page.locator('#admin-user-edit-cancel').click();
  await expect(form).toHaveCount(0);
  await page.locator('[data-admin-edit-user="user_writer"]').click();
  failed = false;
  await form.locator('[data-admin-retry="roles"]').click();
  await expect(form.locator('.admin-editor-dependency')).toHaveCount(0);
  await expect(form.locator('button[type="submit"]')).toBeEnabled();
  await form.locator('[name="email"]').fill('changed@example.com');
  await expect(form.locator('.admin-edit-status')).toHaveText('Unsaved changes');
  await navigateAdmin(page, 'projects');
  await navigateAdmin(page, 'users');
  await page.locator('[data-admin-edit-user="user_writer"]').click();
  await expect(form.locator('[name="email"]')).toHaveValue('changed@example.com');
  await expect(form.locator('.admin-edit-status')).toHaveText('Unsaved changes');
});

test('mobile chat identifies its project and keeps the composer distinct from sent messages', async ({ page }, info) => {
  test.skip(info.project.name === 'desktop');
  await page.goto('/');
  await page.locator('[data-session-id="session_browser_idle"]').click();
  await expect(page.locator('.chat-project-context')).toBeVisible();
  await expect(page.locator('.chat-project-context')).toContainText('yanshan_quant');
  await page.locator('#prompt-input').fill('Keep this local draft');
  const colors = await page.locator('.composer').evaluate(el => ({
    background: getComputedStyle(el).backgroundColor,
    panel: getComputedStyle(document.documentElement).getPropertyValue('--panel').trim(),
    outline: getComputedStyle(el).borderTopColor,
  }));
  expect(colors.background).toBe('rgb(255, 255, 255)');
  expect(colors.outline).not.toBe('rgba(0, 0, 0, 0)');
  await expect(page.locator('#prompt-input')).toHaveValue('Keep this local draft');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
