// Chạy toàn bộ test thuần (không cần server/DB) — dùng cho `npm test` và CI.
// Test .ts được đóng gói bằng esbuild (có sẵn qua vite) ra thư mục tạm rồi chạy.
// Test cần PostgreSQL chạy riêng: npm run test:server (integration backend)
// và node scripts/test-gan-me-thanh-vien.mjs (hàm set_child_mother).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mjsTests = [
  'scripts/test-change-log.mjs',
  'scripts/test-data-rules.mjs',
  'scripts/test-seed-mau.mjs',
  'scripts/test-xung-ho.mjs',
];
const tsTests = [
  'scripts/test-diff-compare.ts',
  'scripts/test-xac-nhan-016.ts',
  'scripts/test-xac-nhan-gio.ts',
  'scripts/test-chon-con-me.ts',
  'scripts/test-ghi-chu-vo.ts',
];

const out = mkdtempSync(join(tmpdir(), 'gia-pha-test-'));
let failed = 0;

function run(file, label) {
  console.log(`\n=== ${label} ===`);
  const r = spawnSync(process.execPath, [file], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) {
    failed += 1;
    console.error(`LỖI: ${label} (mã thoát ${r.status})`);
  }
}

try {
  for (const t of mjsTests) run(join(root, t), t);
  for (const t of tsTests) {
    const outfile = join(out, t.replace(/[\\/]/g, '_').replace(/\.ts$/, '.mjs'));
    await build({
      entryPoints: [join(root, t)],
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile,
      packages: 'external',
      logLevel: 'error',
    });
    run(outfile, t);
  }
} finally {
  rmSync(out, { recursive: true, force: true });
}

if (failed > 0) {
  console.error(`\n${failed} test lỗi.`);
  process.exit(1);
}
console.log('\nTất cả test đạt.');
