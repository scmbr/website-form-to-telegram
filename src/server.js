import { createApp } from './app.js';

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);
const server = createApp().listen(port, host, () => {
  console.log(`«Форма» запущена на ${host}:${server.address().port}`);
});

server.on('error', (error) => {
  console.error(`Не удалось запустить сервер (${error.code || 'ошибка запуска'}).`);
  process.exitCode = 1;
});
