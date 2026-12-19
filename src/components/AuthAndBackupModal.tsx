import React, { useRef, useState } from 'react';
import {
  CloudUpload,
  Download,
  FileJson,
  FileSpreadsheet,
  KeyRound,
  LogOut,
  Shield,
  Smartphone,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { Member, MemberChange, PendingRequest, UserRole } from '../types/genealogy';
import { CompareChangesModal } from './CompareChangesModal';
import { FinalExportSection, type FinalExportReason } from './FinalExportSection';
import { buildMemberDiff, SelectedWritePlan } from '../utils/diffCompare';
import { PasswordInput } from './PasswordInput';
import { serializeMemberChangesCsv } from '../utils/changeLog';
import {
  ExportRecord,
  MemberChangesResult,
  VersionConflictError,
} from '../hooks/useGenealogyStore';
import {
  parseBackupJson,
  parseCSVToMembers,
  serializeBackupJson,
  serializeMembersCsv,
  triggerFileDownload,
} from '../utils/csv';

interface LoginModalProps {
  open: boolean;
  currentRole: UserRole;
  onLogin: (password: string, asAdmin?: boolean) => Promise<UserRole | null>;
  onLogout: () => void;
  onClose: () => void;
}

export const LoginModal: React.FC<LoginModalProps> = ({
  open,
  currentRole,
  onLogin,
  onLogout,
  onClose,
}) => {
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  if (!open) return null;
  const doLogin = async (asAdmin: boolean) => {
    setBusy(true);
    const matched = await onLogin(password, asAdmin);
    setBusy(false);
    if (!matched) {
      setErr('Mật khẩu không đúng. Vui lòng kiểm tra lại.');
      return;
    }
    setPassword('');
    setErr('');
    onClose();
  };
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void doLogin(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]">
      <div className="bg-[#fdfaf3] w-full max-w-md rounded-2xl shadow-2xl border border-amber-900/20 overflow-hidden">
        <div className="px-5 py-4 bg-gradient-to-r from-red-900 to-stone-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-amber-300" />
            <h2 className="font-bold text-base">Đăng Nhập Phân Quyền Gia Phả</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-full bg-white/15 hover:bg-white/25 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          <div className="p-3 rounded-xl bg-white border border-stone-200 space-y-1.5">
            <div className="text-stone-500">Quyền hiện tại của bạn:</div>
            <div className="font-extrabold text-sm text-red-900 flex items-center justify-between">
              <span>
                {currentRole === 'admin'
                  ? '🛡️ Quản trị viên (Admin)'
                  : currentRole === 'member'
                  ? '👤 Thành viên dòng họ'
                  : '👁️ Khách xem (Mặc định)'}
              </span>
              {currentRole !== 'guest' && (
                <button
                  type="button"
                  onClick={() => {
                    onLogout();
                    onClose();
                  }}
                  className="px-2.5 py-1 rounded-lg bg-stone-200 hover:bg-stone-300 text-stone-800 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" /> Đăng xuất
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="block font-bold text-stone-700 mb-1">
              Nhập mật khẩu Thành viên:
            </label>
            <PasswordInput
              value={password}
              onChange={setPassword}
              placeholder="Nhập mật khẩu để nâng quyền..."
              autoFocus
            />
            {err && <p className="text-red-700 font-semibold mt-1.5">{err}</p>}
          </div>

          <div className="grid grid-cols-2 gap-2 text-[11px] text-stone-600 bg-amber-50/70 p-3 rounded-xl border border-amber-200">
            <div>
              <strong className="text-stone-900 flex items-center gap-1">
                <UserCheck className="w-3.5 h-3.5 text-emerald-700" /> Thành viên
              </strong>
              <span>Đề xuất sửa/thêm người mới vào hàng chờ duyệt.</span>
            </div>
            <div>
              <strong className="text-stone-900 flex items-center gap-1">
                <Shield className="w-3.5 h-3.5 text-red-800" /> Admin
              </strong>
              <span>Duyệt FIFO, Xuất/Nhập CSV-JSON, Sửa & Nối nhánh.</span>
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-stone-300 font-semibold text-stone-700 hover:bg-stone-100 cursor-pointer"
            >
              Đóng
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void doLogin(true)}
              className="px-4 py-2 rounded-xl border border-red-800 text-red-800 hover:bg-red-50 font-bold cursor-pointer disabled:opacity-50"
            >
              Đăng nhập Admin
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-xl bg-red-800 hover:bg-red-900 text-white font-bold cursor-pointer disabled:opacity-50"
            >
              {busy ? 'Đang đăng nhập…' : 'Đăng nhập Thành viên'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface AdminBackupModalProps {
  open: boolean;
  members: Member[];
  requests: PendingRequest[];
  needsSeed: boolean;
  editorName: string;
  onEditorNameChange: (name: string) => void;
  onSeedBundled: () => Promise<void>;
  /** Ghi theo kế hoạch đã xác nhận ở màn hình So sánh (mục 2). */
  onCommitImport: (
    plan: SelectedWritePlan,
    label: string,
    ctx: { confirmedBy: string; changedBy: string },
  ) => Promise<void>;
  /** Đọc toàn bộ nhật ký sửa để xuất kèm; chưa kích hoạt thì available=false. */
  fetchAllMemberChanges?: () => Promise<MemberChangesResult>;
  fetchChangesForMembers?: (ids: string[]) => Promise<MemberChangesResult>;
  fetchChangesSince?: (sinceIso: string | null) => Promise<MemberChangesResult>;
  fetchFreshMembers?: () => Promise<Member[]>;
  getLastExportAt?: () => Promise<string | null>;
  recordExport?: (record: ExportRecord) => Promise<void>;
  prepareProposed?: (proposed: Member[], replaceAll: boolean) => Member[];
  /** Kiểm tra mật khẩu Admin (thay toàn bộ phải nhập lại). */
  onVerifyAdminPassword?: (password?: string) => boolean;
  /** Mục 4: ghi lý do xuất bản cuối vào nhật ký (trước khi tải file). */
  onLogFinalExportReasons?: (reasons: FinalExportReason[]) => Promise<void>;
  onClose: () => void;
}

export const AdminBackupModal: React.FC<AdminBackupModalProps> = ({
  open,
  members,
  requests,
  needsSeed,
  editorName,
  onEditorNameChange,
  onSeedBundled,
  onCommitImport,
  fetchAllMemberChanges,
  fetchChangesForMembers,
  fetchChangesSince,
  fetchFreshMembers,
  getLastExportAt,
  recordExport,
  prepareProposed,
  onVerifyAdminPassword,
  onLogFinalExportReasons,
  onClose,
}) => {
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);
  const [replaceAllMode, setReplaceAllMode] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [busy, setBusy] = useState(false);
  // Màn hình So sánh trước khi nhập (mục 2): hủy = không ghi gì.
  const [compareState, setCompareState] = useState<{
    current: Member[];
    proposed: Member[];
    label: string;
    fileName: string;
    history: MemberChange[];
    historyAvailable: boolean;
    notice?: string;
    nonce: number;
  } | null>(null);

  if (!open) return null;

  const dateStamp = new Date().toISOString().slice(0, 10);

  const handleExportCsv = async (finalReasons?: FinalExportReason[]) => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
    const fileName = finalReasons
      ? `gia-pha-mau-ban-cuoi-${stamp}.csv`
      : `gia-pha-mau-${stamp}.csv`;
    // Bản cuối: ghi lý do từng người chưa xác nhận vào nhật ký trước.
    if (finalReasons && onLogFinalExportReasons) {
      await onLogFinalExportReasons(finalReasons);
    }
    triggerFileDownload(serializeMembersCsv(members), fileName, 'text/csv;charset=utf-8;');

    // Kèm thay đổi kể từ lần xuất trước (member_changes) + toàn bộ nhật ký.
    let changesCount = 0;
    const extras: string[] = [];
    try {
      const lastExportAt = getLastExportAt ? await getLastExportAt() : null;
      if (fetchChangesSince) {
        const since = await fetchChangesSince(lastExportAt);
        if (since.available) {
          changesCount = since.rows.length;
          triggerFileDownload(
            serializeMemberChangesCsv(since.rows),
            'thay-doi-tu-ban-truoc.csv',
            'text/csv;charset=utf-8;',
          );
          extras.push(
            `Kèm thay-doi-tu-ban-truoc.csv (${changesCount} thay đổi kể từ lần xuất trước).`,
          );
        }
      }
      if (fetchAllMemberChanges) {
        const res = await fetchAllMemberChanges();
        if (res.available) {
          triggerFileDownload(
            serializeMemberChangesCsv(res.rows),
            'nhat-ky-sua.csv',
            'text/csv;charset=utf-8;',
          );
          extras.push(`Kèm nhat-ky-sua.csv (${res.rows.length} dòng nhật ký sửa).`);
        }
      }
    } catch {
      // Nhật ký chưa đọc được: CSV thành viên đã xuất xong, không chặn.
    }
    if (recordExport) {
      await recordExport({
        fileName,
        peopleCount: members.length,
        changesCount,
        exportedBy: editorName.trim(),
        note: finalReasons
          ? finalReasons.length === 0
            ? 'Xuất bản cuối: toàn họ đã xác nhận đủ.'
            : `Xuất bản cuối, người chưa xác nhận kèm lý do: ${finalReasons
                .map((r) => `${r.hoTen}: ${r.reason}`)
                .join(' | ')}`
          : undefined,
      });
    }
    setStatusMsg(
      `✅ Đã xuất ${finalReasons ? 'bản cuối ' : ''}${members.length} thành viên ra ${fileName} (23 cột, UTF-8 BOM). ${extras.join(' ')}`.trim(),
    );
  };

  const handleExportJson = () => {
    const jsonContent = serializeBackupJson(members, requests);
    triggerFileDownload(
      jsonContent,
      `gia-pha-mau-backup-${dateStamp}.json`,
      'application/json;charset=utf-8;'
    );
    setStatusMsg(`✅ Đã xuất bản sao lưu JSON đầy đủ (${members.length} thành viên).`);
  };

  const handleFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
    format: 'csv' | 'json'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBusy(true);
    setStatusMsg('');
    try {
      const text = await file.text();
      // File cũ chưa có cột id_me: giữ nguyên gán mẹ hiện tại theo ID,
      // tránh nhập file 22 cột làm mất thông tin mẹ đã gán.
      const preserveMothers = (imported: Member[], keepCurrentMothers = true): Member[] => {
        const currentById = new Map(members.map((m) => [m.id, m]));
        return imported.map((m) => {
          const cur = currentById.get(m.id);
          return {
            ...m,
            // File có cột id_me thì tôn trọng file; file cũ mới giữ mẹ hiện tại.
            id_me: keepCurrentMothers ? (cur?.id_me ?? m.id_me ?? '') : (m.id_me ?? ''),
            // Mục 4: file CSV/JSON cũ không mang trạng thái xác nhận cả họ
            // — giữ nguyên trạng thái hiện tại, nhập file không xóa xác nhận.
            xac_nhan: cur?.xac_nhan ?? m.xac_nhan ?? 'chua',
            xac_nhan_boi: cur?.xac_nhan_boi ?? m.xac_nhan_boi ?? '',
            xac_nhan_luc: cur?.xac_nhan_luc ?? m.xac_nhan_luc ?? null,
          };
        });
      };
      let parsed: Member[];
      let label: string;
      if (format === 'csv') {
        const { members: parsedRaw, errors, hasIdMeColumn } = parseCSVToMembers(text);
        if (parsedRaw.length === 0) {
          throw new Error(errors[0] || 'File CSV không có dòng dữ liệu hợp lệ.');
        }
        parsed = preserveMothers(parsedRaw, !hasIdMeColumn);
        label = `Nhập file CSV "${file.name}" (${parsed.length} thành viên)${hasIdMeColumn ? '' : ' — file cũ 22 cột, giữ nguyên thông tin mẹ'}`;
      } else {
        const { members: parsedRaw } = parseBackupJson(text);
        const hasIdMe = parsedRaw.some((m) => Object.prototype.hasOwnProperty.call(m, 'id_me'));
        // Luôn giữ trạng thái xác nhận hiện tại (file sao lưu cũ chưa có).
        parsed = preserveMothers(parsedRaw, !hasIdMe);
        label = `Khôi phục JSON "${file.name}" (${parsed.length} thành viên)`;
      }

      // Mục 2: so sánh trước khi ghi. Mặc định chỉ áp dụng các ô khác;
      // thay toàn bộ mới tính người bị xóa (+ nhập lại mật khẩu Admin).
      const proposed = prepareProposed ? prepareProposed(parsed, replaceAllMode) : parsed;
      const mode = replaceAllMode ? 'replaceAll' : 'partial';
      const diff = buildMemberDiff(members, proposed, { mode });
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
        label,
        fileName: file.name,
        history,
        historyAvailable,
        nonce: Date.now(),
      });
    } catch (err: any) {
      setStatusMsg(`❌ Lỗi nhập dữ liệu: ${err?.message || 'Định dạng không hợp lệ'}`);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmImport = async (plan: SelectedWritePlan) => {
    if (!compareState) return;
    try {
      await onCommitImport(plan, compareState.label, {
        // Nhật ký: nguồn import_csv, người xác nhận = tên file nhập.
        confirmedBy: compareState.fileName,
        changedBy: editorName.trim(),
      });
      setCompareState(null);
      setStatusMsg(`✅ Đã nhập theo các thay đổi đã giữ từ file "${compareState.fileName}".`);
    } catch (err: any) {
      if (err instanceof VersionConflictError && fetchFreshMembers) {
        // Dữ liệu đã đổi trên máy khác: mở lại So sánh với bản mới nhất.
        const fresh = await fetchFreshMembers();
        const diff = buildMemberDiff(fresh, compareState.proposed, {
          mode: replaceAllMode ? 'replaceAll' : 'partial',
        });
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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]">
      <div className="bg-[#fdfaf3] w-full max-w-lg rounded-2xl shadow-2xl border border-amber-900/20 overflow-hidden">
        <div className="px-5 py-4 bg-gradient-to-r from-stone-900 to-red-900 text-white flex items-center justify-between">
          <div>
            <h2 className="font-bold text-base">Độc Quyền Admin: Xuất / Nhập CSV & Sao Lưu JSON</h2>
            <p className="text-xs text-amber-200/85">
              Đúng chuẩn 23 cột UTF-8 BOM mở trực tiếp trên Microsoft Excel không lỗi dấu
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-full bg-white/15 hover:bg-white/25 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {needsSeed && (
            <div className="p-3.5 rounded-xl bg-amber-100 border border-amber-400 text-amber-950 space-y-2">
              <div className="font-bold">
                ☁️ Bảng `members` trên máy chủ hiện đang trống (0 bản ghi)!
              </div>
              <p>
                Bạn có thể bấm nút bên dưới để nạp ngay toàn bộ thành viên mẫu từ CSV lên
                máy chủ để xem thử, rồi xóa và nhập dữ liệu thật của dòng họ.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await onSeedBundled();
                    setStatusMsg('✅ Đã nạp thành viên mẫu lên máy chủ thành công!');
                  } finally {
                    setBusy(false);
                  }
                }}
                className="px-3.5 py-2 rounded-lg bg-red-800 hover:bg-red-900 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <CloudUpload className="w-4 h-4" /> Nạp thành viên mẫu lên máy chủ ngay
              </button>
            </div>
          )}

          {/* Export Section */}
          <div className="bg-white rounded-xl border border-stone-200 p-4 space-y-2.5">
            <div className="font-bold text-stone-900 uppercase tracking-wider text-[11px]">
              1. Xuất dữ liệu (Export) — Hiện có {members.length} thành viên
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => void handleExportCsv()}
                className="p-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold flex items-center justify-center gap-2 cursor-pointer shadow-2xs"
              >
                <FileSpreadsheet className="w-4 h-4" />
                Xuất CSV 23 cột (Excel)
              </button>
              <button
                type="button"
                onClick={handleExportJson}
                className="p-3 rounded-xl bg-stone-800 hover:bg-stone-900 text-white font-bold flex items-center justify-center gap-2 cursor-pointer shadow-2xs"
              >
                <FileJson className="w-4 h-4" />
                Xuất JSON Sao lưu
              </button>
            </div>
          </div>

          <FinalExportSection
            members={members}
            buttonLabel="Xuất bản cuối (CSV 23 cột)"
            editorName={editorName}
            onEditorNameChange={onEditorNameChange}
            onProceed={async (reasons) => {
              await handleExportCsv(reasons);
            }}
          />

          {/* Import Section */}
          <div className="bg-white rounded-xl border border-stone-200 p-4 space-y-3">
            <div className="font-bold text-stone-900 uppercase tracking-wider text-[11px]">
              2. Nhập / Khôi phục dữ liệu (Import Upsert)
            </div>

            <div>
              <label className="block font-bold text-stone-700 mb-1">
                Bạn là ai? (ghi vào nhật ký sửa khi nhập file)
              </label>
              <input
                type="text"
                value={editorName}
                onChange={(e) => onEditorNameChange(e.target.value)}
                placeholder="Họ tên người nhập file (lưu lại cho lần sau)"
                className="w-full px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white"
              />
              <p className="mt-1 text-stone-500">
                Người xác nhận / nguồn khi nhập CSV tự ghi là tên file. Trước khi ghi, app mở màn
                hình So sánh (cờ đỏ Lùi phiên bản nếu file trả lại giá trị cũ). Xuất CSV kèm
                thay-doi-tu-ban-truoc.csv + nhat-ky-sua.csv.
              </p>
            </div>

            <label className="flex items-center gap-2 text-stone-700 cursor-pointer">
              <input
                type="checkbox"
                checked={replaceAllMode}
                onChange={(e) => setReplaceAllMode(e.target.checked)}
                className="rounded border-stone-300"
              />
              <span>
                Thay toàn bộ bằng file nhập — người không có trong file sẽ bị xóa, phải nhập lại
                mật khẩu Admin khi xác nhận (Mặc định: chỉ áp dụng các ô khác dữ liệu hiện tại)
              </span>
            </label>

            <input
              ref={csvInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => handleFileChange(e, 'csv')}
              className="hidden"
            />
            <input
              ref={jsonInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => handleFileChange(e, 'json')}
              className="hidden"
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => csvInputRef.current?.click()}
                className="p-2.5 rounded-xl border-2 border-dashed border-emerald-400 bg-emerald-50/60 hover:bg-emerald-100 text-emerald-950 font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-4 h-4" /> Nhập từ file CSV (23 cột)
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => jsonInputRef.current?.click()}
                className="p-2.5 rounded-xl border-2 border-dashed border-stone-400 bg-stone-50 hover:bg-stone-100 text-stone-900 font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download className="w-4 h-4" /> Khôi phục từ file JSON
              </button>
            </div>
          </div>

          {statusMsg && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 font-semibold text-stone-800">
              {statusMsg}
            </div>
          )}
        </div>
      </div>

      {compareState && (
        <CompareChangesModal
          key={compareState.nonce}
          open
          title={compareState.label}
          current={compareState.current}
          proposed={compareState.proposed}
          mode={replaceAllMode ? 'replaceAll' : 'partial'}
          history={compareState.history}
          historyAvailable={compareState.historyAvailable}
          notice={compareState.notice}
          requireAdminPassword={replaceAllMode}
          onVerifyAdminPassword={onVerifyAdminPassword}
          onCancel={() => {
            setCompareState(null);
            setStatusMsg('Đã hủy nhập file — không ghi thay đổi nào.');
          }}
          onConfirm={handleConfirmImport}
        />
      )}
    </div>
  );
};

interface PwaInstallModalProps {
  open: boolean;
  canNativeInstall: boolean;
  onTriggerNativeInstall: () => void;
  onClose: () => void;
}

export const PwaInstallModal: React.FC<PwaInstallModalProps> = ({
  open,
  canNativeInstall,
  onTriggerNativeInstall,
  onClose,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]">
      <div className="bg-[#fdfaf3] w-full max-w-md rounded-2xl shadow-2xl border border-amber-900/20 overflow-hidden">
        <div className="px-5 py-4 bg-gradient-to-r from-red-900 to-amber-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Smartphone className="w-5 h-5 text-amber-300" />
            <h2 className="font-bold text-base">Cài Đặt Ứng Dụng Gia Phả Ra Màn Hình Chính</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-full bg-white/15 hover:bg-white/25 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 text-xs text-stone-700">
          {canNativeInstall && (
            <button
              type="button"
              onClick={() => {
                onTriggerNativeInstall();
                onClose();
              }}
              className="w-full py-3 rounded-xl bg-red-800 hover:bg-red-900 text-white font-bold text-sm cursor-pointer shadow"
            >
              📲 Cài đặt ngay lên thiết bị này
            </button>
          )}

          <div className="bg-white rounded-xl border border-stone-200 p-3.5 space-y-1.5">
            <div className="font-bold text-stone-900">🍎 Điện thoại iPhone / iPad (Safari):</div>
            <p>
              1. Bấm nút <strong>Chia sẻ (Share ↑)</strong> ở thanh dưới cùng Safari.
              <br />
              2. Cuộn xuống chọn <strong>"Thêm vào MH chính" (Add to Home Screen)</strong> → bấm{' '}
              <strong>Thêm</strong>.
            </p>
          </div>

          <div className="bg-white rounded-xl border border-stone-200 p-3.5 space-y-1.5">
            <div className="font-bold text-stone-900">🤖 Điện thoại Android (Chrome):</div>
            <p>
              Bấm biểu tượng <strong>⋮ (3 chấm góc phải trên)</strong> → chọn{' '}
              <strong>"Cài đặt ứng dụng"</strong> hoặc <strong>"Thêm vào màn hình chính"</strong>.
            </p>
          </div>

          <div className="bg-white rounded-xl border border-stone-200 p-3.5 space-y-1.5">
            <div className="font-bold text-stone-900">💻 Máy tính Windows / Mac (Chrome, Edge):</div>
            <p>
              Bấm biểu tượng <strong>Cài đặt (🖥️↓)</strong> ở góc phải thanh địa chỉ URL để ghim
              App ra Desktop / Taskbar như phần mềm độc lập.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
