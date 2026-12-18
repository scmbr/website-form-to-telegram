import { expect, test } from '@playwright/test';
import { startTestServer, telegramSuccess } from './server-fixture.js';

let server;

test.afterEach(async () => {
  await server?.close();
  server = undefined;
});

async function openDemo(page, fetchImpl) {
  server = await startTestServer({ fetchImpl });
  await page.goto(server.url);
}

async function fillDemo(page) {
  await page.getByLabel('Что изготовить?').selectOption({ label: 'Стеллаж' });
  await page.getByLabel('Примерные размеры и пожелания').fill('180 × 80 см, белый');
  await page.getByLabel('Как с вами связаться?').fill('@demo_client');
}

async function expectDemoValues(page) {
  await expect(page.getByLabel('Что изготовить?')).toHaveValue('shelving');
  await expect(page.getByLabel('Примерные размеры и пожелания')).toHaveValue('180 × 80 см, белый');
  await expect(page.getByLabel('Как с вами связаться?')).toHaveValue('@demo_client');
}

test('fits desktop and 360-pixel mobile screens with all fields and labels', async ({ page }) => {
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 900 });
    if (!server) await openDemo(page);
    await expect(page.getByRole('heading', { name: 'Мебель по вашим размерам' })).toBeVisible();
    await expect(page.getByText('Расскажите, что хотите изготовить. Мастер уточнит детали и рассчитает стоимость')).toBeVisible();
    for (const label of ['Что изготовить?', 'Примерные размеры и пожелания', 'Как с вами связаться?']) {
      await expect(page.getByLabel(label)).toBeVisible();
    }
    await expect(page.getByRole('button', { name: 'Запросить расчёт' })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});

test('double click and a repeated submit produce one POST and one Telegram message', async ({ page }) => {
  const telegram = Promise.withResolvers();
  let telegramCalls = 0;
  let posts = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/api/requests')) posts++;
  });
  await openDemo(page, () => {
    telegramCalls++;
    return telegram.promise;
  });
  await fillDemo(page);
  const button = page.getByRole('button', { name: 'Запросить расчёт' });
  await button.dblclick();
  await expect(button).toBeDisabled();
  await page.locator('form').evaluate((form) => form.requestSubmit());
  telegram.resolve(telegramSuccess());

  await expect(page.getByRole('status')).toHaveText('Заявка отправлена. Мастер свяжется с вами');
  await expect(page.getByLabel('Что изготовить?')).toHaveValue('');
  await expect(page.getByLabel('Примерные размеры и пожелания')).toHaveValue('');
  await expect(page.getByLabel('Как с вами связаться?')).toHaveValue('');
  await expect(button).toBeEnabled();
  expect(posts).toBe(1);
  expect(telegramCalls).toBe(1);
});

for (const [failure, respond, message] of [
  ['Telegram rejection', () => Response.json({ ok: false }, { status: 400 }), 'Не удалось отправить заявку'],
  ['Telegram connection loss', () => { throw new TypeError('Connection closed'); }, 'Не удалось подтвердить доставку заявки'],
]) {
  test(`keeps input on ${failure}`, async ({ page }) => {
    await openDemo(page, respond);
    await fillDemo(page);
    const button = page.getByRole('button', { name: 'Запросить расчёт' });
    await button.click();

    await expect(page.getByRole('status')).toHaveText(message);
    await expect(button).toBeEnabled();
    await expectDemoValues(page);
  });
}
