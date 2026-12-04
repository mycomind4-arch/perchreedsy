import { chromium } from 'playwright';
import { setTimeout as delay } from 'node:timers/promises';

const base = 'https://perchreedsy.mycomind4.workers.dev';
const checks = [];
function check(name, passed, detail = '') {
  checks.push({ name, passed });
  console.log((passed ? 'PASS ' : 'FAIL ') + name + (detail ? ' :: ' + detail : ''));
}

let browser;
try {
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(base, { waitUntil: 'networkidle' });
  await page.getByText('Chapter 1', { exact: true }).first().click();
  await page.locator('.prose-editor').waitFor();
  check('deployed app loads and opens a chapter', true);

  await page.getByRole('button', { name: /AI writing/i }).click();
  await page.getByPlaceholder(/Describe the scene/i).fill(
    'A lighthouse keeper finds a brass key among old logbooks at dusk. Write 40 words.',
  );
  await page.getByRole('button', { name: /Generate draft/i }).click();

  // Wait for the generated illustration to render in the panel.
  const illustration = page.locator('img[alt="Generated illustration for this scene"]');
  await illustration.waitFor({ timeout: 120000 });
  const src = await illustration.getAttribute('src');
  check('illustration comes back as a stored URL, not inline base64', Boolean(src && src.startsWith('/api/images/')), String(src).slice(0, 60));

  const status = await page.evaluate(async (url) => {
    const response = await fetch(url);
    return { status: response.status, type: response.headers.get('content-type'), bytes: (await response.blob()).size };
  }, src);
  check('stored image is served from the same origin', status.status === 200 && String(status.type).startsWith('image/'), `${status.status} ${status.type} ${status.bytes}b`);

  await page.getByRole('button', { name: /Insert illustration at cursor/i }).click();
  await delay(500);
  const insertedSrc = await page.locator('.prose-editor img').first().getAttribute('src');
  check('inserted illustration is a short URL in the manuscript', Boolean(insertedSrc && insertedSrc.startsWith('/api/images/')), String(insertedSrc).slice(0, 60));

  await delay(1600); // let the autosave reach IndexedDB
  const storedLength = await page.evaluate(() => new Promise((resolve) => {
    const request = indexedDB.open('keyval-store');
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('keyval', 'readonly');
      const get = tx.objectStore('keyval').get('book-editor-storage');
      get.onsuccess = () => resolve(get.result ? String(get.result).length : -1);
      get.onerror = () => resolve(-1);
    };
    request.onerror = () => resolve(-1);
  }));
  check(
    'manuscript payload stays small after inserting an image',
    storedLength > 0 && storedLength < 60000,
    `persisted bytes: ${storedLength} (was ~770,000 per inline illustration)`,
  );

  check('no uncaught browser errors', errors.length === 0, errors.join('; ').slice(0, 200));
} catch (error) {
  check('live run completed', false, error instanceof Error ? error.message.slice(0, 300) : String(error));
} finally {
  if (browser) await browser.close().catch(() => {});
  const failed = checks.filter((c) => !c.passed);
  console.log('\n' + (failed.length === 0 ? 'ALL LIVE CHECKS PASSED' : failed.length + ' LIVE CHECK(S) FAILED'));
  process.exitCode = failed.length === 0 ? 0 : 1;
}
