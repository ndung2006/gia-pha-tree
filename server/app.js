// Backend Gia phả dòng tộc — Node + Express + PostgreSQL thường.
// Thay toàn bộ Supabase (Auth/PostgREST/Realtime/Storage/RLS) và Vercel
// functions: server tự kiểm tra phiên đăng nhập + vai trò cho mọi API,
// phục vụ luôn frontend đã build (dist/) và file ảnh/ghi âm trong MEDIA_DIR.
import express from 'express';
import pg from 'pg';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { upcomingAnniversaries } from './lunar.js';

const scryptAsync = promisify(scrypt);
const here = dirname(fileURLToPath(import.meta.url));
const SESSION_COOKIE = 'gia_pha_session';
const SESSION_DAYS = 30;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

// ---------- Mật khẩu (scrypt) ----------
export async function hashPassword(plain) {
  const salt = randomBytes(16);
  const derived = await scryptAsync(String(plain), salt, 64);
  return `scrypt:${salt.toString('base64')}:${derived.toString('base64')}`;
}

export async function verifyPassword(plain, stored) {
  const parts = String(stored || '').split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[1], 'base64');
  const expected = Buffer.from(parts[2], 'base64');
  const derived = await scryptAsync(String(plain), salt, expected.length);
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

function hashSessionValue(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

// ---------- Khởi tạo DB: schema idempotent + seed ----------
export async function initDb(pool, env = process.env) {
  const schemaSql = readFileSync(join(here, 'schema.sql'), 'utf8');
  await pool.query(schemaSql);
  await pool.query(
    `insert into public.app_settings (id) values ('default')
     on conflict (id) do nothing`,
  );
  const { rows } = await pool.query('select role from public.users');
  if (rows.length === 0) {
    const adminPw = env.ADMIN_PASSWORD || '';
    const memberPw = env.MEMBER_PASSWORD || '';
    if (!adminPw || !memberPw) {
      throw new Error(
        'Chưa có tài khoản nào trong DB và thiếu biến môi trường ' +
          'ADMIN_PASSWORD / MEMBER_PASSWORD để tạo tài khoản đầu tiên. ' +
          'Đặt hai biến này trên Coolify rồi deploy lại.',
      );
    }
    if (adminPw.length < 6 || memberPw.length < 6) {
      throw new Error('ADMIN_PASSWORD và MEMBER_PASSWORD phải dài tối thiểu 6 ký tự.');
    }
    await pool.query(
      'insert into public.users (role, password_hash) values ($1, $2), ($3, $4)',
      ['admin', await hashPassword(adminPw), 'member', await hashPassword(memberPw)],
    );
    console.log('Đã tạo tài khoản Admin và Thành viên từ biến môi trường.');
  }
  await pool.query('delete from public.sessions where expires_at < now()');
}

export function createPool(env = process.env) {
  const url = env.DATABASE_URL || '';
  if (!url) throw new Error('Thiếu biến môi trường DATABASE_URL.');
  return new pg.Pool({ connectionString: url, max: 10 });
}

// ---------- Tiện ích ----------
const MEMBER_COLUMNS = [
  'id', 'ho_ten', 'vai_tro', 'gioi_tinh', 'doi', 'id_bo', 'id_chong', 'thu_tu',
  'trang_thai', 'nam_sinh', 'ngay_mat', 'ngay_gio_am', 'thong_tin_chong',
  'nghe_nghiep', 'noi_cong_tac', 'hoc_vi', 'hoc_ham', 'giai_thuong',
  'so_dien_thoai', 'dia_chi', 'ghi_chu', 'chua_xac_minh', 'id_me',
  'xac_nhan', 'xac_nhan_boi', 'xac_nhan_luc',
  'last_changed_by', 'last_change_source', 'last_change_note',
  'last_batch_id', 'last_request_id', 'version', 'updated_at',
];

function pickMemberRow(row) {
  const out = {};
  for (const col of MEMBER_COLUMNS) {
    if (row && Object.prototype.hasOwnProperty.call(row, col)) out[col] = row[col];
  }
  return out;
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function isHttps(req) {
  return req.secure || req.headers['x-forwarded-proto'] === 'https';
}

function setSessionCookie(req, res, value) {
  const attrs = [
    `${SESSION_COOKIE}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_DAYS * 24 * 60 * 60}`,
  ];
  if (isHttps(req)) attrs.push('Secure');
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req, res) {
  const attrs = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (isHttps(req)) attrs.push('Secure');
  res.setHeader('Set-Cookie', attrs.join('; '));
}

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- Ứng dụng ----------
export function createApp({ pool, mediaDir, distDir, env = process.env }) {
  const app = express();
  app.set('trust proxy', true);
  app.disable('x-powered-by');
  mkdirSync(mediaDir, { recursive: true });

  // SSE: danh sách client đang nghe thay đổi.
  const sseClients = new Set();
  function broadcast(table, eventType, row, oldId) {
    const payload = JSON.stringify({ table, eventType, row: row ?? null, oldId: oldId ?? null });
    for (const client of sseClients) client.write(`data: ${payload}\n\n`);
  }

  // Giới hạn đăng nhập sai: 10 lần / 15 phút theo IP + vai trò.
  const loginFails = new Map();
  function loginBlocked(key) {
    const rec = loginFails.get(key);
    return Boolean(rec && rec.count >= 10 && Date.now() - rec.firstAt < 15 * 60 * 1000);
  }
  function noteLoginFail(key) {
    const now = Date.now();
    const rec = loginFails.get(key);
    if (!rec || now - rec.firstAt >= 15 * 60 * 1000) loginFails.set(key, { count: 1, firstAt: now });
    else rec.count += 1;
  }

  async function sessionRole(req) {
    const value = parseCookies(req)[SESSION_COOKIE];
    if (!value) return null;
    const { rows } = await pool.query(
      'select role from public.sessions where token_hash = $1 and expires_at > now()',
      [hashSessionValue(value)],
    );
    return rows[0]?.role ?? null;
  }

  const requireRole = (...roles) =>
    wrap(async (req, res, next) => {
      const role = await sessionRole(req);
      if (!role) throw new HttpError(401, 'Chưa đăng nhập.', 'unauthorized');
      if (roles.length > 0 && !roles.includes(role)) {
        throw new HttpError(403, 'Vai trò của bạn không có quyền thực hiện thao tác này.', 'forbidden');
      }
      req.role = role;
      next();
    });
  const requireLogin = requireRole('admin', 'member');
  const requireAdmin = requireRole('admin');

  app.use(express.json({ limit: '10mb' }));

  // ----- Health + Auth -----
  app.get('/api/health', wrap(async (req, res) => {
    await pool.query('select 1');
    res.json({ ok: true });
  }));

  app.post('/api/auth/login', wrap(async (req, res) => {
    const submitted = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
    const asAdmin = req.body?.asAdmin === true;
    const role = asAdmin ? 'admin' : 'member';
    const key = `${req.ip}:${role}`;
    if (loginBlocked(key)) {
      throw new HttpError(429, 'Đăng nhập sai quá nhiều lần. Hãy chờ 15 phút rồi thử lại.', 'rate_limited');
    }
    const { rows } = await pool.query(
      'select password_hash from public.users where role = $1',
      [role],
    );
    const ok = rows[0] ? await verifyPassword(submitted, rows[0].password_hash) : false;
    if (!ok) {
      noteLoginFail(key);
      throw new HttpError(401, 'Mật khẩu không đúng.', 'bad_credentials');
    }
    loginFails.delete(key);
    const value = randomBytes(32).toString('base64url');
    await pool.query(
      `insert into public.sessions (token_hash, role, expires_at)
       values ($1, $2, now() + ($3 || ' days')::interval)`,
      [hashSessionValue(value), role, String(SESSION_DAYS)],
    );
    setSessionCookie(req, res, value);
    res.json({ role });
  }));

  app.get('/api/auth/me', wrap(async (req, res) => {
    const role = await sessionRole(req);
    res.json({ role: role ?? 'guest' });
  }));

  app.post('/api/auth/logout', wrap(async (req, res) => {
    const value = parseCookies(req)[SESSION_COOKIE];
    if (value) {
      await pool.query('delete from public.sessions where token_hash = $1', [hashSessionValue(value)]);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  }));

  app.post('/api/auth/change-password', requireAdmin, wrap(async (req, res) => {
    const nextPw = typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';
    const targetRole = req.body?.role === 'member' ? 'member' : 'admin';
    if (nextPw.length < 6) throw new HttpError(400, 'Mật khẩu mới tối thiểu 6 ký tự.');
    await pool.query(
      'update public.users set password_hash = $1, updated_at = now() where role = $2',
      [await hashPassword(nextPw), targetRole],
    );
    // Đổi mật khẩu thì hủy mọi phiên cũ của vai trò đó (trừ phiên hiện tại của Admin).
    if (targetRole === 'admin') {
      const value = parseCookies(req)[SESSION_COOKIE];
      await pool.query(
        'delete from public.sessions where role = $1 and token_hash <> $2',
        ['admin', value ? hashSessionValue(value) : ''],
      );
    } else {
      await pool.query('delete from public.sessions where role = $1', ['member']);
    }
    res.json({ ok: true, role: targetRole });
  }));

  // ----- Đọc dữ liệu -----
  const selectMembers = () =>
    pool.query('select * from public.members order by doi asc, thu_tu asc, id asc limit 5000');

  app.get('/api/bootstrap', requireLogin, wrap(async (req, res) => {
    // Tuần tự từng truy vấn: đủ nhanh cho quy mô một dòng họ và tránh dồn
    // nhiều kết nối cùng lúc lên PostgreSQL.
    const members = await selectMembers();
    const requests = await pool.query(
      'select * from public.pending_requests order by ts asc limit 2000',
    );
    const settings = await pool.query(
      "select * from public.app_settings where id = 'default'",
    );
    const media = await pool.query(
      'select * from public.member_media order by created_at asc limit 5000',
    );
    const stories = await pool.query(
      'select * from public.member_stories order by created_at asc limit 5000',
    );
    const confirmations = await pool.query(
      'select * from public.member_confirmations order by created_at asc limit 10000',
    );
    res.json({
      members: members.rows,
      requests: requests.rows,
      settings: settings.rows[0] ?? null,
      media: media.rows,
      stories: stories.rows,
      confirmations: confirmations.rows,
    });
  }));

  app.get('/api/members', requireLogin, wrap(async (req, res) => {
    const { rows } = await selectMembers();
    res.json({ members: rows });
  }));

  // ----- Ghi members (Admin) -----
  // Lưu có khóa version + kiểm tra quy tắc dữ liệu: dùng nguyên hàm plpgsql
  // save_members của schema gốc, server truyền vai trò đã xác thực.
  app.post('/api/members/save', requireAdmin, wrap(async (req, res) => {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : null;
    if (!rows) throw new HttpError(400, 'Thiếu danh sách rows.');
    const expected = req.body?.expectedVersions ?? {};
    const rpcRows = rows.map((row) => {
      const clean = pickMemberRow(row);
      delete clean.version;
      delete clean.updated_at;
      const exp = Object.prototype.hasOwnProperty.call(expected, row.id) ? expected[row.id] : null;
      return { ...clean, expected_version: exp ?? null };
    });
    const { rows: result } = await pool.query(
      'select public.save_members($1::jsonb, $2) as results',
      [JSON.stringify(rpcRows), req.role],
    );
    const results = result[0].results ?? [];
    // Phát SSE cho các dòng ghi thành công để máy khác cập nhật.
    const okIds = results.filter((r) => r.ok).map((r) => r.id);
    if (okIds.length > 0) {
      const { rows: fresh } = await pool.query(
        'select * from public.members where id = any($1)', [okIds],
      );
      for (const row of fresh) broadcast('members', 'UPDATE', row);
    }
    res.json({ results });
  }));

  // Upsert thẳng (nạp dữ liệu mẫu / nhập CSV thay toàn bộ): Admin.
  app.post('/api/members/upsert', requireAdmin, wrap(async (req, res) => {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : null;
    if (!rows) throw new HttpError(400, 'Thiếu danh sách rows.');
    const client = await pool.connect();
    try {
      await client.query('begin');
      for (const row of rows) {
        const clean = pickMemberRow(row);
        if (!clean.id) throw new HttpError(400, 'Có dòng thiếu id.');
        const cols = Object.keys(clean);
        const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
        const updates = cols
          .filter((c) => c !== 'id')
          .map((c) => `${c} = excluded.${c}`)
          .join(', ');
        await client.query(
          `insert into public.members (${cols.join(', ')}) values (${placeholders})
           on conflict (id) do update set ${updates}`,
          cols.map((c) => clean[c]),
        );
      }
      await client.query('commit');
    } catch (err) {
      await client.query('rollback');
      throw err;
    } finally {
      client.release();
    }
    const { rows: fresh } = await selectMembers();
    for (const row of fresh) broadcast('members', 'UPDATE', row);
    res.json({ ok: true, count: rows.length });
  }));

  app.delete('/api/members', requireAdmin, wrap(async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((x) => typeof x === 'string') : [];
    if (ids.length === 0) throw new HttpError(400, 'Thiếu danh sách ids.');
    const ctx = req.body?.ctx ?? {};
    const client = await pool.connect();
    try {
      await client.query('begin');
      // Ghi ngữ cảnh trước khi xóa để trigger chép đúng ai/nguồn vào nhật ký.
      await client.query(
        `update public.members set last_changed_by = $1, last_change_source = $2,
           last_change_note = $3, last_batch_id = $4, last_request_id = $5
         where id = any($6)`,
        [
          String(ctx.changedBy ?? ''), String(ctx.source ?? 'delete'),
          String(ctx.confirmedBy ?? ''), String(ctx.batchId ?? ''),
          String(ctx.requestId ?? ''), ids,
        ],
      );
      await client.query('delete from public.members where id = any($1)', [ids]);
      await client.query('commit');
    } catch (err) {
      await client.query('rollback');
      throw err;
    } finally {
      client.release();
    }
    for (const id of ids) broadcast('members', 'DELETE', null, id);
    res.json({ ok: true });
  }));

  // Xác nhận thông tin (Thành viên/Admin) — cùng luật confirm_member gốc:
  // gỡ về 'chua' chỉ Admin, Thành viên xác nhận phải đúng tiền tố tên theo
  // vai trò, khóa theo version. Admin duyệt (boi là tên Admin) và trạng thái
  // trung gian cho_duyet/tranh_chap đi đường cập nhật trực tiếp như bản cũ
  // (RPC gốc chỉ nhận da_xac_nhan/chua, Admin khi đó fallback UPDATE).
  app.post('/api/members/confirm', requireLogin, wrap(async (req, res) => {
    const b = req.body ?? {};
    const id = String(b.id ?? '');
    const state = String(b.xac_nhan ?? '');
    const boi = String(b.boi ?? '').trim();
    if (!['da_xac_nhan', 'chua', 'cho_duyet', 'tranh_chap'].includes(state)) {
      throw new HttpError(400, 'Trang thai xac nhan khong hop le');
    }
    if (state === 'chua' && req.role !== 'admin') {
      throw new HttpError(403, 'Chi Admin duoc go xac nhan');
    }
    if (!boi) throw new HttpError(400, 'Thieu ten nguoi xac nhan');
    if (state === 'da_xac_nhan' && req.role === 'member'
        && !boi.startsWith('Thành viên xác nhận – ')) {
      throw new HttpError(400, 'Chuoi nguoi xac nhan khong dung vai tro Thanh vien');
    }
    if (state === 'chua' && !boi.startsWith('Admin gỡ xác nhận – ')) {
      throw new HttpError(400, 'Chuoi nguoi go xac nhan khong hop le');
    }
    const { rows } = await pool.query(
      `update public.members
          set xac_nhan = $1, xac_nhan_boi = $2, xac_nhan_luc = now(),
              version = coalesce(version, 1) + 1, updated_at = now(),
              last_changed_by = $3, last_change_source = 'xac_nhan',
              last_change_note = $4, last_batch_id = '', last_request_id = ''
        where id = $5 and coalesce(version, 1) = $6
        returning *`,
      [
        state, boi, String(b.changedBy ?? ''),
        String(b.confirmedBy ?? '') || boi, id, Number(b.version) || 1,
      ],
    );
    if (!rows[0]) {
      res.json({ ok: false, reason: 'version_conflict' });
      return;
    }
    broadcast('members', 'UPDATE', rows[0]);
    res.json({ ok: true, version: rows[0].version, xac_nhan_luc: rows[0].xac_nhan_luc });
  }));

  // Gán mẹ cho con (Thành viên/Admin) — logic set_child_mother gốc.
  app.post('/api/members/set-child-mother', requireLogin, wrap(async (req, res) => {
    const b = req.body ?? {};
    try {
      const { rows } = await pool.query(
        'select * from public.set_child_mother($1, $2::jsonb, $3, $4, $5, $6)',
        [
          String(b.motherId ?? ''), JSON.stringify(b.changes ?? []),
          String(b.ten ?? ''), String(b.note ?? ''), String(b.batchId ?? ''), req.role,
        ],
      );
      const ids = rows.map((r) => r.id);
      if (ids.length > 0) {
        const { rows: fresh } = await pool.query(
          'select * from public.members where id = any($1)', [ids],
        );
        for (const row of fresh) broadcast('members', 'UPDATE', row);
      }
      res.json({ rows });
    } catch (err) {
      // Lỗi nghiệp vụ của hàm plpgsql trả về nguyên văn cho giao diện.
      throw new HttpError(400, err.message);
    }
  }));

  // Xuất bản cuối: ghi lý do người chưa xác nhận vào nhật ký (Admin).
  app.post('/api/members/final-export-reasons', requireAdmin, wrap(async (req, res) => {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const exportedBy = String(req.body?.exportedBy ?? '');
    const batchId = String(req.body?.batchId ?? '');
    let logged = 0;
    for (const item of items) {
      const note = `[Xuất bản cuối] ${item.hoTen} chưa xác nhận — lý do Admin ghi: ${String(item.reason ?? '').trim()}`;
      const { rowCount } = await pool.query(
        `update public.members set last_changed_by = $1, last_change_source = 'xac_nhan',
           last_change_note = $2, last_batch_id = $3, last_request_id = ''
         where id = $4`,
        [exportedBy, note, batchId, String(item.memberId ?? '')],
      );
      if (rowCount > 0) logged += 1;
    }
    res.json({ logged });
  }));

  // ----- Đề xuất chờ duyệt -----
  app.post('/api/requests', requireLogin, wrap(async (req, res) => {
    const b = req.body ?? {};
    const { rows } = await pool.query(
      `insert into public.pending_requests
         (req_id, ts, target_id, base_version, type, note, by, changes, status)
       values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, 'PENDING')
       returning *`,
      [
        String(b.req_id ?? ''), Number(b.ts) || Date.now(), String(b.target_id ?? ''),
        Number(b.base_version) || 1, String(b.type ?? ''), String(b.note ?? ''),
        String(b.by ?? ''), JSON.stringify(b.changes ?? {}),
      ],
    );
    broadcast('pending_requests', 'INSERT', rows[0]);
    res.json({ request: rows[0] });
  }));

  app.patch('/api/requests/:reqId', requireAdmin, wrap(async (req, res) => {
    const status = String(req.body?.status ?? '');
    if (!['APPROVED', 'REJECTED', 'PENDING'].includes(status)) {
      throw new HttpError(400, 'Trạng thái đề xuất không hợp lệ.');
    }
    const { rows } = await pool.query(
      'update public.pending_requests set status = $1 where req_id = $2 returning *',
      [status, req.params.reqId],
    );
    if (!rows[0]) throw new HttpError(404, 'Không tìm thấy đề xuất.');
    broadcast('pending_requests', 'UPDATE', rows[0]);
    res.json({ request: rows[0] });
  }));

  // ----- Cài đặt -----
  app.put('/api/settings', requireAdmin, wrap(async (req, res) => {
    const b = req.body ?? {};
    const { rows } = await pool.query(
      `insert into public.app_settings
         (id, reminder_email, reminder_days_before, ten_ho, cau_doi_trai, cau_doi_phai, updated_at)
       values ('default', $1, $2, $3, $4, $5, now())
       on conflict (id) do update set
         reminder_email = excluded.reminder_email,
         reminder_days_before = excluded.reminder_days_before,
         ten_ho = excluded.ten_ho,
         cau_doi_trai = excluded.cau_doi_trai,
         cau_doi_phai = excluded.cau_doi_phai,
         updated_at = now()
       returning *`,
      [
        String(b.reminder_email ?? ''),
        Math.min(30, Math.max(0, Math.round(Number(b.reminder_days_before) || 0))),
        String(b.ten_ho ?? ''), String(b.cau_doi_trai ?? ''), String(b.cau_doi_phai ?? ''),
      ],
    );
    broadcast('app_settings', 'UPDATE', rows[0]);
    res.json({ settings: rows[0] });
  }));

  // ----- Lượt xác nhận cả họ -----
  app.post('/api/confirmations', requireLogin, wrap(async (req, res) => {
    const b = req.body ?? {};
    const verdict = b.verdict === 'sai' ? 'sai' : 'dung';
    const { rows } = await pool.query(
      `insert into public.member_confirmations (member_id, by_name, relation, verdict, note)
       values ($1, $2, $3, $4, $5) returning *`,
      [
        String(b.member_id ?? ''), String(b.by_name ?? ''), String(b.relation ?? ''),
        verdict, String(b.note ?? ''),
      ],
    );
    broadcast('member_confirmations', 'INSERT', rows[0]);
    res.json({ confirmation: rows[0] });
  }));

  // ----- Nhật ký sửa -----
  app.get('/api/changes', requireLogin, wrap(async (req, res) => {
    const q = req.query;
    const where = [];
    const params = [];
    const add = (sql, value) => { params.push(value); where.push(sql.replace('?', `$${params.length}`)); };
    if (q.memberId) add('member_id = ?', String(q.memberId));
    if (q.memberIds) add('member_id = any(?)', String(q.memberIds).split(',').filter(Boolean));
    if (q.fromDate) add('created_at >= ?', `${q.fromDate}T00:00:00`);
    if (q.toDate) add('created_at <= ?', `${q.toDate}T23:59:59.999`);
    if (q.changedBy) add('changed_by ilike ?', `%${q.changedBy}%`);
    if (q.source) add('source = ?', String(q.source));
    if (q.since) add('created_at > ?', String(q.since));
    const all = q.all === '1';
    const ascending = all || Boolean(q.since);
    const limit = all ? 100000 : Math.min(10000, Math.max(1, Number(q.limit) || 200));
    params.push(limit);
    const { rows } = await pool.query(
      `select * from public.member_changes
       ${where.length ? `where ${where.join(' and ')}` : ''}
       order by created_at ${ascending ? 'asc' : 'desc'}, id asc
       limit $${params.length}`,
      params,
    );
    res.json({ available: true, rows });
  }));

  // ----- Lịch sử xuất file -----
  app.get('/api/exports/last', requireLogin, wrap(async (req, res) => {
    const { rows } = await pool.query(
      'select created_at from public.exports order by created_at desc limit 1',
    );
    res.json({ lastExportAt: rows[0]?.created_at ?? null });
  }));

  app.post('/api/exports', requireLogin, wrap(async (req, res) => {
    const b = req.body ?? {};
    await pool.query(
      `insert into public.exports (file_name, people_count, changes_count, exported_by, note)
       values ($1, $2, $3, $4, $5)`,
      [
        String(b.fileName ?? ''), Number(b.peopleCount) || 0,
        Number(b.changesCount) || 0, String(b.exportedBy ?? ''), String(b.note ?? ''),
      ],
    );
    res.json({ ok: true });
  }));

  // ----- Ấn bản in -----
  app.get('/api/print-editions', requireLogin, wrap(async (req, res) => {
    const { rows } = await pool.query(
      `select id, created_at, scope_kind, scope_label, people_count, file_name
       from public.print_editions order by created_at desc limit 20`,
    );
    res.json({ editions: rows });
  }));

  app.post('/api/print-editions', requireLogin, wrap(async (req, res) => {
    const b = req.body ?? {};
    const { rows } = await pool.query(
      `insert into public.print_editions (scope_kind, scope_label, people_count, file_name, note)
       values ($1, $2, $3, $4, $5) returning *`,
      [
        String(b.scope_kind ?? ''), String(b.scope_label ?? ''),
        Number(b.people_count) || 0, String(b.file_name ?? ''), String(b.note ?? ''),
      ],
    );
    res.json({ edition: rows[0] });
  }));

  // ----- Ảnh / ghi âm -----
  const EXT_BY_TYPE = {
    'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
    'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3',
    'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
  };
  const TYPE_BY_EXT = {
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
    '.webp': 'image/webp', '.gif': 'image/gif', '.webm': 'audio/webm',
    '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
  };

  function safeMediaPath(relPath) {
    const clean = normalize(String(relPath || '')).replace(/^(\.\.[/\\])+/, '');
    const abs = resolve(mediaDir, clean);
    if (abs !== resolve(mediaDir) && !abs.startsWith(resolve(mediaDir) + sep)) return null;
    return { rel: clean.split(sep).join('/'), abs };
  }

  // Tải file thô (ảnh đã nén phía trình duyệt / ghi âm). Thành viên chỉ tải
  // ảnh đại diện; ảnh tư liệu và ghi âm chỉ Admin (đúng ma trận quyền gốc).
  app.post(
    '/api/media/upload',
    requireLogin,
    express.raw({ type: () => true, limit: MAX_UPLOAD_BYTES }),
    wrap(async (req, res) => {
      const memberId = String(req.query.memberId ?? '');
      const kind = String(req.query.kind ?? '');
      if (!memberId || !['avatar', 'photo', 'audio'].includes(kind)) {
        throw new HttpError(400, 'Thiếu memberId hoặc kind không hợp lệ.');
      }
      if (kind !== 'avatar' && req.role !== 'admin') {
        throw new HttpError(403, 'Chỉ Admin được tải ảnh tư liệu / ghi âm.');
      }
      const contentType = String(req.headers['content-type'] || '').split(';')[0].trim();
      const ext = EXT_BY_TYPE[contentType];
      if (!ext) throw new HttpError(400, `Định dạng file không hỗ trợ: ${contentType || 'không rõ'}.`);
      if (kind !== 'audio' && !contentType.startsWith('image/')) {
        throw new HttpError(400, 'File ảnh phải là định dạng ảnh.');
      }
      if (kind === 'audio' && !contentType.startsWith('audio/')) {
        throw new HttpError(400, 'File ghi âm phải là định dạng âm thanh.');
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        throw new HttpError(400, 'File tải lên trống.');
      }
      const { rows: memberRows } = await pool.query(
        'select id from public.members where id = $1', [memberId],
      );
      if (!memberRows[0]) throw new HttpError(404, 'Không có người này trong gia phả.');
      const rand = randomBytes(6).toString('hex');
      const fileName = `${kind}-${Date.now()}-${rand}.${ext}`;
      const rel = kind === 'avatar' ? `avatars/${memberId}/${fileName}` : `${memberId}/${fileName}`;
      const target = safeMediaPath(rel);
      mkdirSync(dirname(target.abs), { recursive: true });
      writeFileSync(target.abs, req.body);
      res.json({ path: rel });
    }),
  );

  app.get('/api/media/file/*splat', requireLogin, wrap(async (req, res) => {
    const rel = decodeURIComponent((req.params.splat || []).join('/'));
    const target = safeMediaPath(rel);
    if (!target || !existsSync(target.abs)) throw new HttpError(404, 'Không tìm thấy file.');
    res.setHeader('Content-Type', TYPE_BY_EXT[extname(target.abs).toLowerCase()] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.sendFile(target.abs);
  }));

  app.delete('/api/media/file', requireLogin, wrap(async (req, res) => {
    const rel = String(req.body?.path ?? '');
    // Thành viên chỉ xóa được file ảnh đại diện của luồng tải avatar.
    if (req.role !== 'admin' && !rel.startsWith('avatars/')) {
      throw new HttpError(403, 'Chỉ Admin được xóa file này.');
    }
    const target = safeMediaPath(rel);
    if (target && existsSync(target.abs)) rmSync(target.abs, { force: true });
    res.json({ ok: true });
  }));

  // Hàng member_media: Admin ghi; Thành viên đặt avatar qua endpoint riêng.
  app.post('/api/media', requireAdmin, wrap(async (req, res) => {
    const b = req.body ?? {};
    const kind = ['avatar', 'photo', 'audio'].includes(b.kind) ? b.kind : 'photo';
    const { rows } = await pool.query(
      `insert into public.member_media (member_id, kind, url, caption)
       values ($1, $2, $3, $4) returning *`,
      [String(b.member_id ?? ''), kind, String(b.url ?? ''), String(b.caption ?? '')],
    );
    broadcast('member_media', 'INSERT', rows[0]);
    res.json({ media: rows[0] });
  }));

  app.patch('/api/media/:id', requireAdmin, wrap(async (req, res) => {
    const { rows } = await pool.query(
      'update public.member_media set caption = $1 where id = $2 returning *',
      [String(req.body?.caption ?? ''), req.params.id],
    );
    if (!rows[0]) throw new HttpError(404, 'Không tìm thấy ảnh.');
    broadcast('member_media', 'UPDATE', rows[0]);
    res.json({ media: rows[0] });
  }));

  app.delete('/api/media/:id', requireAdmin, wrap(async (req, res) => {
    const { rows } = await pool.query(
      'delete from public.member_media where id = $1 returning *', [req.params.id],
    );
    if (rows[0]) broadcast('member_media', 'DELETE', null, rows[0].id);
    res.json({ ok: true });
  }));

  // Thành viên/Admin đặt ảnh đại diện kèm tên người tải (set_member_avatar).
  app.post('/api/media/avatar', requireLogin, wrap(async (req, res) => {
    const b = req.body ?? {};
    try {
      await pool.query('select public.set_member_avatar($1, $2, $3, $4)', [
        String(b.memberId ?? ''), String(b.path ?? ''),
        String(b.tenNguoiTai ?? ''), req.role,
      ]);
    } catch (err) {
      throw new HttpError(400, err.message);
    }
    const { rows } = await pool.query(
      `select * from public.member_media where member_id = $1 and kind = 'avatar'
       order by created_at desc limit 1`,
      [String(b.memberId ?? '')],
    );
    if (rows[0]) broadcast('member_media', 'UPDATE', rows[0]);
    res.json({ media: rows[0] ?? null });
  }));

  // ----- Ký ức & lời kể (Admin ghi) -----
  app.post('/api/stories', requireAdmin, wrap(async (req, res) => {
    const b = req.body ?? {};
    const { rows } = await pool.query(
      `insert into public.member_stories (member_id, title, content, audio_url)
       values ($1, $2, $3, $4) returning *`,
      [
        String(b.member_id ?? ''), String(b.title ?? ''),
        String(b.content ?? ''), String(b.audio_url ?? ''),
      ],
    );
    broadcast('member_stories', 'INSERT', rows[0]);
    res.json({ story: rows[0] });
  }));

  app.patch('/api/stories/:id', requireAdmin, wrap(async (req, res) => {
    const b = req.body ?? {};
    const { rows } = await pool.query(
      `update public.member_stories set member_id = $1, title = $2, content = $3, audio_url = $4
       where id = $5 returning *`,
      [
        String(b.member_id ?? ''), String(b.title ?? ''), String(b.content ?? ''),
        String(b.audio_url ?? ''), req.params.id,
      ],
    );
    if (!rows[0]) throw new HttpError(404, 'Không tìm thấy bài kể.');
    broadcast('member_stories', 'UPDATE', rows[0]);
    res.json({ story: rows[0] });
  }));

  app.delete('/api/stories/:id', requireAdmin, wrap(async (req, res) => {
    const { rows } = await pool.query(
      'delete from public.member_stories where id = $1 returning *', [req.params.id],
    );
    if (rows[0]) broadcast('member_stories', 'DELETE', null, rows[0].id);
    res.json({ ok: true });
  }));

  // ----- SSE realtime -----
  app.get('/api/events', requireLogin, (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    res.write('data: {"table":"__ready","eventType":"READY"}\n\n');
    sseClients.add(res);
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  // ----- Frontend tĩnh + SPA fallback -----
  if (distDir && existsSync(distDir)) {
    app.use(express.static(distDir, { index: false, maxAge: '1h' }));
    app.get('/*splat', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(join(distDir, 'index.html'));
    });
  }

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Không tìm thấy API.', code: 'not_found' });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message, code: err.code ?? 'error' });
      return;
    }
    if (err?.type === 'entity.too.large') {
      res.status(413).json({ error: 'File tải lên quá lớn (tối đa 25MB).', code: 'too_large' });
      return;
    }
    console.error('Lỗi server:', err);
    res.status(500).json({ error: 'Lỗi máy chủ. Hãy thử lại sau.', code: 'server_error' });
  });

  return { app, broadcast };
}
