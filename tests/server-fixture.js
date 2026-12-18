import { once } from 'node:events';
import { createApp } from '../src/app.js';

export async function startTestServer({ fetchImpl, ...options }) {
  const server = createApp({
    env: { BOT_TOKEN: '123:test-token', MANAGER_CHAT_ID: '456' },
    fetchImpl: fetchImpl || (() => { throw new Error('Unexpected Telegram call'); }),
    ...options,
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');

  return {
    url: `http://127.0.0.1:${server.address().port}`,
    async close() {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
}

export function telegramSuccess() {
  return Response.json({ ok: true, result: { message_id: 42 } });
}
