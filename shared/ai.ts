/**
 * Shared Workers AI helpers used by both the deployed Worker (worker/index.ts)
 * and the local development server (server/index.ts), so the two runtimes
 * expose an identical contract to the browser.
 */

export const DEFAULT_TEXT_MODEL = '@cf/meta/llama-3.1-8b-instruct-fp8-fast';
export const DEFAULT_IMAGE_MODEL = '@cf/black-forest-labs/flux-1-schnell';

/**
 * flux-1-schnell bills 4.80 neurons per 512x512 output tile plus 9.60 per step.
 * A 1024x1024 image is 4 tiles, so cost is 19.2 + 38.4 * steps.
 * steps: 1 -> ~58 neurons, 4 -> ~173, 6 -> ~250. Cheapest usable is 1.
 */
export const DEFAULT_IMAGE_STEPS = 1;
export const MAX_PROMPT_LENGTH = 14000;
export const MAX_SCENE_LENGTH = 10000;

export const TEXT_SYSTEM_PROMPT = [
  'You are a skilled fiction co-writer helping draft a book.',
  'Follow the author instructions exactly. Preserve continuity, point of view, tense, character voice, and established facts.',
  'Write clean manuscript prose with natural paragraph breaks and never add commentary, labels, or explanation around it.',
].join(' ');

/**
 * Prose and the illustration prompt come back from a single call. A delimiter is
 * used instead of response_format/json_schema because the cheap 8B model
 * degenerates under constrained decoding (it pads whitespace until max_tokens
 * and returns invalid JSON).
 */
export const IMAGE_PROMPT_MARKER = 'IMAGE_PROMPT:';

export function withImagePromptInstruction(prompt: string): string {
  return [
    prompt,
    'After the prose, on its own final line, write ' +
      IMAGE_PROMPT_MARKER +
      ' followed by one detailed image-generation prompt for the most visually memorable moment in the prose. Output nothing else.',
  ].join('\n\n');
}

export const ILLUSTRATION_SYSTEM_PROMPT = [
  'You write single image-generation prompts for book interior illustrations.',
  'Return only the image prompt, with no labels, quotes, markdown, or explanation.',
  'Describe visible subjects, character appearance, clothing, setting, lighting, composition, camera distance, mood, and important props.',
  'Do not invent text, lettering, captions, or watermarks, and do not contradict the scene.',
].join(' ');

const STYLE_DIRECTIVES: Record<string, string> = {
  digital_painting: 'polished digital painting, painterly brushwork, cinematic lighting',
  watercolor: 'soft watercolor illustration, visible paper texture, gentle washes',
  oil_painting: 'rich oil painting, visible impasto, classical chiaroscuro',
  ink: 'fine ink line work with restrained washes, high contrast',
  concept_art: 'cinematic concept art, dramatic atmosphere, strong silhouette',
};

export function styleDirective(style: string): string {
  const key = (style || '').trim().toLowerCase();
  if (!key) return STYLE_DIRECTIVES.digital_painting;
  return STYLE_DIRECTIVES[key] ?? key.replace(/[_-]+/g, ' ');
}

export function clampSteps(value: unknown): number {
  const steps = Math.round(Number(value));
  if (!Number.isFinite(steps)) return DEFAULT_IMAGE_STEPS;
  return Math.min(8, Math.max(1, steps));
}

export interface SceneRequest {
  scene: string;
  bookTitle?: string;
  style?: string;
}

/** Prompt asking the text model to turn a scene into a single image prompt. */
export function buildImagePromptRequest({ scene, bookTitle, style }: SceneRequest): string {
  return [
    'Create ONE production-ready image-generation prompt to illustrate the most visually memorable moment in the supplied fiction scene.',
    'Return only the image prompt, with no labels, quotes, markdown, or explanation.',
    'Describe visible subjects, character appearance, clothing, setting, lighting, composition, camera distance, mood, and important props.',
    'Do not invent text, lettering, captions, watermarks, or details that contradict the scene.',
    'Aim for a polished book interior illustration with a coherent cinematic composition.',
    bookTitle ? 'Book: ' + bookTitle : '',
    'Illustration style: ' + (style || 'digital_painting'),
    'Scene: ' + scene,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** Final prompt handed to the image model. */
export function buildFinalImagePrompt(imagePrompt: string, style?: string, bookTitle?: string): string {
  return [
    cleanImagePrompt(imagePrompt),
    styleDirective(style || 'digital_painting'),
    bookTitle ? 'interior illustration for the book "' + bookTitle + '"' : 'book interior illustration',
    'no text, no lettering, no watermark',
  ]
    .filter(Boolean)
    .join(', ')
    .slice(0, 2000);
}

export function cleanImagePrompt(value: string): string {
  return String(value || '')
    .trim()
    .replace(/^```(?:[a-z]+)?/i, '')
    .replace(/```$/, '')
    .replace(/^["'`\s]+|["'`\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Reads text out of either the OpenAI-style or the legacy Workers AI response shape. */
export function extractText(result: unknown): string {
  if (!result) return '';
  if (typeof result === 'string') return result;
  const value = result as {
    choices?: Array<{ message?: { content?: unknown } }>;
    response?: unknown;
  };
  const choice = value.choices?.[0]?.message?.content;
  if (typeof choice === 'string') return choice;
  if (typeof value.response === 'string') return value.response;
  return '';
}

/**
 * Splits the model response into prose and an illustration prompt. The marker is
 * the primary contract; JSON is still accepted in case a model volunteers it.
 */
export function parseStructured(raw: string): { text: string; imagePrompt: string } {
  const body = String(raw || '').replace(/\r\n/g, '\n').trim();

  const markerIndex = body.lastIndexOf(IMAGE_PROMPT_MARKER);
  if (markerIndex !== -1) {
    const text = body.slice(0, markerIndex).trim();
    const imagePrompt = cleanImagePrompt(body.slice(markerIndex + IMAGE_PROMPT_MARKER.length));
    if (text) return { text, imagePrompt };
  }

  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(body.slice(start, end + 1)) as Record<string, unknown>;
      const text = typeof parsed.prose === 'string' ? parsed.prose : typeof parsed.text === 'string' ? parsed.text : '';
      const imagePrompt =
        typeof parsed.image_prompt === 'string'
          ? parsed.image_prompt
          : typeof parsed.imagePrompt === 'string'
            ? parsed.imagePrompt
            : '';
      if (text.trim()) {
        return { text: text.trim(), imagePrompt: cleanImagePrompt(imagePrompt) };
      }
    } catch {
      // fall through to the plain-text fallback
    }
  }

  return { text: cleanImagePrompt(body), imagePrompt: '' };
}
