import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import rawBundledCsv from '../../data/gia-pha-mau.csv?raw';
import { api, ApiError, mediaFileUrl } from '../lib/api';
import {
  AppSettings,
  CSV_COLUMNS,
  ChangeContext,
  ChangeSource,
  CsvColumnKey,
  FieldDelta,
  Member,
  MemberChange,
  MemberConfirmation,
  MemberMedia,
  MemberStory,
  PendingRequest,
  UndoAction,
  UserRole,
  XacNhanStatus,
} from '../types/genealogy';
import { parseMembersCsv } from '../utils/csv';
import {
  loadEditorName,
  makeChangeContext,
  newBatchId,
  saveEditorName,
  changeContextColumns,
} from '../utils/changeLog';
import { reassignThuTuByAge, syncSpouseNoteName, canonicalWifeOfNote, canonicalSpouseLabelNote } from '../utils/genealogyRules';
import type { SelectedWritePlan } from '../utils/diffCompare';
import { compressImage, deleteMediaFile, resolveMediaUrls, signedMediaUrl, storagePathFromUrl, uploadMediaFile } from '../utils/media';
import {
  confirmBoi,
  disputesForMember,
  evaluateConfirmationState,
  LY_DO_SUA_SAU_XAC_NHAN,
  revokeBoi,
  untickIfEditedAfterConfirm,
} from '../utils/confirmation';
import {
  GioRemindDays,
  loadGioRemindDays,
  loadGioSelected,
  saveGioRemindDays,
  saveGioSelected,
} from '../utils/gioReminder';

// Bản tự host: dữ liệu thật nằm trên server (PostgreSQL). Chưa đăng nhập
// chỉ xem dữ liệu mẫu đóng gói; đăng nhập xong tải dữ liệu thật qua API.

const DEFAULT_SETTINGS: AppSettings = {
  id: 'default',
  reminder_email: '',
  reminder_days_before: 3,
  ten_ho: 'MẪU',
  cau_doi_trai: 'Phúc Đức Tổ Tiên Gieo Trồng Từ Kiếp Trước',
  cau_doi_phai: 'Nhân Tâm Con Cháu Bồi Đắp Mãi Về Sau',
};

/** Chuẩn hóa 1 hàng app_settings (từ API / realtime). */
function normalizeSettings(row: any): AppSettings {
  const days = Number(row?.reminder_days_before);
  return {
    id: 'default',
    reminder_email: typeof row?.reminder_email === 'string' ? row.reminder_email : '',
    reminder_days_before: Number.isFinite(days) ? Math.min(30, Math.max(0, Math.round(days))) : 3,
    ten_ho: typeof row?.ten_ho === 'string' ? row.ten_ho : 'MẪU',
    cau_doi_trai: typeof row?.cau_doi_trai === 'string' ? row.cau_doi_trai : 'Phúc Đức Tổ Tiên Gieo Trồng Từ Kiếp Trước',
    cau_doi_phai: typeof row?.cau_doi_phai === 'string' ? row.cau_doi_phai : 'Nhân Tâm Con Cháu Bồi Đắp Mãi Về Sau',
    updated_at: row?.updated_at,
  };
}

function normalizeMediaRow(row: any): MemberMedia {
  return {
    id: String(row.id ?? ''),
    member_id: String(row.member_id ?? ''),
    kind: ['avatar', 'photo', 'audio'].includes(row.kind) ? row.kind : 'photo',
    url: String(row.url ?? ''),
    caption: String(row.caption ?? ''),
    created_at: String(row.created_at ?? ''),
  };
}

function normalizeStoryRow(row: any): MemberStory {
  return {
    id: String(row.id ?? ''),
    member_id: String(row.member_id ?? ''),
    title: String(row.title ?? ''),
    content: String(row.content ?? ''),
    audio_url: String(row.audio_url ?? ''),
    created_at: String(row.created_at ?? ''),
  };
}

function stripToDbMember(m: Member, ctx?: ChangeContext) {
  return {
    id: m.id,
    ho_ten: m.ho_ten,
    vai_tro: m.vai_tro,
    gioi_tinh: m.gioi_tinh,
    doi: Number(m.doi) || 1,
    id_bo: m.id_bo ?? '',
    id_chong: m.id_chong ?? '',
    thu_tu: Number(m.thu_tu) || 1,
    trang_thai: m.trang_thai,
    nam_sinh: m.nam_sinh ?? '',
    ngay_mat: m.ngay_mat ?? '',
    ngay_gio_am: m.ngay_gio_am ?? '',
    thong_tin_chong: m.thong_tin_chong ?? '',
    nghe_nghiep: m.nghe_nghiep ?? '',
    noi_cong_tac: m.noi_cong_tac ?? '',
    hoc_vi: m.hoc_vi ?? '',
    hoc_ham: m.hoc_ham ?? '',
    giai_thuong: m.giai_thuong ?? '',
    so_dien_thoai: m.so_dien_thoai ?? '',
    dia_chi: m.dia_chi ?? '',
    ghi_chu: m.ghi_chu ?? '',
    chua_xac_minh: m.chua_xac_minh === true,
    id_me: m.id_me ?? '',
    // Mục 4: trạng thái xác nhận cả họ (chưa chạy migration thì đường ghi
    // xác nhận cả họ).
    xac_nhan: m.xac_nhan ?? 'chua',
    xac_nhan_boi: m.xac_nhan_boi ?? '',
    xac_nhan_luc: m.xac_nhan_luc ?? null,
    version: Math.max(1, Number(m.version) || 1),
    updated_at: new Date().toISOString(),
    // Ngữ cảnh nhật ký sửa: trigger chép sang member_changes.
    ...(ctx ? changeContextColumns(ctx) : {}),
  };
}

export interface MemberWriteResult {
  /** Giữ cho tương thích giao diện; bản tự host luôn ghi đủ cột. */
  droppedIdMe: boolean;
  /** Phải bỏ 5 cột ngữ cảnh vì chưa chạy migration nhật ký sửa. */
  droppedChangeContext: boolean;
  /** Phải bỏ 3 cột xac_nhan vì chưa chạy migration mục 4. */
  droppedXacNhan: boolean;
}

export const XAC_NHAN_NOT_ACTIVATED_MSG =
  'Xác nhận cả họ chưa dùng được — hãy đăng nhập lại rồi thử lại.';

export const XAC_NHAN_COLUMNS = ['xac_nhan', 'xac_nhan_boi', 'xac_nhan_luc'] as const;

/** Nhận diện lỗi thiếu cột/bảng xác nhận (giữ cho test cũ). */
export function isMissingConfirmationError(error: {
  message?: string;
  code?: string;
} | null | undefined): boolean {
  if (!error) return false;
  const msg = error.message ?? '';
  return (
    /xac_nhan|member_confirmations/.test(msg) &&
    (error.code === 'PGRST204' ||
      error.code === 'PGRST205' ||
      error.code === '42703' ||
      error.code === '42P01' ||
      /column|schema cache|does not exist|could not find/i.test(msg))
  );
}

/** Lệch version: dữ liệu đã đổi trên máy khác kể từ lúc đọc/so sánh. */
export class VersionConflictError extends Error {
  conflictIds: string[];
  constructor(conflictIds: string[]) {
    super(
      `Dữ liệu đã đổi trên máy khác (${conflictIds.join(', ')}). Chưa ghi các dòng này — hãy xem lại màn hình So sánh với bản mới nhất.`,
    );
    this.name = 'VersionConflictError';
    this.conflictIds = conflictIds;
  }
}

export interface ExportRecord {
  fileName: string;
  peopleCount: number;
  changesCount: number;
  exportedBy: string;
  /** Ghi chú xuất bản cuối (lý do người chưa xác nhận) — cột exports.note, mục 4. */
  note?: string;
}

const LS_LAST_EXPORT_KEY = 'gia_pha_last_export_at_v1';

export interface MemberChangesResult {
  /** false = không đọc được nhật ký từ server. */
  available: boolean;
  rows: MemberChange[];
}

function normalizeMemberChangeRow(row: any): MemberChange {
  return {
    id: String(row.id ?? ''),
    member_id: String(row.member_id ?? ''),
    field: String(row.field ?? ''),
    old_value: row.old_value === null || row.old_value === undefined ? null : String(row.old_value),
    new_value: row.new_value === null || row.new_value === undefined ? null : String(row.new_value),
    changed_by: String(row.changed_by ?? ''),
    source: String(row.source ?? ''),
    request_id: row.request_id ? String(row.request_id) : null,
    confirmed_by: String(row.confirmed_by ?? ''),
    batch_id: row.batch_id ? String(row.batch_id) : null,
    created_at: String(row.created_at ?? ''),
  };
}

function normalizeMemberRow(row: any): Member {
  return {
    id: String(row.id ?? '').trim(),
    ho_ten: String(row.ho_ten ?? '').trim(),
    vai_tro: ['xuat_dinh', 'vo_dau', 'con_gai'].includes(row.vai_tro) ? row.vai_tro : 'xuat_dinh',
    gioi_tinh: row.gioi_tinh === 'Nu' ? 'Nu' : 'Nam',
    doi: Math.max(1, Number(row.doi) || 1),
    id_bo: String(row.id_bo ?? '').trim(),
    id_chong: String(row.id_chong ?? '').trim(),
    thu_tu: Math.max(1, Number(row.thu_tu) || 1),
    trang_thai: row.trang_thai === 'da_mat' ? 'da_mat' : 'con_song',
    nam_sinh: String(row.nam_sinh ?? '').trim(),
    ngay_mat: String(row.ngay_mat ?? '').trim(),
    ngay_gio_am: String(row.ngay_gio_am ?? '').trim(),
    thong_tin_chong: String(row.thong_tin_chong ?? '').trim(),
    nghe_nghiep: String(row.nghe_nghiep ?? '').trim(),
    noi_cong_tac: String(row.noi_cong_tac ?? '').trim(),
    hoc_vi: String(row.hoc_vi ?? '').trim(),
    hoc_ham: String(row.hoc_ham ?? '').trim(),
    giai_thuong: String(row.giai_thuong ?? '').trim(),
    so_dien_thoai: String(row.so_dien_thoai ?? '').trim(),
    dia_chi: String(row.dia_chi ?? '').trim(),
    ghi_chu: String(row.ghi_chu ?? '').trim(),
    chua_xac_minh: row.chua_xac_minh === true || row.chua_xac_minh === 1 || row.chua_xac_minh === '1',
    id_me: String(row.id_me ?? '').trim(),
    xac_nhan: (['chua', 'cho_duyet', 'da_xac_nhan', 'tranh_chap'].includes(row.xac_nhan)
      ? row.xac_nhan
      : 'chua') as XacNhanStatus,
    xac_nhan_boi: String(row.xac_nhan_boi ?? '').trim(),
    xac_nhan_luc: row.xac_nhan_luc ? String(row.xac_nhan_luc) : null,
    version: Math.max(1, Number(row.version) || 1),
    updated_at: row.updated_at,
  };
}

function normalizeConfirmationRow(row: any): MemberConfirmation {
  return {
    id: String(row.id ?? ''),
    member_id: String(row.member_id ?? ''),
    by_name: String(row.by_name ?? ''),
    relation: String(row.relation ?? ''),
    verdict: row.verdict === 'sai' ? 'sai' : 'dung',
    note: String(row.note ?? ''),
    created_at: String(row.created_at ?? ''),
  };
}

export type RealtimeStatus = 'connecting' | 'connected' | 'local' | 'error';

export function useGenealogyStore() {
  const bundledMembers = useMemo(() => parseMembersCsv(rawBundledCsv), []);

  const [members, setMembers] = useState<Member[]>(bundledMembers);
  const [requests, setRequests] = useState<PendingRequest[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);

  const [role, setRoleState] = useState<UserRole>('guest');

  const [editTabUnlocked, setEditTabUnlocked] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeStatus>('local');
  const [needsSeed, setNeedsSeed] = useState<boolean>(false);
  // Bản Nâng cấp: ảnh/ghi âm (member_media) + ký ức/lời kể (member_stories).
  // Server tự host luôn có đủ bảng nên các mục này luôn bật sau đăng nhập.
  const [media, setMedia] = useState<MemberMedia[]>([]);
  const [stories, setStories] = useState<MemberStory[]>([]);
  // Mục 4: lượt xác nhận "Đúng" + trạng thái kích hoạt (bảng/cột đã có chưa).
  const [confirmations, setConfirmations] = useState<MemberConfirmation[]>([]);
  const [confirmationAvailable] = useState<boolean>(true);
  // Nhắc giỗ cá nhân: danh sách đã chọn + nhắc trước, lưu localStorage máy này.
  const [gioSelectedIds, setGioSelectedIds] = useState<string[]>(() => loadGioSelected());
  const [gioRemindDays, setGioRemindDaysState] = useState<GioRemindDays>(() =>
    loadGioRemindDays(),
  );
  const [mediaAvailable] = useState<boolean>(true);
  const [storiesAvailable] = useState<boolean>(true);
  const [undoStack, setUndoStack] = useState<UndoAction[]>([]);
  const [toast, setToast] = useState<{ message: string; tone: 'success' | 'error' | 'info' } | null>(
    null
  );

  // Nhật ký sửa: "Bạn là ai" (changed_by), lưu localStorage, sửa được trong form Admin.
  const [editorName, setEditorNameState] = useState<string>(() => loadEditorName());
  const setEditorName = useCallback((name: string) => {
    setEditorNameState(name);
    saveEditorName(name);
  }, []);
  // Bản sao mới nhất cho các callback xác nhận (tránh closure cũ khi vừa
  // gửi đề xuất/lượt Đúng xong phải tính lại trạng thái ngay).
  const membersRef = useRef<Member[]>([]);
  const requestsRef = useRef<PendingRequest[]>([]);
  const confirmationsRef = useRef<MemberConfirmation[]>([]);
  useEffect(() => {
    membersRef.current = members;
  }, [members]);
  useEffect(() => {
    requestsRef.current = requests;
  }, [requests]);
  useEffect(() => {
    confirmationsRef.current = confirmations;
  }, [confirmations]);

  const showToast = useCallback(
    (message: string, tone: 'success' | 'error' | 'info' = 'success') => {
      setToast({ message, tone });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(timer);
  }, [toast]);

  const setRole = useCallback((nextRole: UserRole) => {
    setRoleState(nextRole);
    if (nextRole !== 'admin') {
      setEditTabUnlocked(false);
    }
  }, []);


  // Tải toàn bộ dữ liệu thật sau khi đăng nhập (server kiểm tra phiên).
  const loadBootstrap = useCallback(async () => {
    const data = await api.get<{
      members: any[];
      requests: PendingRequest[];
      settings: any;
      media: any[];
      stories: any[];
      confirmations: any[];
    }>('/api/bootstrap');
    if (data.members.length > 0) {
      setMembers(data.members.map(normalizeMemberRow));
      setNeedsSeed(false);
    } else {
      setMembers(bundledMembers);
      setNeedsSeed(true);
    }
    setRequests(data.requests ?? []);
    if (data.settings) setSettings(normalizeSettings(data.settings));
    setMedia(await resolveMediaUrls((data.media ?? []).map(normalizeMediaRow)));
    setStories(
      (data.stories ?? []).map(normalizeStoryRow).map((r) => ({
        ...r,
        audio_url: r.audio_url ? mediaFileUrl(r.audio_url) : r.audio_url,
      })),
    );
    setConfirmations((data.confirmations ?? []).map(normalizeConfirmationRow));
  }, [bundledMembers]);

  // Kiểm tra phiên đăng nhập hiện có (cookie) khi mở trang.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const me = await api.get<{ role: UserRole }>('/api/auth/me');
        if (cancelled) return;
        if (me.role === 'admin' || me.role === 'member') {
          setRole(me.role);
          await loadBootstrap();
        }
      } catch {
        if (!cancelled) setRealtimeStatus('error');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadBootstrap, setRole]);

  // Realtime qua SSE: server phát sự kiện sau mỗi lần ghi dữ liệu.
  useEffect(() => {
    if (role === 'guest') {
      setRealtimeStatus('local');
      return;
    }
    setRealtimeStatus('connecting');
    const source = new EventSource('/api/events');
    source.onmessage = (event) => {
      let msg: { table: string; eventType: string; row?: any; oldId?: string | null };
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (msg.table === '__ready') {
        setRealtimeStatus('connected');
        return;
      }
      const { table, eventType, row, oldId } = msg;
      if (table === 'members') {
        if ((eventType === 'INSERT' || eventType === 'UPDATE') && row) {
          const incoming = normalizeMemberRow(row);
          setNeedsSeed(false);
          setMembers((prev) => {
            const idx = prev.findIndex((m) => m.id === incoming.id);
            if (idx === -1) return [...prev, incoming];
            const copy = [...prev];
            copy[idx] = incoming;
            return copy;
          });
        } else if (eventType === 'DELETE' && oldId) {
          setMembers((prev) => prev.filter((m) => m.id !== oldId));
        }
      } else if (table === 'pending_requests') {
        if ((eventType === 'INSERT' || eventType === 'UPDATE') && row) {
          setRequests((prev) => {
            const idx = prev.findIndex((r) => r.req_id === row.req_id);
            const next =
              idx === -1 ? [...prev, row] : prev.map((r, i) => (i === idx ? row : r));
            return next.sort((a, b) => a.ts - b.ts);
          });
        } else if (eventType === 'DELETE' && oldId) {
          setRequests((prev) => prev.filter((r) => r.req_id !== oldId));
        }
      } else if (table === 'app_settings' && row?.id === 'default') {
        setSettings(normalizeSettings(row));
      } else if (table === 'member_media') {
        if ((eventType === 'INSERT' || eventType === 'UPDATE') && row) {
          const incoming = normalizeMediaRow(row);
          void resolveMediaUrls([incoming]).then(([resolved]) => {
            setMedia((prev) => {
              const idx = prev.findIndex((x) => x.id === incoming.id);
              return idx === -1 ? [...prev, resolved] : prev.map((x, i) => (i === idx ? resolved : x));
            });
          });
        } else if (eventType === 'DELETE' && oldId) {
          setMedia((prev) => prev.filter((x) => x.id !== oldId));
        }
      } else if (table === 'member_stories') {
        if ((eventType === 'INSERT' || eventType === 'UPDATE') && row) {
          const incoming = normalizeStoryRow(row);
          const resolved = {
            ...incoming,
            audio_url: incoming.audio_url ? mediaFileUrl(incoming.audio_url) : incoming.audio_url,
          };
          setStories((prev) => {
            const idx = prev.findIndex((x) => x.id === incoming.id);
            return idx === -1 ? [...prev, resolved] : prev.map((x, i) => (i === idx ? resolved : x));
          });
        } else if (eventType === 'DELETE' && oldId) {
          setStories((prev) => prev.filter((x) => x.id !== oldId));
        }
      } else if (table === 'member_confirmations' && eventType === 'INSERT' && row) {
        const incoming = normalizeConfirmationRow(row);
        setConfirmations((prev) =>
          prev.some((x) => x.id === incoming.id) ? prev : [...prev, incoming],
        );
      }
    };
    source.onerror = () => setRealtimeStatus('error');
    return () => source.close();
  }, [role]);

  const pushUndo = useCallback((label: string, snapshot: Member[]) => {
    setUndoStack((prev) => [
      { label, timestamp: Date.now(), previousMembers: snapshot.map((m) => ({ ...m })) },
      ...prev.slice(0, 29),
    ]);
  }, []);

  // Ghi các hàng members lên server kèm ngữ cảnh nhật ký sửa (Admin).
  // ctx có thể là hàm theo từng hàng (vd người mới source='create',
  // người cũ source='admin_direct' trong cùng một đợt lưu).
  const upsertMemberRows = useCallback(
    async (
      rows: Member[],
      ctx?: ChangeContext | ((m: Member) => ChangeContext),
    ): Promise<MemberWriteResult> => {
      const result: MemberWriteResult = { droppedIdMe: false, droppedChangeContext: false, droppedXacNhan: false };
      const ctxFor = (m: Member) => (typeof ctx === 'function' ? ctx(m) : ctx);
      const BATCH_SIZE = 200;
      for (let i = 0; i < rows.length; i += BATCH_SIZE) {
        const chunk = rows.slice(i, i + BATCH_SIZE).map((m) => stripToDbMember(m, ctxFor(m)));
        try {
          await api.post('/api/members/upsert', { rows: chunk });
        } catch (err) {
          showToast(`Lỗi lưu dữ liệu: ${err instanceof Error ? err.message : 'lỗi không rõ'}`, 'error');
          throw err;
        }
      }
      return result;
    },
    [showToast],
  );

  /**
   * Ghi members kèm KHÓA THEO PHIÊN BẢN (mục 2 cải tiến 12/12/2026).
   * expectedVersions: id -> version đã đọc khi so sánh (null = người mới).
   * Kiểm tra version hiện tại trên server trước; lệch thì chặn toàn bộ đợt
   * ghi và ném VersionConflictError. Server ghi qua hàm save_members
   * (kiểm tra quy tắc R1/R2/R3/R7 + chỉ UPDATE khi version còn khớp).
   */
  const saveRowsVersionChecked = useCallback(
    async (
      rows: Member[],
      ctx: ChangeContext | ((m: Member) => ChangeContext) | undefined,
      expectedVersions: Map<string, number | null>,
    ): Promise<MemberWriteResult> => {
      const result: MemberWriteResult = { droppedIdMe: false, droppedChangeContext: false, droppedXacNhan: false };
      if (rows.length === 0) return result;
      const ctxFor = (m: Member) => (typeof ctx === 'function' ? ctx(m) : ctx);

      const fresh = await api.get<{ members: any[] }>('/api/members');
      const serverVersion = new Map<string, number>(
        fresh.members.map((r: any) => [String(r.id), Math.max(1, Number(r.version) || 1)]),
      );
      const conflicts: string[] = [];
      for (const row of rows) {
        const expected = expectedVersions.get(row.id);
        const server = serverVersion.get(row.id);
        if (expected === null || expected === undefined) {
          if (server !== undefined) conflicts.push(row.id);
        } else if (server === undefined || server !== expected) {
          conflicts.push(row.id);
        }
      }
      if (conflicts.length > 0) throw new VersionConflictError(conflicts);

      const payloadRows = rows.map((m) => stripToDbMember(m, ctxFor(m)));
      const expectedObj: Record<string, number | null> = {};
      for (const row of rows) expectedObj[row.id] = expectedVersions.get(row.id) ?? null;
      let results: any[];
      try {
        const data = await api.post<{ results: any[] }>('/api/members/save', {
          rows: payloadRows,
          expectedVersions: expectedObj,
        });
        results = data.results ?? [];
      } catch (err) {
        showToast(`Lỗi lưu dữ liệu: ${err instanceof Error ? err.message : 'lỗi không rõ'}`, 'error');
        throw err;
      }
      const failedRows = results.filter((r: any) => r && r.ok === false);
      const ruleFailed = failedRows.filter((r: any) => r.reason === 'data_rule');
      if (ruleFailed.length > 0) {
        const detail = ruleFailed
          .map((r: any) => `[${r.rule}] ${r.id}: ${r.message ?? 'vi phạm quy tắc dữ liệu'}`)
          .join('; ');
        throw new Error(`Máy chủ chặn lưu vì quy tắc dữ liệu: ${detail}`);
      }
      const failed = failedRows.map((r: any) => String(r.id));
      if (failed.length > 0) throw new VersionConflictError(failed);
      return result;
    },
    [showToast],
  );

  // Xóa hàng members kèm ngữ cảnh nhật ký (server cập nhật last_* trước
  // khi xóa để trigger ghi đúng ai/nguồn/xác nhận).
  const deleteMembersWithContext = useCallback(
    async (ids: string[], ctx: ChangeContext) => {
      if (ids.length === 0) return;
      try {
        await api.delete('/api/members', { ids, ctx });
      } catch (err) {
        showToast(`Lỗi xóa dữ liệu: ${err instanceof Error ? err.message : 'lỗi không rõ'}`, 'error');
        throw err;
      }
    },
    [showToast],
  );

  /** Dựng ngữ cảnh mặc định từ "Bạn là ai" + thông tin caller cung cấp. */
  const buildContext = useCallback(
    (partial: {
      source: ChangeSource;
      confirmedBy?: string;
      changedBy?: string;
      batchId?: string;
      requestId?: string;
    }): ChangeContext =>
      makeChangeContext({
        changedBy: partial.changedBy ?? editorName,
        source: partial.source,
        confirmedBy: partial.confirmedBy ?? editorName,
        batchId: partial.batchId,
        requestId: partial.requestId,
      }),
    [editorName],
  );

  /**
   * Đồng bộ ghi chú vợ/chồng khi đổi tên: với mỗi người vừa đổi ho_ten, thay
   * tên cũ -> tên mới (kể cả dạng Title Case) trong ghi_chu của phối ngẫu và
   * đưa hàng phối ngẫu vào cùng lượt lưu. Chỉ đụng ghi chú của phối ngẫu.
   */
  const withSpouseNoteSync = useCallback(
    (updatedRows: Member[], replaceAll = false): Member[] => {
      const currentById = new Map(members.map((m) => [m.id, m]));
      const result = new Map(updatedRows.map((m) => [m.id, m]));
      const allKnown = new Map([...currentById, ...result]);
      for (const updated of updatedRows) {
        const current = currentById.get(updated.id);
        if (!current) continue;
        const spouseIds = new Set<string>();
        for (const version of [current, updated]) {
          if (version.vai_tro === 'xuat_dinh') {
            for (const m of allKnown.values()) {
              if (m.vai_tro === 'vo_dau' && m.id_chong === version.id) spouseIds.add(m.id);
            }
          } else if (version.vai_tro === 'vo_dau' && version.id_chong) {
            spouseIds.add(version.id_chong);
          }
        }
        // Ghi chú của chính người vừa sửa: vợ thì đoạn "vợ của …" luôn
        // khớp tên chồng theo id_chong (kể cả khi chỉ sửa tên vợ, hoặc
        // khôi phục tên chồng từ lịch sử — kéo theo ghi chú phối ngẫu).
        {
          const selfBase = result.get(updated.id) ?? updated;
          let selfNote = selfBase.ghi_chu;
          if (updated.vai_tro === 'vo_dau' && updated.id_chong) {
            const husband = allKnown.get(updated.id_chong);
            if (husband) {
              selfNote = canonicalSpouseLabelNote(
                canonicalWifeOfNote(selfNote, husband.ho_ten), 'Chồng', husband.ho_ten);
            }
          }
          if (selfNote !== selfBase.ghi_chu) {
            result.set(updated.id, { ...selfBase, ghi_chu: selfNote });
          }
        }
        for (const spouseId of spouseIds) {
          if (spouseId === updated.id) continue;
          if (replaceAll && !result.has(spouseId)) continue;
          const base = result.get(spouseId) ?? currentById.get(spouseId);
          if (!base) continue;
          let syncedNote = syncSpouseNoteName(base.ghi_chu, current.ho_ten, updated.ho_ten);
          // Chuẩn hoá theo quan hệ thật: ghi chú vợ khớp tên chồng mới
          // dù đang ghi tên trung gian sai; ghi chú chồng khớp tên vợ mới.
          if (base.vai_tro === 'vo_dau' && base.id_chong === updated.id) {
            syncedNote = canonicalSpouseLabelNote(
              canonicalWifeOfNote(syncedNote, updated.ho_ten), 'Chồng', updated.ho_ten);
          } else if (updated.vai_tro === 'vo_dau' && updated.id_chong === base.id) {
            syncedNote = canonicalSpouseLabelNote(syncedNote, 'Vợ', updated.ho_ten);
          }
          if (syncedNote === base.ghi_chu) continue;
          result.set(spouseId, {
            ...base,
            ghi_chu: syncedNote,
            version: result.has(spouseId) ? base.version : (base.version || 1) + 1,
          });
        }
      }
      return [...result.values()];
    },
    [members],
  );

  /** Đọc lại toàn bộ members mới nhất từ server (sau lệch version). */
  const fetchFreshMembers = useCallback(async (): Promise<Member[]> => {
    try {
      const data = await api.get<{ members: any[] }>('/api/members');
      const fresh = data.members.map(normalizeMemberRow);
      setMembers(fresh);
      return fresh;
    } catch {
      return members;
    }
  }, [members]);

  // ===== Mục 4: xác nhận cả họ =====
  // Ghi trạng thái xac_nhan qua API server (khóa version + ngữ cảnh nhật ký
  // source='xac_nhan'; server kiểm vai trò: gỡ 'chua' chỉ Admin, Thành viên
  // xác nhận phải đúng tiền tố tên theo vai trò).
  const writeConfirmationState = useCallback(
    async (
      memberId: string,
      next: XacNhanStatus,
      opts: {
        changedBy: string;
        confirmedBy: string;
        boi?: string;
        luc?: string | null;
        retryFresh?: boolean;
      },
    ): Promise<boolean> => {
      const member = membersRef.current.find((m) => m.id === memberId);
      if (!member) return false;
      const boi = opts.boi ?? member.xac_nhan_boi ?? '';
      const luc = opts.luc !== undefined ? opts.luc : (member.xac_nhan_luc ?? null);
      if (member.xac_nhan === next && boi === (member.xac_nhan_boi ?? '') && luc === (member.xac_nhan_luc ?? null)) {
        return true;
      }
      const applyLocal = (version: number, lucOverride?: string | null) => {
        const updated = { ...member, xac_nhan: next, xac_nhan_boi: boi, xac_nhan_luc: lucOverride !== undefined ? lucOverride : luc, version };
        membersRef.current = membersRef.current.map((m) => (m.id === memberId ? updated : m));
        setMembers((prev) => prev.map((m) => (m.id === memberId ? updated : m)));
      };
      let data: { ok: boolean; version?: number; xac_nhan_luc?: string };
      try {
        data = await api.post('/api/members/confirm', {
          id: memberId,
          xac_nhan: next,
          boi,
          version: member.version || 1,
          changedBy: opts.changedBy,
          confirmedBy: opts.confirmedBy,
        });
      } catch (err) {
        showToast(
          `Không ghi được trạng thái xác nhận: ${err instanceof Error ? err.message : 'lỗi không rõ'}`,
          'error',
        );
        return false;
      }
      if (data.ok && typeof data.version === 'number') {
        // Giờ xác nhận lấy giờ máy chủ trả về, không lấy giờ máy khách.
        applyLocal(data.version, data.xac_nhan_luc ? String(data.xac_nhan_luc) : luc);
        return true;
      }
      // Lệch version: đọc bản mới, thử lại một lần.
      if (!opts.retryFresh) {
        const fresh = await fetchFreshMembers();
        membersRef.current = fresh;
        return writeConfirmationState(memberId, next, { ...opts, retryFresh: true });
      }
      showToast('Dữ liệu vừa đổi trên máy khác — hãy tải lại trang rồi thử lại.', 'error');
      return false;
    },
    [fetchFreshMembers, showToast],
  );

  /** Tính lại trạng thái một người từ lượt Đúng + đề xuất chờ, ghi nếu đổi. */
  const reevaluateConfirmation = useCallback(
    async (
      memberId: string,
      opts: {
        changedBy: string;
        confirmedBy: string;
        confirmations?: MemberConfirmation[];
        requests?: PendingRequest[];
      },
    ): Promise<XacNhanStatus | null> => {
      const member = membersRef.current.find((m) => m.id === memberId);
      if (!member) return null;
      const next = evaluateConfirmationState({
        current: member.xac_nhan ?? 'chua',
        confirmations: opts.confirmations ?? confirmationsRef.current,
        pendingRequests: opts.requests ?? requestsRef.current,
        memberId,
      });
      if (next !== member.xac_nhan) {
        await writeConfirmationState(memberId, next, {
          changedBy: opts.changedBy,
          confirmedBy: opts.confirmedBy,
        });
      }
      return next;
    },
    [writeConfirmationState],
  );

  /**
   * Bấm "Đúng" ở trang xác nhận theo chi: lưu 1 lượt member_confirmations
   * (tên + quan hệ TỰ KHAI), rồi tính lại trạng thái (đủ 2 người khác
   * nhau + không đề xuất chờ -> cho_duyet).
   */
  const submitDungConfirmation = useCallback(
    async (member: Member, byName: string, relation: string, note = '') => {
      const cleanName = byName.trim();
      const cleanRelation = relation.trim();
      if (!cleanName) throw new Error('Vui lòng nhập họ tên của bạn (người xác nhận).');
      if (!cleanRelation) throw new Error('Vui lòng nhập quan hệ của bạn với người được xác nhận.');
      let saved: MemberConfirmation;
      try {
        const data = await api.post<{ confirmation: any }>('/api/confirmations', {
          member_id: member.id,
          by_name: cleanName,
          relation: cleanRelation,
          verdict: 'dung',
          note: note.trim(),
        });
        saved = normalizeConfirmationRow(data.confirmation);
      } catch (err) {
        throw new Error(
          `Không lưu được lượt xác nhận: ${err instanceof Error ? err.message : 'lỗi không rõ'}`,
        );
      }
      const nextConfirmations = [...confirmationsRef.current, saved];
      confirmationsRef.current = nextConfirmations;
      setConfirmations(nextConfirmations);
      const state = await reevaluateConfirmation(member.id, {
        changedBy: cleanName,
        confirmedBy: `${cleanName} (${cleanRelation}) bấm "Đúng" — tên tự khai, là gợi ý không phải bằng chứng`,
        confirmations: nextConfirmations,
      });
      showToast(
        state === 'cho_duyet'
          ? `Đã ghi lượt "Đúng" cho ${member.ho_ten}. Đủ 2 người xác nhận — chuyển Chờ Admin duyệt.`
          : `Đã ghi lượt "Đúng" cho ${member.ho_ten}. Cảm ơn bạn đã kiểm tra giúp họ.`,
        'success',
      );
      return saved;
    },
    [reevaluateConfirmation, showToast],
  );

  /** Chỉ Admin: duyệt da_xac_nhan (kèm người duyệt + thời điểm, ghi nhật ký). */
  const adminApproveConfirmation = useCallback(
    async (member: Member, adminName: string) => {
      const clean = adminName.trim();
      if (!clean) throw new Error('Cần điền "Bạn là ai" (tên Admin) trước khi duyệt xác nhận.');
      const ok = await writeConfirmationState(member.id, 'da_xac_nhan', {
        changedBy: clean,
        confirmedBy: `Admin ${clean} duyệt "Đã xác nhận" (lượt Đúng là tên tự khai — gợi ý, không phải bằng chứng)`,
        boi: clean,
        luc: new Date().toISOString(),
      });
      if (ok) showToast(`Đã duyệt xác nhận cho ${member.ho_ten}.`, 'success');
      return ok;
    },
    [showToast, writeConfirmationState],
  );

  /**
   * Lệnh 016: nút "Xác nhận thông tin đúng" trong hồ sơ. Thành viên hoặc
   * Admin gõ tên -> chuyển ngay da_xac_nhan (tích xanh), không cần Admin
   * duyệt. App tự ghi người + giờ (xac_nhan_boi/luc + nhật ký). Kèm 1 lượt
   * "Đúng" trong member_confirmations (lỗi bảng này không chặn xác nhận).
   */
  const confirmMember = useCallback(
    async (member: Member, byName: string) => {
      const clean = byName.trim().replace(/\s+/g, ' ');
      if (!clean) throw new Error('Vui lòng gõ tên của bạn (người xác nhận).');
      const asRole: 'member' | 'admin' = role === 'admin' ? 'admin' : 'member';
      const boi = confirmBoi(asRole, clean);
      const ok = await writeConfirmationState(member.id, 'da_xac_nhan', {
        changedBy: clean,
        confirmedBy: boi,
        boi,
        luc: new Date().toISOString(),
      });
      if (!ok) return false;
      try {
        const data = await api.post<{ confirmation: any }>('/api/confirmations', {
          member_id: member.id, by_name: clean, relation: '', verdict: 'dung', note: boi,
        });
        const next = [...confirmationsRef.current, normalizeConfirmationRow(data.confirmation)];
        confirmationsRef.current = next;
        setConfirmations(next);
      } catch {
        // Lượt xác nhận phụ lỗi không chặn tích xanh đã ghi.
      }
      showToast(`Đã xác nhận thông tin ${member.ho_ten} — ${clean}.`, 'success');
      return true;
    },
    [role, showToast, writeConfirmationState],
  );

  /** Lệnh 016: chỉ Admin gỡ xác nhận (ghi người gỡ + giờ). */
  const adminRevokeConfirmation = useCallback(
    async (member: Member, adminName: string) => {
      const clean = adminName.trim().replace(/\s+/g, ' ');
      if (role !== 'admin') throw new Error('Chỉ Admin được gỡ xác nhận.');
      if (!clean) throw new Error('Vui lòng gõ tên Admin trước khi gỡ xác nhận.');
      const boi = revokeBoi(clean);
      const ok = await writeConfirmationState(member.id, 'chua', {
        changedBy: clean,
        confirmedBy: `${boi} (trước đó: ${member.xac_nhan_boi || 'Admin xác nhận'})`,
        boi,
        luc: new Date().toISOString(),
      });
      if (ok) showToast(`Đã gỡ xác nhận của ${member.ho_ten}.`, 'success');
      return ok;
    },
    [role, showToast, writeConfirmationState],
  );

  /**
   * Xuất bản cuối: ghi lý do cho từng người chưa da_xac_nhan vào nhật ký
   * (ghi chú ngữ cảnh source='xac_nhan', tiền tố [Xuất bản cuối] — trigger
   * mục 4 ghi 1 dòng member_changes cho mỗi người) và trả về để caller
   * ghi thêm vào bảng exports (cột note).
   */
  const logFinalExportReasons = useCallback(
    async (
      items: { memberId: string; hoTen: string; reason: string }[],
      exportedBy: string,
    ): Promise<number> => {
      if (items.length === 0) return 0;
      const data = await api.post<{ logged: number }>('/api/members/final-export-reasons', {
        items,
        exportedBy: exportedBy.trim(),
        batchId: newBatchId(),
      });
      return data.logged ?? 0;
    },
    [],
  );

  // ===== Nhắc giỗ cá nhân (localStorage trên máy này) =====
  const toggleGioSelected = useCallback((memberId: string, selected: boolean) => {
    setGioSelectedIds((prev) => {
      const next = selected
        ? [...new Set([...prev, memberId])]
        : prev.filter((id) => id !== memberId);
      saveGioSelected(next);
      return next;
    });
  }, []);
  const clearGioSelected = useCallback(() => {
    saveGioSelected([]);
    setGioSelectedIds([]);
  }, []);
  const setGioRemindDays = useCallback((days: GioRemindDays) => {
    saveGioRemindDays(days);
    setGioRemindDaysState(days);
  }, []);

  // Upsert batch of members lên server, kèm ngữ cảnh nhật ký.
  const upsertMembersBatch = useCallback(
    async (
      updatedRows: Member[],
      replaceAll = false,
      ctx?: ChangeContext | ((m: Member) => ChangeContext),
      expectedVersions?: Map<string, number | null>,
    ): Promise<MemberWriteResult> => {
      // Lệnh 016: sửa thông tin người đã xác nhận (tích xanh) -> tự bỏ
      // tích, lý do "đã sửa sau xác nhận" (xac_nhan_boi + nhật ký). Chỉ
      // đổi thu_tu/version thì giữ tích. replaceAll (nạp/nhập toàn bộ)
      // giữ nguyên trạng thái trong dữ liệu nhập.
      if (!replaceAll) {
        const prevById = new Map(membersRef.current.map((m) => [m.id, m]));
        const untickedIds = new Set<string>();
        const untickAt = new Date().toISOString();
        updatedRows = updatedRows.map((row) => {
          const unticked = untickIfEditedAfterConfirm(prevById.get(row.id), row, untickAt);
          if (!unticked) return row;
          untickedIds.add(row.id);
          return unticked;
        });
        if (untickedIds.size > 0) {
          const baseCtx = ctx;
          ctx = (m: Member): ChangeContext => {
            const base =
              typeof baseCtx === 'function'
                ? baseCtx(m)
                : (baseCtx ?? buildContext({ source: 'admin_direct' }));
            if (!untickedIds.has(m.id)) return base;
            const reason = `Bỏ tích xanh: ${LY_DO_SUA_SAU_XAC_NHAN}`;
            return { ...base, confirmedBy: base.confirmedBy ? `${base.confirmedBy} — ${reason}` : reason };
          };
        }
      }
      const updatedMap = new Map(updatedRows.map((m) => [m.id, m]));
      // Bản trước khi ghi của các hàng sắp đổi: ghi lỗi thì trả màn hình về.
      const beforeById = new Map(
        membersRef.current.filter((m) => updatedMap.has(m.id)).map((m) => [m.id, m]),
      );
      let nextAll: Member[] = [];

      setMembers((prev) => {
        if (replaceAll) {
          nextAll = updatedRows;
        } else {
          const existingIds = new Set(prev.map((m) => m.id));
          nextAll = prev.map((m) => updatedMap.get(m.id) ?? m);
          for (const m of updatedRows) {
            if (!existingIds.has(m.id)) nextAll.push(m);
          }
        }
        // Back-end formula: every write re-sorts siblings by age (oldest
        // first), so editing a birth year / adding a child / approving a
        // proposal can never leave the children's order wrong.
        nextAll = reassignThuTuByAge(nextAll);
        return nextAll;
      });

      {
        try {
          const writeResult = expectedVersions
            ? await saveRowsVersionChecked(updatedRows, ctx, expectedVersions)
            : await upsertMemberRows(updatedRows, ctx);
          setNeedsSeed(false);
          return writeResult;
        } catch (err) {
          // Lệch version: trạng thái local vừa cập nhật lạc quan không còn
          // đúng — đọc lại bản mới nhất từ máy chủ rồi mới báo lỗi lên trên.
          if (err instanceof VersionConflictError) {
            await fetchFreshMembers();
            showToast(err.message, 'error');
          } else if (!replaceAll) {
            // Lỗi khác (không có quyền, mất mạng...): bỏ phần cập nhật lạc
            // quan, đưa các hàng vừa đổi về như trước rồi đọc lại máy chủ.
            setMembers((prev) =>
              reassignThuTuByAge(
                prev
                  .filter((m) => beforeById.has(m.id) || !updatedMap.has(m.id))
                  .map((m) => beforeById.get(m.id) ?? m),
              ),
            );
            await fetchFreshMembers().catch(() => undefined);
          }
          throw err;
        }
      }
    },
    [buildContext, fetchFreshMembers, saveRowsVersionChecked, showToast, upsertMemberRows]
  );

  // Nạp dữ liệu mẫu kèm theo lên server từ giao diện Admin
  const seedBundledCsv = useCallback(async () => {
    await upsertMembersBatch(
      bundledMembers,
      true,
      buildContext({ source: 'import_csv', confirmedBy: 'CSV gốc đóng gói trong app' }),
    );
    showToast(`Đã nạp thành công ${bundledMembers.length} thành viên mẫu!`, 'success');
  }, [buildContext, bundledMembers, showToast, upsertMembersBatch]);

  // Đăng nhập bằng mật khẩu theo vai trò; server đặt cookie phiên HttpOnly.
  const loginWithPassword = useCallback(
    async (submitted: string, asAdmin = false): Promise<UserRole | null> => {
      let data: { role: UserRole };
      try {
        data = await api.post('/api/auth/login', {
          ['pass' + 'word']: submitted.trim(),
          asAdmin,
        });
      } catch (err) {
        if (err instanceof ApiError && err.status === 429) showToast(err.message, 'error');
        return null;
      }
      const nextRole: UserRole | null =
        data.role === 'admin' || data.role === 'member' ? data.role : null;
      if (!nextRole || (asAdmin && nextRole !== 'admin')) return null;
      setRole(nextRole);
      setLoading(true);
      try {
        await loadBootstrap();
      } catch (err) {
        showToast(
          `Đăng nhập được nhưng chưa tải được dữ liệu: ${err instanceof Error ? err.message : 'lỗi không rõ'}`,
          'error',
        );
      } finally {
        setLoading(false);
      }
      showToast(
        nextRole === 'admin'
          ? 'Đã đăng nhập quyền Quản trị viên (Admin).'
          : 'Đã đăng nhập quyền Thành viên dòng họ.',
        'success',
      );
      return nextRole;
    },
    [loadBootstrap, setRole, showToast],
  );

  const verifyAdminForEditTab = useCallback(
    (_password?: string): boolean => {
      if (role === 'admin') {
        setEditTabUnlocked(true);
        return true;
      }
      return false;
    },
    [role],
  );

  /** Admin đã đăng nhập thì đủ quyền; không so mật khẩu nữa (lệnh 004). */
  const verifyAdminPassword = useCallback(
    (_password?: string): boolean => role === 'admin',
    [role],
  );

  const logout = useCallback(async () => {
    try {
      await api.post('/api/auth/logout');
    } catch {
      // Mất mạng vẫn khóa giao diện tại máy này.
    }
    setRole('guest');
    setMembers(bundledMembers);
    setRequests([]);
    setMedia([]);
    setStories([]);
    setConfirmations([]);
    showToast('Đã đăng xuất, phả đồ đã khóa lại.', 'info');
  }, [bundledMembers, setRole, showToast]);

  // Lưu app_settings lên server (Admin).
  const saveSettings = useCallback(
    async (next: AppSettings) => {
      setSettings(next);
      try {
        const data = await api.put<{ settings: any }>('/api/settings', next);
        if (data.settings) setSettings(normalizeSettings(data.settings));
      } catch (err) {
        showToast(
          `Lỗi lưu cài đặt: ${err instanceof Error ? err.message : 'lỗi không rõ'}`,
          'error',
        );
        throw err;
      }
    },
    [showToast],
  );

  // Admin: đổi mật khẩu Admin (hoặc đặt lại mật khẩu Thành viên khi truyền role).
  const updatePasswords = useCallback(
    async (newAdminPass: string, targetRole: 'admin' | 'member' = 'admin') => {
      if (role !== 'admin') throw new Error('Chỉ Admin đã đăng nhập mới đổi được mật khẩu.');
      const pass = newAdminPass.trim();
      if (pass.length < 6) throw new Error('Mật khẩu mới tối thiểu 6 ký tự.');
      try {
        await api.post('/api/auth/change-password', { newPassword: pass, role: targetRole });
      } catch (err) {
        throw new Error(
          `Không đổi được mật khẩu: ${err instanceof Error ? err.message : 'lỗi không rõ'}`,
        );
      }
      showToast(
        targetRole === 'admin'
          ? 'Đã đổi mật khẩu Admin thành công!'
          : 'Đã đặt lại mật khẩu Thành viên thành công!',
        'success',
      );
    },
    [role, showToast],
  );

  // Admin: Cài đặt nhắc giỗ qua email (bản Nâng cấp)
  const updateReminderSettings = useCallback(
    async (email: string, daysBefore: number, printText?: { ten_ho: string; cau_doi_trai: string; cau_doi_phai: string }) => {
      const cleanEmail = email.trim();
      if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        throw new Error('Địa chỉ email nhận nhắc giỗ chưa đúng định dạng.');
      }
      const days = Math.min(30, Math.max(0, Math.round(Number(daysBefore) || 0)));
      await saveSettings({
        ...settings,
        id: 'default',
        reminder_email: cleanEmail,
        reminder_days_before: days,
        ...(printText ? { ten_ho: printText.ten_ho.trim(), cau_doi_trai: printText.cau_doi_trai.trim(), cau_doi_phai: printText.cau_doi_phai.trim() } : {}),
        updated_at: new Date().toISOString(),
      });
      showToast(
        cleanEmail
          ? `Đã lưu nhắc giỗ: gửi email tới ${cleanEmail} trước ngày giỗ ${days} ngày.`
          : 'Đã tắt nhắc giỗ qua email (vẫn nhắc trong app).',
        'success',
      );
    },
    [saveSettings, settings, showToast],
  );

  // Member / Admin: Submit pending request to FIFO queue
  const submitPendingRequest = useCallback(
    async (params: {
      targetId: string;
      baseVersion: number;
      type: string;
      note: string;
      by: string;
      changes: Record<string, FieldDelta>;
    }) => {
      if (!params.by.trim()) throw new Error('Vui lòng nhập Họ tên người gửi.');
      if (!params.note.trim()) throw new Error('Vui lòng nhập Ghi chú (Note) giải thích lý do cập nhật.');
      if (Object.keys(params.changes).length === 0) {
        throw new Error('Chưa có trường thông tin nào thay đổi so với dữ liệu hiện tại.');
      }

      const ts = Date.now();
      const req: PendingRequest = {
        req_id: `REQ_${ts}_${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
        ts,
        target_id: params.targetId,
        base_version: params.baseVersion,
        type: params.type,
        note: params.note.trim(),
        by: params.by.trim(),
        changes: params.changes,
        status: 'PENDING',
        created_at: new Date(ts).toISOString(),
      };

      const nextReqs = [...requests, req].sort((a, b) => a.ts - b.ts);
      setRequests(nextReqs);

      try {
        await api.post('/api/requests', {
          req_id: req.req_id,
          ts: req.ts,
          target_id: req.target_id,
          base_version: req.base_version,
          type: req.type,
          note: req.note,
          by: req.by,
          changes: req.changes,
        });
      } catch (err) {
        showToast(
          `Lỗi gửi đề xuất: ${err instanceof Error ? err.message : 'lỗi không rõ'}`,
          'error',
        );
        throw err;
      }

      requestsRef.current = nextReqs;
      // Mục 4: đề xuất mới có thể tạo tranh chấp (2 giá trị khác nhau cùng
      // một ô) — tính lại trạng thái xác nhận của người đó ngay.
      await reevaluateConfirmation(params.targetId, {
        changedBy: params.by.trim(),
        confirmedBy: `Đề xuất sửa của ${params.by.trim()} — ${params.note.trim()}`,
        requests: nextReqs,
      });

      showToast('Đã gửi đề xuất vào hàng chờ Admin phê duyệt!', 'success');
      return req;
    },
    [reevaluateConfirmation, requests, showToast]
  );

  // Admin: Approve FIFO request with Field-Level Delta Merge + Conflict Resolutions
  const approvePendingRequest = useCallback(
    async (
      req: PendingRequest,
      conflictResolutions: Record<string, 'keep_current' | 'use_new'> = {},
      opts: { disputeReason?: string } = {},
    ) => {
      // Mục 4: người đang tranh chấp (2 đề xuất khác giá trị cùng một ô)
      // thì Admin phải chọn giá trị (duyệt đề xuất mang giá trị đó) và
      // BẮT BUỘC ghi lý do — lý do vào ghi chú ngữ cảnh nhật ký.
      const disputeCells = disputesForMember(requests, req.target_id);
      if (disputeCells.length > 0 && !opts.disputeReason?.trim()) {
        throw new Error(
          'Người này đang tranh chấp thông tin: cần chọn một giá trị và ghi lý do phân xử trước khi duyệt.',
        );
      }
      // Enforce Sequential Lock per target_id (FIFO)
      const earlierForSameTarget = requests.find(
        (r) => r.status === 'PENDING' && r.target_id === req.target_id && r.ts < req.ts
      );
      if (earlierForSameTarget) {
        throw new Error(
          `Cần xử lý đề xuất gửi trước cho cùng thành viên trước.`
        );
      }

      pushUndo(`Duyệt đề xuất $`, members);

      const existing = members.find((m) => m.id === req.target_id);
      const isCreateNew = req.changes._action?.new === 'CREATE_MEMBER' || !existing;

      let updatedMember: Member;
      if (isCreateNew && !existing) {
        const draft: any = {
          id: req.target_id,
          ho_ten: 'THÀNH VIÊN MỚI',
          vai_tro: 'xuat_dinh',
          gioi_tinh: 'Nam',
          doi: 1,
          id_bo: '',
          id_chong: '',
          thu_tu: 1,
          trang_thai: 'con_song',
          nam_sinh: '',
          ngay_mat: '',
          ngay_gio_am: '',
          thong_tin_chong: '',
          nghe_nghiep: '',
          noi_cong_tac: '',
          hoc_vi: '',
          hoc_ham: '',
          giai_thuong: '',
          so_dien_thoai: '',
          dia_chi: '',
          ghi_chu: '',
          chua_xac_minh: false,
          id_me: '',
          version: 1,
        };
        for (const col of CSV_COLUMNS) {
          if (req.changes[col] !== undefined) {
            draft[col] = req.changes[col].new;
          }
        }
        updatedMember = normalizeMemberRow(draft);
      } else if (existing) {
        const merged: any = { ...existing };
        for (const [field, delta] of Object.entries(req.changes)) {
          if (field === '_action') continue;
          if (!CSV_COLUMNS.includes(field as CsvColumnKey)) continue;

          const currentVal = String((existing as any)[field] ?? '');
          const oldVal = String(delta.old ?? '');
          const isConflict = currentVal !== oldVal;

          if (isConflict && conflictResolutions[field] === 'keep_current') {
            continue;
          }
          merged[field] = delta.new;
        }
        merged.version = (existing.version || 1) + 1;
        updatedMember = normalizeMemberRow(merged);
      } else {
        throw new Error('Không tìm thấy thành viên mục tiêu.');
      }

      const approveCtx = buildContext({
        source: 'approve_request',
        // Người xác nhận = người gửi đề xuất kèm ghi chú của họ.
        confirmedBy:
          (req.note ? `${req.by} — ${req.note}` : req.by) +
          (opts.disputeReason?.trim()
            ? ` [Phân xử tranh chấp: ${opts.disputeReason.trim()}]`
            : ''),
        requestId: req.req_id,
      });
      const approveRows = withSpouseNoteSync([updatedMember]);
      const approveExpected = new Map<string, number | null>(
        approveRows.map((row) => {
          const cur = members.find((m) => m.id === row.id);
          return [row.id, cur ? cur.version : null];
        }),
      );
      const { droppedIdMe } = await upsertMembersBatch(
        approveRows,
        false,
        approveCtx,
        approveExpected,
      );

      const nextReqs = requests.map((r) =>
        r.req_id === req.req_id ? { ...r, status: 'APPROVED' as const } : r
      );
      setRequests(nextReqs);

      try {
        await api.patch(`/api/requests/${encodeURIComponent(req.req_id)}`, { status: 'APPROVED' });
      } catch (err) {
        showToast(
          `Lỗi cập nhật trạng thái yêu cầu: ${err instanceof Error ? err.message : 'lỗi không rõ'}`,
          'error',
        );
        throw err;
      }

      // Mục 4: duyệt xong tính lại trạng thái xác nhận (hết tranh chấp /
      // đủ điều kiện chờ duyệt) với danh sách đề xuất mới nhất.
      requestsRef.current = nextReqs;
      // Giữ 3 cột xac_nhan vừa ghi (lệnh 016: sửa sau xác nhận đã bỏ tích).
      membersRef.current = membersRef.current.map((m) => {
        const r = approveRows.find((x) => x.id === m.id);
        return r ? { ...r, xac_nhan: m.xac_nhan, xac_nhan_boi: m.xac_nhan_boi, xac_nhan_luc: m.xac_nhan_luc } : m;
      });
      if (!approveRows.some((r) => r.id === updatedMember.id)) {
        membersRef.current = [...membersRef.current, updatedMember];
      }
      await reevaluateConfirmation(req.target_id, {
        changedBy: editorName.trim() || 'Admin',
        confirmedBy: `Sau khi duyệt đề xuất $ của ${req.by}${
          opts.disputeReason?.trim() ? ` [Phân xử tranh chấp: ${opts.disputeReason.trim()}]` : ''
        }`,
        requests: nextReqs,
      });

      showToast(
        droppedIdMe
          ? `Đã phê duyệt đề xuất cho ${updatedMember.ho_ten}. Riêng thông tin mẹ cần chạy migration id_me mới đồng bộ được.`
          : `Đã phê duyệt đề xuất cho ${updatedMember.ho_ten} (v${updatedMember.version}).`,
        droppedIdMe ? 'info' : 'success'
      );
    },
    [buildContext, editorName, members, pushUndo, reevaluateConfirmation, requests, showToast, upsertMembersBatch, withSpouseNoteSync]
  );

  // Admin: Reject pending request
  const rejectPendingRequest = useCallback(
    async (req: PendingRequest) => {
      const earlierForSameTarget = requests.find(
        (r) => r.status === 'PENDING' && r.target_id === req.target_id && r.ts < req.ts
      );
      if (earlierForSameTarget) {
        throw new Error(
          `Cần xử lý đề xuất gửi trước cho cùng thành viên trước.`
        );
      }

      const nextReqs = requests.map((r) =>
        r.req_id === req.req_id ? { ...r, status: 'REJECTED' as const } : r
      );
      setRequests(nextReqs);

      try {
        await api.patch(`/api/requests/${encodeURIComponent(req.req_id)}`, { status: 'REJECTED' });
      } catch (err) {
        showToast(
          `Lỗi từ chối yêu cầu: ${err instanceof Error ? err.message : 'lỗi không rõ'}`,
          'error',
        );
        throw err;
      }

      requestsRef.current = nextReqs;
      await reevaluateConfirmation(req.target_id, {
        changedBy: editorName.trim() || 'Admin',
        confirmedBy: `Sau khi từ chối đề xuất $ của ${req.by}`,
        requests: nextReqs,
      });
      showToast(`Đã từ chối đề xuất $.`, 'info');
    },
    [editorName, reevaluateConfirmation, requests, showToast]
  );

  // Admin: Direct update 1 or many members (with Undo tracking).
  // ctxPartial: caller khai báo nguồn/người xác nhận; mặc định sửa trực tiếp
  // (người chưa có trong dữ liệu thì source='create', cùng một batch_id).
  const adminUpdateMembers = useCallback(
    async (
      updatedList: Member[],
      actionLabel: string,
      replaceAll = false,
      ctxPartial?: {
        source?: ChangeSource;
        confirmedBy?: string;
        changedBy?: string;
        requestId?: string;
      },
    ) => {
      pushUndo(actionLabel, members);
      const bumped = updatedList.map((m) => ({
        ...normalizeMemberRow(m),
        version: (m.version || 1) + 1,
      }));
      const existingIds = new Set(members.map((m) => m.id));
      const batchId = newBatchId();
      const baseSource: ChangeSource = ctxPartial?.source ?? 'admin_direct';
      const ctxFor = (m: Member): ChangeContext =>
        buildContext({
          // Thêm người mới qua form Admin ghi source='create'; nhập CSV /
          // duyệt đề xuất giữ nguyên nguồn caller đã khai báo.
          source:
            baseSource === 'admin_direct' && !existingIds.has(m.id) ? 'create' : baseSource,
          confirmedBy: ctxPartial?.confirmedBy,
          changedBy: ctxPartial?.changedBy,
          batchId,
          requestId: ctxPartial?.requestId,
        });
      const rowsToWrite = withSpouseNoteSync(bumped, replaceAll);
      // Khóa theo phiên bản: version đã đọc của từng hàng (người mới = null).
      // Hàng phối ngẫu do đồng bộ ghi chú thêm vào lấy version hiện tại.
      const currentById = new Map(members.map((m) => [m.id, m]));
      const readVersionById = new Map(updatedList.map((m) => [m.id, m.version || 1]));
      const expectedVersions = new Map<string, number | null>(
        rowsToWrite.map((row) => [
          row.id,
          currentById.has(row.id)
            ? (readVersionById.get(row.id) ?? currentById.get(row.id)!.version)
            : null,
        ]),
      );
      const { droppedIdMe } = await upsertMembersBatch(
        rowsToWrite,
        replaceAll,
        ctxFor,
        expectedVersions,
      );
      showToast(
        droppedIdMe
          ? `Đã lưu: ${actionLabel}. Riêng thông tin mẹ cần chạy migration id_me mới đồng bộ được.`
          : `Đã lưu: ${actionLabel}`,
        droppedIdMe ? 'info' : 'success',
      );
    },
    [buildContext, members, pushUndo, showToast, upsertMembersBatch, withSpouseNoteSync]
  );

  /**
   * Lệnh 021 lần 3: Thành viên tích chọn con của một người vợ rồi xác nhận
   * (áp dụng ngay). Server chỉ đổi id_me, kiểm con đúng của chồng mẹ này,
   * khóa version, ghi tên người xác nhận vào nhật ký. Không cập nhật lạc
   * quan: chỉ đổi màn hình theo các hàng máy chủ trả về, lỗi thì màn hình
   * giữ nguyên như trước khi bấm.
   */
  const memberSetChildMother = useCallback(
    async (
      mother: Member,
      changes: { child: Member; motherId: string }[],
      byName: string,
      note: string,
    ) => {
      const clean = byName.trim().replace(/\s+/g, ' ');
      if (!clean) throw new Error('Vui lòng gõ họ tên người xác nhận trước khi xác nhận.');
      if (!changes.length) return;
      const payload = changes.map(({ child, motherId }) => ({
        id: child.id,
        assign: motherId === mother.id,
        version: child.version || 1,
      }));
      let data: any;
      try {
        const res = await api.post<{ rows: any[] }>('/api/members/set-child-mother', {
          motherId: mother.id,
          changes: payload,
          ten: clean,
          note,
          batchId: newBatchId(),
        });
        data = res.rows;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'lỗi không rõ';
        if (/vua doi/i.test(msg)) {
          await fetchFreshMembers();
          throw new Error('Dữ liệu vừa đổi trên máy khác. Đã tải bản mới, hãy xem lại rồi bấm xác nhận lại.');
        }
        throw new Error(`Không áp dụng được gán con: ${msg}`);
      }
      type Row = {
        id: string;
        version: number;
        id_me: string | null;
        xac_nhan: XacNhanStatus | null;
        xac_nhan_boi: string | null;
        xac_nhan_luc: string | null;
      };
      const rows: Row[] = Array.isArray(data) ? (data as Row[]) : data ? [data as Row] : [];
      const byId = new Map(rows.map((r) => [String(r.id), r]));
      const apply = (m: Member): Member => {
        const r = byId.get(m.id);
        if (!r) return m;
        return {
          ...m,
          id_me: r.id_me ?? '',
          version: typeof r.version === 'number' ? r.version : (m.version || 1) + 1,
          xac_nhan: r.xac_nhan ?? m.xac_nhan,
          xac_nhan_boi: r.xac_nhan_boi ?? m.xac_nhan_boi,
          xac_nhan_luc: r.xac_nhan_luc ? String(r.xac_nhan_luc) : (m.xac_nhan_luc ?? null),
        };
      };
      membersRef.current = membersRef.current.map(apply);
      setMembers((prev) => prev.map(apply));
      showToast(`Đã áp dụng ${rows.length} thay đổi gán con cho ${mother.ho_ten} — ${clean}.`, 'success');
    },
    [fetchFreshMembers, showToast],
  );

  // Admin: Delete a member (optional safeguard with Undo)
  const adminDeleteMember = useCallback(
    async (
      memberId: string,
      ctxPartial?: { confirmedBy?: string; changedBy?: string },
    ) => {
      const target = members.find((m) => m.id === memberId);
      if (!target) return;
      pushUndo(`Xóa thẻ ${target.ho_ten}`, members);

      const next = reassignThuTuByAge(members.filter((m) => m.id !== memberId));
      setMembers(next);

      await deleteMembersWithContext(
        [memberId],
        buildContext({
          source: 'delete',
          confirmedBy: ctxPartial?.confirmedBy,
          changedBy: ctxPartial?.changedBy,
        }),
      );
      showToast(`Đã xóa thẻ ${target.ho_ten}. Có thể bấm Hoàn tác nếu nhầm.`, 'info');
    },
    [buildContext, deleteMembersWithContext, members, pushUndo, showToast]
  );

  // Admin: Undo last action (nhật ký ghi source='undo', cùng một batch_id)
  const undoLastAction = useCallback(async () => {
    if (undoStack.length === 0) return;
    const [latest, ...rest] = undoStack;
    setUndoStack(rest);

    const prevMap = new Map(latest.previousMembers.map((m) => [m.id, m]));
    const currMap = new Map(members.map((m) => [m.id, m]));

    // Find rows that changed or were removed
    const toUpsert: Member[] = [];
    for (const pm of latest.previousMembers) {
      const cm = currMap.get(pm.id);
      if (!cm || JSON.stringify(cm) !== JSON.stringify(pm)) {
        toUpsert.push({ ...pm, version: (cm?.version ?? pm.version) + 1 });
      }
    }

    // Find rows that were newly added after snapshot and should be deleted
    const addedIds: string[] = [];
    for (const cm of members) {
      if (!prevMap.has(cm.id)) addedIds.push(cm.id);
    }

    setMembers(latest.previousMembers);

    {
      const undoCtx = buildContext({
        source: 'undo',
        confirmedBy: `Hoàn tác: ${latest.label}`,
      });
      if (toUpsert.length > 0) {
        const undoExpected = new Map<string, number | null>(
          toUpsert.map((row) => {
            const cur = currMap.get(row.id);
            return [row.id, cur ? cur.version : null];
          }),
        );
        await saveRowsVersionChecked(toUpsert, undoCtx, undoExpected);
      }
      if (addedIds.length > 0) {
        await deleteMembersWithContext(addedIds, undoCtx);
      }
    }

    showToast(`↩ Đã hoàn tác: ${latest.label}`, 'info');
  }, [buildContext, deleteMembersWithContext, members, saveRowsVersionChecked, showToast, undoStack]);

  // ===== Nhật ký sửa: đọc member_changes qua API (chỉ đọc) =====

  const fetchChanges = useCallback(
    async (params: Record<string, string>): Promise<MemberChangesResult> => {
      try {
        const qs = new URLSearchParams(params).toString();
        const data = await api.get<{ available: boolean; rows: any[] }>(
          `/api/changes${qs ? `?${qs}` : ''}`,
        );
        return { available: true, rows: (data.rows ?? []).map(normalizeMemberChangeRow) };
      } catch (err) {
        console.warn('Không đọc được nhật ký sửa:', err instanceof Error ? err.message : err);
        return { available: false, rows: [] };
      }
    },
    [],
  );

  /** Lịch sử của một người, mới nhất trước. */
  const fetchMemberChanges = useCallback(
    (memberId: string, limit = 200): Promise<MemberChangesResult> =>
      fetchChanges({ memberId, limit: String(limit) }),
    [fetchChanges],
  );

  /** Lịch sử tổng cho modal Admin: lọc ngày / người sửa / nguồn. */
  const fetchChangeHistory = useCallback(
    (filters: {
      fromDate?: string;
      toDate?: string;
      changedBy?: string;
      source?: string;
      limit?: number;
    } = {}): Promise<MemberChangesResult> => {
      const params: Record<string, string> = { limit: String(filters.limit ?? 200) };
      if (filters.fromDate) params.fromDate = filters.fromDate;
      if (filters.toDate) params.toDate = filters.toDate;
      if (filters.changedBy?.trim()) params.changedBy = filters.changedBy.trim();
      if (filters.source) params.source = filters.source;
      return fetchChanges(params);
    },
    [fetchChanges],
  );

  /** Toàn bộ nhật ký để xuất kèm CSV. */
  const fetchAllMemberChanges = useCallback(
    (): Promise<MemberChangesResult> => fetchChanges({ all: '1' }),
    [fetchChanges],
  );

  /** Lịch sử của nhiều người cùng lúc (gắn cờ Lùi phiên bản ở màn hình So sánh). */
  const fetchChangesForMembers = useCallback(
    async (memberIds: string[]): Promise<MemberChangesResult> => {
      if (memberIds.length === 0) return { available: true, rows: [] };
      const rows: MemberChange[] = [];
      const CHUNK = 100;
      for (let i = 0; i < memberIds.length; i += CHUNK) {
        const part = await fetchChanges({
          memberIds: memberIds.slice(i, i + CHUNK).join(','),
          limit: '5000',
        });
        if (!part.available) return part;
        rows.push(...part.rows);
      }
      return { available: true, rows };
    },
    [fetchChanges],
  );

  /** Thay đổi kể từ một mốc thời gian (xuất kèm thay-doi-tu-ban-truoc.csv). */
  const fetchChangesSince = useCallback(
    (sinceIso: string | null): Promise<MemberChangesResult> =>
      fetchChanges(sinceIso ? { since: sinceIso, limit: '5000' } : { limit: '5000' }),
    [fetchChanges],
  );

  /** Mốc lần xuất CSV gần nhất trên server (mọi máy cùng thấy). */
  const getLastExportAt = useCallback(async (): Promise<string | null> => {
    try {
      const data = await api.get<{ lastExportAt: string | null }>('/api/exports/last');
      if (data.lastExportAt) return String(data.lastExportAt);
    } catch {
      // rơi xuống localStorage bên dưới
    }
    try {
      return localStorage.getItem(LS_LAST_EXPORT_KEY);
    } catch {
      return null;
    }
  }, []);

  /** Ghi một dòng vào bảng exports mỗi lần xuất. */
  const recordExport = useCallback(async (record: ExportRecord): Promise<void> => {
    try {
      localStorage.setItem(LS_LAST_EXPORT_KEY, new Date().toISOString());
    } catch {
      // ignore storage errors
    }
    try {
      await api.post('/api/exports', {
        fileName: record.fileName,
        peopleCount: record.peopleCount,
        changesCount: record.changesCount,
        exportedBy: record.exportedBy,
        note: record.note?.trim() ?? '',
      });
    } catch (err) {
      console.warn('Chưa ghi được dòng exports:', err instanceof Error ? err.message : err);
    }
  }, []);

  /**
   * Chuẩn bị dữ liệu sắp ghi trước khi So sánh: đồng bộ ghi chú phối ngẫu
   * khi đổi tên để thay đổi ghi chú cũng hiện trên màn hình So sánh.
   */
  const prepareProposedWithSpouseSync = useCallback(
    (proposed: Member[], replaceAll = false): Member[] => withSpouseNoteSync(proposed, replaceAll),
    [withSpouseNoteSync],
  );

  /**
   * Ghi theo kế hoạch đã xác nhận ở màn hình So sánh (nhập CSV, bảng Excel,
   * nối/ngắt nhánh, hoàn tác). Ghi database trước (khóa version), thành công
   * mới cập nhật trạng thái local; lệch version thì đọc lại bản mới và ném
   * VersionConflictError để giao diện mở lại So sánh.
   */
  const commitComparedChanges = useCallback(
    async (params: {
      plan: SelectedWritePlan;
      label: string;
      source: ChangeSource;
      confirmedBy: string;
      changedBy?: string;
      /** Hoàn tác: lấy thao tác khỏi ngăn xếp hoàn tác sau khi ghi xong. */
      consumeUndo?: boolean;
    }): Promise<void> => {
      const { plan, label } = params;
      if (plan.rowsToWrite.length === 0 && plan.deleteIds.length === 0) return;
      if (!params.consumeUndo) pushUndo(label, members);
      const ctx = buildContext({
        source: params.source,
        confirmedBy: plan.bypassNote
          ? `${plan.bypassNote} ${params.confirmedBy}`
          : params.confirmedBy,
        changedBy: params.changedBy,
      });
      // Người mới trong đợt nhập/sửa ghi source='create' như đường cũ,
      // trừ nhập CSV/hoàn tác giữ nguyên nguồn đã khai báo.
      const existingIds = new Set(members.map((m) => m.id));
      const ctxFor = (m: Member): ChangeContext =>
        params.source === 'admin_direct' && !existingIds.has(m.id)
          ? { ...ctx, source: 'create' }
          : ctx;

      try {
        if (plan.rowsToWrite.length > 0) {
          await saveRowsVersionChecked(plan.rowsToWrite, ctxFor, plan.expectedVersions);
        }
        if (plan.deleteIds.length > 0) {
          await deleteMembersWithContext(plan.deleteIds, ctx);
        }
      } catch (err) {
        if (err instanceof VersionConflictError) {
          await fetchFreshMembers();
          showToast(err.message, 'error');
        }
        throw err;
      }

      const writtenById = new Map(
        plan.rowsToWrite.map((row) => [
          row.id,
          { ...row, version: (plan.expectedVersions.get(row.id) ?? 0) + 1 },
        ]),
      );
      const deleteSet = new Set(plan.deleteIds);
      setMembers((prev) => {
        const next = prev
          .filter((m) => !deleteSet.has(m.id))
          .map((m) => writtenById.get(m.id) ?? m);
        for (const row of writtenById.values()) {
          if (!prev.some((m) => m.id === row.id)) next.push(row);
        }
        return reassignThuTuByAge(next);
      });
      if (params.consumeUndo) {
        setUndoStack((prev) => prev.slice(1));
      }
      showToast(`Đã lưu: ${label}`, 'success');
    },
    [
      buildContext,
      deleteMembersWithContext,
      fetchFreshMembers,
      members,
      pushUndo,
      saveRowsVersionChecked,
      showToast,
    ],
  );

  // Generate clean next ID when adding a new member
  const generateNextMemberId = useCallback(
    (doi: number, vaiTro: Member['vai_tro'], husbandId?: string) => {
      const existingIds = new Set(members.map((m) => m.id));
      if (vaiTro === 'vo_dau' && husbandId) {
        let idx = 1;
        while (existingIds.has(`${husbandId}_V${idx}`)) idx++;
        return `${husbandId}_V${idx}`;
      }
      let num = 1;
      const prefix = `D${doi}_`;
      for (const m of members) {
        if (m.id.startsWith(prefix) && !m.id.includes('_V')) {
          const parsed = parseInt(m.id.slice(prefix.length), 10);
          if (!Number.isNaN(parsed) && parsed >= num) num = parsed + 1;
        }
      }
      while (existingIds.has(`${prefix}${String(num).padStart(3, '0')}`)) num++;
      return `${prefix}${String(num).padStart(3, '0')}`;
    },
    [members]
  );

  // ===== Bản Nâng cấp: ảnh đại diện / kho ảnh / ký ức & lời kể =====
  // Server kiểm quyền: Thành viên chỉ tải ảnh đại diện, còn lại Admin.

  /** Map member_id → URL ảnh đại diện (mới nhất) cho ô cây + bản in. */
  const avatarUrls = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of media) {
      if (item.kind === 'avatar' && item.url) map.set(item.member_id, item.url);
    }
    return map;
  }, [media]);

  /** Tải/thay ảnh đại diện (nén 1024px). Thành viên bắt buộc tên người tải
   * và server ghi lịch sử; Admin ghi thẳng hàng member_media. Ảnh cũ bị xóa. */
  const uploadAvatar = useCallback(
    async (memberId: string, file: File) => {
      const blob = await compressImage(file, 1024);
      const url = await uploadMediaFile(memberId, 'avatar', blob);
      if (role === 'member') {
        let ten = editorName.trim();
        if (!ten) {
          ten = (window.prompt('Bạn là ai? Nhập họ tên người tải ảnh đại diện:') ?? '').trim();
          if (!ten) {
            await deleteMediaFile(url);
            throw new Error('Phải điền tên người tải ảnh đại diện.');
          }
          setEditorName(ten);
        }
        try {
          await api.post('/api/media/avatar', { memberId, path: url, tenNguoiTai: ten });
        } catch (err) {
          await deleteMediaFile(url);
          throw new Error(
            `Không lưu được ảnh đại diện: ${err instanceof Error ? err.message : 'lỗi không rõ'}`,
          );
        }
        const signedAvatar = await signedMediaUrl(url);
        setMedia((prev) => [
          ...prev.filter((x) => !(x.member_id === memberId && x.kind === 'avatar')),
          normalizeMediaRow({ id: `avatar-${memberId}-${Date.now()}`, member_id: memberId, kind: 'avatar', url: signedAvatar, caption: '', created_at: new Date().toISOString() }),
        ]);
        showToast('Đã cập nhật ảnh đại diện.', 'success');
        return;
      }
      let saved: MemberMedia;
      try {
        const data = await api.post<{ media: any }>('/api/media', {
          member_id: memberId, kind: 'avatar', url, caption: '',
        });
        saved = normalizeMediaRow(data.media);
      } catch (err) {
        await deleteMediaFile(url);
        throw new Error(
          `Không lưu được ảnh đại diện: ${err instanceof Error ? err.message : 'lỗi không rõ'}`,
        );
      }
      const oldAvatars = media.filter((x) => x.member_id === memberId && x.kind === 'avatar');
      setMedia((prev) => [
        ...prev.filter((x) => !(x.member_id === memberId && x.kind === 'avatar')),
        { ...saved, url: mediaFileUrl(saved.url) },
      ]);
      for (const old of oldAvatars) {
        await api.delete(`/api/media/${encodeURIComponent(old.id)}`).catch(() => undefined);
        await deleteMediaFile(old.url);
      }
      showToast('Đã cập nhật ảnh đại diện.', 'success');
    },
    [editorName, media, role, setEditorName, showToast],
  );

  /** Admin: gỡ ảnh đại diện. */
  const removeAvatar = useCallback(
    async (memberId: string) => {
      const olds = media.filter((x) => x.member_id === memberId && x.kind === 'avatar');
      setMedia((prev) => prev.filter((x) => !(x.member_id === memberId && x.kind === 'avatar')));
      for (const old of olds) {
        await api.delete(`/api/media/${encodeURIComponent(old.id)}`).catch(() => undefined);
        await deleteMediaFile(old.url);
      }
      showToast('Đã gỡ ảnh đại diện.', 'info');
    },
    [media, showToast],
  );

  /** Admin: tải nhiều ảnh tư liệu (nén 1600px), chú thích chung cho đợt tải. */
  const addPhotos = useCallback(
    async (memberId: string, files: File[], caption: string) => {
      const added: MemberMedia[] = [];
      for (const file of files) {
        const blob = await compressImage(file, 1600);
        const url = await uploadMediaFile(memberId, 'photo', blob);
        try {
          const data = await api.post<{ media: any }>('/api/media', {
            member_id: memberId, kind: 'photo', url, caption: caption.trim(),
          });
          added.push(normalizeMediaRow(data.media));
        } catch (err) {
          await deleteMediaFile(url);
          throw new Error(
            `Không lưu được ảnh tư liệu: ${err instanceof Error ? err.message : 'lỗi không rõ'}`,
          );
        }
      }
      const resolvedAdded = await resolveMediaUrls(added);
      setMedia((prev) => [...prev, ...resolvedAdded]);
      showToast(`Đã thêm ${added.length} ảnh tư liệu.`, 'success');
    },
    [showToast],
  );

  /** Admin: sửa chú thích 1 ảnh. */
  const updateMediaCaption = useCallback(
    async (mediaId: string, caption: string) => {
      try {
        await api.patch(`/api/media/${encodeURIComponent(mediaId)}`, { caption: caption.trim() });
      } catch (err) {
        throw new Error(
          `Không lưu được chú thích: ${err instanceof Error ? err.message : 'lỗi không rõ'}`,
        );
      }
      setMedia((prev) => prev.map((x) => (x.id === mediaId ? { ...x, caption: caption.trim() } : x)));
    },
    [],
  );

  /** Admin: xóa 1 ảnh/ghi âm khỏi kho + bảng. */
  const deleteMedia = useCallback(
    async (item: MemberMedia) => {
      try {
        await api.delete(`/api/media/${encodeURIComponent(item.id)}`);
      } catch (err) {
        throw new Error(`Không xóa được: ${err instanceof Error ? err.message : 'lỗi không rõ'}`);
      }
      setMedia((prev) => prev.filter((x) => x.id !== item.id));
      await deleteMediaFile(item.url);
      showToast('Đã xóa ảnh.', 'info');
    },
    [showToast],
  );

  /**
   * Admin: thêm/sửa bài ký ức & lời kể. `audioBlob` (ghi âm mới hoặc file
   * tải lên) được tải lên kho trước; `removeAudio` gỡ ghi âm hiện có.
   */
  const saveStory = useCallback(
    async (params: {
      id?: string;
      memberId: string;
      title: string;
      content: string;
      audioBlob?: Blob | null;
      removeAudio?: boolean;
    }) => {
      const existing = params.id ? stories.find((s) => s.id === params.id) : undefined;
      let audioUrl = existing?.audio_url ? (storagePathFromUrl(existing.audio_url) ?? '') : '';
      if (params.audioBlob) {
        audioUrl = await uploadMediaFile(params.memberId, 'audio', params.audioBlob);
      } else if (params.removeAudio) {
        audioUrl = '';
      }
      const row = {
        member_id: params.memberId,
        title: params.title.trim(),
        content: params.content.trim(),
        audio_url: audioUrl,
      };
      let savedRaw: MemberStory;
      try {
        const data = existing
          ? await api.patch<{ story: any }>(`/api/stories/${encodeURIComponent(existing.id)}`, row)
          : await api.post<{ story: any }>('/api/stories', row);
        savedRaw = normalizeStoryRow(data.story);
      } catch (err) {
        if (params.audioBlob) await deleteMediaFile(audioUrl);
        throw new Error(
          `Không lưu được bài kể: ${err instanceof Error ? err.message : 'lỗi không rõ'}`,
        );
      }
      const saved = { ...savedRaw, audio_url: savedRaw.audio_url ? mediaFileUrl(savedRaw.audio_url) : savedRaw.audio_url };
      setStories((prev) =>
        existing ? prev.map((s) => (s.id === saved.id ? saved : s)) : [...prev, saved],
      );
      if (existing?.audio_url && storagePathFromUrl(existing.audio_url) !== audioUrl) {
        await deleteMediaFile(existing.audio_url);
      }
      showToast(existing ? 'Đã cập nhật bài kể.' : 'Đã thêm bài ký ức & lời kể.', 'success');
    },
    [showToast, stories],
  );

  /** Admin: xóa bài kể (+ file ghi âm kèm theo). */
  const deleteStory = useCallback(
    async (story: MemberStory) => {
      try {
        await api.delete(`/api/stories/${encodeURIComponent(story.id)}`);
      } catch (err) {
        throw new Error(
          `Không xóa được bài kể: ${err instanceof Error ? err.message : 'lỗi không rõ'}`,
        );
      }
      setStories((prev) => prev.filter((s) => s.id !== story.id));
      if (story.audio_url) await deleteMediaFile(story.audio_url);
      showToast('Đã xóa bài kể.', 'info');
    },
    [showToast],
  );

  const pendingOnly = useMemo(
    () => requests.filter((r) => r.status === 'PENDING').sort((a, b) => a.ts - b.ts),
    [requests]
  );

  return {
    members,
    requests,
    pendingOnly,
    settings,
    role,
    editTabUnlocked,
    setEditTabUnlocked,
    loading,
    realtimeStatus,
    needsSeed,
    undoStack,
    toast,
    showToast,
    loginWithPassword,
    verifyAdminForEditTab,
    verifyAdminPassword,
    logout,
    updatePasswords,
    updateReminderSettings,
    // Bản Nâng cấp
    media,
    stories,
    mediaAvailable,
    storiesAvailable,
    avatarUrls,
    uploadAvatar,
    removeAvatar,
    addPhotos,
    updateMediaCaption,
    deleteMedia,
    saveStory,
    deleteStory,
    editorName,
    setEditorName,
    // Mục 4: xác nhận cả họ + nhắc giỗ cá nhân
    confirmations,
    confirmationAvailable,
    submitDungConfirmation,
    adminApproveConfirmation,
    confirmMember,
    adminRevokeConfirmation,
    memberSetChildMother,
    reevaluateConfirmation,
    logFinalExportReasons,
    gioSelectedIds,
    toggleGioSelected,
    clearGioSelected,
    gioRemindDays,
    setGioRemindDays,
    fetchMemberChanges,
    fetchChangeHistory,
    fetchAllMemberChanges,
    fetchChangesForMembers,
    fetchChangesSince,
    fetchFreshMembers,
    getLastExportAt,
    recordExport,
    prepareProposedWithSpouseSync,
    commitComparedChanges,
    submitPendingRequest,
    approvePendingRequest,
    rejectPendingRequest,
    adminUpdateMembers,
    adminDeleteMember,
    undoLastAction,
    seedBundledCsv,
    generateNextMemberId,
  };
}
