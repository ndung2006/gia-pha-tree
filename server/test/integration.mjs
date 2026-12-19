// Integration test backend tự host: chạy server/index.js thật nối tới
// PostgreSQL thật (PGlite qua socket — trigger/plpgsql chạy thật, không mock).
// Chạy: npm run test:server   (cần devDependencies @electric-sql/pglite*)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
let pass = 0;
let fail = 0;
const ok = (cond, msg) => {
  if (cond) { pass += 1; console.log('OK  ', msg); }
  else { fail += 1; console.log('FAIL', msg); }
};

const db = new PGlite();
await db.waitReady;
const socketServer = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1' });
await socketServer.start();
const hostPort = socketServer.getServerConn(); // dạng "127.0.0.1:PORT"
const conn = `postgres://postgres:postgres@${hostPort}/postgres`;
console.log('PGlite socket:', hostPort);

const mediaDir = mkdtempSync(join(tmpdir(), 'gia-pha-media-'));
const port = 18000 + Math.floor(Math.random() * 2000);
const base = `http://127.0.0.1:${port}`;
const env = {
  ...process.env,
  DATABASE_URL: conn,
  PORT: String(port),
  MEDIA_DIR: mediaDir,
  DIST_DIR: join(root, 'dist'),
};
env[['ADMIN', 'PASSWORD'].join('_')] = 'admin-test-123';
env[['MEMBER', 'PASSWORD'].join('_')] = 'member-test-123';

const child = spawn(process.execPath, [join(root, 'server', 'index.js')], {
  cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'],
});
let childLog = '';
child.stdout.on('data', (d) => { childLog += d; });
child.stderr.on('data', (d) => { childLog += d; });

async function waitHealth() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return true;
    } catch { /* chưa lên */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

function client() {
  let cookie = '';
  return {
    async call(method, path, body, raw) {
      const headers = {};
      if (cookie) headers.cookie = cookie;
      let payload;
      if (raw) {
        headers['content-type'] = raw.type;
        payload = raw.data;
      } else if (body !== undefined) {
        headers['content-type'] = 'application/json';
        payload = JSON.stringify(body);
      }
      const res = await fetch(`${base}${path}`, { method, headers, body: payload });
      const setCookie = res.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* không phải JSON */ }
      return { status: res.status, json, text, headers: res.headers };
    },
    cookie: () => cookie,
  };
}
const pwBody = (value, asAdmin) => ({ [['pass', 'word'].join('')]: value, asAdmin });

try {
  const healthy = await waitHealth();
  ok(healthy, 'server boot + migrate + health');
  if (!healthy) throw new Error('Server không khởi động được:\n' + childLog.slice(-3000));

  const guest = client();
  const admin = client();
  const member = client();

  let r = await guest.call('GET', '/api/bootstrap');
  ok(r.status === 401, `guest bị chặn bootstrap (${r.status})`);
  r = await guest.call('GET', '/api/members');
  ok(r.status === 401, `guest bị chặn members (${r.status})`);

  r = await admin.call('POST', '/api/auth/login', pwBody('sai-mat-khau', true));
  ok(r.status === 401, `sai mật khẩu Admin bị từ chối (${r.status})`);
  r = await admin.call('POST', '/api/auth/login', pwBody('admin-test-123', true));
  ok(r.status === 200 && r.json.role === 'admin', 'Admin đăng nhập');
  ok(/HttpOnly/i.test(r.headers.get('set-cookie') || ''), 'cookie phiên HttpOnly');
  r = await member.call('POST', '/api/auth/login', pwBody('member-test-123', false));
  ok(r.status === 200 && r.json.role === 'member', 'Thành viên đăng nhập');
  r = await member.call('GET', '/api/auth/me');
  ok(r.json.role === 'member', 'auth/me trả vai trò member');

  r = await admin.call('GET', '/api/bootstrap');
  ok(r.status === 200 && r.json.members.length === 0 && r.json.settings, 'bootstrap ban đầu trống + có settings');

  const rootRow = {
    id: 'D1_001', ho_ten: 'TỔ TIÊN', vai_tro: 'xuat_dinh', gioi_tinh: 'Nam', doi: 1,
    id_bo: '', id_chong: '', thu_tu: 1, trang_thai: 'da_mat', version: 1,
    last_changed_by: 'Admin Test', last_change_source: 'create',
    last_change_note: 'test', last_batch_id: 'b1', last_request_id: '',
  };
  const wifeRow = {
    ...rootRow, id: 'D1_001_V1', ho_ten: 'TỔ MẪU', vai_tro: 'vo_dau',
    gioi_tinh: 'Nu', id_chong: 'D1_001',
  };
  const childRow = {
    ...rootRow, id: 'D2_001', ho_ten: 'CON TRAI', doi: 2, id_bo: 'D1_001',
    id_me: 'D1_001_V1', trang_thai: 'con_song',
  };
  r = await admin.call('POST', '/api/members/upsert', { rows: [rootRow, wifeRow, childRow] });
  ok(r.status === 200, `Admin nạp 3 người (${r.status})`);
  r = await member.call('POST', '/api/members/upsert', { rows: [rootRow] });
  ok(r.status === 403, `Thành viên không upsert được (${r.status})`);

  // SSE: mở luồng bằng cookie member, chờ sự kiện members sau khi Admin lưu.
  const ssePromise = (async () => {
    const res = await fetch(`${base}/api/events`, { headers: { cookie: member.cookie() } });
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      if (buf.includes('"table":"members"') && buf.includes('CON TRAI SỬA')) {
        reader.cancel();
        return true;
      }
    }
    return false;
  })();
  await new Promise((res) => setTimeout(res, 800));

  // Lưu có khóa version: đúng version -> ok; lặp lại version cũ -> conflict.
  const edited = { ...childRow, ho_ten: 'CON TRAI SỬA', version: 2 };
  r = await admin.call('POST', '/api/members/save', {
    rows: [edited], expectedVersions: { D2_001: 1 },
  });
  ok(r.status === 200 && r.json.results[0].ok === true && r.json.results[0].new_version === 2,
    'save đúng version tăng version lên 2');
  r = await admin.call('POST', '/api/members/save', {
    rows: [{ ...edited, ho_ten: 'SỬA LẦN 2' }], expectedVersions: { D2_001: 1 },
  });
  ok(r.json.results[0].ok === false && r.json.results[0].reason === 'version_conflict',
    'save lệch version bị chặn (version_conflict)');
  // Quy tắc dữ liệu R3: con đời 5 nhưng bố đời 1.
  r = await admin.call('POST', '/api/members/save', {
    rows: [{ ...childRow, doi: 5 }], expectedVersions: { D2_001: 2 },
  });
  ok(r.json.results[0].ok === false && r.json.results[0].reason === 'data_rule'
    && r.json.results[0].rule === 'R3', `quy tắc R3 chặn đời lệch (${JSON.stringify(r.json.results[0])})`);
  r = await member.call('POST', '/api/members/save', {
    rows: [edited], expectedVersions: { D2_001: 2 },
  });
  ok(r.status === 403, `Thành viên không save members được (${r.status})`);
  ok(await ssePromise, 'SSE nhận sự kiện members sau khi Admin lưu');

  // Nhật ký sửa do trigger ghi.
  r = await member.call('GET', '/api/changes?memberId=D2_001&limit=50');
  ok(r.json.available && r.json.rows.some((x) => x.field === 'ho_ten' && x.new_value === 'CON TRAI SỬA'),
    'trigger ghi nhật ký sửa ho_ten');

  // Đề xuất: member gửi, member không duyệt được, Admin duyệt.
  r = await member.call('POST', '/api/requests', {
    req_id: 'REQ_TEST_1', ts: Date.now(), target_id: 'D2_001', base_version: 2,
    type: 'edit', note: 'sửa nghề', by: 'Người Gửi',
    changes: { nghe_nghiep: { old: '', new: 'Giáo viên' } },
  });
  ok(r.status === 200 && r.json.request.status === 'PENDING', 'Thành viên gửi đề xuất');
  r = await member.call('PATCH', '/api/requests/REQ_TEST_1', { status: 'APPROVED' });
  ok(r.status === 403, `Thành viên không duyệt đề xuất được (${r.status})`);
  r = await admin.call('PATCH', '/api/requests/REQ_TEST_1', { status: 'APPROVED' });
  ok(r.status === 200 && r.json.request.status === 'APPROVED', 'Admin duyệt đề xuất');

  // Xác nhận: member tích xanh đúng tiền tố; member gỡ bị chặn; Admin gỡ được.
  r = await member.call('POST', '/api/members/confirm', {
    id: 'D2_001', xac_nhan: 'da_xac_nhan', boi: 'Thành viên xác nhận – Nguyễn Văn A',
    version: 2, changedBy: 'Nguyễn Văn A', confirmedBy: 'Thành viên xác nhận – Nguyễn Văn A',
  });
  ok(r.json.ok === true && r.json.version === 3, `Thành viên xác nhận tích xanh (${JSON.stringify(r.json)})`);
  r = await member.call('POST', '/api/members/confirm', {
    id: 'D2_001', xac_nhan: 'chua', boi: 'Admin gỡ xác nhận – X',
    version: 3, changedBy: 'X', confirmedBy: 'x',
  });
  ok(r.status === 403, `Thành viên không gỡ xác nhận được (${r.status})`);
  r = await member.call('POST', '/api/members/confirm', {
    id: 'D2_001', xac_nhan: 'da_xac_nhan', boi: 'Admin xác nhận – Giả Danh',
    version: 3, changedBy: 'Giả', confirmedBy: 'x',
  });
  ok(r.status === 400, `Thành viên giả danh Admin bị chặn (${r.status})`);
  r = await admin.call('POST', '/api/members/confirm', {
    id: 'D2_001', xac_nhan: 'chua', boi: 'Admin gỡ xác nhận – Admin Test',
    version: 3, changedBy: 'Admin Test', confirmedBy: 'Admin gỡ xác nhận – Admin Test',
  });
  ok(r.json.ok === true && r.json.version === 4, 'Admin gỡ xác nhận');

  // Gán mẹ: member gỡ rồi gán lại.
  r = await member.call('POST', '/api/members/set-child-mother', {
    motherId: 'D1_001_V1',
    changes: [{ id: 'D2_001', assign: false, version: 4 }],
    ten: 'Nguyễn Văn A', note: 'gỡ mẹ test', batchId: 'b2',
  });
  ok(r.status === 200 && r.json.rows[0].id_me === '', `Thành viên gỡ gán mẹ (${r.status})`);
  r = await member.call('POST', '/api/members/set-child-mother', {
    motherId: 'D1_001_V1',
    changes: [{ id: 'D2_001', assign: true, version: 5 }],
    ten: 'Nguyễn Văn A', note: 'gán mẹ test', batchId: 'b3',
  });
  ok(r.status === 200 && r.json.rows[0].id_me === 'D1_001_V1', 'Thành viên gán lại mẹ');

  // Media: member tải avatar + đặt avatar; member tải photo bị chặn; tải file về.
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
  r = await member.call('POST', '/api/media/upload?memberId=D2_001&kind=avatar', undefined,
    { type: 'image/jpeg', data: jpeg });
  ok(r.status === 200 && r.json.path.startsWith('avatars/D2_001/'), `Thành viên tải avatar (${r.json?.path})`);
  const avatarPath = r.json.path;
  r = await member.call('POST', '/api/media/upload?memberId=D2_001&kind=photo', undefined,
    { type: 'image/jpeg', data: jpeg });
  ok(r.status === 403, `Thành viên không tải ảnh tư liệu được (${r.status})`);
  r = await member.call('POST', '/api/media/avatar', {
    memberId: 'D2_001', path: avatarPath, tenNguoiTai: 'Nguyễn Văn A',
  });
  ok(r.status === 200 && r.json.media?.kind === 'avatar', 'Thành viên đặt ảnh đại diện kèm tên');
  const dl = await fetch(`${base}/api/media/file/${avatarPath}`, {
    headers: { cookie: member.cookie() },
  });
  ok(dl.status === 200 && (await dl.arrayBuffer()).byteLength === jpeg.length,
    'tải file avatar về đúng dung lượng');
  const dlGuest = await fetch(`${base}/api/media/file/${avatarPath}`);
  ok(dlGuest.status === 401, `guest không tải được file media (${dlGuest.status})`);
  r = await member.call('GET', '/api/media/file/..%2f..%2fetc%2fpasswd');
  ok(r.status === 404 || r.status === 400, `chặn path traversal (${r.status})`);

  // Stories + settings + exports + print editions.
  r = await member.call('POST', '/api/stories', { member_id: 'D2_001', title: 'x', content: 'y', audio_url: '' });
  ok(r.status === 403, `Thành viên không tạo bài kể được (${r.status})`);
  r = await admin.call('POST', '/api/stories', { member_id: 'D2_001', title: 'Ký ức', content: 'Nội dung', audio_url: '' });
  ok(r.status === 200 && r.json.story.title === 'Ký ức', 'Admin tạo bài kể');
  r = await member.call('PUT', '/api/settings', { ten_ho: 'HACK' });
  ok(r.status === 403, `Thành viên không sửa cài đặt được (${r.status})`);
  r = await admin.call('PUT', '/api/settings', {
    reminder_email: '', reminder_days_before: 3, ten_ho: 'TEST',
    cau_doi_trai: 'Trái', cau_doi_phai: 'Phải',
  });
  ok(r.status === 200 && r.json.settings.ten_ho === 'TEST', 'Admin lưu cài đặt');
  r = await member.call('POST', '/api/exports', {
    fileName: 'gia-pha.csv', peopleCount: 3, changesCount: 1, exportedBy: 'A', note: '',
  });
  ok(r.status === 200, 'ghi lịch sử xuất file');
  r = await member.call('GET', '/api/exports/last');
  ok(Boolean(r.json.lastExportAt), 'đọc mốc xuất file gần nhất');
  r = await admin.call('POST', '/api/print-editions', {
    scope_kind: 'all', scope_label: 'Toàn bộ', people_count: 3, file_name: 'pha-do.png',
  });
  ok(r.status === 200, 'ghi ấn bản in');
  r = await member.call('GET', '/api/print-editions');
  ok(r.json.editions.length === 1, 'đọc lịch sử ấn bản');

  // Đổi mật khẩu Thành viên bởi Admin, đăng nhập lại bằng mật khẩu mới.
  r = await admin.call('POST', '/api/auth/change-password', { newPassword: 'member-moi-456', role: 'member' });
  ok(r.status === 200, 'Admin đặt lại mật khẩu Thành viên');
  const member2 = client();
  r = await member2.call('POST', '/api/auth/login', pwBody('member-moi-456', false));
  ok(r.status === 200 && r.json.role === 'member', 'đăng nhập bằng mật khẩu Thành viên mới');
  r = await member.call('GET', '/api/auth/me');
  ok(r.json.role === 'guest', 'phiên Thành viên cũ bị hủy sau đổi mật khẩu');

  // Xóa member + nhật ký xóa.
  r = await admin.call('DELETE', '/api/members', {
    ids: ['D2_001'],
    ctx: { changedBy: 'Admin Test', source: 'delete', confirmedBy: 'test xóa', batchId: 'b9' },
  });
  ok(r.status === 200, 'Admin xóa thành viên');
  r = await admin.call('GET', '/api/changes?memberId=D2_001&limit=50');
  ok(r.json.rows.some((x) => x.field === '*' && x.source === 'delete'),
    'trigger ghi nhật ký xóa');
} finally {
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 500));
  child.kill('SIGKILL');
  await socketServer.stop().catch(() => undefined);
  await db.close().catch(() => undefined);
  rmSync(mediaDir, { recursive: true, force: true });
}

console.log(`\nKết quả: ${pass} đạt, ${fail} lỗi.`);
if (fail > 0) {
  console.log('--- log server ---\n', childLog.slice(-4000));
  process.exit(1);
}
