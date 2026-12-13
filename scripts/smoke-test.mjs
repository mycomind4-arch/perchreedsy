import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';

const base = 'http://127.0.0.1:5173';
const api = 'http://127.0.0.1:3001';
const child = spawn('npm', ['run', 'dev'], { stdio: 'inherit', env: process.env });
let browser;

const liveText = process.env.AI_LIVE_TEST === 'true' || process.env.PERCHANCE_LIVE_TEST === 'true';
const liveImage = process.env.AI_IMAGE_LIVE_TEST === 'true' || process.env.PERCHANCE_IMAGE_LIVE_TEST === 'true';
const systemChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browserExecutable = process.env.CHROME_PATH || (existsSync(systemChrome) ? systemChrome : undefined);

function makePdfFixture() {
  const newline = String.fromCharCode(10);
  const pageOne = [
    'BT /F1 10 Tf 72 760 Td (THE THRESHOLD OF CONSCIOUS EVOLUTION) Tj ET',
    'BT /F1 18 Tf 72 720 Td (CHAPTER ONE) Tj ET',
    'BT /F1 12 Tf 72 680 Td (A first paragraph extracted from the sample PDF.) Tj ET',
    'BT /F1 12 Tf 72 650 Td (A second paragraph remains in the same chapter.) Tj ET',
  ].join(newline);
  const pageTwo = [
    'BT /F1 10 Tf 72 760 Td (THE THRESHOLD OF CONSCIOUS EVOLUTION) Tj ET',
    'BT /F1 12 Tf 72 720 Td (A third paragraph is extracted from page two.) Tj ET',
    'BT /F1 14 Tf 72 680 Td (Conclusion — The Becoming) Tj ET',
    'BT /F1 12 Tf 72 650 Td (The final paragraph remains under the conclusion heading.) Tj ET',
    'BT /F1 10 Tf 72 30 Td (105) Tj ET',
    'q 24 0 0 24 500 500 cm /Im0 Do Q',
  ].join(newline);
  const objects = [
    `1 0 obj${newline}<< /Type /Catalog /Pages 2 0 R >>${newline}endobj${newline}`,
    `2 0 obj${newline}<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>${newline}endobj${newline}`,
    `3 0 obj${newline}<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>${newline}endobj${newline}`,
    `4 0 obj${newline}<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>${newline}endobj${newline}`,
    `5 0 obj${newline}<< /Length ${Buffer.byteLength(pageOne)} >>${newline}stream${newline}${pageOne}${newline}endstream${newline}endobj${newline}`,
    `6 0 obj${newline}<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> /XObject << /Im0 8 0 R >> >> /Contents 7 0 R >>${newline}endobj${newline}`,
    `7 0 obj${newline}<< /Length ${Buffer.byteLength(pageTwo)} >>${newline}stream${newline}${pageTwo}${newline}endstream${newline}endobj${newline}`,
    `8 0 obj${newline}<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length 25 >>${newline}stream${newline}FF000000FF000000FFFFFFFF>${newline}endstream${newline}endobj${newline}`,
    `9 0 obj${newline}<< /Title (The Threshold of Conscious Evolution) /Author (Shane Churchill) >>${newline}endobj${newline}`,
  ];
  let source = `%PDF-1.4${newline}`;
  const offsets = [0];
  for (const object of objects) {
    offsets.push(Buffer.byteLength(source, 'binary'));
    source += object;
  }
  const xrefOffset = Buffer.byteLength(source, 'binary');
  source += `xref${newline}0 10${newline}0000000000 65535 f ${newline}`;
  source += offsets.slice(1).map(offset => String(offset).padStart(10, '0') + ` 00000 n ${newline}`).join('');
  source += `trailer${newline}<< /Size 10 /Root 1 0 R /Info 9 0 R >>${newline}startxref${newline}${xrefOffset}${newline}%%EOF`;
  return Buffer.from(source, 'binary');
}


function makeScannedPdfFixture(imageBytes) {
  const newline = String.fromCharCode(10);
  const content = Buffer.from(['q', '612 0 0 792 0 0 cm', '/Im0 Do', 'Q', ''].join(newline));
  const imageHeader = Buffer.from(
    '4 0 obj' + newline
      + '<< /Type /XObject /Subtype /Image /Width 1600 /Height 2000 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '
      + imageBytes.length + ' >>' + newline + 'stream' + newline,
  );
  const imageObject = Buffer.concat([imageHeader, imageBytes, Buffer.from(newline + 'endstream' + newline + 'endobj' + newline)]);
  const contentHeader = Buffer.from('5 0 obj' + newline + '<< /Length ' + content.length + ' >>' + newline + 'stream' + newline);
  const contentStream = Buffer.concat([contentHeader, content, Buffer.from('endstream' + newline + 'endobj' + newline)]);
  const objects = [
    Buffer.from('1 0 obj' + newline + '<< /Type /Catalog /Pages 2 0 R >>' + newline + 'endobj' + newline),
    Buffer.from('2 0 obj' + newline + '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' + newline + 'endobj' + newline),
    Buffer.from('3 0 obj' + newline + '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>' + newline + 'endobj' + newline),
    imageObject,
    contentStream,
  ];
  const parts = [Buffer.from('%PDF-1.4' + newline)];
  const offsets = [0];
  let length = parts[0].length;
  for (const object of objects) {
    offsets.push(length);
    parts.push(object);
    length += object.length;
  }
  const xrefOffset = length;
  const xref = 'xref' + newline + '0 6' + newline + '0000000000 65535 f ' + newline
    + offsets.slice(1).map((offset) => String(offset).padStart(10, '0') + ' 00000 n ' + newline).join('');
  parts.push(Buffer.from(xref + 'trailer' + newline + '<< /Size 6 /Root 1 0 R >>' + newline + 'startxref' + newline + xrefOffset + newline + '%%EOF'));
  return Buffer.concat(parts);
}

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

  // The local Express development server does not expose the production Worker image-storage route.
  browser = await chromium.launch({ headless: true, ...(browserExecutable ? { executablePath: browserExecutable } : {}) });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /AI writing/i }).click();
  await page.getByRole('heading', { name: /Writing studio/i }).waitFor();
  await page.getByPlaceholder(/Describe the scene/i).waitFor();
  if (pageErrors.length) throw new Error('Browser errors: ' + pageErrors.join('; '));
  console.log('PASS browser app loads and writing panel opens');

  await page.getByRole('button', { name: /Library/i }).click();
  const ocrLanguageSelect = page.getByLabel('OCR language for scanned PDFs');
  await ocrLanguageSelect.selectOption('eng');
  if (await ocrLanguageSelect.inputValue() !== 'eng') throw new Error('OCR language selector did not retain English');
  console.log('PASS OCR language selector is available in the library');
  await page.locator('input[type="file"]').last().setInputFiles({
    name: 'smoke-test-manuscript.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(['# Chapter One', '', 'A first paragraph with enough text to verify that the imported manuscript reaches the editor.', '', '## Chapter Two', '', 'A second paragraph that should appear in a separate chapter section.'].join(String.fromCharCode(10))),
  });
  await page.getByText('Imported 1 book.').waitFor();
  console.log('PASS Markdown manuscript import creates a separate library book');

  await page.locator('input[type="file"]').last().setInputFiles({
    name: 'smoke-test-manuscript.pdf',
    mimeType: 'application/pdf',
    buffer: makePdfFixture(),
  });
  await page.getByText(/Imported 1 book.*Extracted 2 PDF pages/).waitFor();
  console.log('PASS PDF import extracts page text and creates a separate book');

  await page.getByRole('button', { name: /Close library/i }).click();
  await page.getByRole('heading', { name: 'CHAPTER ONE' }).waitFor();
  await page.getByText(/A first paragraph extracted from the sample PDF/).waitFor();
  await page.getByText(/A third paragraph is extracted from page two/).waitFor();
  await page.getByText('The Threshold of Conscious Evolution').waitFor();
  if (await page.getByPlaceholder('Author name').inputValue() !== 'Shane Churchill') throw new Error('PDF author metadata was not imported');
  if (await page.locator('.ProseMirror img').count() < 1) throw new Error('Embedded PDF illustration was not inserted into the manuscript');
  await page.getByText('2 sections').waitFor();
  if (await page.getByText('105', { exact: true }).count() !== 0) throw new Error('PDF footer page number leaked into manuscript text');
  console.log('PASS repeated top-margin running headers and numeric page footers are ignored');
  await page.getByText('Conclusion The Becoming').waitFor();
  console.log('PASS conclusion headings are detected as a separate section');
  console.log('PASS PDF metadata supplies the title and author identity');
  console.log('PASS embedded PDF illustration is preserved as an editable manuscript image');
  console.log('PASS PDF text from both pages appears in the editable manuscript');
  await page.getByRole('button', { name: /Library/i }).click();
  const scannedJpeg = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 2000;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not create scanned-PDF fixture image');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#111111';
    context.textBaseline = 'top';
    context.font = 'bold 92px Arial';
    context.fillText('CHAPTER TWO', 130, 180);
    context.font = '48px Arial';
    context.fillText('At the edge of the quiet town, an old house stood', 130, 430);
    context.fillText('beneath the trees. Every morning, sunlight crossed', 130, 520);
    context.fillText('the windows and warmed the dusty wooden floor.', 130, 610);
    context.fillText('Elena opened the door and listened to the wind', 130, 700);
    context.fillText('moving gently through the garden.', 130, 790);
    return canvas.toDataURL('image/jpeg', 0.94).split(',')[1];
  });
  await page.locator('input[type="file"]').last().setInputFiles({
    name: 'scanned-manuscript.pdf',
    mimeType: 'application/pdf',
    buffer: makeScannedPdfFixture(Buffer.from(scannedJpeg, 'base64')),
  });
  await page.getByRole('status').waitFor({ state: 'visible', timeout: 10000 });
  console.log('PASS import progress indicator appears while OCR is running');
  await page.getByText(/OCR recognized 1 scanned page/i).waitFor({ timeout: 120000 });
  console.log('PASS OCR recognizes a scanned PDF page and creates an editable book');
  await page.getByRole('button', { name: /Close library/i }).click();
  console.log('OCR editor content:', (await page.locator('body').innerText()).slice(-1400));
  await page.getByText(/At the edge of the quiet/).waitFor();
  if (await page.locator('img[alt="Cover"]').count() < 1) throw new Error('Scanned PDF cover artwork was not preserved');
  console.log('PASS scanned PDF page artwork is preserved as the book cover');
  console.log('PASS OCR text appears in the editable manuscript');

  await page.getByRole('button', { name: /^Review$/i }).click();
  await page.getByRole('heading', { name: /Manuscript review/i }).waitFor();
  await page.getByRole('heading', { name: /Structural checks/i }).waitFor();
  await page.getByRole('heading', { name: /Book bible & continuity memory/i }).waitFor();
  console.log('PASS manuscript review dashboard opens for imported book');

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
