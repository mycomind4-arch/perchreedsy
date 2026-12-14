import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { type Env } from './index';

function createEnv() {
  const stored: Array<{ key: string; bytes: Uint8Array; contentType?: string }> = [];
  const env: Env = {
    AI: { run: async () => ({}) },
    ASSETS: { fetch: async () => new Response('asset') },
    IMAGES: {
      put: async (key: string, value: ArrayBuffer | Uint8Array, options?: { httpMetadata?: { contentType?: string; cacheControl?: string } }) => {
        stored.push({
          key,
          bytes: value instanceof Uint8Array ? value : new Uint8Array(value),
          contentType: options?.httpMetadata?.contentType,
        });
      },
      get: async () => null,
    },
  };
  return { env, stored };
}

async function upload(dataUrl: string) {
  const { env, stored } = createEnv();
  const request = new Request('https://perchreedsy.test/api/images', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataUrl }),
  });
  const response = await worker.fetch(request, env);
  return { response, stored };
}

test('stores a PNG only when its bytes match the declared type', async () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  const result = await upload('data:image/png;base64,' + Buffer.from(png).toString('base64'));
  assert.equal(result.response.status, 200);
  assert.equal(result.stored.length, 1);
  assert.match(result.stored[0].key, /\.png$/);
  assert.equal(result.stored[0].contentType, 'image/png');
});

test('rejects SVG uploads', async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64');
  const result = await upload('data:image/svg+xml;base64,' + svg);
  assert.equal(result.response.status, 415);
  assert.equal(result.stored.length, 0);
});

test('rejects bytes that do not match the declared image type', async () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64');
  const result = await upload('data:image/jpeg;base64,' + png);
  assert.equal(result.response.status, 415);
  assert.equal(result.stored.length, 0);
});

test('rejects malformed base64 before storage', async () => {
  const result = await upload('data:image/png;base64,not valid base64!');
  assert.equal(result.response.status, 400);
  assert.equal(result.stored.length, 0);
});
