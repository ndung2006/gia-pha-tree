import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  KeyRound,
  Lock,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  AppSettings,
  CsvColumnKey,
  FIELD_LABELS,
  Member,
  PendingRequest,
  REQUEST_TYPE_LABELS,
} from '../types/genealogy';
import { disputesForMember } from '../utils/confirmation';

interface ApprovalQueueModalProps {
  open: boolean;
  members: Member[];
  requests: PendingRequest[];
  settings: AppSettings;
  onApprove: (
    req: PendingRequest,
    conflictResolutions: Record<string, 'keep_current' | 'use_new'>,
    opts?: { disputeReason?: string },
  ) => Promise<void>;
  onReject: (req: PendingRequest) => Promise<void>;
  onUpdatePasswords: (newPass: string, role?: 'admin' | 'member') => Promise<void>;
  /** Bản Nâng cấp: cài đặt nhắc giỗ qua email. */
  onUpdateReminderSettings?: (email: string, daysBefore: number, printText?: { ten_ho: string; cau_doi_trai: string; cau_doi_phai: string }) => Promise<void>;
  onClose: () => void;
}

export const ApprovalQueueModal: React.FC<ApprovalQueueModalProps> = ({
  open,
  members,
  requests,
  settings,
  onApprove,
  onReject,
  onUpdatePasswords,
  onUpdateReminderSettings,
  onClose,
}) => {
  const [tab, setTab] = useState<'PENDING' | 'HISTORY' | 'PASSWORDS'>('PENDING');
  // Map of req_id -> { field -> 'keep_current' | 'use_new' }
  const [resolutions, setResolutions] = useState<
    Record<string, Record<string, 'keep_current' | 'use_new'>>
  >({});
  const [processingId, setProcessingId] = useState<string | null>(null);
  // Mục 4 tranh chấp: Admin chọn giá trị thắng + ghi lý do phân xử.
  const [disputeReasons, setDisputeReasons] = useState<Record<string, string>>({});
  const [disputeChoices, setDisputeChoices] = useState<Record<string, string>>({});
  const [approveError, setApproveError] = useState('');

  // Password form state
  const [adminPass, setAdminPass] = useState('');
  const [memberPass, setMemberPass] = useState('');
  const [passMsg, setPassMsg] = useState('');
  // Nhắc giỗ qua email (bản Nâng cấp)
  const [reminderEmail, setReminderEmail] = useState(settings.reminder_email ?? '');
  const [reminderDays, setReminderDays] = useState(settings.reminder_days_before ?? 3);
  const [reminderMsg, setReminderMsg] = useState('');
  const [tenHo, setTenHo] = useState(settings.ten_ho ?? '');
  const [cauDoiTrai, setCauDoiTrai] = useState(settings.cau_doi_trai ?? '');
  const [cauDoiPhai, setCauDoiPhai] = useState(settings.cau_doi_phai ?? '');

  const byId = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);

  // FIFO sort: oldest `ts` first -> newest last
  const pendingList = useMemo(
    () => requests.filter((r) => r.status === 'PENDING').sort((a, b) => a.ts - b.ts),
    [requests]
  );

  const historyList = useMemo(
    () => requests.filter((r) => r.status !== 'PENDING').sort((a, b) => b.ts - a.ts),
    [requests]
  );

  // Sequential Lock per target_id: find the earliest PENDING req_id for each target_id
  const firstPendingIdByTarget = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of pendingList) {
      if (!map.has(r.target_id)) {
        map.set(r.target_id, r.req_id);
      }
    }
    return map;
  }, [pendingList]);

  if (!open) return null;

  const setFieldResolution = (
    reqId: string,
    field: string,
    choice: 'keep_current' | 'use_new'
  ) => {
    setResolutions((prev) => ({
      ...prev,
      [reqId]: {
        ...(prev[reqId] ?? {}),
        [field]: choice,
      },
    }));
  };

  const handleSavePasswords = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassMsg('');
    try {
      const done: string[] = [];
      if (adminPass.trim()) {
        await onUpdatePasswords(adminPass, 'admin');
        setAdminPass('');
        done.push('Admin');
      }
      if (memberPass.trim()) {
        await onUpdatePasswords(memberPass, 'member');
        setMemberPass('');
        done.push('Thành viên');
      }
      if (done.length === 0) throw new Error('Hãy nhập mật khẩu mới cho Admin và/hoặc Thành viên.');
      setPassMsg(`✅ Đã đổi mật khẩu ${done.join(' và ')} thành công!`);
    } catch (err: any) {
      setPassMsg(`❌ ${err?.message || 'Lỗi cập nhật mật khẩu'}`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-6 backdrop-blur-[1px]">
      <div className="bg-[#fdfaf3] w-full max-w-4xl max-h-[92vh] rounded-2xl shadow-2xl border border-amber-900/20 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-red-950 via-red-900 to-stone-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-6 h-6 text-amber-300" />
            <div>
              <h2 className="text-base sm:text-lg font-bold">
                Quản Trị Phê Duyệt Hàng Chờ FIFO & Bảo Mật
              </h2>
              <p className="text-xs text-amber-100/85">
                Cơ chế FIFO • Khóa thứ tự cùng đối tượng • Field-Level Delta Merge • Phát hiện xung đột
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full bg-white/15 hover:bg-white/25 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 py-2.5 bg-white border-b border-stone-200 flex flex-wrap gap-2 text-xs">
          <button
            type="button"
            onClick={() => setTab('PENDING')}
            className={`px-3.5 py-1.5 rounded-lg font-bold transition cursor-pointer ${
              tab === 'PENDING'
                ? 'bg-red-800 text-white'
                : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
            }`}
          >
            ⏳ Chờ phê duyệt ({pendingList.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('HISTORY')}
            className={`px-3.5 py-1.5 rounded-lg font-bold transition cursor-pointer ${
              tab === 'HISTORY'
                ? 'bg-red-800 text-white'
                : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
            }`}
          >
            📜 Lịch sử đã xử lý ({historyList.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setAdminPass('');
              setReminderEmail(settings.reminder_email ?? '');
              setReminderDays(settings.reminder_days_before ?? 3);
              setTab('PASSWORDS');
            }}
            className={`px-3.5 py-1.5 rounded-lg font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
              tab === 'PASSWORDS'
                ? 'bg-amber-700 text-white'
                : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" /> Đổi mật khẩu
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {tab === 'PENDING' && (
            <>
              {approveError && (
                <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
                  {approveError}
                </div>
              )}
              {pendingList.length === 0 ? (
                <div className="text-center py-14 text-stone-500 text-sm">
                  Hiện không có đề xuất nào đang chờ phê duyệt.
                </div>
              ) : (
                pendingList.map((req, index) => {
                  const target = byId.get(req.target_id);
                  const isCreateNew = req.changes._action?.new === 'CREATE_MEMBER' || !target;
                  const firstReqIdForTarget = firstPendingIdByTarget.get(req.target_id);
                  const isLockedByEarlierSameTarget =
                    firstReqIdForTarget !== undefined && firstReqIdForTarget !== req.req_id;

                  const entries = Object.entries(req.changes).filter(([k]) => k !== '_action');
                  const reqResolutions = resolutions[req.req_id] ?? {};
                  const disputeCells = disputesForMember(pendingList, req.target_id);
                  const isDisputed = disputeCells.length > 0;
                  const disputeReason = disputeReasons[req.target_id] ?? '';
                  // Giá trị thắng Admin đã chọn cho từng ô tranh chấp; duyệt
                  // đề xuất này chỉ hợp lệ nếu giá trị của nó khớp lựa chọn.
                  const disputeChoiceMismatch = disputeCells.some((cell) => {
                    const chosen = disputeChoices[`${req.target_id}|${cell.field}`];
                    if (chosen === undefined) return false;
                    return String(req.changes[cell.field]?.new ?? '').trim() !== chosen;
                  });

                  return (
                    <div
                      key={req.req_id}
                      className={`rounded-xl border-2 bg-white shadow-2xs overflow-hidden ${
                        isLockedByEarlierSameTarget ? 'border-stone-300 opacity-85' : 'border-red-200'
                      }`}
                    >
                      {/* Request Header */}
                      <div className="px-4 py-3 bg-stone-50 border-b border-stone-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="px-2 py-0.5 rounded bg-red-900 text-white font-bold">
                              FIFO #{index + 1}
                            </span>
                            <span className="font-bold text-stone-900 text-sm">
                              {isCreateNew
                                ? `[Thêm mới] ${req.changes.ho_ten?.new || 'Người mới'}`
                                : `${target?.ho_ten}`}
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-semibold">
                              {REQUEST_TYPE_LABELS[req.type] || req.type}
                            </span>
                          </div>
                          <div className="text-stone-500 flex flex-wrap items-center gap-2">
                            <span>
                              Người gửi: <strong className="text-stone-800">{req.by}</strong>
                            </span>
                            <span>•</span>
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {new Date(req.ts).toLocaleString('vi-VN')}
                            </span>
                            <span>•</span>
                            <span>Base v{req.base_version}</span>
                            {target && <span>→ Hiện tại v{target.version}</span>}
                          </div>
                        </div>
                      </div>

                      {/* Sequential Lock Banner if another earlier request targets the same member */}
                      {isLockedByEarlierSameTarget && (
                        <div className="px-4 py-2 bg-stone-200/80 text-stone-800 text-xs font-semibold flex items-center gap-2">
                          <Lock className="w-4 h-4 text-stone-700 shrink-0" />
                          <span>
                            Khóa thứ tự FIFO theo đối tượng: Vui lòng Duyệt hoặc Từ chối yêu cầu{' '}
                            <code className="bg-white px-1.5 py-0.5 rounded">{firstReqIdForTarget}</code>{' '}
                            gửi trước cho cùng thành viên trước khi xử lý
                            yêu cầu này.
                          </span>
                        </div>
                      )}

                      {/* Sender Note */}
                      <div className="px-4 py-2.5 bg-amber-50/50 border-b border-stone-100 text-xs text-stone-800">
                        <strong>Ghi chú người gửi:</strong> {req.note}
                      </div>

                      {isDisputed && (
                        <div className="px-4 py-3 bg-rose-50 border-b border-rose-200 text-xs space-y-2">
                          <div className="font-bold text-rose-900">
                            ⚖️ Tranh chấp thông tin — chọn một giá trị + ghi lý do mới duyệt được
                            (lý do ghi vào nhật ký sửa)
                          </div>
                          {disputeCells.map((cell) => (
                            <div key={cell.field} className="space-y-1">
                              <div className="font-semibold text-stone-800">
                                Ô {FIELD_LABELS[cell.field as CsvColumnKey] || cell.field}:
                              </div>
                              {cell.values.map((v) => {
                                const choiceKey = `${req.target_id}|${cell.field}`;
                                const chosen = disputeChoices[choiceKey] === v.value;
                                return (
                                  <label
                                    key={`${v.reqId}-${v.value}`}
                                    className="flex items-start gap-2 rounded-lg bg-white border border-rose-200 px-2.5 py-1.5 cursor-pointer"
                                  >
                                    <input
                                      type="radio"
                                      name={choiceKey}
                                      checked={chosen}
                                      onChange={() =>
                                        setDisputeChoices((prev) => ({
                                          ...prev,
                                          [choiceKey]: v.value,
                                        }))
                                      }
                                      className="mt-0.5 accent-rose-800 cursor-pointer"
                                    />
                                    <span>
                                      <strong>{v.value || '(Trống)'}</strong>{' '}
                                      <span className="text-stone-500">
                                        — đề xuất của {v.by} ({v.reqId})
                                      </span>
                                    </span>
                                  </label>
                                );
                              })}
                            </div>
                          ))}
                          <label className="block">
                            <span className="font-bold text-rose-900">
                              Lý do phân xử (bắt buộc) *
                            </span>
                            <textarea
                              rows={2}
                              value={disputeReason}
                              onChange={(e) =>
                                setDisputeReasons((prev) => ({
                                  ...prev,
                                  [req.target_id]: e.target.value,
                                }))
                              }
                              placeholder="VD: Đã đối chiếu bia mộ / hỏi cụ trưởng chi ngày… chọn giá trị này vì…"
                              className="mt-1 w-full px-3 py-1.5 border border-rose-300 rounded-lg bg-white"
                            />
                          </label>
                          {disputeChoiceMismatch && (
                            <p className="font-semibold text-rose-800">
                              Giá trị đã chọn không thuộc đề xuất này — hãy duyệt đề xuất mang giá
                              trị đã chọn, hoặc từ chối đề xuất này.
                            </p>
                          )}
                        </div>
                      )}

                      {/* Delta Fields & Conflict Detection Table */}
                      <div className="p-4 space-y-2">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
                          Chi tiết các trường thay đổi (Field-Level Delta):
                        </div>
                        <div className="space-y-2">
                          {entries.map(([field, delta]) => {
                            const label =
                              FIELD_LABELS[field as CsvColumnKey] || field;
                            const displayVal = (v: string) =>
                              ['id_me', 'id_bo', 'id_chong'].includes(field) && v
                                ? `${byId.get(v)?.ho_ten ?? 'Người thân'}`
                                : v;
                            const currentVal = displayVal(target ? String((target as any)[field] ?? '') : '');
                            const oldVal = displayVal(String(delta.old ?? ''));
                            const newVal = displayVal(String(delta.new ?? ''));

                            const isConflict = !isCreateNew && target && currentVal !== oldVal;
                            const chosen = reqResolutions[field] ?? 'use_new';

                            return (
                              <div
                                key={field}
                                className={`p-2.5 rounded-lg border text-xs ${
                                  isConflict
                                    ? 'bg-amber-100/90 border-amber-400'
                                    : 'bg-stone-50 border-stone-200'
                                }`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-bold text-stone-900">{label}</span>
                                  {isConflict && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500 text-white font-bold">
                                      <AlertTriangle className="w-3 h-3" /> ⚠️ Xung đột dữ liệu
                                    </span>
                                  )}
                                </div>

                                <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-2 gap-2">
                                  <div className="bg-white/80 p-2 rounded border border-stone-200">
                                    <div className="text-[10px] text-stone-500">
                                      Giá trị gốc lúc gửi (old):
                                    </div>
                                    <div className="font-medium text-stone-700 break-words">
                                      {oldVal || <em className="text-stone-400">(Trống)</em>}
                                    </div>
                                    {isConflict && (
                                      <div className="mt-1 pt-1 border-t border-amber-300">
                                        <div className="text-[10px] font-bold text-amber-900">
                                          Giá trị HIỆN TẠI trên hệ thống:
                                        </div>
                                        <div className="font-bold text-amber-950 break-words">
                                          {currentVal || <em className="text-stone-400">(Trống)</em>}
                                        </div>
                                      </div>
                                    )}
                                  </div>

                                  <div className="bg-emerald-50/70 p-2 rounded border border-emerald-200">
                                    <div className="text-[10px] text-emerald-800 font-semibold">
                                      Giá trị đề xuất mới (new):
                                    </div>
                                    <div className="font-bold text-emerald-950 break-words">
                                      {newVal || <em className="text-stone-400">(Xóa trống)</em>}
                                    </div>
                                  </div>
                                </div>

                                {/* Conflict Resolution Radio Choice */}
                                {isConflict && (
                                  <div className="mt-2 pt-2 border-t border-amber-300 flex flex-wrap items-center gap-2">
                                    <span className="font-bold text-amber-950 text-[11px]">
                                      Chọn cách xử lý xung đột:
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setFieldResolution(req.req_id, field, 'keep_current')
                                      }
                                      className={`px-2.5 py-1 rounded-lg font-semibold text-[11px] border cursor-pointer ${
                                        chosen === 'keep_current'
                                          ? 'bg-stone-800 text-white border-stone-900'
                                          : 'bg-white text-stone-800 border-stone-300 hover:bg-stone-100'
                                      }`}
                                    >
                                      Giữ giá trị hiện tại ("{currentVal || 'Trống'}")
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setFieldResolution(req.req_id, field, 'use_new')
                                      }
                                      className={`px-2.5 py-1 rounded-lg font-semibold text-[11px] border cursor-pointer ${
                                        chosen === 'use_new'
                                          ? 'bg-emerald-700 text-white border-emerald-800'
                                          : 'bg-white text-emerald-900 border-emerald-300 hover:bg-emerald-50'
                                      }`}
                                    >
                                      Ghi đè bằng đề xuất mới ("{newVal || 'Trống'}")
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {/* Action Buttons */}
                        <div className="pt-3 flex justify-end gap-2">
                          <button
                            type="button"
                            disabled={isLockedByEarlierSameTarget || processingId === req.req_id}
                            onClick={async () => {
                              setProcessingId(req.req_id);
                              try {
                                await onReject(req);
                              } finally {
                                setProcessingId(null);
                              }
                            }}
                            className="px-3.5 py-1.5 rounded-xl border border-rose-300 bg-rose-50 hover:bg-rose-100 disabled:opacity-40 text-rose-900 font-bold text-xs inline-flex items-center gap-1 cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" /> Từ chối
                          </button>

                          <button
                            type="button"
                            disabled={
                              isLockedByEarlierSameTarget ||
                              processingId === req.req_id ||
                              (isDisputed && (!disputeReason.trim() || disputeChoiceMismatch))
                            }
                            title={
                              isDisputed && !disputeReason.trim()
                                ? 'Tranh chấp: cần ghi lý do phân xử trước khi duyệt'
                                : undefined
                            }
                            onClick={async () => {
                              setProcessingId(req.req_id);
                              setApproveError('');
                              try {
                                await onApprove(req, reqResolutions, {
                                  disputeReason: disputeReason.trim() || undefined,
                                });
                              } catch (err: any) {
                                setApproveError(err?.message || 'Không duyệt được đề xuất.');
                              } finally {
                                setProcessingId(null);
                              }
                            }}
                            className="px-4 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-40 text-white font-bold text-xs inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                          >
                            <Check className="w-3.5 h-3.5" /> Phê duyệt & Gộp trường (Delta Merge)
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </>
          )}

          {tab === 'HISTORY' && (
            <div className="space-y-2.5">
              {historyList.length === 0 ? (
                <div className="text-center py-12 text-stone-500 text-sm">
                  Chưa có lịch sử phê duyệt / từ chối nào.
                </div>
              ) : (
                historyList.map((r) => {
                  const target = byId.get(r.target_id);
                  return (
                    <div
                      key={r.req_id}
                      className="bg-white rounded-xl border border-stone-200 p-3.5 text-xs flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                              r.status === 'APPROVED'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {r.status === 'APPROVED' ? 'ĐÃ DUYỆT' : 'TỪ CHỐI'}
                          </span>
                          <strong className="text-stone-900">
                            {target?.ho_ten || 'Người trong gia phả'}
                          </strong>
                          <span className="text-stone-500">
                            • Người gửi: {r.by} • {new Date(r.ts).toLocaleString('vi-VN')}
                          </span>
                        </div>
                        <div className="text-stone-600 mt-1">Ghi chú: {r.note}</div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {tab === 'PASSWORDS' && (
            <form
              onSubmit={handleSavePasswords}
              className="max-w-md mx-auto bg-white rounded-xl border border-stone-200 p-5 space-y-4 text-xs"
            >
              <div className="font-bold text-sm text-red-900 flex items-center gap-2">
                <KeyRound className="w-4 h-4" /> Đổi mật khẩu Admin
              </div>
              <p className="text-stone-600">
                Đổi mật khẩu Admin của chính bạn và/hoặc đặt lại mật khẩu Thành viên
                dùng chung. Để trống ô nào thì giữ nguyên mật khẩu đó. Đổi xong, các
                phiên đăng nhập cũ của vai trò đó sẽ bị đăng xuất.
              </p>
              <div>
                <label className="block font-semibold text-stone-700 mb-1">
                  Mật khẩu Admin mới (tối thiểu 6 ký tự)
                </label>
                <input
                  type="password"
                  value={adminPass}
                  onChange={(e) => setAdminPass(e.target.value)}
                  className="w-full px-3 py-2 border border-stone-300 rounded-lg font-mono text-sm"
                />
              </div>

              <div>
                <label className="block font-semibold text-stone-700 mb-1">
                  Mật khẩu Thành viên mới (tối thiểu 6 ký tự, để trống nếu không đổi)
                </label>
                <input
                  type="password"
                  value={memberPass}
                  onChange={(e) => setMemberPass(e.target.value)}
                  className="w-full px-3 py-2 border border-stone-300 rounded-lg font-mono text-sm"
                />
              </div>

              {passMsg && <div className="font-semibold text-stone-800">{passMsg}</div>}

              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-red-800 hover:bg-red-900 text-white font-bold cursor-pointer"
              >
                Đổi mật khẩu
              </button>
            </form>
          )}

          {tab === 'PASSWORDS' && onUpdateReminderSettings && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setReminderMsg('');
                try {
                  await onUpdateReminderSettings(reminderEmail, reminderDays, { ten_ho: tenHo, cau_doi_trai: cauDoiTrai, cau_doi_phai: cauDoiPhai });
                  setReminderMsg('✅ Đã lưu cài đặt!');
                } catch (err: any) {
                  setReminderMsg(`❌ ${err?.message || 'Lỗi lưu cài đặt nhắc giỗ'}`);
                }
              }}
              className="max-w-md mx-auto bg-white rounded-xl border border-stone-200 p-5 space-y-4 text-xs"
            >
              <div className="font-bold text-sm text-red-900 flex items-center gap-2">
                🔔 Nhắc giỗ qua email
              </div>
              <p className="text-stone-600">
                Hệ thống tự kiểm tra mỗi ngày và gửi email nhắc trước ngày giỗ (âm lịch).
                Để trống email nếu chỉ muốn nhắc trong app. Email tự động cần gắn biến môi
                trường RESEND_API_KEY trên máy chủ triển khai; chưa gắn thì app vẫn nhắc giỗ ở đầu trang.
              </p>
              <div>
                <label className="block font-semibold text-stone-700 mb-1">
                  Email nhận nhắc giỗ
                </label>
                <input
                  type="email"
                  value={reminderEmail}
                  onChange={(e) => setReminderEmail(e.target.value)}
                  placeholder="vd: truongho@example.com"
                  className="w-full px-3 py-2 border border-stone-300 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-stone-700 mb-1">
                  Nhắc trước ngày giỗ (số ngày)
                </label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={reminderDays}
                  onChange={(e) => setReminderDays(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-stone-300 rounded-lg text-sm"
                />
              </div>
              <div className="font-bold text-sm text-red-900 pt-2">🖨️ Chữ trên bản in</div>
              <div><label className="block font-semibold text-stone-700 mb-1">Tên họ (cuộn thư ghi HỌ …)</label>
              <input value={tenHo} onChange={(e) => setTenHo(e.target.value)} placeholder="vd: MẪU" className="w-full px-3 py-2 border border-stone-300 rounded-lg text-sm" /></div>
              <div><label className="block font-semibold text-stone-700 mb-1">Câu đối bên trái</label>
              <input value={cauDoiTrai} onChange={(e) => setCauDoiTrai(e.target.value)} className="w-full px-3 py-2 border border-stone-300 rounded-lg text-sm" /></div>
              <div><label className="block font-semibold text-stone-700 mb-1">Câu đối bên phải</label>
              <input value={cauDoiPhai} onChange={(e) => setCauDoiPhai(e.target.value)} className="w-full px-3 py-2 border border-stone-300 rounded-lg text-sm" /></div>
              {reminderMsg && <div className="font-semibold text-stone-800">{reminderMsg}</div>}
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white font-bold cursor-pointer"
              >
                Lưu cài đặt
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
