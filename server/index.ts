import express from 'express';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright';

const app = express();
app.use(express.json({ limit: '1mb' }));

let generationInProgress = false;

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'perchreedsy-local', perchanceTextBridge: 'configured' });
});

app.post('/api/perchance/text', async (req, res) => {
  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  if (!prompt) return res.status(400).json({ error: 'A non-empty prompt is required.' });
  if (prompt.length > 14000) return res.status(413).json({ error: 'Prompt is too long (14,000 character limit).' });
  if (generationInProgress) return res.status(409).json({ error: 'A Perchance generation is already running. Try again when it finishes.' });

  generationInProgress = true;
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    });
    const page = await context.newPage();
    page.setDefaultTimeout(45000);

    const verifyUrl = 'https://text-generation.perchance.org/api/verifyUser?thread=0&__cacheBust=' + Math.random();
    const verifyResponse = await page.goto(verifyUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    const verifyText = verifyResponse ? await verifyResponse.text() : await page.locator('body').innerText();
    let userKey = '';
    try {
      const parsed = JSON.parse(verifyText);
      userKey = typeof parsed.userKey === 'string' ? parsed.userKey : '';
    } catch {
      userKey = verifyText.match(/"userKey"\s*:\s*"([^"]+)"/)?.[1] ?? '';
    }
    if (!userKey) {
      if (verifyText.includes('too_many_requests')) throw new Error('Perchance is rate-limiting new sessions. Wait a while and try again.');
      throw new Error('Perchance did not provide a text-generation session key. Its verification flow may have changed or may be temporarily unavailable.');
    }

    const requestId = 'aiTextCompletion' + randomBytes(8).toString('hex');
    const url = 'https://text-generation.perchance.org/api/generate?userKey=' + encodeURIComponent(userKey) + '&requestId=' + requestId + '&__cacheBust=' + Math.random();
    const body = {
      generatorName: 'ai-text-generator',
      instruction: prompt,
      instructionTokenCount: 1,
      startWith: '',
      startWithTokenCount: 1,
      stopSequences: [],
    };

    const generated = await page.evaluate(async ({ requestUrl, requestBody }) => {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 120000);
      try {
        const response = await fetch(requestUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestBody),
          signal: controller.signal,
        });
        const raw = await response.text();
        return { ok: response.ok, status: response.status, raw };
      } finally {
        window.clearTimeout(timer);
      }
    }, { requestUrl: url, requestBody: body });

    if (!generated.ok) throw new Error('Perchance returned HTTP ' + generated.status + '.');
    const chunks: string[] = [];
    for (const line of generated.raw.split(/\r?\n/)) {
      if (line.startsWith('t:')) {
        const value = line.slice(2);
        try { chunks.push(JSON.parse(value)); } catch { chunks.push(value); }
      } else if (line.startsWith('data:')) {
        break;
      }
    }
    const text = chunks.join('').trim();
    if (!text) {
      const detail = generated.raw.slice(0, 400).trim();
      throw new Error(detail || 'Perchance completed without returning text.');
    }
    res.json({ text, provider: 'Perchance', unofficial: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown Perchance bridge error.';
    const browserHint = /executable|browser.*install/i.test(message)
      ? ' Install the browser with: npx playwright install chromium'
      : '';
    res.status(502).json({ error: message + browserHint });
  } finally {
    if (browser) await browser.close().catch(() => {});
    generationInProgress = false;
  }
});

const port = Number(process.env.PORT || 3001);
app.listen(port, '127.0.0.1', () => {
  console.log('PerchReedsy API listening on http://127.0.0.1:' + port);
});
