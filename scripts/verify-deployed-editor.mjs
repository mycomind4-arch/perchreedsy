import { chromium } from 'playwright';
import { setTimeout as delay } from 'node:timers/promises';

const base = 'https://perchreedsy.mycomind4.workers.dev';
const checks = [];
const check = (n, p, d = '') => { checks.push(p); console.log((p ? 'PASS ' : 'FAIL ') + n + (d ? ' :: ' + d : '')); };

let browser;
try {
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(base, { waitUntil: 'networkidle' });
  await page.getByText('Chapter 1', { exact: true }).first().click();
  await page.locator('.prose-editor').waitFor();

  await page.locator('.prose-editor').click();
  await page.keyboard.type('The lantern room smelled of salt and cold brass.');
  await delay(1800);
  const saved = await page.getByText(/Saved (just now|\d+s ago)/).first().textContent().catch(() => '');
  check('save indicator visible in production', Boolean(saved), saved || 'none');

  await page.keyboard.type(' FLUSHCHECK');
  await page.getByText('Title Page', { exact: true }).first().click();
  await page.getByText('Chapter 1', { exact: true }).first().click();
  await page.locator('.prose-editor').waitFor();
  const text = (await page.locator('.prose-editor').innerText()).trim();
  check('edit before section switch survives in production', text.includes('FLUSHCHECK'), text.slice(-30));

  await page.getByRole('button', { name: /History/i }).click();
  await page.getByText('Version history').waitFor({ timeout: 5000 });
  await delay(1500); // let the async IndexedDB read resolve
  const versions = await page.getByRole('button', { name: /Restore/i }).count();
  const panelText = (await page.locator('.fixed.inset-0').innerText()).replace(/\s+/g, ' ').slice(0, 160);
  check('version history available in production', versions > 0, versions + ' version(s) | ' + panelText);

  check('no uncaught browser errors', errors.length === 0, errors.join('; ').slice(0, 150));
} catch (error) {
  check('run completed', false, error.message.slice(0, 200));
} finally {
  if (browser) await browser.close().catch(() => {});
  const failed = checks.filter((c) => !c).length;
  console.log('\n' + (failed === 0 ? 'ALL DEPLOYED CHECKS PASSED' : failed + ' FAILED'));
  process.exitCode = failed === 0 ? 0 : 1;
}
