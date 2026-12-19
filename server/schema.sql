-- Gia phả dòng tộc — schema PostgreSQL thường (tự host Coolify + Docker).
-- Chuyển từ supabase/schema.sql: giữ nguyên 9 bảng nghiệp vụ, trigger nhật ký
-- sửa và logic plpgsql (khóa version, quy tắc R1/R2/R3/R7, xác nhận, gán mẹ,
-- ảnh đại diện). Bỏ toàn bộ phụ thuộc Supabase: không auth.jwt(), không RLS/
-- policy, không storage.buckets, không publication realtime, không role
-- anon/authenticated. Vai trò (admin/member) do server Node kiểm tra phiên
-- đăng nhập rồi truyền vào hàm qua tham số p_role.
-- Server chạy file này mỗi lần khởi động; mọi lệnh đều idempotent.

-- gen_random_uuid() có sẵn từ PostgreSQL 13, không cần extension.

-- Tài khoản dùng chung theo vai trò (Admin / Thành viên). Mật khẩu lưu dạng
-- băm scrypt do server tạo; server seed từ biến môi trường khi bảng trống.
create table if not exists public.users (
  role text primary key check (role in ('admin', 'member')),
  password_hash text not null,
  updated_at timestamptz not null default now()
);

-- Phiên đăng nhập: cookie chứa token ngẫu nhiên, DB chỉ lưu SHA-256 của token.
create table if not exists public.sessions (
  token_hash text primary key,
  role text not null check (role in ('admin', 'member')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists sessions_expires_idx on public.sessions (expires_at);

-- 1. Bảng members (23 cột CSV + xác nhận cả họ + ngữ cảnh nhật ký + version)
create table if not exists public.members (
  id text primary key,
  ho_ten text not null default '',
  vai_tro text not null default 'xuat_dinh',
  gioi_tinh text not null default 'Nam',
  doi integer not null default 1,
  id_bo text not null default '',
  id_chong text not null default '',
  thu_tu integer not null default 1,
  trang_thai text not null default 'con_song',
  nam_sinh text not null default '',
  ngay_mat text not null default '',
  ngay_gio_am text not null default '',
  thong_tin_chong text not null default '',
  nghe_nghiep text not null default '',
  noi_cong_tac text not null default '',
  hoc_vi text not null default '',
  hoc_ham text not null default '',
  giai_thuong text not null default '',
  so_dien_thoai text not null default '',
  dia_chi text not null default '',
  ghi_chu text not null default '',
  chua_xac_minh boolean not null default false,
  id_me text not null default '',
  xac_nhan text not null default 'chua'
    check (xac_nhan in ('chua', 'cho_duyet', 'da_xac_nhan', 'tranh_chap')),
  xac_nhan_boi text not null default '',
  xac_nhan_luc timestamptz,
  last_changed_by text not null default '',
  last_change_source text not null default '',
  last_change_note text not null default '',
  last_batch_id text not null default '',
  last_request_id text not null default '',
  version integer not null default 1,
  updated_at timestamptz not null default now()
);

-- 2. Đề xuất sửa chờ Admin duyệt (changes là JSON { field: { old, new } })
create table if not exists public.pending_requests (
  req_id text primary key,
  ts bigint not null,
  target_id text not null default '',
  base_version integer not null default 1,
  type text not null default '',
  note text not null default '',
  by text not null default '',
  changes jsonb not null default '{}'::jsonb,
  status text not null default 'PENDING',
  created_at timestamptz not null default now()
);

-- 3. Cài đặt ứng dụng (nhắc giỗ + chữ in phả đồ), 1 hàng id = 'default'
create table if not exists public.app_settings (
  id text primary key,
  reminder_email text not null default '',
  reminder_days_before integer not null default 3,
  ten_ho text not null default '',
  cau_doi_trai text not null default '',
  cau_doi_phai text not null default '',
  updated_at timestamptz not null default now()
);

-- 4. Lịch sử ấn bản in
create table if not exists public.print_editions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  scope_kind text not null default '',
  scope_label text not null default '',
  people_count integer not null default 0,
  file_name text not null default '',
  note text not null default ''
);

-- 5. Ảnh đại diện / ảnh tư liệu / ghi âm (url = đường dẫn file trong MEDIA_DIR)
create table if not exists public.member_media (
  id uuid primary key default gen_random_uuid(),
  member_id text not null,
  kind text not null default 'photo' check (kind in ('avatar', 'photo', 'audio')),
  url text not null default '',
  caption text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists member_media_member_idx on public.member_media (member_id, kind);

-- 6. Ký ức & lời kể kèm ghi âm
create table if not exists public.member_stories (
  id uuid primary key default gen_random_uuid(),
  member_id text not null,
  title text not null default '',
  content text not null default '',
  audio_url text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists member_stories_member_idx on public.member_stories (member_id);

-- 7. Nhật ký sửa (trigger ghi; app/server chỉ đọc, trừ dòng avatar_url)
create table if not exists public.member_changes (
  id uuid primary key default gen_random_uuid(),
  member_id text not null,
  field text not null,
  old_value text,
  new_value text,
  changed_by text not null default '',
  source text not null,
  request_id text,
  confirmed_by text not null default '',
  batch_id text,
  created_at timestamptz not null default now()
);
create index if not exists member_changes_member_created_idx
  on public.member_changes (member_id, created_at desc);
create index if not exists member_changes_created_idx
  on public.member_changes (created_at desc);

-- 8. Lịch sử xuất file
create table if not exists public.exports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  file_name text not null default '',
  people_count integer not null default 0,
  changes_count integer not null default 0,
  exported_by text not null default '',
  note text not null default ''
);
create index if not exists exports_created_idx on public.exports (created_at desc);

-- 9. Lượt xác nhận "Đúng/Sai" cả họ
create table if not exists public.member_confirmations (
  id uuid primary key default gen_random_uuid(),
  member_id text not null,
  by_name text not null,
  relation text not null default '',
  verdict text not null check (verdict in ('dung', 'sai')),
  note text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists member_confirmations_member_idx
  on public.member_confirmations (member_id, created_at);

-- Bỏ chữ ký hàm cũ (bản Supabase không có p_role) nếu DB từng chạy bản cũ.
drop function if exists public.save_members(jsonb);
drop function if exists public.set_member_avatar(text, text, text);
drop function if exists public.confirm_member(text, text, text, integer, text, text);
drop function if exists public.set_child_mother(text, jsonb, text, text, text);
drop function if exists public.current_role_name();

-- Trigger ghi nhật ký sửa: chép ngữ cảnh last_* trên members sang
-- member_changes, so từng cột dữ liệu khi UPDATE.

create or replace function public.log_member_change()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  ctx_changed_by text;
  ctx_source text;
  ctx_confirmed_by text;
  ctx_batch_id text;
  ctx_request_id text;
begin
  if tg_op = 'DELETE' then
    -- Xóa: ngữ cảnh lấy từ dòng cũ (app cập nhật 5 cột last_* ngay trước
    -- khi xóa để dòng cũ mang đúng ai/nguồn/xác nhận của lần xóa).
    insert into public.member_changes
      (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (
      old.id, '*', old.ho_ten, null,
      coalesce(old.last_changed_by, ''),
      coalesce(nullif(old.last_change_source, ''), 'delete'),
      nullif(old.last_request_id, ''),
      coalesce(old.last_change_note, ''),
      nullif(old.last_batch_id, '')
    );
    return old;
  end if;

  ctx_changed_by := coalesce(new.last_changed_by, '');
  ctx_confirmed_by := coalesce(new.last_change_note, '');
  ctx_batch_id := nullif(new.last_batch_id, '');
  ctx_request_id := nullif(new.last_request_id, '');

  if tg_op = 'INSERT' then
    ctx_source := coalesce(nullif(new.last_change_source, ''), 'create');
    insert into public.member_changes
      (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (
      new.id, '*', null, new.ho_ten,
      ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id
    );
    return new;
  end if;

  -- UPDATE: so từng cột trong 23 cột dữ liệu (bỏ qua version, updated_at
  -- và 5 cột ngữ cảnh last_*). Mỗi cột đổi ghi 1 dòng old/new dạng text;
  -- chua_xac_minh ghi '1' khi true, '' khi false (nhất quán với CSV).
  ctx_source := coalesce(nullif(new.last_change_source, ''), 'admin_direct');

  if old.id is distinct from new.id then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'id', old.id, new.id, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.ho_ten is distinct from new.ho_ten then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'ho_ten', old.ho_ten, new.ho_ten, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.vai_tro is distinct from new.vai_tro then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'vai_tro', old.vai_tro, new.vai_tro, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.gioi_tinh is distinct from new.gioi_tinh then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'gioi_tinh', old.gioi_tinh, new.gioi_tinh, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.doi is distinct from new.doi then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'doi', old.doi::text, new.doi::text, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.id_bo is distinct from new.id_bo then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'id_bo', old.id_bo, new.id_bo, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.id_chong is distinct from new.id_chong then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'id_chong', old.id_chong, new.id_chong, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.thu_tu is distinct from new.thu_tu then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'thu_tu', old.thu_tu::text, new.thu_tu::text, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.trang_thai is distinct from new.trang_thai then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'trang_thai', old.trang_thai, new.trang_thai, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.nam_sinh is distinct from new.nam_sinh then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'nam_sinh', old.nam_sinh, new.nam_sinh, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.ngay_mat is distinct from new.ngay_mat then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'ngay_mat', old.ngay_mat, new.ngay_mat, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.ngay_gio_am is distinct from new.ngay_gio_am then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'ngay_gio_am', old.ngay_gio_am, new.ngay_gio_am, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.thong_tin_chong is distinct from new.thong_tin_chong then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'thong_tin_chong', old.thong_tin_chong, new.thong_tin_chong, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.nghe_nghiep is distinct from new.nghe_nghiep then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'nghe_nghiep', old.nghe_nghiep, new.nghe_nghiep, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.noi_cong_tac is distinct from new.noi_cong_tac then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'noi_cong_tac', old.noi_cong_tac, new.noi_cong_tac, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.hoc_vi is distinct from new.hoc_vi then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'hoc_vi', old.hoc_vi, new.hoc_vi, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.hoc_ham is distinct from new.hoc_ham then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'hoc_ham', old.hoc_ham, new.hoc_ham, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.giai_thuong is distinct from new.giai_thuong then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'giai_thuong', old.giai_thuong, new.giai_thuong, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.so_dien_thoai is distinct from new.so_dien_thoai then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'so_dien_thoai', old.so_dien_thoai, new.so_dien_thoai, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.dia_chi is distinct from new.dia_chi then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'dia_chi', old.dia_chi, new.dia_chi, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.ghi_chu is distinct from new.ghi_chu then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'ghi_chu', old.ghi_chu, new.ghi_chu, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.chua_xac_minh is distinct from new.chua_xac_minh then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'chua_xac_minh',
      case when old.chua_xac_minh then '1' else '' end,
      case when new.chua_xac_minh then '1' else '' end,
      ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.id_me is distinct from new.id_me then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'id_me', old.id_me, new.id_me, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;

  -- Mục 4: theo dõi thêm 3 cột xác nhận cả họ.
  if old.xac_nhan is distinct from new.xac_nhan then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'xac_nhan', old.xac_nhan, new.xac_nhan, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.xac_nhan_boi is distinct from new.xac_nhan_boi then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'xac_nhan_boi', old.xac_nhan_boi, new.xac_nhan_boi, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.xac_nhan_luc is distinct from new.xac_nhan_luc then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'xac_nhan_luc', old.xac_nhan_luc::text, new.xac_nhan_luc::text, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;

  -- Mục 4 xuất bản cuối: Admin ghi lý do cho người chưa xác nhận bằng
  -- cách cập nhật riêng 5 cột ngữ cảnh (source='xac_nhan', ghi chú bắt
  -- đầu '[Xuất bản cuối]', batch mới). Không cột dữ liệu nào đổi nên
  -- ghi 1 dòng nhật ký field='xac_nhan' (old = new = trạng thái hiện
  -- tại) để lý do nằm trong member_changes kèm người xuất/thời gian.
  if ctx_source = 'xac_nhan'
     and ctx_confirmed_by like '[Xuất bản cuối]%'
     and old.last_batch_id is distinct from new.last_batch_id then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'xac_nhan', old.xac_nhan, new.xac_nhan, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;

  return new;
end;
$$;

drop trigger if exists members_log_change on public.members;
create trigger members_log_change
  after insert or update or delete on public.members
  for each row execute function public.log_member_change();

create or replace function public.save_members(rows jsonb, p_role text)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  r jsonb;
  r_id text;
  r_expected_version integer;
  v_new_version integer;
  v_current_version integer;
  v_ord bigint;
  v_doi integer;
  v_vai_tro text;
  v_id_bo text;
  v_id_chong text;
  v_id_me text;
  v_note text;
  v_rule text;
  v_msg text;
  ref_vai_tro text;
  ref_doi integer;
  v_seen text[];
  v_cur text;
  v_next text;
  v_guard integer;
  results jsonb := '[]'::jsonb;
begin
  if p_role <> 'admin' then
    raise exception 'Chi Admin duoc luu';
  end if;
  -- rows null / không phải mảng -> không có gì để lưu.
  if rows is null or jsonb_typeof(rows) <> 'array' then
    return results;
  end if;

  for r, v_ord in
    select elem.value, elem.ord
    from jsonb_array_elements(rows) with ordinality as elem(value, ord)
    order by elem.ord
  loop
    r_id := coalesce(r ->> 'id', '');
    r_expected_version := nullif(r ->> 'expected_version', '')::integer;
    v_new_version := null;
    v_current_version := null;

    -- Mục 3: kiểm tra R1/R2/R3/R7 phía máy chủ. Vi phạm -> không ghi
    -- dòng này, trả reason='data_rule' kèm rule + message. Admin bỏ qua
    -- có lý do: last_change_note chứa tiền tố "[Bỏ qua R3 <id>: ...]"
    -- (app ghi) thì cho qua đúng quy tắc đó, lý do nằm trong nhật ký.
    v_doi := coalesce(nullif(r ->> 'doi', '')::integer, 1);
    v_vai_tro := coalesce(r ->> 'vai_tro', 'xuat_dinh');
    v_id_bo := coalesce(r ->> 'id_bo', '');
    v_id_chong := coalesce(r ->> 'id_chong', '');
    v_id_me := coalesce(r ->> 'id_me', '');
    v_note := coalesce(r ->> 'last_change_note', '');
    v_rule := null;
    v_msg := null;

    -- R1: thiếu id / trùng id trong cùng đợt ghi.
    if r_id = '' then
      v_rule := 'R1'; v_msg := 'Thiếu id.';
    elsif v_id_bo = r_id and r_id <> '' then
      v_rule := 'R7'; v_msg := 'Tự làm bố/mẹ của chính mình (vòng lặp bố-con).';
    end if;

    -- R2/R3: chồng (vợ) hoặc bố (con). Tra người tham chiếu trong đợt
    -- ghi trước (nhập CSV thêm cả bố lẫn con), không có mới tra bảng.
    if v_rule is null and v_vai_tro = 'vo_dau' then
      if v_id_chong = '' then
        v_rule := 'R2'; v_msg := 'Vợ/con dâu chưa gắn id_chong.';
      else
        select e.value ->> 'vai_tro', nullif(e.value ->> 'doi', '')::integer
          into ref_vai_tro, ref_doi
          from jsonb_array_elements(rows) as e(value)
          where e.value ->> 'id' = v_id_chong limit 1;
        if not found then
          select vai_tro, doi into ref_vai_tro, ref_doi
            from public.members where id = v_id_chong;
        end if;
        if ref_vai_tro is null then
          v_rule := 'R2'; v_msg := 'id_chong "' || v_id_chong || '" không tồn tại.';
        elsif ref_vai_tro <> 'xuat_dinh' then
          v_rule := 'R2'; v_msg := 'Chồng "' || v_id_chong || '" không phải xuat_dinh.';
        elsif ref_doi <> v_doi then
          v_rule := 'R3'; v_msg := 'Đời vợ (' || v_doi || ') lệch đời chồng (' || ref_doi || ').';
        end if;
      end if;
    elsif v_rule is null and v_doi > 1 then
      if v_id_bo = '' then
        v_rule := 'R2'; v_msg := 'Đời ' || v_doi || ' chưa gắn id_bo.';
      else
        select e.value ->> 'vai_tro', nullif(e.value ->> 'doi', '')::integer
          into ref_vai_tro, ref_doi
          from jsonb_array_elements(rows) as e(value)
          where e.value ->> 'id' = v_id_bo limit 1;
        if not found then
          select vai_tro, doi into ref_vai_tro, ref_doi
            from public.members where id = v_id_bo;
        end if;
        if ref_vai_tro is null then
          v_rule := 'R2'; v_msg := 'id_bo "' || v_id_bo || '" không tồn tại.';
        elsif ref_vai_tro = 'vo_dau' then
          v_rule := 'R2'; v_msg := 'Bố "' || v_id_bo || '" là vo_dau, sai vai trò.';
        elsif ref_doi <> v_doi - 1 then
          -- bố con_gai = nối theo mẹ (HỢI-HOA): hợp lệ, vẫn kiểm đời.
          v_rule := 'R3';
          v_msg := 'Đời con (' || v_doi || ') khác đời bố/mẹ + 1 (' || (ref_doi + 1) || ').';
        end if;
      end if;
    end if;

    -- R2/R3: mẹ (id_me). Mẹ không phải vợ của bố chỉ cảnh báo phía app,
    -- máy chủ không chặn.
    if v_rule is null and v_id_me <> '' then
      if v_id_me = r_id then
        v_rule := 'R2'; v_msg := 'id_me trỏ về chính mình.';
      else
        select e.value ->> 'vai_tro', nullif(e.value ->> 'doi', '')::integer
          into ref_vai_tro, ref_doi
          from jsonb_array_elements(rows) as e(value)
          where e.value ->> 'id' = v_id_me limit 1;
        if not found then
          select vai_tro, doi into ref_vai_tro, ref_doi
            from public.members where id = v_id_me;
        end if;
        if ref_vai_tro is null then
          v_rule := 'R2'; v_msg := 'id_me "' || v_id_me || '" không tồn tại.';
        elsif ref_vai_tro = 'vo_dau' or (ref_vai_tro = 'con_gai' and v_id_bo = v_id_me) then
          if ref_doi <> v_doi - 1 then
            v_rule := 'R3';
            v_msg := 'Đời con (' || v_doi || ') khác đời mẹ + 1 (' || (ref_doi + 1) || ').';
          end if;
        else
          v_rule := 'R2';
          v_msg := 'Mẹ "' || v_id_me || '" phải là vo_dau hoặc mẹ con_gai nối theo mẹ.';
        end if;
      end if;
    end if;

    -- R7: vòng lặp bố-con (đi theo id_bo trong đợt ghi + bảng).
    if v_rule is null and v_id_bo <> '' then
      v_seen := array[r_id];
      v_cur := v_id_bo;
      v_guard := 0;
      while v_cur <> '' and v_guard < 200 loop
        v_guard := v_guard + 1;
        if v_cur = any(v_seen) then
          v_rule := 'R7';
          v_msg := 'Vòng lặp bố-con qua "' || v_cur || '".';
          exit;
        end if;
        v_seen := v_seen || v_cur;
        select coalesce(e.value ->> 'id_bo', '') into v_next
          from jsonb_array_elements(rows) as e(value)
          where e.value ->> 'id' = v_cur limit 1;
        if not found then
          select coalesce(id_bo, '') into v_next
            from public.members where id = v_cur;
        end if;
        v_cur := coalesce(v_next, '');
        v_next := null;
      end loop;
    end if;

    if v_rule is not null
       and v_note not like '%[Bỏ qua ' || v_rule || ' %' then
      results := results || jsonb_build_object(
        'id', r_id, 'ok', false, 'reason', 'data_rule',
        'rule', v_rule, 'message', v_msg);
      continue;
    end if;

    if r_expected_version is null then
      -- Người mới: trùng id thì ON CONFLICT bỏ qua, không ghi đè.
      insert into public.members (
        id, ho_ten, vai_tro, gioi_tinh, doi, id_bo, id_chong, thu_tu,
        trang_thai, nam_sinh, ngay_mat, ngay_gio_am, thong_tin_chong,
        nghe_nghiep, noi_cong_tac, hoc_vi, hoc_ham, giai_thuong,
        so_dien_thoai, dia_chi, ghi_chu, chua_xac_minh, id_me,
        xac_nhan, xac_nhan_boi, xac_nhan_luc,
        last_changed_by, last_change_source, last_change_note,
        last_batch_id, last_request_id,
        version, updated_at
      ) values (
        r_id,
        coalesce(r ->> 'ho_ten', ''),
        coalesce(r ->> 'vai_tro', 'xuat_dinh'),
        coalesce(r ->> 'gioi_tinh', 'Nam'),
        coalesce(nullif(r ->> 'doi', '')::integer, 1),
        coalesce(r ->> 'id_bo', ''),
        coalesce(r ->> 'id_chong', ''),
        coalesce(nullif(r ->> 'thu_tu', '')::integer, 1),
        coalesce(r ->> 'trang_thai', 'con_song'),
        coalesce(r ->> 'nam_sinh', ''),
        coalesce(r ->> 'ngay_mat', ''),
        coalesce(r ->> 'ngay_gio_am', ''),
        coalesce(r ->> 'thong_tin_chong', ''),
        coalesce(r ->> 'nghe_nghiep', ''),
        coalesce(r ->> 'noi_cong_tac', ''),
        coalesce(r ->> 'hoc_vi', ''),
        coalesce(r ->> 'hoc_ham', ''),
        coalesce(r ->> 'giai_thuong', ''),
        coalesce(r ->> 'so_dien_thoai', ''),
        coalesce(r ->> 'dia_chi', ''),
        coalesce(r ->> 'ghi_chu', ''),
        coalesce(lower(r ->> 'chua_xac_minh') in ('true', 't', '1', 'yes'), false),
        coalesce(r ->> 'id_me', ''),
        case when coalesce(r ->> 'xac_nhan', 'chua') in ('chua', 'cho_duyet', 'da_xac_nhan', 'tranh_chap')
             then r ->> 'xac_nhan' else 'chua' end,
        coalesce(r ->> 'xac_nhan_boi', ''),
        nullif(r ->> 'xac_nhan_luc', '')::timestamptz,
        coalesce(r ->> 'last_changed_by', ''),
        coalesce(r ->> 'last_change_source', ''),
        coalesce(r ->> 'last_change_note', ''),
        coalesce(r ->> 'last_batch_id', ''),
        coalesce(r ->> 'last_request_id', ''),
        1, now()
      )
      on conflict (id) do nothing
      returning version into v_new_version;

      if v_new_version is not null then
        results := results || jsonb_build_object(
          'id', r_id, 'ok', true, 'new_version', v_new_version);
      else
        results := results || jsonb_build_object(
          'id', r_id, 'ok', false, 'reason', 'exists');
      end if;
    else
      -- Người đã có: chỉ cập nhật khi version còn khớp bản app đã đọc.
      update public.members set
        id = r_id,
        ho_ten = coalesce(r ->> 'ho_ten', ''),
        vai_tro = coalesce(r ->> 'vai_tro', 'xuat_dinh'),
        gioi_tinh = coalesce(r ->> 'gioi_tinh', 'Nam'),
        doi = coalesce(nullif(r ->> 'doi', '')::integer, 1),
        id_bo = coalesce(r ->> 'id_bo', ''),
        id_chong = coalesce(r ->> 'id_chong', ''),
        thu_tu = coalesce(nullif(r ->> 'thu_tu', '')::integer, 1),
        trang_thai = coalesce(r ->> 'trang_thai', 'con_song'),
        nam_sinh = coalesce(r ->> 'nam_sinh', ''),
        ngay_mat = coalesce(r ->> 'ngay_mat', ''),
        ngay_gio_am = coalesce(r ->> 'ngay_gio_am', ''),
        thong_tin_chong = coalesce(r ->> 'thong_tin_chong', ''),
        nghe_nghiep = coalesce(r ->> 'nghe_nghiep', ''),
        noi_cong_tac = coalesce(r ->> 'noi_cong_tac', ''),
        hoc_vi = coalesce(r ->> 'hoc_vi', ''),
        hoc_ham = coalesce(r ->> 'hoc_ham', ''),
        giai_thuong = coalesce(r ->> 'giai_thuong', ''),
        so_dien_thoai = coalesce(r ->> 'so_dien_thoai', ''),
        dia_chi = coalesce(r ->> 'dia_chi', ''),
        ghi_chu = coalesce(r ->> 'ghi_chu', ''),
        chua_xac_minh = coalesce(lower(r ->> 'chua_xac_minh') in ('true', 't', '1', 'yes'), false),
        id_me = coalesce(r ->> 'id_me', ''),
        -- Mục 4: giữ trạng thái xác nhận app gửi kèm; app cũ không gửi
        -- 3 cột này thì giữ nguyên giá trị đang có (không xóa xác nhận).
        xac_nhan = case
          when r ? 'xac_nhan' and coalesce(r ->> 'xac_nhan', 'chua') in ('chua', 'cho_duyet', 'da_xac_nhan', 'tranh_chap')
            then r ->> 'xac_nhan'
          when r ? 'xac_nhan' then 'chua'
          else xac_nhan end,
        xac_nhan_boi = case when r ? 'xac_nhan_boi' then coalesce(r ->> 'xac_nhan_boi', '') else xac_nhan_boi end,
        xac_nhan_luc = case when r ? 'xac_nhan_luc' then nullif(r ->> 'xac_nhan_luc', '')::timestamptz else xac_nhan_luc end,
        last_changed_by = coalesce(r ->> 'last_changed_by', ''),
        last_change_source = coalesce(r ->> 'last_change_source', ''),
        last_change_note = coalesce(r ->> 'last_change_note', ''),
        last_batch_id = coalesce(r ->> 'last_batch_id', ''),
        last_request_id = coalesce(r ->> 'last_request_id', ''),
        version = version + 1,
        updated_at = now()
      where id = r_id and version = r_expected_version
      returning version into v_new_version;

      if v_new_version is not null then
        results := results || jsonb_build_object(
          'id', r_id, 'ok', true, 'new_version', v_new_version);
      else
        select version into v_current_version
        from public.members where id = r_id;
        if v_current_version is not null then
          results := results || jsonb_build_object(
            'id', r_id, 'ok', false, 'reason', 'version_conflict',
            'current_version', v_current_version);
        else
          results := results || jsonb_build_object(
            'id', r_id, 'ok', false, 'reason', 'missing');
        end if;
      end if;
    end if;
  end loop;

  return results;
end;
$$;


create or replace function public.set_member_avatar(p_member_id text, p_avatar_url text, p_ten_nguoi_tai text, p_role text)
returns void language plpgsql set search_path = public as $$
declare v_old text;
begin
  if p_role not in ('admin','member') then
    raise exception 'Chua dang nhap';
  end if;
  if coalesce(trim(p_ten_nguoi_tai),'') = '' then
    raise exception 'Phai dien ten nguoi tai anh';
  end if;
  if coalesce(trim(p_avatar_url),'') = '' then
    raise exception 'Anh dai dien khong duoc de trong';
  end if;
  if not exists (select 1 from public.members where id = p_member_id) then
    raise exception 'Khong co nguoi nay';
  end if;
  select url into v_old from public.member_media
   where member_media.member_id = p_member_id and kind = 'avatar'
   order by created_at desc limit 1;
  delete from public.member_media
   where member_media.member_id = p_member_id and kind = 'avatar';
  insert into public.member_media(member_id, kind, url, caption)
  values (p_member_id, 'avatar', p_avatar_url, '');
  insert into public.member_changes(member_id, field, old_value, new_value, changed_by, source)
  values (p_member_id, 'avatar_url', v_old, p_avatar_url,
          p_ten_nguoi_tai, 'avatar-' || p_role);
end $$;

create or replace function public.confirm_member(
  p_id text,
  p_xac_nhan text,
  p_boi text,
  p_version integer,
  p_changed_by text,
  p_confirmed_by text,
  p_role text
)
returns table (version integer, xac_nhan_luc timestamptz)
language plpgsql
set search_path = public
as $$
declare
  v_role text := p_role;
  v_version integer;
  v_luc timestamptz;
begin
  if v_role not in ('admin', 'member') then
    raise exception 'Chua dang nhap';
  end if;
  if p_xac_nhan not in ('da_xac_nhan', 'chua') then
    raise exception 'Trang thai xac nhan khong hop le';
  end if;
  if p_xac_nhan = 'chua' and v_role <> 'admin' then
    raise exception 'Chi Admin duoc go xac nhan';
  end if;
  if coalesce(trim(p_boi), '') = '' then
    raise exception 'Thieu ten nguoi xac nhan';
  end if;
  if p_xac_nhan = 'da_xac_nhan' and v_role = 'member'
     and trim(p_boi) not like 'Thành viên xác nhận – %' then
    raise exception 'Chuoi nguoi xac nhan khong dung vai tro Thanh vien';
  end if;
  if p_xac_nhan = 'da_xac_nhan' and v_role = 'admin'
     and trim(p_boi) not like 'Admin xác nhận – %' then
    raise exception 'Chuoi nguoi xac nhan khong dung vai tro Admin';
  end if;
  if p_xac_nhan = 'chua'
     and trim(p_boi) not like 'Admin gỡ xác nhận – %' then
    raise exception 'Chuoi nguoi go xac nhan khong hop le';
  end if;

  update public.members
     set xac_nhan = p_xac_nhan,
         xac_nhan_boi = trim(p_boi),
         xac_nhan_luc = now(),
         version = coalesce(members.version, 1) + 1,
         updated_at = now(),
         last_changed_by = coalesce(p_changed_by, ''),
         last_change_source = 'xac_nhan',
         last_change_note = coalesce(nullif(p_confirmed_by, ''), trim(p_boi)),
         last_batch_id = '',
         last_request_id = ''
   where members.id = p_id
     and coalesce(members.version, 1) = coalesce(p_version, 1)
  returning members.version, members.xac_nhan_luc into v_version, v_luc;

  -- Không trả hàng: lệch version (dữ liệu vừa đổi) hoặc không có người
  -- này — app đọc lại bản mới rồi thử lại một lần.
  if v_version is null then
    return;
  end if;
  version := v_version;
  xac_nhan_luc := v_luc;
  return next;
end;
$$;

create or replace function public.set_child_mother(
  p_mother_id text,
  p_changes jsonb,
  p_ten text,
  p_note text,
  p_batch_id text,
  p_role text
)
returns table (id text, version integer, id_me text, xac_nhan text,
               xac_nhan_boi text, xac_nhan_luc timestamptz)
language plpgsql
set search_path = public
as $$
declare
  v_role text := p_role;
  v_ten text := regexp_replace(trim(coalesce(p_ten, '')), '\s+', ' ', 'g');
  v_note text := left(trim(coalesce(p_note, '')), 1000);
  v_source text;
  v_mother public.members%rowtype;
  v_child public.members%rowtype;
  v_item jsonb;
  v_child_id text;
  v_assign boolean;
  v_version integer;
  v_new_me text;
  v_untick boolean;
  v_now timestamptz := now();
begin
  if v_role not in ('admin', 'member') then
    raise exception 'Chua dang nhap';
  end if;
  if v_ten = '' then
    raise exception 'Thieu ten nguoi xac nhan';
  end if;
  if length(v_ten) > 120 then
    raise exception 'Ten nguoi xac nhan qua dai';
  end if;
  if jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) = 0 then
    raise exception 'Khong co thay doi gan con';
  end if;
  if jsonb_array_length(p_changes) > 60 then
    raise exception 'Qua nhieu thay doi trong mot lan';
  end if;
  if (select count(distinct e ->> 'id') from jsonb_array_elements(p_changes) e)
     <> jsonb_array_length(p_changes) then
    raise exception 'Mot nguoi con bi lap lai';
  end if;

  select * into v_mother from public.members m where m.id = p_mother_id;
  if not found then
    raise exception 'Khong co nguoi me nay';
  end if;
  if v_mother.vai_tro <> 'vo_dau' or coalesce(v_mother.id_chong, '') = '' then
    raise exception 'Nguoi nay khong phai vo co chong trong gia pha';
  end if;

  v_source := case when v_role = 'admin' then 'admin_direct' else 'member_confirm' end;
  if v_note = '' then
    v_note := 'Gán mẹ ' || v_mother.ho_ten || ' — người xác nhận: ' || v_ten;
  end if;

  for v_item in select value from jsonb_array_elements(p_changes) loop
    v_child_id := v_item ->> 'id';
    if jsonb_typeof(v_item -> 'assign') <> 'boolean' then
      raise exception 'Thieu lua chon gan/go cho %', coalesce(v_child_id, '?');
    end if;
    v_assign := (v_item ->> 'assign')::boolean;
    v_version := coalesce((v_item ->> 'version')::integer, 1);

    select * into v_child from public.members m where m.id = v_child_id for update;
    if not found then
      raise exception 'Khong co nguoi con %', coalesce(v_child_id, '?');
    end if;
    if coalesce(v_child.id_bo, '') <> v_mother.id_chong then
      raise exception '% khong phai con cua chong nguoi me nay', v_child.ho_ten;
    end if;
    if coalesce(v_child.version, 1) <> v_version then
      raise exception 'Du lieu vua doi tren may khac (%)', v_child.ho_ten;
    end if;
    if v_assign then
      v_new_me := v_mother.id;
    else
      if v_child.id_me <> v_mother.id then
        raise exception '% khong dang gan me nay nen khong go duoc', v_child.ho_ten;
      end if;
      v_new_me := '';
    end if;
    if v_child.id_me = v_new_me then
      continue;
    end if;
    v_untick := v_child.xac_nhan = 'da_xac_nhan';

    update public.members c
       set id_me = v_new_me,
           xac_nhan = case when v_untick then 'chua' else c.xac_nhan end,
           xac_nhan_boi = case when v_untick
                               then 'Bỏ tích xanh – đã sửa sau xác nhận'
                               else c.xac_nhan_boi end,
           xac_nhan_luc = case when v_untick then v_now else c.xac_nhan_luc end,
           version = coalesce(c.version, 1) + 1,
           updated_at = v_now,
           last_changed_by = v_ten,
           last_change_source = v_source,
           last_change_note = case when v_untick
                                   then v_note || ' — Bỏ tích xanh: đã sửa sau xác nhận'
                                   else v_note end,
           last_batch_id = left(coalesce(p_batch_id, ''), 80),
           last_request_id = ''
     where c.id = v_child.id;

    id := v_child.id;
    select c.version, c.id_me, c.xac_nhan, c.xac_nhan_boi, c.xac_nhan_luc
      into version, id_me, xac_nhan, xac_nhan_boi, xac_nhan_luc
      from public.members c where c.id = v_child.id;
    return next;
  end loop;
end;
$$;
