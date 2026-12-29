import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { expect, test } from '@playwright/test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const axeSource = fs.readFileSync(
  path.resolve(__dirname, '../node_modules/axe-core/axe.min.js'),
  'utf8'
);

/**
 * Critical end-to-end flows (runs against a local preview or test deployment).
 * External payment/email calls are mocked or gated so no live funds or real emails are touched.
 */
test('1. Public donation page validates OTP before enabling checkout', async ({ page }) => {
  await page.goto('/donate');
  await expect(page.getByRole('heading', { name: /Unified/i })).toBeVisible();
  const submitBtn = page.getByRole('button', { name: /Verify Email via OTP First|Authorize Donation/i });
  await expect(submitBtn).toBeDisabled();
});

test('2. Aid request form submits cleanly with mocked backend API', async ({ page }) => {
  await page.route('**/api/disbursements/request', async (route) => {
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Allocation proposal logged.', requestId: 'req_e2e_1', status: 'PENDING' })
    });
  });

  await page.goto('/request-aid');
  await page.locator('input[type="email"]').fill('school@example.org');
  await page.locator('input[type="text"]').fill('Books for Grade 5');
  await page.locator('input[type="number"]').fill('5000');
  await page.locator('textarea').fill('Textbooks for 40 students.');
  await page.getByRole('button', { name: /File Allocation Request/i }).click();
  await expect(page.getByText(/SUCCESS/i)).toBeVisible();
});

test('3. Direct jumps to protected routes redirect to / and /dashboard returns 404', async ({ page }) => {
  for (const path of ['/admin-login', '/enrollment', '/transferaid']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/$/);
  }
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: /404/ })).toBeVisible();
});

test('4. Home page renders <main> landmark, skip link, and canonical/JSON-LD SEO tags', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('main#main-content')).toBeVisible();
  await expect(page.locator('a.skip-link')).toBeAttached();
  const jsonLd = await page.locator('#org-jsonld').textContent();
  expect(jsonLd || '').toContain('"Organization"');
});

test('5. Contact and Privacy Policy pages render cleanly without console errors', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/contact');
  await expect(page.locator('main')).toBeVisible();

  await page.goto('/privacy');
  await expect(page.locator('main')).toBeVisible();
  expect(errors).toEqual([]);
});

test('6. Admin Vault screen renders TOTP form on configured secret path', async ({ page }) => {
  const secretPath = process.env.E2E_VAULT_PATH || '';
  test.skip(!secretPath, 'Set E2E_VAULT_PATH to run vault unlock screen test.');
  await page.goto(secretPath);
  await expect(page.getByPlaceholder('6-Digit TOTP Code')).toBeVisible();
});

test('7. Public routes pass axe-core with zero serious or critical violations', async ({ page }) => {
  const routes = ['/', '/donate', '/request-aid', '/contact', '/privacy', '/terms'];
  for (const route of routes) {
    await page.goto(route);
    await expect(page.locator('main')).toBeVisible();
    await page.addScriptTag({ content: axeSource });
    const violations = await page.evaluate(async () => {
      const results = await window.axe.run(document);
      return results.violations
        .filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map(
          (v) =>
            `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`
        );
    });
    expect(violations, `Serious/critical a11y violations on ${route}`).toEqual([]);
  }
});
