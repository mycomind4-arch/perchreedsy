import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const base = 'http://127.0.0.1:5173';
const api = 'http://127.0.0.1:3001';
const child = spawn('npm', ['run', 'dev'], { stdio: 'inherit', env: process.env });
let browser;
let imageWorker;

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
  if (!health.ok || health.service !== 'perchreedsy-local') {
    throw new Error('Unexpected API health response: ' + JSON.stringify(health));
  }
  console.log('PASS API health endpoint');

  const textValidation = await fetch(api + '/api/perchance/text', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: '' }),
  });
  if (textValidation.status !== 400) throw new Error('Empty text prompt should return HTTP 400, got ' + textValidation.status);
  console.log('PASS text endpoint validation');

  const imageValidation = await fetch(api + '/api/perchance/illustrate', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scene: '' }),
  });
  if (imageValidation.status !== 400) throw new Error('Empty illustration scene should return HTTP 400, got ' + imageValidation.status);
  console.log('PASS illustration endpoint validation');

  const browserOptions = { headless: true };
  if (process.env.CHROME_PATH) browserOptions.executablePath = process.env.CHROME_PATH;
  browser = await chromium.launch(browserOptions);
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.route('**/api/perchance/verification/status*', async route => {
    const service = new URL(route.request().url()).searchParams.get('service') || 'text';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ service, verified: true, process_running: false }),
    });
  });
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /Perchance AI/i }).click();
  await page.getByRole('heading', { name: /Perchance writing studio/i }).waitFor();
  await page.getByPlaceholder(/Describe the scene/i).waitFor();
  await page.getByRole('button', { name: 'Check connections' }).click();
  await page.getByText('Text: Connected').waitFor();
  await page.getByText('Images: Connected').waitFor();
  if (pageErrors.length) throw new Error('Browser errors: ' + pageErrors.join('; '));
  console.log('PASS browser app loads and Perchance writing panel opens');
  await page.getByText('Chapter 1', { exact: true }).first().click();
  await page.locator('.prose-editor').waitFor();
  await page.locator('.prose-editor').click();
  await page.route('**/api/perchance/text', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ text: 'First generated paragraph.\n\nSecond generated paragraph.\n\nThird generated paragraph.' }),
  }));
  await page.getByRole('checkbox', { name: /Automatically generate a matching illustration/i }).uncheck();
  await page.getByPlaceholder(/Describe the scene/i).fill('Write a short scene in three paragraphs.');
  await page.getByRole('button', { name: 'Generate draft' }).click();
  await page.locator('.whitespace-pre-wrap').waitFor();
  const draftPreview = await page.locator('.whitespace-pre-wrap').first().innerText();
  if (!draftPreview.includes('First generated paragraph.') || !draftPreview.includes('Third generated paragraph.')) {
    throw new Error('Mock Perchance response did not appear in the draft preview: ' + draftPreview);
  }
  await page.getByRole('button', { name: /Insert at saved cursor/i }).click();
  for (const paragraph of ['First generated paragraph.', 'Second generated paragraph.', 'Third generated paragraph.']) {
    await page.locator('.prose-editor p').filter({ hasText: paragraph }).waitFor();
  }
  const manuscriptText = await page.locator('.prose-editor').innerText();
  if (!['First generated paragraph.', 'Second generated paragraph.', 'Third generated paragraph.'].every(text => manuscriptText.includes(text))) {
    throw new Error('Generated paragraphs were not inserted into the manuscript.');
  }
  console.log('PASS mocked Perchance draft inserts as separate manuscript paragraphs');
  await page.route('**/api/perchance/illustrate', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      prompt: 'A cinematic red fox illustration in a snowy forest.',
      imageDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL+7AAAAABJRU5ErkJggg==',
    }),
  }));
  await page.getByRole('checkbox', { name: /Automatically generate a matching illustration/i }).check();
  await page.getByPlaceholder(/Describe the scene/i).fill('Create a short fox scene and illustrate it.');
  await page.getByRole('button', { name: 'Generate draft' }).click();
  await page.getByAltText('Generated illustration for this scene').waitFor();
  await page.getByRole('button', { name: /Insert illustration at cursor/i }).click();
  await page.locator('.prose-editor img').waitFor();
  console.log('PASS mocked background illustration displays and inserts into the manuscript');

  if (process.env.PERCHANCE_IMAGE_LIVE_TEST === 'true') {
    imageWorker = spawn('python', ['-m', 'uvicorn', 'app:app', '--host', '127.0.0.1', '--port', '8000'], {
      cwd: new URL('../image_worker/', import.meta.url),
      stdio: 'inherit',
      env: process.env,
    });
    await waitFor('http://127.0.0.1:8000/health', 'Perchance image worker');
    console.log('PASS local image worker health endpoint');
  }

  if (process.env.PERCHANCE_LIVE_TEST === 'true') {
    const response = await fetch(api + '/api/perchance/text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Write exactly one short sentence describing a red fox crossing a snowy forest path. Return only the sentence.' }),
      signal: AbortSignal.timeout(300000),
    });
    const data = await response.json();
    if (!response.ok || typeof data.text !== 'string' || data.text.trim().length < 5) {
      throw new Error('Live Perchance text test failed: ' + JSON.stringify(data));
    }
    console.log('PASS live Perchance text generation: ' + data.text.trim().slice(0, 180));
  } else {
    console.log('SKIP live Perchance text generation (PERCHANCE_LIVE_TEST is not enabled)');
  }

  if (process.env.PERCHANCE_IMAGE_LIVE_TEST === 'true') {
    const response = await fetch(api + '/api/perchance/illustrate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bookTitle: 'PerchReedsy integration test',
        scene: 'A small red fox stands beneath a snow-covered pine tree at dawn, looking toward a warm golden light in the distant forest.',
        style: 'digital_painting',
      }),
      signal: AbortSignal.timeout(210000),
    });
    const data = await response.json();
    if (!response.ok || (!data.imageDataUrl && !data.imageUrl) || typeof data.prompt !== 'string') {
      throw new Error('Live Perchance image test failed: ' + JSON.stringify(data).slice(0, 1000));
    }
    console.log('PASS live Perchance image generation; returned ' + (data.imageDataUrl ? 'base64 image data' : 'image URL'));
  } else {
    console.log('SKIP live Perchance image generation (PERCHANCE_IMAGE_LIVE_TEST is not enabled)');
  }

  if (process.env.PERCHANCE_IMAGE_LIVE_TEST === 'true') {
    const response = await fetch(api + '/api/perchance/illustrate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bookTitle: 'PerchReedsy live test',
        style: 'digital_painting',
        scene: 'A red fox standing on a snowy forest path at sunrise, warm light filtering through pine trees.',
      }),
      signal: AbortSignal.timeout(480000),
    });
    const data = await response.json();
    if (!response.ok || !(data.imageDataUrl || data.imageUrl)) {
      throw new Error('Live Perchance illustration test failed: ' + JSON.stringify(data));
    }
    console.log('PASS live Perchance illustration generation');
  } else {
    console.log('SKIP live illustration generation (PERCHANCE_IMAGE_LIVE_TEST is not enabled)');
  }
} catch (error) {
  console.error('SMOKE TEST FAILED:', error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  child.kill('SIGTERM');
  if (imageWorker) imageWorker.kill('SIGTERM');
}
