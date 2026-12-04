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
  TEXT_MODEL?: string;
  IMAGE_MODEL?: string;
  IMAGE_STEPS?: string;
}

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

    return json({
      prompt: imagePrompt,
      imageDataUrl: 'data:image/jpeg;base64,' + base64,
      provider: 'Workers AI',
      model: imageModel(env),
      steps,
    });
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
        textModel: textModel(env),
        imageModel: imageModel(env),
        imageSteps: clampSteps(env.IMAGE_STEPS ?? DEFAULT_IMAGE_STEPS),
      });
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
