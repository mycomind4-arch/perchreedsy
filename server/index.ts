import express from 'express';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright';

const port = Number(process.env.PORT || 3001);\nconst app = express();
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


let illustrationInProgress = false;

app.post('/api/perchance/illustrate', async (req, res) => {
  const scene = typeof req.body?.scene === 'string' ? req.body.scene.trim() : '';
  const bookTitle = typeof req.body?.bookTitle === 'string' ? req.body.bookTitle.slice(0, 200) : '';
  const style = typeof req.body?.style === 'string' ? req.body.style.slice(0, 80) : 'digital_painting';
  if (!scene) return res.status(400).json({ error: 'Scene text is required.' });
  if (scene.length > 10000) return res.status(413).json({ error: 'Scene text is too long.' });
  if (illustrationInProgress) return res.status(409).json({ error: 'An illustration is already being generated.' });

  illustrationInProgress = true;
  try {
    const promptRequest = [
      'Create ONE production-ready image-generation prompt to illustrate the most visually memorable moment in the supplied fiction scene.',
      'Return only the image prompt, with no labels, quotes, markdown, or explanation.',
      'Describe visible subjects, character appearance, clothing, setting, lighting, composition, camera distance, mood, and important props.',
      'Do not invent text, lettering, captions, watermarks, or details that contradict the scene.',
      'Aim for a polished book interior illustration with a coherent cinematic composition.',
      bookTitle ? 'Book: ' + bookTitle : '',
      'Illustration style: ' + style,
      'Scene: ' + scene,
    ].filter(Boolean).join('\\n\\n');

    const promptResponse = await fetch('http://127.0.0.1:' + port + '/api/perchance/text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: promptRequest }),
    });
    const promptData = await promptResponse.json() as { text?: string; error?: string };
    if (!promptResponse.ok || !promptData.text?.trim()) {
      throw new Error(promptData.error || 'Perchance could not prepare an illustration prompt.');
    }
    const imagePrompt = promptData.text.trim().replace(/^["'`]+|["'`]+$/g, '').slice(0, 7000);

    const imageEndpoint = process.env.PERCHANCE_IMAGE_API_URL || 'http://127.0.0.1:8000/v1/images/generations';
    const imageHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    if (process.env.PERCHANCE_IMAGE_API_KEY) imageHeaders.Authorization = 'Bearer ' + process.env.PERCHANCE_IMAGE_API_KEY;
    const imageResponse = await fetch(imageEndpoint, {
      method: 'POST',
      headers: imageHeaders,
      body: JSON.stringify({
        model: process.env.PERCHANCE_IMAGE_MODEL || 'perchance-image',
        prompt: imagePrompt,
        size: '1024x1024',
        response_format: 'b64_json',
        extra_body: { style, ratio: '1:1' },
      }),
      signal: AbortSignal.timeout(180000),
    });
    const imageData = await imageResponse.json().catch(() => ({})) as {
      data?: Array<{ url?: string; b64_json?: string; revised_prompt?: string }>;
      error?: string | { message?: string };
    };
    if (!imageResponse.ok) {
      const detail = typeof imageData.error === 'string' ? imageData.error : imageData.error?.message;
      throw new Error(detail || 'Image service returned HTTP ' + imageResponse.status + '.');
    }
    const image = imageData.data?.[0];
    if (!image?.url && !image?.b64_json) {
      throw new Error('Image service responded but did not return an image URL or base64 image. Check its API response format.');
    }
    res.json({
      prompt: imagePrompt,
      imageUrl: image.url || null,
      imageDataUrl: image.b64_json ? 'data:image/png;base64,' + image.b64_json : null,
      provider: 'Perchance',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown illustration error.';
    res.status(502).json({ error: message });
  } finally {
    illustrationInProgress = false;
  }
});

const port = Number(process.env.PORT || 3001);
app.listen(port, '127.0.0.1', () => {
  console.log('PerchReedsy API listening on http://127.0.0.1:' + port);
});
