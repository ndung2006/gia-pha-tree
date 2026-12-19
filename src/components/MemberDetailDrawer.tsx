import { useState } from 'react';
import { X, Users, Calendar, MapPin, Phone, ShieldCheck, Cake, Heart, Info, AlertTriangle, Clock, GitBranch, Pencil, UserPlus, HeartHandshake } from 'lucide-react';
import type { Member, MemberChange, MemberMedia, MemberStory, PendingRequest, UserRole } from '../types/genealogy';
import { MemberMediaSections } from './MemberMediaSections';
import { VAI_TRO_LABELS, TRANG_THAI_LABELS, XAC_NHAN_LABELS } from '../types/genealogy';
import { confirmerLabel, untickNote } from '../utils/confirmation';
import { canRemindGio } from '../utils/gioReminder';
import { confirmationStatusBadgeClass } from './ConfirmationPage';
import { computeEldestSonIds, getFamilyRelations, getPersonSymbols } from '../utils/genealogyRules';
import { SymbolBadges } from './SymbolBadges';
import { MemberHistorySection } from './ChangeHistory';
import type { MemberChangesResult } from '../hooks/useGenealogyStore';

interface Props {
  member: Member | null;
  allMembers: Member[];
  pendingRequests: PendingRequest[];
  role: UserRole;
  /** Bản Nâng cấp: media/ký ức của người đang xem + trạng thái kích hoạt. */
  media?: MemberMedia[];
  stories?: MemberStory[];
  mediaAvailable?: boolean;
  storiesAvailable?: boolean;
  avatarUrl?: string;
  onUploadAvatar?: (memberId: string, file: File) => Promise<void>;
  onRemoveAvatar?: (memberId: string) => Promise<void>;
  onAddPhotos?: (memberId: string, files: File[], caption: string) => Promise<void>;
  onUpdateCaption?: (mediaId: string, caption: string) => Promise<void>;
  onDeleteMedia?: (item: MemberMedia) => Promise<void>;
  onSaveStory?: (params: {
    id?: string;
    memberId: string;
    title: string;
    content: string;
    audioBlob?: Blob | null;
    removeAudio?: boolean;
  }) => Promise<void>;
  onDeleteStory?: (story: MemberStory) => Promise<void>;
  /** Admin: gán/gỡ mẹ cho một người con (id_me). */
  onAssignChildMother?: (child: Member, motherId: string) => Promise<void>;
  /** Thành viên: tích chọn + xác nhận thông tin, áp dụng gán/gỡ mẹ ngay. */
  onConfirmChildMother?: (mother: Member, changes: { child: Member; motherId: string }[], byName: string) => Promise<void>;
  showToast?: (message: string, tone?: 'success' | 'error' | 'info') => void;
  onClose: () => void;
  onNavigateToMember: (m: Member) => void;
  onFocusSubtree: (id: string) => void;
  onOpenProposalModal: (member: Member, mode?: 'edit' | 'add_child' | 'add_spouse') => void;
  onOpenDirectAdminEdit: (member: Member) => void;
  onOpenKinshipFromMember: (member: Member) => void;
  /** Nhật ký sửa: đọc lịch sử của người này + Admin khôi phục giá trị cũ. */
  fetchMemberChanges?: (memberId: string) => Promise<MemberChangesResult>;
  onRestoreChange?: (member: Member, change: MemberChange) => Promise<void>;
  /** Lệnh 016: nút "Xác nhận" cuối hồ sơ (gõ tên -> tích xanh ngay). */
  confirmationAvailable?: boolean;
  editorName?: string;
  onConfirmMember?: (member: Member, byName: string) => Promise<unknown>;
  /** Lệnh 016: Admin gỡ xác nhận (gõ tên Admin). */
  onRevokeConfirmation?: (member: Member, adminName: string) => Promise<unknown>;
  /** Nhắc giỗ cá nhân: đã chọn nhắc người này chưa (lưu trên máy). */
  gioSelected?: boolean;
  onToggleGioSelected?: (memberId: string, selected: boolean) => void;
}

export function MemberDetailDrawer({
  member,
  allMembers,
  pendingRequests,
  role,
  media = [],
  stories = [],
  mediaAvailable = false,
  storiesAvailable = false,
  avatarUrl,
  onUploadAvatar,
  onRemoveAvatar,
  onAddPhotos,
  onUpdateCaption,
  onDeleteMedia,
  onSaveStory,
  onDeleteStory,
  onAssignChildMother,
  onConfirmChildMother,
  showToast,
  onClose,
  onNavigateToMember,
  onFocusSubtree,
  onOpenProposalModal,
  onOpenDirectAdminEdit,
  onOpenKinshipFromMember,
  fetchMemberChanges,
  onRestoreChange,
  confirmationAvailable = false,
  editorName = '',
  onConfirmMember,
  onRevokeConfirmation,
  gioSelected = false,
  onToggleGioSelected,
}: Props) {
  const [avatarZoom, setAvatarZoom] = useState(false);
  const [assigningChildId, setAssigningChildId] = useState<string | null>(null);
  const [assignMotherError, setAssignMotherError] = useState('');
  const [motherDraft, setMotherDraft] = useState<Record<string, boolean>>({});
  const [proposingMother, setProposingMother] = useState(false);
  const [proposeMotherDone, setProposeMotherDone] = useState('');
  const [branchLinkCopied, setBranchLinkCopied] = useState(false);
  const [confirmName, setConfirmName] = useState(() => {
    try {
      return localStorage.getItem('gia_pha_xac_nhan_name_v1') ?? '';
    } catch {
      return '';
    }
  });
  const [confirmBusy, setConfirmBusy] = useState(false);
  // Lệnh 016: bấm nút vàng "Xác nhận" mới hiện ô gõ tên.
  const [askName, setAskName] = useState<null | 'confirm' | 'revoke'>(null);
  const [confirmError, setConfirmError] = useState('');
  if (!member) return null;
  const nameForConfirm = confirmName.trim() || (role === 'admin' ? editorName.trim() : '');
  const runConfirmAction = async (action: 'confirm' | 'revoke') => {
    setConfirmError('');
    if (!nameForConfirm) {
      setConfirmError(action === 'confirm' ? 'Vui lòng gõ tên của bạn trước khi xác nhận.' : 'Vui lòng gõ tên Admin trước khi gỡ xác nhận.');
      return;
    }
    try {
      localStorage.setItem('gia_pha_xac_nhan_name_v1', nameForConfirm);
    } catch {
      // bỏ qua
    }
    setConfirmBusy(true);
    try {
      const ok =
        action === 'confirm'
          ? await onConfirmMember?.(member, nameForConfirm)
          : await onRevokeConfirmation?.(member, nameForConfirm);
      if (ok !== false) setAskName(null);
    } catch (err: any) {
      setConfirmError(err?.message || 'Không lưu được.');
    } finally {
      setConfirmBusy(false);
    }
  };
  const confirmedWho = confirmerLabel(member);
  const untickReason = untickNote(member);
  const confirmTime = member.xac_nhan_luc ? new Date(member.xac_nhan_luc).toLocaleString('vi-VN') : '';


  const family = getFamilyRelations(allMembers, member.id);
  const memberPendingList = pendingRequests.filter(
    (r) => r.status === 'PENDING' && r.target_id === member.id,
  );

  // Ký hiệu gia phả của người này (M / hoa / sao / ?).
  const { eldestSonIds, directGrandsonIds } = computeEldestSonIds(allMembers);
  const symbols = getPersonSymbols(member, eldestSonIds, directGrandsonIds);
  const symbolNotes: string[] = [];
  if (symbols.isDeceased) symbolNotes.push('M — Đã mất');
  if (symbols.flower === 'red') symbolNotes.push('Hoa đỏ — Con dâu');
  if (symbols.flower === 'blue') symbolNotes.push('Hoa xanh — Con gái');
  if (symbols.isDirectGrandson) symbolNotes.push('Sao đỏ viền vàng — Đích tôn (con trưởng của con trưởng)');
  else if (symbols.isEldestSon) symbolNotes.push('Sao đỏ — Con trưởng');
  if (symbols.needsVerification) symbolNotes.push('? — Chưa xác minh, cần các cụ xác nhận');

  const father = family.father;
  const mother = family.mother;
  const fatherWives = family.fatherWives;
  const isMotherLink = !!family.parentLink && family.parentLink.vai_tro === 'con_gai';
  // Con của chồng (khi xem một người vợ): Admin tích chọn con cho mẹ này.
  const husbandForWife =
    member.vai_tro === 'vo_dau' && member.id_chong
      ? (allMembers.find((m) => m.id === member.id_chong) ?? null)
      : null;
  const husbandChildren = husbandForWife
    ? allMembers
        .filter((m) => m.id_bo === husbandForWife.id)
        .sort((a, b) => (a.thu_tu ?? 999) - (b.thu_tu ?? 999))
    : [];
  const handleAssignMother = async (child: Member, motherId: string) => {
    if (!onAssignChildMother || assigningChildId) return;
    setAssigningChildId(child.id);
    setAssignMotherError('');
    try {
      await onAssignChildMother(child, motherId);
    } catch (err) {
      setAssignMotherError(
        err instanceof Error ? err.message : 'Không lưu được gán mẹ, anh thử lại giúp em.',
      );
    } finally {
      setAssigningChildId(null);
    }
  };
  const motherDraftChanges = husbandChildren.filter((child) => {
    const draft = motherDraft[child.id];
    return draft !== undefined && draft !== (child.id_me === member.id);
  });
  const handleProposeMother = async () => {
    if (!onConfirmChildMother || proposingMother) return;
    const byName = confirmName.trim();
    if (!byName) { setAssignMotherError('Vui lòng gõ họ tên người xác nhận trước khi xác nhận.'); return; }
    if (!motherDraftChanges.length) return;
    setProposingMother(true); setAssignMotherError(''); setProposeMotherDone('');
    try {
      localStorage.setItem('gia_pha_xac_nhan_name_v1', byName);
      await onConfirmChildMother(member, motherDraftChanges.map((child) => ({ child, motherId: motherDraft[child.id] ? member.id : '' })), byName);
      setMotherDraft({});
      setProposeMotherDone(`Đã xác nhận và áp dụng ngay ${motherDraftChanges.length} thay đổi gán con. Nhật ký đã ghi người xác nhận: ${byName}.`);
    } catch (err) {
      setAssignMotherError(err instanceof Error ? err.message : 'Không áp dụng được gán con, anh thử lại giúp em.');
    } finally { setProposingMother(false); }
  };
  const wives =
    member.vai_tro === 'xuat_dinh'
      ? allMembers
          .filter((m) => m.vai_tro === 'vo_dau' && m.id_chong === member.id)
          .sort((a, b) => a.thu_tu - b.thu_tu)
      : [];
  const spouse = member.vai_tro === 'xuat_dinh' ? (wives[0] ?? null) : family.spouse;

  const avatarColor =
    member.vai_tro === 'xuat_dinh'
      ? '#b91c1c'
      : member.vai_tro === 'vo_dau'
        ? '#1c1917'
        : '#0369a1';

  return (
    <div className="fixed inset-0 z-40" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40" />
      <div
        className="absolute right-0 top-0 h-full w-full max-w-md bg-white shadow-2xl overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-20 px-5 py-5 pr-16 text-white shadow-md" style={{ background: avatarColor }}>
          <button
            type="button"
            className="absolute top-3 right-3 z-10 w-11 h-11 flex items-center justify-center rounded-lg bg-white/20 hover:bg-white/40 text-white cursor-pointer"
            onClick={onClose}
            aria-label="Đóng"
          >
            <X className="w-6 h-6" />
          </button>
          <div className="flex items-center gap-3">
            {avatarUrl ? (
              <button
                type="button"
                onClick={() => setAvatarZoom(true)}
                className="shrink-0 rounded-full cursor-pointer"
                title="Bấm để xem ảnh lớn"
                aria-label="Xem ảnh đại diện lớn"
              >
                <img
                  src={avatarUrl}
                  alt={member.ho_ten}
                  className="w-20 h-20 rounded-full object-cover border-2 border-white/60"
                />
              </button>
            ) : (
              <div className="w-12 h-12 rounded-full bg-white/25 flex items-center justify-center font-bold text-lg shrink-0">
                {member.ho_ten
                  .split(' ')
                  .filter(Boolean)
                  .slice(-2)
                  .map((w) => w[0])
                  .join('')}
              </div>
            )}
            <div className="min-w-0">
              <h2 className="font-display font-bold text-xl leading-tight truncate">{member.ho_ten}</h2>
              <p className="text-base text-white/85">
                {VAI_TRO_LABELS[member.vai_tro]} • Đời {member.doi} •{' '}
                {TRANG_THAI_LABELS[member.trang_thai]}
              </p>
              <p className="text-base text-white/85">
                {member.gioi_tinh === 'Nam' ? 'Nam' : 'Nữ'} • Thứ tự:{' '}
                {member.vai_tro === 'vo_dau' ? `Vợ thứ ${member.thu_tu}` : `Con thứ ${member.thu_tu}`}
              </p>
            </div>
          </div>
        </div>

        <div className="p-5 space-y-5 text-sm">
          {memberPendingList.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3">
              <div className="flex items-center gap-1.5 font-bold text-amber-900">
                <Clock className="w-4 h-4" /> Đề xuất đang chờ phê duyệt ({memberPendingList.length})
              </div>
              <p className="mt-1 text-amber-900/80">
                Đang có {memberPendingList.length} đề xuất chờ Admin phê duyệt cho thành viên này
                (gửi bởi: {memberPendingList.map((r) => r.by).join(', ')}).
              </p>
            </div>
          )}

          {symbolNotes.length > 0 && (
            <div className="rounded-xl border border-stone-200 bg-stone-50 p-3">
              <div className="flex items-center gap-2 font-bold text-stone-900">
                Ký hiệu <SymbolBadges symbols={symbols} />
              </div>
              <ul className="mt-1 space-y-0.5 text-stone-700">
                {symbolNotes.map((n) => (
                  <li key={n}>• {n}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="rounded-xl border border-stone-200 bg-stone-50 p-3">
            <div className="flex flex-wrap items-center gap-2 font-bold text-stone-900">
              Xác nhận cả họ
              <span className={`px-2 py-0.5 rounded-full border text-sm font-bold ${confirmationStatusBadgeClass(member.xac_nhan)}`}>
                {member.xac_nhan === 'da_xac_nhan' ? XAC_NHAN_LABELS.da_xac_nhan : XAC_NHAN_LABELS.chua}
              </span>
            </div>
            <p className="mt-1 text-base text-stone-700 leading-relaxed">
              {confirmedWho && <>{confirmedWho}{confirmTime ? ` — ${confirmTime}` : ''}. </>}
              {untickReason && <>{untickReason}{confirmTime ? ` — ${confirmTime}` : ''}. </>}
              {!confirmedWho && !untickReason && 'Chưa ai xác nhận. Nút xác nhận ở cuối hồ sơ. '}
              {!confirmationAvailable &&
                ' Luồng xác nhận chưa dùng được.'}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={async () => {
                  const url = `${window.location.origin}/xac-nhan/${encodeURIComponent(member.id)}`;
                  try {
                    await navigator.clipboard.writeText(url);
                    setBranchLinkCopied(true);
                    window.setTimeout(() => setBranchLinkCopied(false), 2000);
                  } catch {
                    window.prompt('Copy link xác nhận theo chi của người này:', url);
                  }
                }}
                className="px-3 py-1.5 rounded-lg border border-amber-400 bg-amber-50 hover:bg-amber-100 text-amber-900 text-base font-bold cursor-pointer"
              >
                {branchLinkCopied ? 'Đã copy link chi!' : 'Copy link xác nhận chi này'}
              </button>
            </div>
            {canRemindGio(member) && onToggleGioSelected && (
              <label className="mt-3 flex items-start gap-2 rounded-lg bg-white border border-amber-200 px-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={gioSelected}
                  onChange={(e) => onToggleGioSelected(member.id, e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-red-800 cursor-pointer"
                />
                <span className="text-base">
                  <strong className="text-stone-900">Nhắc giỗ người này cho riêng tôi</strong>
                  <span className="block text-stone-600">
                    Giỗ {member.ngay_gio_am} ÂL — lựa chọn lưu trên máy này; nối Google Calendar /
                    tải file .ics trong mục Lịch giỗ.
                  </span>
                </span>
              </label>
            )}
          </div>

          {(mediaAvailable || storiesAvailable || role === 'admin') &&
            onUploadAvatar &&
            onRemoveAvatar &&
            onAddPhotos &&
            onUpdateCaption &&
            onDeleteMedia &&
            onSaveStory &&
            onDeleteStory &&
            showToast && (
              <MemberMediaSections
                member={member}
                role={role}
                media={media}
                stories={stories}
                mediaAvailable={mediaAvailable}
                storiesAvailable={storiesAvailable}
                onUploadAvatar={onUploadAvatar}
                onRemoveAvatar={onRemoveAvatar}
                onAddPhotos={onAddPhotos}
                onUpdateCaption={onUpdateCaption}
                onDeleteMedia={onDeleteMedia}
                onSaveStory={onSaveStory}
                onDeleteStory={onDeleteStory}
                showToast={showToast}
              />
            )}

          <section>
            <h3 className="flex items-center gap-1.5 font-bold text-stone-900 mb-2">
              <Info className="w-4 h-4" /> Thông tin chi tiết
            </h3>
            <div className="space-y-1.5">
              <InfoItem label="Năm sinh" value={member.nam_sinh || '—'} />
              <InfoItem label="Ngày mất" value={member.ngay_mat || '—'} />
              <InfoItem
                label="Ngày giỗ"
                value={member.ngay_gio_am ? `${member.ngay_gio_am} (Âm lịch)` : '—'}
              />
              <InfoItem label="Trạng thái" value={TRANG_THAI_LABELS[member.trang_thai]} />
              <InfoItem label="Vai trò" value={VAI_TRO_LABELS[member.vai_tro]} />
              <InfoItem label="Nghề nghiệp" value={member.nghe_nghiep || '—'} />
              <InfoItem label="Nơi công tác" value={member.noi_cong_tac || '—'} />
              <InfoItem label="Học vị" value={member.hoc_vi || '—'} />
              <InfoItem label="Học hàm" value={member.hoc_ham || '—'} />
              <InfoItem label="Giải thưởng" value={member.giai_thuong || '—'} />
              <InfoItem label="Địa chỉ" value={member.dia_chi || '—'} />
              <InfoItem label="Số điện thoại" value={member.so_dien_thoai || '—'} />
              <InfoItem label="Thông tin nhà chồng" value={member.thong_tin_chong || '—'} />
              <InfoItem label="Ghi chú" value={member.ghi_chu || '—'} />
            </div>
          </section>

          <section>
            <h3 className="flex items-center gap-1.5 font-bold text-stone-900 mb-2">
              <Users className="w-4 h-4" /> Gia đình
            </h3>
            {father && (
              <div className="flex items-center gap-2 py-1">
                <span className="text-stone-500 w-14 shrink-0">Bố:</span>
                <button
                  type="button"
                  className="text-red-800 hover:underline font-semibold cursor-pointer text-left"
                  onClick={() => onNavigateToMember(father)}
                >
                  {father.ho_ten}
                </button>
              </div>
            )}
            {mother && (
              <div className="flex items-center gap-2 py-1">
                <span className="text-stone-500 w-14 shrink-0">Mẹ:</span>
                <button
                  type="button"
                  className="text-red-800 hover:underline font-semibold cursor-pointer text-left"
                  onClick={() => onNavigateToMember(mother)}
                >
                  {mother.ho_ten}
                </button>
                {isMotherLink && <span className="text-base text-stone-500">(nối theo mẹ)</span>}
              </div>
            )}
            {!mother && fatherWives.length > 0 && member.vai_tro !== 'vo_dau' && (
              role === 'admin' && onAssignChildMother ? (
                <div className="flex flex-wrap items-center gap-2 py-1">
                  <span className="text-stone-500 w-14 shrink-0">Mẹ:</span>
                  <span className="text-amber-800 font-semibold">Chưa gán mẹ</span>
                  <select
                    aria-label="Chọn mẹ"
                    value=""
                    disabled={assigningChildId === member.id}
                    onChange={(e) => {
                      if (e.target.value) void handleAssignMother(member, e.target.value);
                    }}
                    className="px-2 py-1 rounded-lg border border-amber-300 bg-amber-50 text-base font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <option value="">— Chọn mẹ trong các vợ của bố —</option>
                    {fatherWives.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.ho_ten}
                        {w.nam_sinh ? ` (sinh ${w.nam_sinh})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="flex items-center gap-2 py-1">
                  <span className="text-stone-500 w-14 shrink-0">Mẹ:</span>
                  <span className="text-stone-600">Chưa rõ</span>
                </div>
              )
            )}
            {member.vai_tro === 'xuat_dinh' &&
              wives.map((w) => (
                <div key={w.id} className="flex items-center gap-2 py-1">
                  <span className="text-stone-500 w-14 shrink-0">Vợ:</span>
                  <button
                    type="button"
                    className="text-red-800 hover:underline font-semibold cursor-pointer text-left"
                    onClick={() => onNavigateToMember(w)}
                  >
                    {w.ho_ten}
                  </button>
                </div>
              ))}
            {member.vai_tro !== 'xuat_dinh' && spouse && (
              <div className="flex items-center gap-2 py-1">
                <span className="text-stone-500 w-14 shrink-0">Chồng:</span>
                <button
                  type="button"
                  className="text-red-800 hover:underline font-semibold cursor-pointer text-left"
                  onClick={() => onNavigateToMember(spouse)}
                >
                  {spouse.ho_ten}
                </button>
              </div>
            )}
            {family.children.length > 0 && member.vai_tro !== 'vo_dau' && (
              <div className="mt-2">
                <p className="text-stone-600">
                  Các con ({family.children.length} người, xếp trái → phải theo thứ tự):
                </p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {family.children.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className="px-2 py-1 rounded-lg border border-stone-300 bg-stone-50 hover:bg-amber-50 text-base font-semibold cursor-pointer"
                      onClick={() => onNavigateToMember(c)}
                    >
                      {c.ho_ten}
                      {c.thu_tu ? ` (thứ ${c.thu_tu})` : ''}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {family.siblings.length > 0 && (
              <div className="mt-2">
                <p className="text-stone-600">
                  {isMotherLink ? 'Anh chị em cùng mẹ' : 'Anh chị em cùng bố'} ({family.siblings.length}):
                </p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {family.siblings.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className="px-2 py-1 rounded-lg border border-stone-300 bg-stone-50 hover:bg-amber-50 text-base font-semibold cursor-pointer"
                      onClick={() => onNavigateToMember(s)}
                    >
                      {s.ho_ten}
                      {s.thu_tu ? ` (thứ ${s.thu_tu})` : ''}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {member.vai_tro === 'vo_dau' && husbandForWife && husbandChildren.length > 0 && (
              <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/60 p-3">
                <p className="font-bold text-stone-900">
                  Các con của mẹ này
                  {role === 'admin' ? ' (Admin tích để gán/gỡ ngay)' : role === 'member' ? ' (tích chọn rồi xác nhận thông tin, áp dụng ngay)' : ''}
                </p>
                {role === 'member' && (
                  <p className="mt-1 text-base text-amber-800">
                    Thành viên tích chọn các con của mẹ này, gõ họ tên rồi bấm xác nhận thông tin. Gán con áp dụng ngay, nhật ký ghi người xác nhận.
                  </p>
                )}
                {role === 'guest' && (
                  <p className="mt-1 text-base text-amber-800">Đăng nhập Thành viên để tích chọn và xác nhận gán con, hoặc Admin để sửa trực tiếp.</p>
                )}
                {proposeMotherDone && <p className="mt-2 rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-2 text-base text-emerald-800">{proposeMotherDone}</p>}
                {assignMotherError && (
                  <p className="mt-2 rounded-lg bg-red-50 border border-red-200 px-2.5 py-2 text-base text-red-800">
                    {assignMotherError}
                  </p>
                )}
                {onAssignChildMother ? (
                  <div className="mt-2 space-y-1.5">
                    {husbandChildren.map((child) => {
                      const currentMother = child.id_me
                        ? allMembers.find((m) => m.id === child.id_me)
                        : undefined;
                      const pendingMother = pendingRequests.find((r) => r.status === 'PENDING' && r.target_id === child.id && r.changes.id_me);
                      const checked = role === 'member' && motherDraft[child.id] !== undefined ? motherDraft[child.id] : child.id_me === member.id;
                      return (
                        <label
                          key={child.id}
                          className="flex items-start gap-2 rounded-lg bg-white/80 border border-stone-200 px-2.5 py-2 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={(role !== 'admin' && role !== 'member') || assigningChildId === child.id || proposingMother}
                            onChange={(e) => {
                              if (role === 'admin') void handleAssignMother(child, e.target.checked ? member.id : '');
                              else setMotherDraft((prev) => ({ ...prev, [child.id]: e.target.checked }));
                            }}
                            className="mt-0.5 w-6 h-6 shrink-0 accent-red-800 cursor-pointer disabled:opacity-50"
                          />
                          <span className="min-w-0">
                            <span className="font-semibold text-stone-900">
                              {child.ho_ten}
                              {child.thu_tu ? ` (thứ ${child.thu_tu})` : ''}
                              {child.nam_sinh ? ` • sinh ${child.nam_sinh}` : ''}
                            </span>
                            <span className="block text-base text-stone-500">
                              {pendingMother
                                ? `Có đề xuất cũ đang chờ của ${pendingMother.by} — tích chọn và xác nhận tại đây sẽ áp dụng ngay`
                                : role === 'member' && motherDraft[child.id] !== undefined && motherDraft[child.id] !== (child.id_me === member.id)
                                  ? (checked ? 'Sẽ gán cho mẹ này khi bấm xác nhận' : 'Sẽ gỡ mẹ này khi bấm xác nhận')
                                  : checked
                                    ? 'Đang gán cho mẹ này'
                                    : currentMother
                                      ? `Đang gán mẹ: ${currentMother.ho_ten} — tích sẽ chuyển sang mẹ này`
                                      : 'Chưa gán mẹ'}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                ) : null}
                {role === 'member' && onConfirmChildMother && (
                  <div className="mt-3 space-y-2">
                    <input value={confirmName} onChange={(e) => setConfirmName(e.target.value)} placeholder="Họ tên người xác nhận" aria-label="Họ tên người xác nhận gán con" className="w-full px-3 py-2.5 rounded-lg border-2 border-amber-400 bg-white text-base" />
                    <button type="button" disabled={!motherDraftChanges.length || proposingMother} onClick={() => void handleProposeMother()} className="w-full min-h-[48px] px-4 py-2.5 rounded-xl bg-red-800 text-white font-bold disabled:opacity-40 cursor-pointer">
                      {proposingMother ? 'Đang áp dụng…' : `Xác nhận thông tin gán con (${motherDraftChanges.length}) — áp dụng ngay`}
                    </button>
                  </div>
                )}
                {!onAssignChildMother && family.children.length > 0 ? (
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {family.children.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className="px-2 py-1 rounded-lg border border-stone-300 bg-white hover:bg-amber-50 text-base font-semibold cursor-pointer"
                        onClick={() => onNavigateToMember(c)}
                      >
                        {c.ho_ten}
                        {c.thu_tu ? ` (thứ ${c.thu_tu})` : ''}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="mt-1 text-base text-stone-500">Chưa có con nào được gán cho mẹ này.</p>
                )}
              </div>
            )}
            {family.daughters.length > 0 && member.vai_tro !== 'vo_dau' && (
              <div className="mt-2">
                <p className="text-stone-600">Con gái ({family.daughters.length}):</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {family.daughters.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      className="px-2 py-1 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-base font-semibold cursor-pointer"
                      onClick={() => onNavigateToMember(d)}
                    >
                      {d.ho_ten}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>


          {fetchMemberChanges && (
            <MemberHistorySection
              member={member}
              role={role}
              fetchMemberChanges={fetchMemberChanges}
              onRestoreChange={onRestoreChange}
            />
          )}

          {onConfirmMember && (
            <div
              id="xac-nhan-cuoi-ho-so"
              className={`rounded-xl border-2 p-3 ${member.xac_nhan === 'da_xac_nhan' ? 'border-emerald-400 bg-emerald-50' : 'border-amber-300 bg-amber-50'}`}
            >
              {member.xac_nhan === 'da_xac_nhan' ? (
                <div className="flex flex-wrap items-center gap-3">
                  <span className="px-5 py-2.5 rounded-xl bg-emerald-600 text-white text-base font-extrabold inline-flex items-center gap-2 shadow-sm">
                    <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-white text-emerald-700 text-sm font-extrabold">✓</span>
                    Đã xác nhận
                  </span>
                  <div className="min-w-0 text-base text-emerald-900">
                    {confirmedWho}
                    {confirmTime && <span className="block text-stone-600">Lúc {confirmTime}</span>}
                  </div>
                </div>
              ) : (
                <>
                  <p className="text-base text-stone-700">
                    Thông tin trên đúng thì bấm "Xác nhận", gõ tên bạn — app tự ghi tên và giờ. Sai thì bấm "Đề xuất sửa".
                  </p>
                  {untickReason && (
                    <p className="mt-1 text-base text-amber-900 font-semibold">
                      {untickReason}{confirmTime ? ` — ${confirmTime}` : ''}
                    </p>
                  )}
                  {askName !== 'confirm' && (
                    <button
                      type="button"
                      disabled={!confirmationAvailable}
                      onClick={() => {
                        setConfirmError('');
                        setAskName('confirm');
                      }}
                      className="mt-2 px-6 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-45 text-amber-950 text-base font-extrabold inline-flex items-center gap-2 shadow-sm cursor-pointer"
                    >
                      <ShieldCheck className="w-5 h-5" /> Xác nhận
                    </button>
                  )}
                </>
              )}
              {member.xac_nhan === 'da_xac_nhan' && role === 'admin' && onRevokeConfirmation && askName !== 'revoke' && (
                <button
                  type="button"
                  disabled={!confirmationAvailable}
                  onClick={() => {
                    setConfirmError('');
                    setAskName('revoke');
                  }}
                  className="mt-2 px-3 py-1.5 rounded-lg bg-white border border-rose-300 hover:bg-rose-50 disabled:opacity-45 text-rose-800 text-sm font-bold cursor-pointer"
                >
                  Gỡ xác nhận (Admin)
                </button>
              )}
              {askName && (askName === 'revoke') === (member.xac_nhan === 'da_xac_nhan') && (
                <form
                  className="mt-2 flex flex-wrap items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runConfirmAction(askName).then(() => undefined);
                  }}
                >
                  <input
                    autoFocus
                    value={confirmName}
                    onChange={(e) => setConfirmName(e.target.value)}
                    placeholder={askName === 'revoke' ? (editorName || 'Tên Admin') : 'Gõ tên bạn, VD: Mẫu Văn An'}
                    aria-label={askName === 'revoke' ? 'Tên Admin' : 'Tên người xác nhận'}
                    className="flex-1 min-w-[180px] px-3 py-2 rounded-lg border-2 border-amber-400 bg-white text-base"
                  />
                  <button
                    type="submit"
                    disabled={!confirmationAvailable || confirmBusy}
                    className={
                      askName === 'revoke'
                        ? 'px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 disabled:opacity-45 text-white text-base font-bold cursor-pointer'
                        : 'px-5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-45 text-amber-950 text-base font-extrabold cursor-pointer'
                    }
                  >
                    {confirmBusy ? 'Đang lưu…' : askName === 'revoke' ? 'Gỡ xác nhận' : 'Xác nhận'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAskName(null);
                      setConfirmError('');
                    }}
                    className="px-3 py-2 rounded-xl bg-white border border-stone-300 text-stone-700 text-base font-semibold cursor-pointer"
                  >
                    Hủy
                  </button>
                </form>
              )}
              {confirmError && <p className="mt-1.5 text-base font-semibold text-rose-700">{confirmError}</p>}
              {!confirmationAvailable && (
                <p className="mt-1.5 text-base text-amber-900">Luồng xác nhận chưa dùng được.</p>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2 pb-2">
            <button
              type="button"
              className="px-3 py-2 rounded-xl bg-red-800 hover:bg-red-900 text-white text-base font-bold flex items-center gap-1 cursor-pointer"
              onClick={() => onOpenProposalModal(member, 'edit')}
            >
              <Pencil className="w-3.5 h-3.5" /> Đề xuất sửa
            </button>
            {member.vai_tro !== 'vo_dau' && (
              <button
                type="button"
                className="px-3 py-2 rounded-xl bg-white border border-stone-300 hover:bg-stone-50 text-base font-bold flex items-center gap-1 cursor-pointer"
                onClick={() => onOpenProposalModal(member, 'add_child')}
              >
                <UserPlus className="w-3.5 h-3.5" /> Thêm con
              </button>
            )}
            {member.vai_tro === 'xuat_dinh' && (
              <button
                type="button"
                className="px-3 py-2 rounded-xl bg-white border border-stone-300 hover:bg-stone-50 text-base font-bold flex items-center gap-1 cursor-pointer"
                onClick={() => onOpenProposalModal(member, 'add_spouse')}
              >
                <HeartHandshake className="w-3.5 h-3.5" /> Thêm vợ
              </button>
            )}
            <button
              type="button"
              className="px-3 py-2 rounded-xl bg-white border border-stone-300 hover:bg-stone-50 text-base font-bold flex items-center gap-1 cursor-pointer"
              onClick={() => onOpenKinshipFromMember(member)}
            >
              <Users className="w-3.5 h-3.5" /> Xem quan hệ
            </button>
            <button
              type="button"
              className="px-3 py-2 rounded-xl bg-white border border-stone-300 hover:bg-stone-50 text-base font-bold flex items-center gap-1 cursor-pointer"
              onClick={() => {
                onFocusSubtree(member.id);
                onClose();
              }}
            >
              <GitBranch className="w-3.5 h-3.5" /> Xem riêng nhánh
            </button>
            {role === 'admin' && (
              <button
                type="button"
                className="px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-base font-bold flex items-center gap-1 cursor-pointer"
                onClick={() => onOpenDirectAdminEdit(member)}
              >
                <Pencil className="w-3.5 h-3.5" /> Sửa trực tiếp (Admin)
              </button>
            )}
          </div>

          <p className="flex items-start gap-1.5 text-base text-stone-500 pb-4">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" /> Mọi thay đổi đều tạo đề xuất
            và cần Admin phê duyệt trước khi áp dụng.
          </p>
        </div>
      </div>

      {avatarZoom && avatarUrl && (
        <div
          className="fixed inset-0 z-[70] bg-black/90 flex flex-col items-center justify-center p-4"
          onClick={() => setAvatarZoom(false)}
        >
          <button
            type="button"
            aria-label="Đóng"
            className="w-11 h-11 flex items-center justify-center rounded-lg hover:bg-stone-100 cursor-pointer shrink-0"
            onClick={() => setAvatarZoom(false)}
          >
            <X className="w-6 h-6" />
          </button>
          <img
            src={avatarUrl}
            alt={member.ho_ten}
            className="max-w-full max-h-[82vh] rounded-xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
          <p className="mt-3 text-white font-bold text-base">{member.ho_ten}</p>
          <p className="text-white/70 text-base">
            Đời {member.doi} • {VAI_TRO_LABELS[member.vai_tro]}
          </p>
        </div>
      )}
    </div>
  );
}

function InfoItem({ icon, label, value }: { icon?: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex gap-2">
      {icon && <span className="text-stone-400 shrink-0 mt-0.5">{icon}</span>}
      <span className="text-stone-500 shrink-0">{label}:</span>
      <span className="font-medium text-stone-900 break-words min-w-0">{value}</span>
    </div>
  );
}
