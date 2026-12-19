import React, { useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  GitBranch,
  Link2,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Scissors,
  Search,
  Table,
  Wrench,
  Zap,
} from 'lucide-react';
import {
  CSV_COLUMNS,
  CsvColumnKey,
  DataWarning,
  FIELD_LABELS,
  Member,
  MemberChange,
  UndoAction,
} from '../types/genealogy';
import { CompareChangesModal } from './CompareChangesModal';
import { buildMemberDiff, SelectedWritePlan } from '../utils/diffCompare';
import type { MemberChangesResult } from '../hooks/useGenealogyStore';
import { VersionConflictError } from '../hooks/useGenealogyStore';
import { detectDataWarnings } from '../utils/genealogyRules';
import { OrgChartCanvas } from './OrgChartCanvas';
import { ChangeContextFields } from './ChangeContextFields';
import { DataHealthPanel } from './DataHealthPanel';
import { canSaveWithChangeContext, changeContextLockReason } from '../utils/changeLog';

interface AdminBranchEditorTabProps {
  members: Member[];
  unlocked: boolean;
  onVerifyPassword: (password?: string) => boolean;
  undoStack: UndoAction[];
  editorName: string;
  onEditorNameChange: (name: string) => void;
  /** Mục 2: ghi theo kế hoạch đã xác nhận ở màn hình So sánh. */
  onCommitCompared: (
    plan: SelectedWritePlan,
    label: string,
    ctx: { source: 'admin_direct' | 'undo'; confirmedBy: string; changedBy: string },
    consumeUndo?: boolean,
  ) => Promise<void>;
  fetchChangesForMembers?: (ids: string[]) => Promise<MemberChangesResult>;
  fetchFreshMembers?: () => Promise<Member[]>;
  prepareProposed?: (proposed: Member[], replaceAll: boolean) => Member[];
  onOpenDirectEditModal: (member: Member, isNew?: boolean) => void;
  generateNextMemberId: (doi: number, vaiTro: Member['vai_tro'], husbandId?: string) => string;
  /** Bản Nâng cấp: member_id → URL ảnh đại diện. */
  avatarUrls?: Map<string, string>;
}

const EXCEL_EDIT_COLUMNS: CsvColumnKey[] = [
  'ho_ten',
  'vai_tro',
  'gioi_tinh',
  'doi',
  'id_bo',
  'id_chong',
  'id_me',
  'thu_tu',
  'trang_thai',
  'nam_sinh',
  'ngay_mat',
  'ngay_gio_am',
  'thong_tin_chong',
  'nghe_nghiep',
  'noi_cong_tac',
  'hoc_vi',
  'hoc_ham',
  'giai_thuong',
  'so_dien_thoai',
  'dia_chi',
  'ghi_chu',
  'chua_xac_minh',
];

export const AdminBranchEditorTab: React.FC<AdminBranchEditorTabProps> = ({
  members,
  unlocked,
  onVerifyPassword,
  undoStack,
  editorName,
  onEditorNameChange,
  onCommitCompared,
  fetchChangesForMembers,
  fetchFreshMembers,
  prepareProposed,
  onOpenDirectEditModal,
  generateNextMemberId,
  avatarUrls,
}) => {
  const [passErr, setPassErr] = useState('');

  const [subMode, setSubMode] = useState<'VISUAL_TREE' | 'EXCEL_TABLE'>('VISUAL_TREE');
  const [activeWarningFilter, setActiveWarningFilter] = useState<
    'all' | 'broken_link' | 'generation_mismatch' | 'ocr_warning'
  >('all');
  const [connectingSource, setConnectingSource] = useState<Member | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ memberId: string; nonce: number } | null>(
    null
  );
  const [focusedRootId, setFocusedRootId] = useState<string | null>(null);

  // Quick dropdown target selector inside Unlinked Tray (for super-easy mobile/PC connect too!)
  const [quickTargetBySource, setQuickTargetBySource] = useState<Record<string, string>>({});

  // Excel mode state
  const [excelSearch, setExcelSearch] = useState('');
  const [excelDoi, setExcelDoi] = useState<number | 'all'>('all');
  const [excelWarningOnly, setExcelWarningOnly] = useState<
    'none' | 'broken_link' | 'generation_mismatch' | 'ocr_warning'
  >('none');
  const [dirtyEdits, setDirtyEdits] = useState<Record<string, Partial<Member>>>({});
  const [savingExcel, setSavingExcel] = useState(false);
  // Nhật ký sửa: người xác nhận / nguồn cho mọi thao tác trong tab này
  // (bảng Excel + nối/ngắt nhánh + khớp đời + đổi thứ tự).
  const [confirmedBy, setConfirmedBy] = useState('');
  // Màn hình So sánh trước khi ghi (mục 2) — state phải ở trên early return.
  const [compareState, setCompareState] = useState<{
    current: Member[];
    proposed: Member[];
    mode: 'partial' | 'replaceAll';
    label: string;
    source: 'admin_direct' | 'undo';
    consumeUndo: boolean;
    history: MemberChange[];
    historyAvailable: boolean;
    notice?: string;
    nonce: number;
    afterConfirm?: () => void;
  } | null>(null);

  const warnings = useMemo(() => detectDataWarnings(members), [members]);
  const brokenWarnings = useMemo(
    () => warnings.filter((w) => w.category === 'broken_link'),
    [warnings]
  );
  const genWarnings = useMemo(
    () => warnings.filter((w) => w.category === 'generation_mismatch'),
    [warnings]
  );
  const ocrWarnings = useMemo(
    () => warnings.filter((w) => w.category === 'ocr_warning'),
    [warnings]
  );

  const warningMemberIds = useMemo(() => new Set(warnings.map((w) => w.memberId)), [warnings]);

  const byId = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);

  // Unlinked / Cut members tray
  // A con_gai mother is a valid parent (mother-link exception, e.g. D6_069
  // con nối theo mẹ, ví dụ dữ liệu mẫu).
  const unlinkedMembers = useMemo(() => {
    return members.filter((m) => {
      if (m.vai_tro === 'vo_dau') {
        const h = m.id_chong ? byId.get(m.id_chong) : undefined;
        return !h || h.vai_tro !== 'xuat_dinh';
      }
      if (m.doi > 1) {
        const f = m.id_bo ? byId.get(m.id_bo) : undefined;
        return !f || (f.vai_tro !== 'xuat_dinh' && f.vai_tro !== 'con_gai');
      }
      return false;
    });
  }, [byId, members]);

  const xuatDinhFathers = useMemo(
    () =>
      members
        .filter((m) => m.vai_tro === 'xuat_dinh')
        .sort((a, b) => a.doi - b.doi || a.ho_ten.localeCompare(b.ho_ten, 'vi')),
    [members]
  );

  // Excel Table Filtered Rows — these useMemos MUST stay above the `if (!unlocked)`
  // early return: hooks below it only run after unlock, so React threw
  // "Rendered more hooks than during the previous render" (error #310) and the
  // whole page went blank when the tab was unlocked.
  const warningIdsByCat = useMemo(() => {
    return {
      broken_link: new Set(brokenWarnings.map((w) => w.memberId)),
      generation_mismatch: new Set(genWarnings.map((w) => w.memberId)),
      ocr_warning: new Set(ocrWarnings.map((w) => w.memberId)),
    };
  }, [brokenWarnings, genWarnings, ocrWarnings]);

  const excelRows = useMemo(() => {
    const q = excelSearch.trim().toLocaleLowerCase('vi-VN');
    return members
      .filter((m) => {
        if (excelDoi !== 'all' && m.doi !== excelDoi) return false;
        if (excelWarningOnly !== 'none' && !warningIdsByCat[excelWarningOnly].has(m.id)) {
          return false;
        }
        if (!q) return true;
        return (
          m.ho_ten.toLocaleLowerCase('vi-VN').includes(q) ||
          m.id.toLocaleLowerCase('vi-VN').includes(q) ||
          m.ghi_chu.toLocaleLowerCase('vi-VN').includes(q) ||
          m.nam_sinh.toLocaleLowerCase('vi-VN').includes(q) ||
          m.nghe_nghiep.toLocaleLowerCase('vi-VN').includes(q)
        );
      })
      .sort((a, b) => a.doi - b.doi || a.id.localeCompare(b.id, 'vi'));
  }, [excelDoi, excelSearch, excelWarningOnly, members, warningIdsByCat]);

  // Password Gate before entering Tab `🛠️ Sửa thông tin & Nối nhánh`
  if (!unlocked) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 bg-[#fdf8ef]">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            // Lệnh 021: quyền mở tab lấy từ phiên đăng nhập Admin (server
            // kiểm tra vai trò), không hỏi lại mật khẩu ở đây.
            if (!onVerifyPassword()) {
              setPassErr('Chưa đăng nhập Admin. Hãy đăng xuất rồi đăng nhập bằng nút Đăng nhập Admin.');
            } else {
              setPassErr('');
            }
          }}
          className="w-full max-w-md bg-white rounded-2xl shadow-xl border-2 border-red-900/20 p-6 space-y-4"
        >
          <div className="flex items-center gap-3 text-red-900">
            <div className="p-3 rounded-xl bg-red-100">
              <Lock className="w-6 h-6 text-red-800" />
            </div>
            <div>
              <h2 className="text-base font-extrabold">
                Xác Thực Quản Trị Viên (Tab Sửa & Nối Nhánh)
              </h2>
              <p className="text-xs text-stone-500">
                Khu vực thao tác trực tiếp trên cấu trúc cây phả hệ & bảng Excel 23 cột
              </p>
            </div>
          </div>

          <div>
            <p className="text-sm text-stone-700">
              Tab này chỉ mở khi đang đăng nhập Admin. Không cần gõ lại mật khẩu.
            </p>
            {passErr && <p className="text-xs text-red-700 font-semibold mt-1.5">{passErr}</p>}
          </div>

          <button
            type="submit"
            className="w-full py-2.5 rounded-xl bg-red-800 hover:bg-red-900 text-white text-sm font-bold cursor-pointer"
          >
            Mở khóa Tab 🛠️ Sửa thông tin & Nối nhánh
          </button>
        </form>
      </div>
    );
  }

  // Ngữ cảnh nhật ký cho mọi lần ghi trong tab; thiếu ô bắt buộc thì chặn
  // thao tác kèm nhắc rõ (nút Lưu Excel bị khóa, nối/ngắt báo nhắc).
  const guardChangeContext = (): boolean => {
    if (canSaveWithChangeContext(editorName, confirmedBy)) return true;
    alert(changeContextLockReason(editorName, confirmedBy));
    return false;
  };

  // Mục 2: mọi thao tác ghi nhiều người trong tab (bảng Excel, nối/ngắt
  // nhánh, đổi thứ tự, khớp đời, hoàn tác) mở màn hình So sánh trước khi ghi.
  const requestCompare = async (
    proposedRows: Member[],
    label: string,
    opts: {
      mode?: 'partial' | 'replaceAll';
      source?: 'admin_direct' | 'undo';
      consumeUndo?: boolean;
      afterConfirm?: () => void;
    } = {},
  ) => {
    const mode = opts.mode ?? 'partial';
    const proposed = prepareProposed
      ? prepareProposed(proposedRows, mode === 'replaceAll')
      : proposedRows;
    const diff = buildMemberDiff(members, proposed, { mode });
    if (diff.totalChanges === 0) {
      alert('0 thay đổi so với dữ liệu hiện tại — không cần lưu.');
      return;
    }
    const involvedIds = [...new Set(diff.cells.map((c) => c.memberId))];
    let history: MemberChange[] = [];
    let historyAvailable = false;
    if (fetchChangesForMembers && involvedIds.length > 0) {
      const res = await fetchChangesForMembers(involvedIds);
      history = res.rows;
      historyAvailable = res.available;
    }
    setCompareState({
      current: members,
      proposed,
      mode,
      label,
      source: opts.source ?? 'admin_direct',
      consumeUndo: opts.consumeUndo ?? false,
      history,
      historyAvailable,
      nonce: Date.now(),
      afterConfirm: opts.afterConfirm,
    });
  };

  const handleConfirmCompare = async (plan: SelectedWritePlan) => {
    if (!compareState) return;
    try {
      await onCommitCompared(
        plan,
        compareState.label,
        {
          source: compareState.source,
          confirmedBy:
            compareState.source === 'undo'
              ? `Hoàn tác: ${compareState.label}`
              : confirmedBy.trim(),
          changedBy: editorName.trim(),
        },
        compareState.consumeUndo,
      );
      compareState.afterConfirm?.();
      setCompareState(null);
    } catch (err: any) {
      if (err instanceof VersionConflictError && fetchFreshMembers) {
        const fresh = await fetchFreshMembers();
        const diff = buildMemberDiff(fresh, compareState.proposed, { mode: compareState.mode });
        const involvedIds = [...new Set(diff.cells.map((c) => c.memberId))];
        let history = compareState.history;
        let historyAvailable = compareState.historyAvailable;
        if (fetchChangesForMembers && involvedIds.length > 0) {
          const res = await fetchChangesForMembers(involvedIds);
          history = res.rows;
          historyAvailable = res.available;
        }
        setCompareState({
          ...compareState,
          current: fresh,
          history,
          historyAvailable,
          notice: err.message,
          nonce: Date.now(),
        });
        return;
      }
      throw err;
    }
  };

  const handleUndoCompare = async () => {
    const latest = undoStack[0];
    if (!latest) return;
    if (!guardChangeContext()) return;
    await requestCompare(latest.previousMembers, latest.label, {
      mode: 'replaceAll',
      source: 'undo',
      consumeUndo: true,
    });
  };

  // Cut link (`✂️`) -> clears id_bo or id_chong so card moves into Unlinked Tray
  const handleCutLink = async (member: Member) => {
    if (!guardChangeContext()) return;
    const updated: Member = {
      ...member,
      id_bo: member.vai_tro === 'vo_dau' ? member.id_bo : '',
      id_chong: member.vai_tro === 'vo_dau' ? '' : member.id_chong,
      // Ngắt khỏi bố thì gỡ luôn gán mẹ để tránh mẹ của nhà cũ còn dính lại.
      id_me: member.vai_tro === 'vo_dau' ? member.id_me : '',
    };
    await requestCompare([updated], `✂️ Ngắt nhánh ${member.ho_ten}`);
  };

  // Connect source card (`🔗`) to a target RED `xuat_dinh` card
  const handleConnectToTarget = async (source: Member, targetRed: Member) => {
    if (targetRed.vai_tro !== 'xuat_dinh' || source.id === targetRed.id) return;
    if (!guardChangeContext()) return;

    if (source.vai_tro === 'vo_dau') {
      const existingWives = members.filter(
        (m) => m.vai_tro === 'vo_dau' && m.id_chong === targetRed.id && m.id !== source.id
      );
      const nextOrder =
        existingWives.length > 0 ? Math.max(...existingWives.map((w) => w.thu_tu)) + 1 : 1;
      const updated: Member = {
        ...source,
        id_chong: targetRed.id,
        id_bo: '',
        id_me: '',
        doi: targetRed.doi,
        thu_tu: nextOrder,
      };
      setConnectingSource(null);
      await requestCompare(
        [updated],
        `🔗 Nối vợ/dâu ${source.ho_ten} vào chồng ${targetRed.ho_ten}`,
      );
    } else {
      // Prevent circular ancestor loop
      let check: Member | undefined = targetRed;
      const guard = new Set<string>();
      while (check && check.id_bo && !guard.has(check.id)) {
        if (check.id_bo === source.id) {
          alert('Không thể nối cha/ông ngược xuống làm con của con cháu mình!');
          return;
        }
        guard.add(check.id);
        check = byId.get(check.id_bo);
      }

      const existingKids = members.filter(
        (m) => m.vai_tro !== 'vo_dau' && m.id_bo === targetRed.id && m.id !== source.id
      );
      const nextOrder =
        existingKids.length > 0 ? Math.max(...existingKids.map((k) => k.thu_tu)) + 1 : 1;
      const targetWives = members.filter(
        (m) => m.vai_tro === 'vo_dau' && m.id_chong === targetRed.id
      );
      const updated: Member = {
        ...source,
        id_bo: targetRed.id,
        id_chong: '',
        // Nối sang bố mới: bố đúng 1 vợ thì gán mẹ là vợ đó; nhiều vợ thì
        // giữ mẹ cũ nếu vẫn là vợ của bố mới, không thì để trống chờ chọn.
        id_me:
          targetWives.length === 1
            ? targetWives[0].id
            : targetWives.some((w) => w.id === source.id_me)
              ? source.id_me
              : '',
        doi: targetRed.doi + 1,
        thu_tu: nextOrder,
      };
      setConnectingSource(null);
      await requestCompare(
        [updated],
        `🔗 Nối con ${source.ho_ten} vào bố ${targetRed.ho_ten} (Đời ${targetRed.doi + 1})`,
      );
    }
  };

  // Swap sibling order (`⬅️` / `➡️`) among children of same father
  const handleMoveSiblingOrder = async (member: Member, direction: 'left' | 'right') => {
    if (!member.id_bo || member.vai_tro === 'vo_dau') return;
    if (!guardChangeContext()) return;
    const siblings = members
      .filter((m) => m.vai_tro !== 'vo_dau' && m.id_bo === member.id_bo)
      .sort((a, b) => a.thu_tu - b.thu_tu || a.id.localeCompare(b.id));

    const idx = siblings.findIndex((s) => s.id === member.id);
    if (idx === -1) return;
    const swapIdx = direction === 'left' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= siblings.length) return;

    const reordered = [...siblings];
    const tmp = reordered[idx];
    reordered[idx] = reordered[swapIdx];
    reordered[swapIdx] = tmp;

    // Normalize thu_tu 1..N cleanly
    const updates: Member[] = reordered.map((item, i) => ({
      ...item,
      thu_tu: i + 1,
    }));

    await requestCompare(
      updates,
      `Đổi thứ tự anh/em của ${member.ho_ten} (${direction === 'left' ? 'sang trái' : 'sang phải'})`,
    );
  };

  // 1-click "Khớp Đời ngay" for a single member (and any attached wives!)
  const handleQuickFixDoi = async (member: Member) => {
    if (!guardChangeContext()) return;
    const updates: Member[] = [];
    if (member.vai_tro === 'vo_dau' && member.id_chong) {
      const husband = byId.get(member.id_chong);
      if (husband) {
        updates.push({ ...member, doi: husband.doi });
      }
    } else if (member.id_bo) {
      const father = byId.get(member.id_bo);
      if (father) {
        const newDoi = father.doi + 1;
        updates.push({ ...member, doi: newDoi });
        // Also align wives of this member if he is xuat_dinh
        if (member.vai_tro === 'xuat_dinh') {
          for (const w of members) {
            if (w.vai_tro === 'vo_dau' && w.id_chong === member.id && w.doi !== newDoi) {
              updates.push({ ...w, doi: newDoi });
            }
          }
        }
      }
    }
    if (updates.length > 0) {
      await requestCompare(updates, `⚡ Khớp Đời ngay cho ${member.ho_ten}`);
    }
  };

  // Fix ALL generation mismatches across the tree in 1 click (top-down BFS)
  const handleFixAllGenerations = async () => {
    if (!guardChangeContext()) return;
    const working = new Map(members.map((m) => [m.id, { ...m }]));
    const changedIds = new Set<string>();

    // Multi-pass top-down propagation up to 12 levels
    for (let pass = 0; pass < 12; pass++) {
      for (const m of working.values()) {
        if (m.vai_tro !== 'vo_dau' && m.id_bo) {
          const f = working.get(m.id_bo);
          if (f && m.doi !== f.doi + 1) {
            m.doi = f.doi + 1;
            changedIds.add(m.id);
          }
        }
      }
      for (const m of working.values()) {
        if (m.vai_tro === 'vo_dau' && m.id_chong) {
          const h = working.get(m.id_chong);
          if (h && m.doi !== h.doi) {
            m.doi = h.doi;
            changedIds.add(m.id);
          }
        }
      }
    }

    const updates = Array.from(changedIds).map((id) => working.get(id)!);
    if (updates.length > 0) {
      await requestCompare(updates, `⚡ Khớp Đời đồng loạt (${updates.length} thành viên)`);
    }
  };

  const jumpToWarningOnTree = (w: DataWarning) => {
    setSubMode('VISUAL_TREE');
    setFocusRequest({ memberId: w.memberId, nonce: Date.now() });
  };

  const dirtyCount = Object.keys(dirtyEdits).length;

  const updateExcelCell = (memberId: string, col: CsvColumnKey, rawValue: string | boolean) => {
    const parsedValue =
      col === 'doi' || col === 'thu_tu'
        ? Math.max(1, parseInt(String(rawValue), 10) || 1)
        : col === 'chua_xac_minh'
          ? rawValue === true || rawValue === '1'
          : rawValue;
    setDirtyEdits((prev) => ({
      ...prev,
      [memberId]: {
        ...(prev[memberId] ?? {}),
        [col]: parsedValue,
      },
    }));
  };

  const saveAllExcelChanges = async () => {
    if (dirtyCount === 0) return;
    if (!guardChangeContext()) return;
    const updates: Member[] = [];
    for (const [id, patch] of Object.entries(dirtyEdits)) {
      const orig = byId.get(id);
      if (!orig) continue;
      updates.push({ ...orig, ...patch } as Member);
    }
    if (updates.length === 0) return;
    setSavingExcel(true);
    try {
      // Mở màn hình So sánh; chỉ xóa ô đã sửa sau khi lưu thành công.
      await requestCompare(updates, `📊 Lưu Bảng Excel nhanh (${updates.length} thành viên)`, {
        afterConfirm: () => setDirtyEdits({}),
      });
    } finally {
      setSavingExcel(false);
    }
  };

  const filteredWarningList =
    activeWarningFilter === 'broken_link'
      ? brokenWarnings
      : activeWarningFilter === 'generation_mismatch'
      ? genWarnings
      : activeWarningFilter === 'ocr_warning'
      ? ocrWarnings
      : [];

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#fdf8ef]">
      {/* 1. Real-time Warning & Action Toolbar */}
      <div className="px-3 sm:px-5 py-2.5 bg-white border-b border-stone-200 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
        {/* Three Real-time Warning Badges */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              setActiveWarningFilter((cur) => (cur === 'broken_link' ? 'all' : 'broken_link'))
            }
            className={`px-2.5 py-1 rounded-lg font-bold inline-flex items-center gap-1.5 border transition cursor-pointer ${
              activeWarningFilter === 'broken_link'
                ? 'bg-rose-700 text-white border-rose-800'
                : 'bg-rose-50 text-rose-900 border-rose-300 hover:bg-rose-100'
            }`}
          >
            <span>🔴 Đứt đường dẫn: {brokenWarnings.length}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              setActiveWarningFilter((cur) =>
                cur === 'generation_mismatch' ? 'all' : 'generation_mismatch'
              )
            }
            className={`px-2.5 py-1 rounded-lg font-bold inline-flex items-center gap-1.5 border transition cursor-pointer ${
              activeWarningFilter === 'generation_mismatch'
                ? 'bg-orange-600 text-white border-orange-700'
                : 'bg-orange-50 text-orange-900 border-orange-300 hover:bg-orange-100'
            }`}
          >
            <span>🟠 Lệch đời: {genWarnings.length}</span>
          </button>

          {genWarnings.length > 0 && (
            <button
              type="button"
              onClick={handleFixAllGenerations}
              className="px-2.5 py-1 rounded-lg bg-orange-600 hover:bg-orange-700 text-white font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5" /> Khớp Đời tất cả
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              setActiveWarningFilter((cur) => (cur === 'ocr_warning' ? 'all' : 'ocr_warning'))
            }
            className={`px-2.5 py-1 rounded-lg font-bold inline-flex items-center gap-1.5 border transition cursor-pointer ${
              activeWarningFilter === 'ocr_warning'
                ? 'bg-amber-600 text-white border-amber-700'
                : 'bg-amber-50 text-amber-950 border-amber-300 hover:bg-amber-100'
            }`}
          >
            <span>🟡 Cảnh báo OCR: {ocrWarnings.length}</span>
          </button>
        </div>

        {/* Mode Switcher + Add Member + Undo */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleUndoCompare}
            disabled={undoStack.length === 0}
            className="px-2.5 py-1 rounded-lg border border-stone-300 bg-stone-100 hover:bg-stone-200 disabled:opacity-40 text-stone-800 font-bold inline-flex items-center gap-1 cursor-pointer"
            title={undoStack[0] ? `Hoàn tác: ${undoStack[0].label}` : 'Chưa có thao tác cần hoàn tác'}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>↩ Hoàn tác ({undoStack.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const newId = generateNextMemberId(7, 'xuat_dinh');
              onOpenDirectEditModal(
                {
                  id: newId,
                  ho_ten: '',
                  vai_tro: 'xuat_dinh',
                  gioi_tinh: 'Nam',
                  doi: 7,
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
                  xac_nhan: 'chua',
                  xac_nhan_boi: '',
                  xac_nhan_luc: null,
                  version: 1,
                },
                true
              );
            }}
            className="px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold inline-flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Thêm người
          </button>

          <div className="flex rounded-lg bg-stone-200 p-0.5">
            <button
              type="button"
              onClick={() => setSubMode('VISUAL_TREE')}
              className={`px-2.5 py-1 rounded-md font-bold inline-flex items-center gap-1 cursor-pointer ${
                subMode === 'VISUAL_TREE'
                  ? 'bg-red-800 text-white shadow-2xs'
                  : 'text-stone-700 hover:text-stone-950'
              }`}
            >
              <GitBranch className="w-3.5 h-3.5" /> Kéo – Ngắt – Nối
            </button>
            <button
              type="button"
              onClick={() => setSubMode('EXCEL_TABLE')}
              className={`px-2.5 py-1 rounded-md font-bold inline-flex items-center gap-1 cursor-pointer ${
                subMode === 'EXCEL_TABLE'
                  ? 'bg-red-800 text-white shadow-2xs'
                  : 'text-stone-700 hover:text-stone-950'
              }`}
            >
              <Table className="w-3.5 h-3.5" /> 📊 Bảng Excel nhanh
            </button>
          </div>
        </div>
      </div>

      {/* Nhật ký sửa: hai ô bắt buộc cho bảng Excel + nối/ngắt nhánh */}
      <div className="px-3 sm:px-5 py-2 bg-white border-b border-stone-200 text-xs shrink-0">
        <ChangeContextFields
          compact
          editorName={editorName}
          onEditorNameChange={onEditorNameChange}
          confirmedBy={confirmedBy}
          onConfirmedByChange={setConfirmedBy}
        />
      </div>

      {/* Sức khỏe dữ liệu R1–R8 (mục 3): đếm theo quy tắc, bấm ra danh sách */}
      <DataHealthPanel members={members} onOpenMember={onOpenDirectEditModal} />

      {/* Expandable Warning Drawer when one of the 3 pills is clicked */}
      {activeWarningFilter !== 'all' && (
        <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-300 max-h-44 overflow-y-auto shrink-0">
          <div className="flex items-center justify-between mb-1.5 text-xs">
            <strong className="text-amber-950">
              Danh sách chi tiết ({filteredWarningList.length} mục) — Bấm vào dòng để nhảy tới thẻ hoặc
              sửa ngay:
            </strong>
            <button
              type="button"
              onClick={() => setActiveWarningFilter('all')}
              className="text-stone-600 hover:text-stone-900 font-semibold cursor-pointer"
            >
              Thu gọn ✕
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
            {filteredWarningList.map((w) => {
              const m = byId.get(w.memberId);
              if (!m) return null;
              return (
                <div
                  key={w.id}
                  className="bg-white rounded-lg border border-amber-200 px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs"
                >
                  <div
                    onClick={() => jumpToWarningOnTree(w)}
                    className="min-w-0 flex-1 cursor-pointer hover:text-red-800"
                  >
                    <div className="font-bold truncate">
                      [Đời {w.doi}] {w.memberName} ({w.memberId})
                    </div>
                    <div className="text-[11px] text-stone-600 truncate">{w.message}</div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {w.category === 'generation_mismatch' && (
                      <button
                        type="button"
                        onClick={() => handleQuickFixDoi(m)}
                        className="px-2 py-0.5 rounded bg-orange-600 text-white font-bold text-[11px] cursor-pointer"
                      >
                        Khớp Đời ngay
                      </button>
                    )}
                    {w.category === 'broken_link' && (
                      <button
                        type="button"
                        onClick={() => {
                          setSubMode('VISUAL_TREE');
                          setConnectingSource(m);
                        }}
                        className="px-2 py-0.5 rounded bg-emerald-700 text-white font-bold text-[11px] cursor-pointer"
                      >
                        🔗 Chọn nối
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenDirectEditModal(m)}
                      className="px-2 py-0.5 rounded bg-stone-200 hover:bg-stone-300 text-stone-800 font-semibold text-[11px] cursor-pointer"
                    >
                      Sửa
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 2A. Visual Drag-Cut-Connect Workspace */}
      {subMode === 'VISUAL_TREE' ? (
        <div className="flex-1 flex flex-col lg:flex-row min-h-0">
          {/* Left/Top Tray: Khay Đang ngắt / Chưa nối nhánh */}
          <div className="w-full lg:w-80 bg-white border-b lg:border-b-0 lg:border-r border-stone-200 flex flex-col max-h-56 lg:max-h-full shrink-0">
            <div className="px-3.5 py-2.5 bg-stone-100 border-b border-stone-200 flex items-center justify-between">
              <div className="text-xs font-extrabold text-stone-900 flex items-center gap-1.5">
                <Scissors className="w-3.5 h-3.5 text-red-700" />
                Khay Đang ngắt / Chưa nối ({unlinkedMembers.length})
              </div>
            </div>

            <div className="p-2.5 text-[11px] text-stone-600 bg-amber-50/60 border-b border-amber-200/70">
              💡 <strong>Cách nối nhanh:</strong> Trên PC kéo nút <strong>🔗 Nối</strong> thả vào thẻ
              Suất đinh (Đỏ). Trên Điện thoại chạm <strong>🔗 Nối</strong> rồi chạm thẻ Suất đinh (Đỏ)
              trên sơ đồ (hoặc chọn ngay ô bên dưới).
            </div>

            <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
              {unlinkedMembers.length === 0 ? (
                <div className="text-center py-6 text-xs text-emerald-700 font-semibold flex flex-col items-center gap-1">
                  <CheckCircle2 className="w-5 h-5" />
                  Tất cả thành viên đều đã nối nhánh hợp lệ!
                </div>
              ) : (
                unlinkedMembers.map((u) => {
                  const isConnecting = connectingSource?.id === u.id;
                  const selectedTarget = quickTargetBySource[u.id] || '';

                  return (
                    <div
                      key={u.id}
                      className={`p-2.5 rounded-xl border-2 text-xs space-y-2 ${
                        isConnecting
                          ? 'border-amber-500 bg-amber-50'
                          : 'border-rose-200 bg-rose-50/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-stone-900">{u.ho_ten}</div>
                          <div className="text-[10px] text-stone-600">
                            Đời {u.doi} •{' '}
                            {u.vai_tro === 'vo_dau'
                              ? 'Vợ/Dâu (cần nối Chồng)'
                              : u.vai_tro === 'con_gai'
                              ? 'Con gái (cần nối Bố)'
                              : 'Suất đinh (cần nối Bố)'}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData('text/plain', u.id);
                              setConnectingSource(u);
                            }}
                            onClick={() =>
                              setConnectingSource((prev) => (prev?.id === u.id ? null : u))
                            }
                            className={`px-2 py-1 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                              isConnecting
                                ? 'bg-amber-500 text-white'
                                : 'bg-red-800 hover:bg-red-900 text-white'
                            }`}
                          >
                            <Link2 className="w-3 h-3" />
                            {isConnecting ? 'Đang nối...' : 'Nối'}
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenDirectEditModal(u)}
                            className="px-2 py-1 rounded-lg bg-stone-200 hover:bg-stone-300 text-stone-800 font-semibold text-[11px] cursor-pointer"
                          >
                            Sửa
                          </button>
                        </div>
                      </div>

                      {u.ghi_chu && (
                        <div className="text-[10px] text-amber-900 bg-amber-100/70 px-2 py-1 rounded">
                          {u.ghi_chu}
                        </div>
                      )}

                      {/* Direct select fallback for 1-tap connect on mobile without panning */}
                      <div className="flex items-center gap-1">
                        <select
                          value={selectedTarget}
                          onChange={(e) =>
                            setQuickTargetBySource((prev) => ({ ...prev, [u.id]: e.target.value }))
                          }
                          className="flex-1 min-w-0 px-2 py-1 text-[11px] border border-stone-300 rounded-lg bg-white"
                        >
                          <option value="">
                            -- Chọn {u.vai_tro === 'vo_dau' ? 'Chồng' : 'Bố'} Suất đinh --
                          </option>
                          {xuatDinhFathers
                            .filter((f) => f.id !== u.id)
                            .map((f) => (
                              <option key={f.id} value={f.id}>
                                [Đời {f.doi}] {f.ho_ten}
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          disabled={!selectedTarget}
                          onClick={() => {
                            const target = byId.get(selectedTarget);
                            if (target) handleConnectToTarget(u, target);
                          }}
                          className="px-2 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-40 text-white font-bold text-[11px] shrink-0 cursor-pointer"
                        >
                          Gắn
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right/Main Interactive Org Chart Canvas in Editable Mode */}
          <div className="flex-1 min-h-0 flex flex-col">
            <OrgChartCanvas
              members={members}
              selectedMemberId={null}
              highlightedMemberId={focusRequest?.memberId ?? null}
              focusedRootId={focusedRootId}
              onSetFocusedRootId={setFocusedRootId}
              onSelectMember={(m) => onOpenDirectEditModal(m)}
              matchingFilterIds={null}
              pendingTargetIds={new Set()}
              warningMemberIds={warningMemberIds}
              focusRequest={focusRequest}
              avatarUrls={avatarUrls}
              editableMode={true}
              connectingSource={connectingSource}
              onStartConnect={(m) =>
                setConnectingSource((prev) => (prev?.id === m.id ? null : m))
              }
              onCompleteConnectToTarget={(targetRed) => {
                if (connectingSource) {
                  handleConnectToTarget(connectingSource, targetRed);
                }
              }}
              onCutMemberLink={handleCutLink}
              onMoveSiblingOrder={handleMoveSiblingOrder}
              onQuickFixDoi={handleQuickFixDoi}
            />
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col min-h-0 bg-white">
          {/* 2B. Excel-style Fast Batch Table Editor */}
          {/* Excel Filter & Batch Save Bar */}
          <div className="px-4 py-2.5 bg-stone-50 border-b border-stone-200 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[220px]">
                <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={excelSearch}
                  onChange={(e) => setExcelSearch(e.target.value)}
                  placeholder="Tìm nhanh Họ tên, ID, ghi chú..."
                  className="w-full pl-8 pr-2.5 py-1.5 border border-stone-300 rounded-lg bg-white"
                />
              </div>

              <select
                value={excelDoi}
                onChange={(e) =>
                  setExcelDoi(e.target.value === 'all' ? 'all' : Number(e.target.value))
                }
                className="px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white font-semibold"
              >
                <option value="all">Tất cả 9 Đời</option>
                {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
                  <option key={d} value={d}>
                    Đời {d}
                  </option>
                ))}
              </select>

              <select
                value={excelWarningOnly}
                onChange={(e) => setExcelWarningOnly(e.target.value as any)}
                className="px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white font-semibold"
              >
                <option value="none">Tất cả dòng ({members.length})</option>
                <option value="ocr_warning">🟡 Chỉ dòng Cảnh báo OCR ({ocrWarnings.length})</option>
                <option value="broken_link">🔴 Chỉ dòng Đứt nhánh ({brokenWarnings.length})</option>
                <option value="generation_mismatch">
                  🟠 Chỉ dòng Lệch đời ({genWarnings.length})
                </option>
              </select>

              <span className="text-stone-500">
                Hiển thị <strong>{excelRows.length}</strong> dòng
              </span>
            </div>

            <div className="flex items-center gap-2">
              {dirtyCount > 0 && (
                <button
                  type="button"
                  onClick={() => setDirtyEdits({})}
                  className="px-3 py-1.5 rounded-lg border border-stone-300 text-stone-700 hover:bg-stone-100 font-semibold cursor-pointer"
                >
                  Hủy sửa ({dirtyCount})
                </button>
              )}
              <button
                type="button"
                disabled={
                  dirtyCount === 0 ||
                  savingExcel ||
                  !canSaveWithChangeContext(editorName, confirmedBy)
                }
                title={
                  canSaveWithChangeContext(editorName, confirmedBy)
                    ? undefined
                    : changeContextLockReason(editorName, confirmedBy)
                }
                onClick={saveAllExcelChanges}
                className="px-4 py-1.5 rounded-lg bg-red-800 hover:bg-red-900 disabled:opacity-40 text-white font-bold cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {savingExcel ? 'Đang lưu...' : `Lưu hàng loạt (${dirtyCount} dòng sửa)`}
              </button>
            </div>
          </div>

          {/* Scrollable 22-Column Spreadsheet */}
          <div className="flex-1 overflow-auto">
            <table className="min-w-max w-full border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-stone-800 text-stone-100">
                <tr>
                  <th className="px-2.5 py-2 text-left font-bold border-r border-stone-700">#</th>
                  {EXCEL_EDIT_COLUMNS.map((col) => (
                    <th
                      key={col}
                      className="px-2.5 py-2 text-left font-bold border-r border-stone-700 whitespace-nowrap"
                    >
                      {FIELD_LABELS[col]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200">
                {excelRows.map((row, idx) => {
                  const patch = dirtyEdits[row.id] ?? {};
                  const isDirty = Object.keys(patch).length > 0;
                  const merged = { ...row, ...patch };

                  return (
                    <tr
                      key={row.id}
                      className={
                        isDirty ? 'bg-amber-50' : idx % 2 === 0 ? 'bg-white' : 'bg-stone-50/50'
                      }
                    >
                      <td className="px-2.5 py-1 text-stone-400 font-mono border-r border-stone-200">
                        {idx + 1}
                      </td>
                      {EXCEL_EDIT_COLUMNS.map((col) => {
                        const val = merged[col];
                        if (col === 'id') {
                          return (
                            <td
                              key={col}
                              className="px-2.5 py-1 font-mono font-bold text-stone-700 border-r border-stone-200 bg-stone-100/70"
                            >
                              {row.id}
                            </td>
                          );
                        }
                        if (col === 'vai_tro') {
                          return (
                            <td key={col} className="p-0.5 border-r border-stone-200">
                              <select
                                value={String(val)}
                                onChange={(e) => updateExcelCell(row.id, col, e.target.value)}
                                className="w-32 px-1.5 py-1 rounded bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-red-700 font-semibold"
                              >
                                <option value="xuat_dinh">xuat_dinh (Đỏ)</option>
                                <option value="vo_dau">vo_dau (Đen)</option>
                                <option value="con_gai">con_gai (Xanh)</option>
                              </select>
                            </td>
                          );
                        }
                        if (col === 'gioi_tinh') {
                          return (
                            <td key={col} className="p-0.5 border-r border-stone-200">
                              <select
                                value={String(val)}
                                onChange={(e) => updateExcelCell(row.id, col, e.target.value)}
                                className="w-20 px-1.5 py-1 rounded bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-red-700"
                              >
                                <option value="Nam">Nam</option>
                                <option value="Nu">Nu</option>
                              </select>
                            </td>
                          );
                        }
                        if (col === 'trang_thai') {
                          return (
                            <td key={col} className="p-0.5 border-r border-stone-200">
                              <select
                                value={String(val)}
                                onChange={(e) => updateExcelCell(row.id, col, e.target.value)}
                                className="w-28 px-1.5 py-1 rounded bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-red-700"
                              >
                                <option value="con_song">con_song</option>
                                <option value="da_mat">da_mat</option>
                              </select>
                            </td>
                          );
                        }
                        if (col === 'doi' || col === 'thu_tu') {
                          return (
                            <td key={col} className="p-0.5 border-r border-stone-200">
                              <input
                                type="number"
                                min={1}
                                value={Number(val) || 1}
                                onChange={(e) => updateExcelCell(row.id, col, e.target.value)}
                                className="w-16 px-2 py-1 rounded bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-red-700"
                              />
                            </td>
                          );
                        }

                        if (col === 'id_bo' || col === 'id_chong') {
                          const candidates = members.filter((m) => col === 'id_chong' ? m.vai_tro === 'xuat_dinh' : m.vai_tro !== 'vo_dau');
                          const current = val && !candidates.some((c) => c.id === val) ? byId.get(String(val)) : undefined;
                          return (
                            <td key={col} className="p-0.5 border-r border-stone-200">
                              <select value={String(val ?? '')} onChange={(e) => updateExcelCell(row.id, col, e.target.value)} className="w-44 px-1.5 py-1 rounded bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-red-700">
                                <option value="">-- Chưa nối --</option>
                                {current && <option value={current.id}>{current.ho_ten} — hiện tại</option>}
                                {candidates.map((c) => <option key={c.id} value={c.id}>[Đời {c.doi}] {c.ho_ten}</option>)}
                              </select>
                            </td>
                          );
                        }

                        if (col === 'id_me') {
                          const rowFather = merged.id_bo ? byId.get(merged.id_bo) : undefined;
                          const candidates =
                            rowFather?.vai_tro === 'con_gai'
                              ? [rowFather]
                              : rowFather
                                ? members
                                    .filter((m) => m.vai_tro === 'vo_dau' && m.id_chong === rowFather.id)
                                    .sort((a, b) => a.thu_tu - b.thu_tu)
                                : [];
                          const current =
                            merged.id_me && !candidates.some((c) => c.id === merged.id_me)
                              ? byId.get(merged.id_me)
                              : undefined;
                          return (
                            <td key={col} className="p-0.5 border-r border-stone-200">
                              <select
                                value={String(val ?? '')}
                                disabled={merged.vai_tro === 'vo_dau'}
                                onChange={(e) => updateExcelCell(row.id, col, e.target.value)}
                                className="w-44 px-1.5 py-1 rounded bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-red-700 disabled:text-stone-400"
                                title="Mẹ — chọn trong các vợ của bố"
                              >
                                <option value="">-- Chưa gán mẹ --</option>
                                {current && (
                                  <option value={current.id}>
                                    {current.ho_ten} — hiện tại
                                  </option>
                                )}
                                {candidates.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.ho_ten}
                                  </option>
                                ))}
                              </select>
                            </td>
                          );
                        }

                        if (col === 'chua_xac_minh') {
                          return (
                            <td key={col} className="p-0.5 border-r border-stone-200 text-center">
                              <input
                                type="checkbox"
                                checked={val === true || val === '1'}
                                onChange={(e) => updateExcelCell(row.id, col, e.target.checked)}
                                className="w-4 h-4 accent-amber-700 cursor-pointer align-middle"
                                title="Chưa xác minh (hiện dấu ?)"
                              />
                            </td>
                          );
                        }

                        const widthCls =
                          col === 'ho_ten'
                            ? 'w-48 font-bold'
                            : col === 'ghi_chu'
                            ? 'w-72'
                            : col === 'thong_tin_chong' || col === 'dia_chi'
                            ? 'w-52'
                            : 'w-32';

                        return (
                          <td key={col} className="p-0.5 border-r border-stone-200">
                            <input
                              type="text"
                              value={String(val ?? '')}
                              onChange={(e) => updateExcelCell(row.id, col, e.target.value)}
                              className={`${widthCls} px-2 py-1 rounded bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-red-700`}
                            />
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {compareState && (
        <CompareChangesModal
          key={compareState.nonce}
          open
          title={compareState.label}
          current={compareState.current}
          proposed={compareState.proposed}
          mode={compareState.mode}
          history={compareState.history}
          historyAvailable={compareState.historyAvailable}
          notice={compareState.notice}
          onCancel={() => setCompareState(null)}
          onConfirm={handleConfirmCompare}
        />
      )}
    </div>
  );
};
