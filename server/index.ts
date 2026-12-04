import express from 'express';

const port = Number(process.env.PORT || 3001);
const app = express();
app.use(express.json({ limit: '1mb' }));

let generationInProgress = false;

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'perchreedsy-local', perchanceTextBridge: 'configured' });
});

app.post('/api/perchance/verification/start', async (req, res) => {
  const service = req.body?.service === 'image' ? 'image' : req.body?.service === 'text' ? 'text' : null;
  if (!service) return res.status(400).json({ error: 'Service must be text or image.' });
  try {
    const response = await fetch('http://127.0.0.1:8000/v1/verification/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ service }),
      signal: AbortSignal.timeout(10000),
    });
    const data = await response.json().catch(() => ({})) as { status?: string; message?: string; detail?: string; error?: string };
    if (!response.ok) return res.status(response.status).json({ error: data.detail || data.error || 'Could not start Perchance verification.' });
    res.json(data);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown verification error.';
    res.status(502).json({ error: message + (/ECONNREFUSED|fetch failed/i.test(message) ? ' Start the local Perchance worker first.' : '') });
  }
});

app.get('/api/perchance/verification/status', async (req, res) => {
  const service = req.query.service === 'image' ? 'image' : req.query.service === 'text' ? 'text' : null;
  if (!service) return res.status(400).json({ error: 'Service must be text or image.' });
  try {
    const response = await fetch('http://127.0.0.1:8000/v1/verification/status?service=' + service, {
      signal: AbortSignal.timeout(10000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return res.status(response.status).json({ error: data.detail || 'Could not read Perchance verification status.' });
    res.json(data);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown verification status error.';
    res.status(502).json({ error: message });
  }
});

app.post('/api/perchance/text', async (req, res) => {
  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  if (!prompt) return res.status(400).json({ error: 'A non-empty prompt is required.' });
  if (prompt.length > 14000) return res.status(413).json({ error: 'Prompt is too long (14,000 character limit).' });

  try {
    const workerEndpoint = process.env.PERCHANCE_TEXT_API_URL || 'http://127.0.0.1:8000/v1/text/generations';
    const response = await fetch(workerEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt }),
      signal: AbortSignal.timeout(300000),
    });
    const data = await response.json().catch(() => ({})) as { text?: string; error?: string; detail?: string };
    if (!response.ok) {
      throw new Error(data.error || data.detail || 'Perchance text worker returned HTTP ' + response.status + '.');
    }
    if (!data.text?.trim()) throw new Error('Perchance returned an empty text response.');
    res.json({ text: data.text.trim(), provider: 'Perchance', unofficial: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown Perchance bridge error.';
    const workerHint = /ECONNREFUSED|fetch failed/i.test(message)
      ? ' Start the local Perchance worker with: cd image_worker && uvicorn app:app --host 127.0.0.1 --port 8000'
      : '';
    res.status(502).json({ error: message + workerHint });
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
      signal: AbortSignal.timeout(300000),
    });
    const imageData = await imageResponse.json().catch(() => ({})) as {
      data?: Array<{ url?: string; b64_json?: string; mime_type?: string; revised_prompt?: string }>;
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
      imageDataUrl: image.b64_json ? 'data:' + (image.mime_type || 'image/png') + ';base64,' + image.b64_json : null,
      provider: 'Perchance',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown illustration error.';
    res.status(502).json({ error: message });
  } finally {
    illustrationInProgress = false;
  }
});

app.listen(port, '127.0.0.1', () => {
  console.log('PerchReedsy API listening on http://127.0.0.1:' + port);
});
