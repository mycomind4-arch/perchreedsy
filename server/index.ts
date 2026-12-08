import express from 'express';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright';
import {
  DEFAULT_IMAGE_MODEL,
  DEFAULT_IMAGE_STEPS,
  DEFAULT_TEXT_MODEL,
  ILLUSTRATION_SYSTEM_PROMPT,
  MAX_PROMPT_LENGTH,
  MAX_SCENE_LENGTH,
  TEXT_SYSTEM_PROMPT,
  buildFinalImagePrompt,
  buildImagePromptRequest,
  clampSteps,
  cleanImagePrompt,
  extractText,
  parseStructured,
  withImagePromptInstruction,
} from '../shared/ai';

const port = Number(process.env.PORT || 3001);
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
    ].filter(Boolean).join('\n\n');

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


/* ---------------------------------------------------------------------------
 * Workers AI routes (production path).
 *
 * The deployed Worker calls the AI binding directly (worker/index.ts). The local
 * dev server has no binding, so it uses the same models through the Cloudflare
 * REST API. Both expose the identical JSON contract to the browser.
 * ------------------------------------------------------------------------- */

const cfAccountId = process.env.CLOUDFLARE_ACCOUNT_ID || '';
const cfApiToken = process.env.CLOUDFLARE_API_TOKEN || '';
const textModel = process.env.TEXT_MODEL || DEFAULT_TEXT_MODEL;
const imageModel = process.env.IMAGE_MODEL || DEFAULT_IMAGE_MODEL;
const imageSteps = clampSteps(process.env.IMAGE_STEPS || DEFAULT_IMAGE_STEPS);

async function runWorkersAi(model: string, inputs: unknown): Promise<unknown> {
  if (!cfAccountId || !cfApiToken) {
    throw new Error('Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN to use Workers AI from the local dev server.');
  }
  const response = await fetch(
    'https://api.cloudflare.com/client/v4/accounts/' + cfAccountId + '/ai/run/' + model,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfApiToken },
      body: JSON.stringify(inputs),
      signal: AbortSignal.timeout(180000),
    },
  );
  const data = await response.json().catch(() => ({})) as {
    success?: boolean;
    result?: unknown;
    errors?: Array<{ message?: string }>;
  };
  if (!response.ok || data.success === false) {
    throw new Error(data.errors?.[0]?.message || 'Workers AI returned HTTP ' + response.status + '.');
  }
  return data.result;
}

app.get('/api/ai/health', (_req, res) => {
  res.json({ ok: true, service: 'perchreedsy', provider: 'Workers AI (REST)', textModel, imageModel, imageSteps });
});

app.post('/api/ai/text', async (req, res) => {
  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  if (!prompt) return res.status(400).json({ error: 'A non-empty prompt is required.' });
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return res.status(413).json({ error: 'Prompt is too long (' + MAX_PROMPT_LENGTH.toLocaleString('en-US') + ' character limit).' });
  }
  try {
    const maxTokens = typeof req.body?.maxTokens === 'number' ? Math.min(4000, Math.max(200, Math.floor(req.body.maxTokens))) : 1400;
    const raw = await runWorkersAi(textModel, {
      messages: [
        { role: 'system', content: TEXT_SYSTEM_PROMPT },
        { role: 'user', content: req.body?.includeImagePrompt === false ? prompt : withImagePromptInstruction(prompt) },
      ],
      max_tokens: maxTokens,
    });
    const parsed = parseStructured(extractText(raw));
    if (!parsed.text) return res.status(502).json({ error: 'The model returned an empty response. Try again.' });
    res.json({ text: parsed.text, imagePrompt: parsed.imagePrompt, provider: 'Workers AI', model: textModel });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : 'Workers AI text generation failed.' });
  }
});

app.post('/api/ai/illustrate', async (req, res) => {
  const suppliedPrompt = typeof req.body?.prompt === 'string' ? cleanImagePrompt(req.body.prompt) : '';
  const scene = typeof req.body?.scene === 'string' ? req.body.scene.trim() : '';
  const bookTitle = typeof req.body?.bookTitle === 'string' ? req.body.bookTitle.slice(0, 200) : '';
  const style = typeof req.body?.style === 'string' ? req.body.style.slice(0, 80) : 'digital_painting';
  if (!suppliedPrompt && !scene) return res.status(400).json({ error: 'An image prompt or scene text is required.' });
  if (scene.length > MAX_SCENE_LENGTH) return res.status(413).json({ error: 'Scene text is too long.' });
  try {
    let imagePrompt = suppliedPrompt;
    if (!imagePrompt) {
      const raw = await runWorkersAi(textModel, {
        messages: [
          { role: 'system', content: ILLUSTRATION_SYSTEM_PROMPT },
          { role: 'user', content: buildImagePromptRequest({ scene, bookTitle, style }) },
        ],
        max_tokens: 260,
      });
      imagePrompt = cleanImagePrompt(extractText(raw)).slice(0, 1200);
    }
    if (!imagePrompt) return res.status(502).json({ error: 'Could not prepare an illustration prompt.' });

    const finalPrompt = buildFinalImagePrompt(imagePrompt, style, bookTitle);
    const raw = await runWorkersAi(imageModel, { prompt: finalPrompt, steps: imageSteps }) as { image?: string } | string;
    const base64 = typeof raw === 'string' ? raw : raw?.image;
    if (!base64) return res.status(502).json({ error: 'Workers AI returned no image data.' });

    res.json({
      prompt: imagePrompt,
      imageDataUrl: 'data:image/jpeg;base64,' + base64,
      provider: 'Workers AI',
      model: imageModel,
      steps: imageSteps,
    });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : 'Workers AI image generation failed.' });
  }
});

app.listen(port, '127.0.0.1', () => {
  console.log('PerchReedsy API listening on http://127.0.0.1:' + port);
});
