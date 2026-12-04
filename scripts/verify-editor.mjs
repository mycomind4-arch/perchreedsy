import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const base = 'http://127.0.0.1:5173';
const api = 'http://127.0.0.1:3001';
const child = spawn('npm', ['run', 'dev'], { stdio: 'ignore', env: process.env });
let browser;

const checks = [];
function check(name, passed, detail = '') {
  checks.push({ name, passed, detail });
  console.log((passed ? 'PASS ' : 'FAIL ') + name + (detail ? ' :: ' + detail : ''));
}

async function waitFor(url, label) {
  for (let i = 0; i < 60; i++) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch { /* retry */ }
    await delay(1000);
  }
  throw new Error(label + ' never became ready');
}

async function openChapter(page) {
  await page.getByText('Chapter 1', { exact: true }).first().click();
  await page.locator('.prose-editor').waitFor();
}

async function editorText(page) {
  return (await page.locator('.prose-editor').innerText()).trim();
}

try {
  await waitFor(api + '/api/health', 'API');
  await waitFor(base, 'Vite');

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(base, { waitUntil: 'networkidle' });
  await openChapter(page);

  // 1. Typing autosaves and the status bar says so.
  await page.locator('.prose-editor').click();
  await page.keyboard.type('The lantern room smelled of salt and cold brass.');
  await delay(1600);
  const savedLabel = await page.getByText(/Saved (just now|now|\d+s ago)/).first().textContent().catch(() => '');
  check('save indicator reports a completed save', Boolean(savedLabel), savedLabel || 'no label');

  // 2. Undo still works normally inside a section.
  await page.keyboard.press('Control+z');
  await delay(300);
  const afterUndo = await editorText(page);
  check('undo works inside a section', !afterUndo.includes('lantern room'), afterUndo.slice(-40));

  // 3. An edit made right before a section switch is not lost.
  await page.keyboard.type('The lantern room smelled of salt and cold brass.');
  await delay(1600);
  await page.keyboard.type(' FLUSHCHECK');
  await page.getByText('Title Page', { exact: true }).first().click();
  await openChapter(page);
  const afterSwitch = await editorText(page);
  check('edit typed <1s before switching sections survives', afterSwitch.includes('FLUSHCHECK'), afterSwitch.slice(-40));

  // 4. The saved text survives a reload (it reached IndexedDB, not just memory).
  await delay(1600);
  await page.reload({ waitUntil: 'networkidle' });
  await openChapter(page);
  const afterReload = await editorText(page);
  check('manuscript persists across reload', afterReload.includes('lantern room'), afterReload.slice(0, 60));
  check('the flushed edit survived the reload too', afterReload.includes('FLUSHCHECK'), afterReload.slice(-40));

  // 5. Version history lists versions and can restore one.
  await page.getByRole('button', { name: /History/i }).click();
  await page.getByText('Version history').waitFor({ timeout: 5000 });
  const restoreButtons = page.getByRole('button', { name: /Restore/i });
  const restoreCount = await restoreButtons.count();
  check('history panel lists saved versions', restoreCount > 0, restoreCount + ' version(s)');
  await restoreButtons.first().click();
  await delay(300);
  const afterRestore = await editorText(page);
  check('restoring a version keeps the editor intact', afterRestore.length > 0, afterRestore.slice(0, 40));

  check('no uncaught browser errors', errors.length === 0, errors.join('; ').slice(0, 200));
} catch (error) {
  check('test run completed', false, error instanceof Error ? error.message : String(error));
} finally {
  if (browser) await browser.close().catch(() => {});
  child.kill('SIGTERM');
  const failed = checks.filter((c) => !c.passed);
  console.log('\n' + (failed.length === 0 ? 'ALL CHECKS PASSED' : failed.length + ' CHECK(S) FAILED'));
  process.exitCode = failed.length === 0 ? 0 : 1;
}
