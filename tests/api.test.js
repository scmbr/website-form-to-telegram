import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startTestServer, telegramSuccess } from './server-fixture.js';

const demo = {
  product: 'shelving',
  details: '180 × 80 см, белый',
  contact: '@demo_client',
};

async function setup(t, respond = telegramSuccess, options = {}) {
  const calls = [];
  const server = await startTestServer({
    ...options,
    fetchImpl(url, request) {
      calls.push({ url, ...request, body: JSON.parse(request.body) });
      return respond(request);
    },
  });
  t.after(() => server.close());

  function postRaw(body, headers = {}) {
    return fetch(`${server.url}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body,
    });
  }

  return {
    calls,
    post: (body, headers) => postRaw(JSON.stringify(body), headers),
    postRaw,
  };
}

async function expectError(response, status, code) {
  assert.equal(response.status, status);
  assert.equal((await response.json()).code, code);
}

test('passes one plain text message to Telegram and returns the matching ID', async (t) => {
  const { calls, post } = await setup(t);
  const response = await post(demo);

  assert.equal(response.status, 201);
  const { id } = await response.json();
  assert.match(id, /^[a-f0-9-]{36}$/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.telegram.org/bot123:test-token/sendMessage');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].redirect, 'error');
  assert.deepEqual(calls[0].body, {
    chat_id: '456',
    text: `Новая заявка на расчёт #${id}\nИзделие: Стеллаж\nРазмеры и пожелания: 180 × 80 см, белый\nКонтакт: @demo_client`,
  });
});

test('accepts a phone and handles absent and whitespace-only details', async (t) => {
  const { calls, post } = await setup(t);
  const contact = '+7 (999) 123-45-67';
  for (const details of [undefined, '   ']) {
    assert.equal((await post({ product: 'wardrobe', contact, details })).status, 201);
  }
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.ok(call.body.text.endsWith(`Размеры и пожелания: не указаны\nКонтакт: ${contact}`));
  }
});

test('preserves formatting characters as text and accepts the 500-unit boundary', async (t) => {
  const { calls, post } = await setup(t);
  const details = '<b>*полка*</b> ' + 'а'.repeat(485);
  assert.equal(details.length, 500);
  assert.equal((await post({ ...demo, details })).status, 201);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].body.text.includes(details));
  assert.equal('parse_mode' in calls[0].body, false);
});

test('rejects invalid fields without sending anything', async (t) => {
  const { calls, post } = await setup(t);
  for (const payload of [
    { ...demo, product: 'chair' },
    { ...demo, contact: '@x' },
    { ...demo, contact: '+123(45)(67)' },
    { ...demo, details: 23 },
    { ...demo, details: 'а'.repeat(501) },
  ]) {
    const response = await post(payload);
    assert.equal(response.status, 400);
    const result = await response.json();
    assert.equal(result.code, 'invalid_request');
    assert.equal(Object.keys(result.fields).length, 1);
  }
  assert.equal(calls.length, 0);
});

test('rejects malformed, missing, and oversized JSON before Telegram', async (t) => {
  const { calls, postRaw } = await setup(t);
  await expectError(await postRaw('{'), 400, 'invalid_request');
  await expectError(await postRaw('[]'), 400, 'invalid_request');
  await expectError(await postRaw(JSON.stringify(demo), { 'Content-Type': 'text/plain' }), 400, 'invalid_request');
  await expectError(await postRaw(JSON.stringify({ details: 'x'.repeat(8192) })), 413, 'payload_too_large');
  assert.equal(calls.length, 0);
});

test('returns a definite failure on Telegram rejection without exposing Telegram details', async (t) => {
  const { calls, post } = await setup(t, () => Response.json({
    ok: false,
    description: 'Private Telegram error details',
  }, { status: 400 }));
  const response = await post(demo);
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { code: 'telegram_rejected' });
  assert.equal(calls.length, 1);
});

test('times out while reading the Telegram body and does not retry', async (t) => {
  const { calls, post } = await setup(t, ({ signal }) => ({
    ok: true,
    json: () => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }),
  }), { telegramTimeoutMs: 30 });

  await expectError(await post(demo), 504, 'delivery_unconfirmed');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].signal.aborted, true);
});

test('treats a broken connection or unreadable Telegram response as unconfirmed', async (t) => {
  let attempt = 0;
  const { calls, post } = await setup(t, () => {
    if (attempt++ === 0) throw new TypeError('Connection closed');
    return new Response('Bad Gateway', { status: 502 });
  });

  await expectError(await post(demo), 502, 'delivery_unconfirmed');
  assert.equal(calls.length, 1);
  await expectError(await post(demo), 502, 'delivery_unconfirmed');
  assert.equal(calls.length, 2);
});

test('does not send with incomplete Telegram configuration', async (t) => {
  const { calls, post } = await setup(t, telegramSuccess, { env: { BOT_TOKEN: '   ', MANAGER_CHAT_ID: '456' } });
  await expectError(await post(demo), 503, 'telegram_not_configured');
  assert.equal(calls.length, 0);
});

test('limits a connection IP to five attempts and opens a new window after 60 seconds', async (t) => {
  let time = 0;
  const { calls, post } = await setup(t, telegramSuccess, { now: () => time });
  for (let attempt = 0; attempt < 5; attempt++) {
    assert.equal((await post(demo)).status, 201);
  }

  const limited = await post(demo, { 'X-Forwarded-For': '192.0.2.10' });
  assert.equal(limited.headers.get('Retry-After'), '60');
  await expectError(limited, 429, 'rate_limited');
  assert.equal(calls.length, 5);

  time += 60_000;
  assert.equal((await post(demo)).status, 201);
  assert.equal(calls.length, 6);
});
