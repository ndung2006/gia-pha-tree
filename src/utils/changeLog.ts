import type { ChangeContext, ChangeSource, MemberChange } from '../types/genealogy';
import { CHANGE_SOURCE_LABELS } from '../types/genealogy';

/** localStorage: tên người sửa ("Bạn là ai") để ghi changed_by vào nhật ký. */
export const LS_EDITOR_NAME_KEY = 'gia_pha_editor_name_v1';

export const CHANGE_LOG_NOT_ACTIVATED_MSG =
  'Nhật ký sửa chưa đọc được từ máy chủ';

export function loadEditorName(): string {
  try {
    return (localStorage.getItem(LS_EDITOR_NAME_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

export function saveEditorName(name: string): void {
  try {
    localStorage.setItem(LS_EDITOR_NAME_KEY, name.trim());
  } catch {
    // ignore storage errors
  }
}

/** batch_id uuid cho mỗi lần lưu gom nhiều người (cùng một đợt sửa). */
export function newBatchId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  // Fallback cho trình duyệt cũ: uuid v4 tự sinh.
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function makeChangeContext(partial: {
  changedBy?: string;
  source: ChangeSource;
  confirmedBy?: string;
  batchId?: string;
  requestId?: string;
}): ChangeContext {
  return {
    changedBy: (partial.changedBy ?? '').trim(),
    source: partial.source,
    confirmedBy: (partial.confirmedBy ?? '').trim(),
    batchId: partial.batchId || newBatchId(),
    requestId: partial.requestId?.trim() || undefined,
  };
}

/**
 * Khóa nút Lưu khi thiếu "Bạn là ai" hoặc "Người xác nhận / nguồn".
 * Trả về câu nhắc rõ ràng, hoặc '' nếu đủ điều kiện lưu.
 */
export function changeContextLockReason(editorName: string, confirmedBy: string): string {
  const missing: string[] = [];
  if (!editorName.trim()) missing.push('"Bạn là ai"');
  if (!confirmedBy.trim()) missing.push('"Người xác nhận / nguồn"');
  if (missing.length === 0) return '';
  return `Chưa lưu được: cần điền ${missing.join(' và ')} để ghi nhật ký sửa.`;
}

export function canSaveWithChangeContext(editorName: string, confirmedBy: string): boolean {
  return changeContextLockReason(editorName, confirmedBy) === '';
}

/** 5 cột ngữ cảnh last_* ghi kèm hàng members; trigger chép sang member_changes. */
export function changeContextColumns(ctx: ChangeContext): Record<string, string> {
  return {
    last_changed_by: ctx.changedBy,
    last_change_source: ctx.source,
    // last_change_note mang "Người xác nhận / nguồn" (confirmed_by).
    last_change_note: ctx.confirmedBy,
    last_batch_id: ctx.batchId,
    last_request_id: ctx.requestId ?? '',
  };
}

export const CHANGE_CONTEXT_COLUMNS = [
  'last_changed_by',
  'last_change_source',
  'last_change_note',
  'last_batch_id',
  'last_request_id',
] as const;

/** Lỗi có phải do thiếu cột ngữ cảnh nhật ký? (giữ cho test cũ) */
export function isMissingChangeContextColumnError(error: {
  message?: string;
  code?: string;
} | null | undefined): boolean {
  if (!error) return false;
  const msg = error.message ?? '';
  return (
    /last_(changed_by|change_source|change_note|batch_id|request_id)/.test(msg) &&
    (error.code === 'PGRST204' || error.code === '42703' || /column|schema cache/i.test(msg))
  );
}

/** Lỗi có phải do thiếu bảng member_changes? (giữ cho test cũ) */
export function isMissingMemberChangesTableError(error: {
  message?: string;
  code?: string;
} | null | undefined): boolean {
  if (!error) return false;
  const msg = error.message ?? '';
  return (
    /member_changes/.test(msg) &&
    (error.code === 'PGRST205' ||
      error.code === '42P01' ||
      /does not exist|schema cache|could not find/i.test(msg))
  );
}

export function changeSourceLabel(source: string): string {
  return CHANGE_SOURCE_LABELS[source as ChangeSource] ?? source;
}

/** Giá trị hiển thị trong lịch sử: trống -> "(trống)", boolean '1'/'' -> Có/Không. */
export function formatChangeValue(field: string, value: string | null | undefined): string {
  if (field === 'chua_xac_minh') {
    return value === '1' || value === 'true' ? 'Có (chưa xác minh)' : 'Không';
  }
  if (field === 'xac_nhan') {
    const labels: Record<string, string> = {
      chua: 'Chưa xác nhận',
      cho_duyet: 'Chờ Admin duyệt xác nhận',
      da_xac_nhan: 'Đã xác nhận',
      tranh_chap: 'Tranh chấp',
    };
    return labels[(value ?? '').trim()] ?? (value ?? '(trống)');
  }
  const v = (value ?? '').trim();
  if (['id', 'id_bo', 'id_chong', 'id_me'].includes(field)) return v === '' ? '(chưa nối)' : '(đã nối người thân)';
  return v === '' ? '(trống)' : v;
}

function csvEscape(value: string | null | undefined): string {
  const s = String(value ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** Xuất toàn bộ nhật ký ra CSV (UTF-8 BOM cho Excel), cột đúng chuẩn đã chốt. */
export function serializeMemberChangesCsv(changes: MemberChange[]): string {
  const header =
    'thoi_gian,member_id,field,old_value,new_value,changed_by,source,request_id,confirmed_by,batch_id';
  const rows = changes.map((c) =>
    [
      c.created_at,
      c.member_id,
      c.field,
      c.old_value ?? '',
      c.new_value ?? '',
      c.changed_by,
      c.source,
      c.request_id ?? '',
      c.confirmed_by,
      c.batch_id ?? '',
    ]
      .map(csvEscape)
      .join(','),
  );
  return '\uFEFF' + [header, ...rows].join('\n');
}
