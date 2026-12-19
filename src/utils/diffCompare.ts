import {
  CSV_COLUMNS,
  CsvColumnKey,
  FIELD_LABELS,
  Member,
  MemberChange,
} from '../types/genealogy';

/**
 * Mục 2 cải tiến 12/12/2026: so sánh trước khi lưu/nhập/hoàn tác.
 * Logic thuần (không phụ thuộc React/server) để test bằng script:
 * - buildMemberDiff: ô nào sẽ đổi, người thêm, người bị xóa.
 * - Cờ "Lùi phiên bản": giá trị mới trùng một giá trị cũ đã bị sửa đi
 *   trong member_changes của cùng người + cùng cột.
 * - applySelectedDiff: dựng các hàng sẽ ghi theo ô người dùng giữ lại.
 */

/** Cột so sánh được (23 cột trừ id — id là khóa, không sửa). */
export const DIFF_COLUMNS: CsvColumnKey[] = CSV_COLUMNS.filter((c) => c !== 'id');

/** Cột ưu tiên gắn cờ Lùi phiên bản (vẫn áp dụng cho mọi cột có lịch sử). */
export const REGRESSION_PRIORITY_FIELDS: CsvColumnKey[] = ['ho_ten', 'nam_sinh', 'id_bo', 'id_me'];

export interface RegressionInfo {
  /** Thời điểm giá trị cũ bị sửa đi (ISO). */
  changedAt: string;
  changedBy: string;
  confirmedBy: string;
  source: string;
  /** Giá trị đã sửa thành lúc đó (= giá trị hiện tại thường thấy). */
  replacedWith: string;
}

export interface CellDiff {
  /** Khóa chọn/bỏ: `${memberId}|${field}` (field='*' cho thêm/xóa cả người). */
  key: string;
  memberId: string;
  memberName: string;
  field: CsvColumnKey | '*';
  fieldLabel: string;
  kind: 'change' | 'add' | 'delete';
  currentValue: string;
  newValue: string;
  regression?: RegressionInfo;
}

export interface MemberDiffResult {
  cells: CellDiff[];
  /** Số người có ít nhất 1 ô đổi (không tính thêm/xóa). */
  changedPeople: number;
  /** Số ô đổi (không tính thêm/xóa cả người). */
  changedCells: number;
  addedPeople: number;
  deletedPeople: number;
  regressionCells: number;
  totalChanges: number;
}

/** Giá trị cột dạng chuỗi để so sánh (boolean chua_xac_minh -> '1'/''). */
export function memberCellValue(member: Member, field: CsvColumnKey): string {
  const raw = (member as unknown as Record<string, unknown>)[field];
  if (typeof raw === 'boolean') return raw ? '1' : '';
  return String(raw ?? '').trim();
}

function findRegression(
  memberId: string,
  field: string,
  currentValue: string,
  newValue: string,
  history: MemberChange[],
): RegressionInfo | undefined {
  // Lùi phiên bản: giá trị sắp ghi trùng giá trị cũ (old_value) của một lần
  // sửa trước, và lần sửa đó đã đổi sang giá trị khác (thường là giá trị
  // hiện tại). Lấy lần sửa gần nhất thỏa điều kiện.
  let best: MemberChange | undefined;
  for (const h of history) {
    if (h.member_id !== memberId || h.field !== field) continue;
    const oldV = (h.old_value ?? '').trim();
    const newV = (h.new_value ?? '').trim();
    if (oldV !== newValue.trim()) continue;
    if (newV === oldV) continue;
    if (oldV === currentValue.trim()) continue;
    if (!best || h.created_at > best.created_at) best = h;
  }
  if (!best) return undefined;
  return {
    changedAt: best.created_at,
    changedBy: best.changed_by,
    confirmedBy: best.confirmed_by,
    source: best.source,
    replacedWith: (best.new_value ?? '').trim(),
  };
}

/**
 * So sánh dữ liệu hiện tại với dữ liệu sắp ghi.
 * - mode 'partial': proposed chỉ gồm các hàng sắp ghi (bảng Excel, nối/ngắt
 *   nhánh); người không có trong proposed giữ nguyên, không tính xóa.
 * - mode 'replaceAll': proposed là toàn bộ danh sách mới (nhập CSV thay toàn
 *   bộ, hoàn tác); người hiện có mà proposed không có = sẽ bị xóa.
 */
export function buildMemberDiff(
  current: Member[],
  proposed: Member[],
  opts: { mode: 'partial' | 'replaceAll'; history?: MemberChange[] },
): MemberDiffResult {
  const history = opts.history ?? [];
  const currentById = new Map(current.map((m) => [m.id, m]));
  const proposedById = new Map(proposed.map((m) => [m.id, m]));
  const cells: CellDiff[] = [];
  const changedIds = new Set<string>();
  let changedCells = 0;
  let addedPeople = 0;
  let deletedPeople = 0;

  for (const next of proposed) {
    const cur = currentById.get(next.id);
    if (!cur) {
      addedPeople++;
      cells.push({
        key: `${next.id}|*`,
        memberId: next.id,
        memberName: next.ho_ten || 'Người mới',
        field: '*',
        fieldLabel: 'Thêm người mới',
        kind: 'add',
        currentValue: '',
        newValue: next.ho_ten || 'Người mới',
      });
      continue;
    }
    for (const field of DIFF_COLUMNS) {
      const curVal = memberCellValue(cur, field);
      const newVal = memberCellValue(next, field);
      if (curVal === newVal) continue;
      changedCells++;
      changedIds.add(next.id);
      cells.push({
        key: `${next.id}|${field}`,
        memberId: next.id,
        memberName: cur.ho_ten || 'Người trong gia phả',
        field,
        fieldLabel: FIELD_LABELS[field],
        kind: 'change',
        currentValue: curVal,
        newValue: newVal,
        regression: findRegression(next.id, field, curVal, newVal, history),
      });
    }
  }

  if (opts.mode === 'replaceAll') {
    for (const cur of current) {
      if (proposedById.has(cur.id)) continue;
      deletedPeople++;
      cells.push({
        key: `${cur.id}|*`,
        memberId: cur.id,
        memberName: cur.ho_ten || 'Người trong gia phả',
        field: '*',
        fieldLabel: 'Xóa người',
        kind: 'delete',
        currentValue: cur.ho_ten || 'Người trong gia phả',
        newValue: '',
      });
    }
  }

  // Cờ Lùi phiên bản lên đầu, rồi theo tên người / cột cho dễ soát.
  cells.sort((a, b) => {
    const ra = a.regression ? 0 : 1;
    const rb = b.regression ? 0 : 1;
    if (ra !== rb) return ra - rb;
    const byName = a.memberName.localeCompare(b.memberName, 'vi');
    if (byName !== 0) return byName;
    return a.field.localeCompare(b.field);
  });

  const regressionCells = cells.filter((c) => c.regression).length;
  return {
    cells,
    changedPeople: changedIds.size,
    changedCells,
    addedPeople,
    deletedPeople,
    regressionCells,
    totalChanges: changedCells + addedPeople + deletedPeople,
  };
}

export interface SelectedWritePlan {
  /** Hàng sẽ ghi (version giữ nguyên = version đã đọc để khóa phiên bản). */
  rowsToWrite: Member[];
  /** Id người sẽ xóa. */
  deleteIds: string[];
  /** Version đã đọc của từng hàng ghi (null = người mới). */
  expectedVersions: Map<string, number | null>;
  /** Mục 3: lý do bỏ qua lỗi Chặn (tiền tố [Bỏ qua R..]) ghi vào nhật ký. */
  bypassNote?: string;
}

/**
 * Dựng kế hoạch ghi từ các ô được giữ lại (selectedKeys).
 * Người đổi: hàng ghi = hiện tại + các cột được chọn từ proposed.
 * Người thêm/xóa: chọn dòng '*' mới thực hiện.
 */
export function applySelectedDiff(
  current: Member[],
  proposed: Member[],
  diff: MemberDiffResult,
  selectedKeys: Set<string>,
): SelectedWritePlan {
  const currentById = new Map(current.map((m) => [m.id, m]));
  const proposedById = new Map(proposed.map((m) => [m.id, m]));
  const rowsById = new Map<string, Member>();
  const deleteIds: string[] = [];

  for (const cell of diff.cells) {
    if (!selectedKeys.has(cell.key)) continue;
    if (cell.kind === 'add') {
      const next = proposedById.get(cell.memberId);
      if (next) rowsById.set(cell.memberId, { ...next });
    } else if (cell.kind === 'delete') {
      deleteIds.push(cell.memberId);
    } else {
      const cur = currentById.get(cell.memberId);
      const next = proposedById.get(cell.memberId);
      if (!cur || !next) continue;
      const base = rowsById.get(cell.memberId) ?? { ...cur };
      const field = cell.field as CsvColumnKey;
      (base as unknown as Record<string, unknown>)[field] = (
        next as unknown as Record<string, unknown>
      )[field];
      rowsById.set(cell.memberId, base);
    }
  }

  const rowsToWrite = [...rowsById.values()];
  const expectedVersions = new Map<string, number | null>();
  for (const row of rowsToWrite) {
    const cur = currentById.get(row.id);
    expectedVersions.set(row.id, cur ? cur.version : null);
    // version trên hàng ghi = version đã đọc; store/RPC tự tăng khi ghi.
    if (cur) row.version = cur.version;
  }
  return { rowsToWrite, deleteIds, expectedVersions };
}
