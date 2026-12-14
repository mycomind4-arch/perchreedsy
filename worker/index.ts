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

export interface Env {
  AI: {
    run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
  };
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
  IMAGES: {
    put(
      key: string,
      value: ArrayBuffer | Uint8Array,
      options?: { httpMetadata?: { contentType?: string; cacheControl?: string } },
    ): Promise<unknown>;
    get(key: string): Promise<{
      body: ReadableStream;
      httpEtag: string;
      httpMetadata?: { contentType?: string };
    } | null>;
  };
  TEXT_MODEL?: string;
  IMAGE_MODEL?: string;
  IMAGE_STEPS?: string;
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const IMAGE_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;
const IMMUTABLE = 'public, max-age=31536000, immutable';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

const fail = (message: string, status: number): Response => json({ error: message }, status);

function textModel(env: Env): string {
  return env.TEXT_MODEL || DEFAULT_TEXT_MODEL;
}

function imageModel(env: Env): string {
  return env.IMAGE_MODEL || DEFAULT_IMAGE_MODEL;
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function extensionFor(contentType: string): string {
  const extensions: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
  };
  return extensions[contentType] ?? 'jpg';
}

function hasImageSignature(bytes: Uint8Array, contentType: string): boolean {
  const startsWith = (...signature: number[]) =>
    signature.every((byte, index) => bytes[index] === byte);

  switch (contentType) {
    case 'image/jpeg':
      return startsWith(0xff, 0xd8, 0xff);
    case 'image/png':
      return startsWith(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case 'image/gif': {
      const signature = String.fromCharCode(...bytes.slice(0, 6));
      return signature === 'GIF87a' || signature === 'GIF89a';
    }
    case 'image/webp':
      return (
        String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
        String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
      );
    default:
      return false;
  }
}

/** Stores an image in R2 and returns the public path the manuscript should reference. */
async function putImage(
  env: Env,
  bytes: Uint8Array,
  contentType: string,
): Promise<{ key: string; url: string }> {
  const key = crypto.randomUUID() + '.' + extensionFor(contentType);
  await env.IMAGES.put(key, bytes, {
    httpMetadata: { contentType, cacheControl: IMMUTABLE },
  });
  return { key, url: '/api/images/' + key };
}

async function serveImage(request: Request, env: Env, key: string): Promise<Response> {
  if (!IMAGE_KEY_PATTERN.test(key)) return fail('Not found.', 404);

  const object = await env.IMAGES.get(key);
  if (!object) return fail('Not found.', 404);

  const etag = object.httpEtag;
  if (etag && request.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': IMMUTABLE } });
  }

  return new Response(object.body, {
    headers: {
      'Content-Type': object.httpMetadata?.contentType || 'image/jpeg',
      'Cache-Control': IMMUTABLE,
      ...(etag ? { ETag: etag } : {}),
    },
  });
}

/** Accepts a data URL from the browser and stores the decoded image. */
async function handleImageUpload(request: Request, env: Env): Promise<Response> {
  let body: { dataUrl?: unknown };
  try {
    body = (await request.json()) as { dataUrl?: unknown };
  } catch {
    return fail('Expected a JSON body.', 400);
  }

  const dataUrl = typeof body?.dataUrl === 'string' ? body.dataUrl : '';
  const match = dataUrl.match(/^data:(image\/[a-z0-9.+-]+);base64,([^\s]+)$/i);
  if (!match) return fail('Expected a base64 image data URL.', 400);

  const contentType = match[1].toLowerCase();
  const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
  if (!allowedTypes.has(contentType)) return fail('Unsupported image type.', 415);

  const base64 = match[2];
  const validBase64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
  if (!validBase64.test(base64)) return fail('Image data is not valid base64.', 400);
  if (base64.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4) {
    return fail('Image is too large (8 MB limit).', 413);
  }

  try {
    const bytes = base64ToBytes(base64);
    if (bytes.byteLength > MAX_IMAGE_BYTES) return fail('Image is too large (8 MB limit).', 413);
    if (!hasImageSignature(bytes, contentType)) {
      return fail('Image content does not match its declared type.', 415);
    }

    const stored = await putImage(env, bytes, contentType);
    return json({ key: stored.key, url: stored.url, bytes: bytes.byteLength });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not store the image.';
    return fail(message, 502);
  }
}

/** flux-1-schnell is the only image model wired up: JSON in, base64 JPEG out. */
async function generateImage(env: Env, prompt: string, steps: number): Promise<string> {
  const model = imageModel(env);
  if (!model.includes('flux-1-schnell')) {
    throw new Error(
      'Only @cf/black-forest-labs/flux-1-schnell is wired up. Other image models need a different request format (flux-2 uses multipart/form-data, the Leonardo models return raw bytes).',
    );
  }
  const result = (await env.AI.run(model, { prompt, steps })) as { image?: string } | string;
  const base64 = typeof result === 'string' ? result : result?.image;
  if (!base64) throw new Error('Workers AI returned no image data.');
  return base64;
}

async function handleText(request: Request, env: Env): Promise<Response> {
  let body: { prompt?: unknown };
  try {
    body = (await request.json()) as { prompt?: unknown };
  } catch {
    return fail('Expected a JSON body.', 400);
  }

  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) return fail('A non-empty prompt is required.', 400);
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return fail(`Prompt is too long (${MAX_PROMPT_LENGTH.toLocaleString('en-US')} character limit).`, 413);
  }

  try {
    const raw = await env.AI.run(textModel(env), {
      messages: [
        { role: 'system', content: TEXT_SYSTEM_PROMPT },
        { role: 'user', content: withImagePromptInstruction(prompt) },
      ],
      max_tokens: 1400,
    });
    const parsed = parseStructured(extractText(raw));
    if (!parsed.text) return fail('The model returned an empty response. Try again.', 502);
    return json({
      text: parsed.text,
      imagePrompt: parsed.imagePrompt,
      provider: 'Workers AI',
      model: textModel(env),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Workers AI text generation failed.';
    return fail(message, 502);
  }
}

async function handleIllustrate(request: Request, env: Env): Promise<Response> {
  let body: { prompt?: unknown; scene?: unknown; bookTitle?: unknown; style?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return fail('Expected a JSON body.', 400);
  }

  const suppliedPrompt = typeof body?.prompt === 'string' ? cleanImagePrompt(body.prompt) : '';
  const scene = typeof body?.scene === 'string' ? body.scene.trim() : '';
  const bookTitle = typeof body?.bookTitle === 'string' ? body.bookTitle.slice(0, 200) : '';
  const style = typeof body?.style === 'string' ? body.style.slice(0, 80) : 'digital_painting';

  if (!suppliedPrompt && !scene) return fail('An image prompt or scene text is required.', 400);
  if (scene.length > MAX_SCENE_LENGTH) return fail('Scene text is too long.', 413);

  try {
    let imagePrompt = suppliedPrompt;
    if (!imagePrompt) {
      const raw = await env.AI.run(textModel(env), {
        messages: [
          { role: 'system', content: ILLUSTRATION_SYSTEM_PROMPT },
          { role: 'user', content: buildImagePromptRequest({ scene, bookTitle, style }) },
        ],
        max_tokens: 260,
      });
      imagePrompt = cleanImagePrompt(extractText(raw)).slice(0, 1200);
    }
    if (!imagePrompt) return fail('Could not prepare an illustration prompt.', 502);

    const steps = clampSteps(env.IMAGE_STEPS ?? DEFAULT_IMAGE_STEPS);
    const finalPrompt = buildFinalImagePrompt(imagePrompt, style, bookTitle);
    const base64 = await generateImage(env, finalPrompt, steps);

    // Persist to R2 so the manuscript only ever holds a short URL. If storage
    // fails, fall back to inline base64 rather than losing the illustration.
    try {
      const stored = await putImage(env, base64ToBytes(base64), 'image/jpeg');
      return json({
        prompt: imagePrompt,
        imageUrl: stored.url,
        imageKey: stored.key,
        provider: 'Workers AI',
        model: imageModel(env),
        steps,
      });
    } catch {
      return json({
        prompt: imagePrompt,
        imageDataUrl: 'data:image/jpeg;base64,' + base64,
        storage: 'inline',
        provider: 'Workers AI',
        model: imageModel(env),
        steps,
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Workers AI image generation failed.';
    return fail(message, 502);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (!pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }

    if (pathname === '/api/health') {
      return json({
        ok: true,
        service: 'perchreedsy',
        provider: 'Workers AI',
        storage: 'r2',
        textModel: textModel(env),
        imageModel: imageModel(env),
        imageSteps: clampSteps(env.IMAGE_STEPS ?? DEFAULT_IMAGE_STEPS),
      });
    }

    if (pathname.startsWith('/api/images/')) {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return fail('Use GET for this endpoint.', 405);
      }
      return serveImage(request, env, pathname.slice('/api/images/'.length));
    }

    if (pathname === '/api/images') {
      if (request.method !== 'POST') return fail('Use POST for this endpoint.', 405);
      return handleImageUpload(request, env);
    }

    if (pathname === '/api/ai/text' || pathname === '/api/ai/illustrate') {
      if (request.method !== 'POST') return fail('Use POST for this endpoint.', 405);
      return pathname === '/api/ai/text' ? handleText(request, env) : handleIllustrate(request, env);
    }

    // The Perchance bridge cannot run on Cloudflare: its verification endpoint
    // returns a Turnstile challenge to any datacenter IP. Point callers at the
    // replacement instead of silently failing.
    if (pathname.startsWith('/api/perchance/')) {
      return fail('The Perchance bridge is not available in this deployment. Use /api/ai/text or /api/ai/illustrate.', 410);
    }

    return fail('Not found.', 404);
  },
};
