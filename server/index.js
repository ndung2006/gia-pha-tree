// Điểm vào server tự host: kết nối PostgreSQL, chạy schema (idempotent),
// seed tài khoản lần đầu, phục vụ API + frontend, lên lịch nhắc giỗ.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp, createPool, initDb } from './app.js';
import { scheduleGioReminder } from './remind.js';

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT) || 3000;
const mediaDir = process.env.MEDIA_DIR || '/data/media';
const distDir = process.env.DIST_DIR || join(here, '..', 'dist');

const pool = createPool();

// Chờ PostgreSQL sẵn sàng (container db có thể lên chậm hơn app).
async function waitForDb(retries = 30) {
  for (let i = 1; i <= retries; i += 1) {
    try {
      await pool.query('select 1');
      return;
    } catch (err) {
      if (i === retries) throw err;
      console.log(`Chờ PostgreSQL sẵn sàng (${i}/${retries})...`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

await waitForDb();
await initDb(pool);

const { app } = createApp({ pool, mediaDir, distDir });
scheduleGioReminder(pool);

const server = app.listen(port, () => {
  console.log(`Gia phả dòng tộc đang chạy tại cổng ${port} (media: ${mediaDir}).`);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
  });
}
