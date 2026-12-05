import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const base = 'http://127.0.0.1:5173';
const api = 'http://127.0.0.1:3001';
const child = spawn('npm', ['run', 'dev'], { stdio: 'inherit', env: process.env });
let browser;

const liveText = process.env.AI_LIVE_TEST === 'true' || process.env.PERCHANCE_LIVE_TEST === 'true';
const liveImage = process.env.AI_IMAGE_LIVE_TEST === 'true' || process.env.PERCHANCE_IMAGE_LIVE_TEST === 'true';

async function waitFor(url, label) {
  let lastError;
  for (let i = 0; i < 60; i++) {
    try {
      const response = await fetch(url);
      if (response.ok) return response;
      lastError = new Error(label + ' returned HTTP ' + response.status);
    } catch (error) { lastError = error; }
    await delay(1000);
  }
  throw new Error(label + ' did not become ready: ' + lastError);
}

try {
  await waitFor(api + '/api/health', 'API health');
  await waitFor(base, 'Vite app');

  const health = await (await fetch(api + '/api/health')).json();
  if (!health.ok || !String(health.service).startsWith('perchreedsy')) {
    throw new Error('Unexpected API health response: ' + JSON.stringify(health));
  }
  console.log('PASS API health endpoint');

  const textValidation = await fetch(api + '/api/ai/text', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: '' }),
  });
  if (textValidation.status !== 400) throw new Error('Empty text prompt should return HTTP 400, got ' + textValidation.status);
  console.log('PASS text endpoint validation');

  const imageValidation = await fetch(api + '/api/ai/illustrate', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scene: '' }),
  });
  if (imageValidation.status !== 400) throw new Error('Empty illustration scene should return HTTP 400, got ' + imageValidation.status);
  console.log('PASS illustration endpoint validation');

  const methodValidation = await fetch(api + '/api/ai/text');
  if (methodValidation.status !== 404 && methodValidation.status !== 405) {
    throw new Error('GET on the text endpoint should be rejected, got ' + methodValidation.status);
  }
  console.log('PASS text endpoint rejects GET');

  // The local Express development server does not expose the production Worker image-storage route.\n  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /AI writing/i }).click();
  await page.getByRole('heading', { name: /Writing studio/i }).waitFor();
  await page.getByPlaceholder(/Describe the scene/i).waitFor();
  if (pageErrors.length) throw new Error('Browser errors: ' + pageErrors.join('; '));
  console.log('PASS browser app loads and writing panel opens');

  await page.getByRole('button', { name: /Library/i }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'smoke-test-manuscript.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Chapter One\\n\\nA first paragraph with enough text to verify that the imported manuscript reaches the editor.\\n\\n## Chapter Two\\n\\nA second paragraph that should appear in a separate chapter section.'),
  });
  await page.getByText('Imported "smoke test manuscript".').waitFor();
  await page.getByText('smoke test manuscript', { exact: true }).waitFor();
  console.log('PASS Markdown manuscript import creates a separate library book');

  await page.getByRole('button', { name: /Library/i }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'smoke-test-manuscript.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Chapter One\\n\\nA first paragraph with enough text to verify that the imported manuscript reaches the editor.\\n\\n## Chapter Two\\n\\nA second paragraph that should appear in a separate chapter section.'),
  });
  await page.getByText(/Imported "smoke test manuscript"/i).waitFor();
  await page.getByText('smoke test manuscript', { exact: true }).waitFor();
  console.log('PASS Markdown manuscript import creates a new library book');


  if (liveText) {
    const response = await fetch(api + '/api/ai/text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: 'Write one short sentence describing a red fox crossing a snowy forest path. Return clean prose with no commentary.',
      }),
      signal: AbortSignal.timeout(150000),
    });
    const data = await response.json();
    if (!response.ok || typeof data.text !== 'string' || data.text.trim().length < 5) {
      throw new Error('Live Workers AI text test failed: ' + JSON.stringify(data).slice(0, 800));
    }
    console.log('PASS live Workers AI text generation: ' + data.text.trim().slice(0, 180));
  } else {
    console.log('SKIP live Workers AI text generation (AI_LIVE_TEST is not enabled)');
  }

  if (liveImage) {
    const response = await fetch(api + '/api/ai/illustrate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bookTitle: 'PerchReedsy integration test',
        prompt: 'A small red fox stands beneath a snow-covered pine tree at dawn, looking toward a warm golden light in the distant forest.',
        style: 'digital_painting',
      }),
      signal: AbortSignal.timeout(210000),
    });
    const data = await response.json();
    if (!response.ok || (!data.imageUrl && !data.imageDataUrl) || typeof data.prompt !== 'string') {
      throw new Error('Live Workers AI image test failed: ' + JSON.stringify(data).slice(0, 1000));
    }
    console.log(
      'PASS live Workers AI image generation (' + data.model + ', ' + data.steps + ' step, ' +
        (data.imageUrl ? 'stored at ' + data.imageUrl : 'inline base64') + ')',
    );
  } else {
    console.log('SKIP live Workers AI image generation (AI_IMAGE_LIVE_TEST is not enabled)');
  }
} catch (error) {
  console.error('SMOKE TEST FAILED:', error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  child.kill('SIGTERM');
}
