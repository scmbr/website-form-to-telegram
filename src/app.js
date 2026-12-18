import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { sendTelegramMessage } from './telegram.js';

const publicDirectory = fileURLToPath(new URL('../public/', import.meta.url));
const products = new Map([
  ['wardrobe', 'Шкаф'],
  ['kitchen', 'Кухня'],
  ['shelving', 'Стеллаж'],
  ['other', 'Другое'],
]);

const windowMs = 60_000;
const maxAttempts = 5;

function limitRequests(now) {
  const windows = new Map();
  let nextCleanup = 0;

  return (req, res, next) => {
    const time = now();
    if (time >= nextCleanup) {
      for (const [ip, window] of windows) {
        if (window.expiresAt <= time) windows.delete(ip);
      }
      nextCleanup = time + windowMs;
    }

    let window = windows.get(req.ip);
    if (!window || window.expiresAt <= time) {
      window = { attempts: 0, expiresAt: time + windowMs };
      windows.set(req.ip, window);
    }
    if (window.attempts >= maxAttempts) {
      res.set('Retry-After', String(Math.ceil((window.expiresAt - time) / 1000)));
      return res.status(429).json({ code: 'rate_limited' });
    }
    window.attempts += 1;
    next();
  };
}

function isContact(value) {
  if (typeof value !== 'string' || value.length > 64) return false;
  const contact = value.trim();
  if (/^@[a-z\d_]{5,32}$/i.test(contact)) return true;

  const digits = contact.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15
    && /^\+?[\d(][\d ()-]*[\d)]$/.test(contact)
    && /^[^()]*(?:\(\d+\)[^()]*)?$/.test(contact);
}

function validate(body) {
  const fields = {};
  if (!products.has(body.product)) fields.product = 'Выберите изделие.';
  if (body.details !== undefined && (typeof body.details !== 'string' || body.details.length > 500)) {
    fields.details = 'Опишите пожелания в пределах 500 символов.';
  }
  if (!isContact(body.contact)) fields.contact = 'Укажите телефон или Telegram @username.';
  return fields;
}

export function createApp({
  env = process.env,
  fetchImpl = globalThis.fetch,
  now = Date.now,
  telegramTimeoutMs = 5000,
} = {}) {
  const app = express();
  const token = env.BOT_TOKEN?.trim();
  const chatId = env.MANAGER_CHAT_ID?.trim();
  app.disable('x-powered-by');

  app.post('/api/requests', limitRequests(now), express.json({ limit: 8192 }), async (req, res) => {
    const body = req.body;
    if (!body || Array.isArray(body) || !req.is('application/json')) {
      return res.status(400).json({ code: 'invalid_request' });
    }

    const fields = validate(body);
    if (Object.keys(fields).length) {
      return res.status(400).json({ code: 'invalid_request', fields });
    }
    if (!token || !chatId) {
      return res.status(503).json({ code: 'telegram_not_configured' });
    }

    const id = randomUUID();
    const text = [
      `Новая заявка на расчёт #${id}`,
      `Изделие: ${products.get(body.product)}`,
      `Размеры и пожелания: ${body.details?.trim() || 'не указаны'}`,
      `Контакт: ${body.contact.trim()}`,
    ].join('\n');

    const result = await sendTelegramMessage({ token, chatId, text, fetchImpl, timeoutMs: telegramTimeoutMs });
    if (result.code) return res.status(result.status).json({ code: result.code });
    res.status(201).json({ id });
  });

  app.use(express.static(publicDirectory));
  app.use((error, _req, res, _next) => {
    if (res.headersSent) return res.destroy();
    if (error.type === 'entity.too.large') {
      return res.status(413).json({ code: 'payload_too_large' });
    }
    if (error.status >= 400 && error.status < 500) {
      return res.status(400).json({ code: 'invalid_request' });
    }
    res.status(500).json({ code: 'internal_error' });
  });

  return app;
}
