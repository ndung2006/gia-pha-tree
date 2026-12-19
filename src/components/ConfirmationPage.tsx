import { useMemo, useState } from 'react';
import { ArrowLeft, Check, Pencil, Search, ShieldCheck, X } from 'lucide-react';
import type { Member, PendingRequest } from '../types/genealogy';
import { VAI_TRO_LABELS, XAC_NHAN_LABELS } from '../types/genealogy';
import { branchMembers, confirmerLabel, untickNote } from '../utils/confirmation';
import { XAC_NHAN_NOT_ACTIVATED_MSG } from '../hooks/useGenealogyStore';

interface Props {
  rootId: string;
  members: Member[];
  pendingRequests: PendingRequest[];
  /** false = luồng xác nhận chưa dùng được. */
  available: boolean;
  loading: boolean;
  /** Lệnh 016: bấm "Xác nhận" -> tích xanh ngay (chỉ cần tên). */
  onSubmitDung: (member: Member, byName: string) => Promise<unknown>;
  onOpenProposal: (member: Member, senderName: string, relation: string) => void;
}

const LS_NAME_KEY = 'gia_pha_xac_nhan_name_v1';
const LS_RELATION_KEY = 'gia_pha_xac_nhan_relation_v1';

function loadLs(key: string): string {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

export function confirmationStatusBadgeClass(status: Member['xac_nhan']): string {
  // Lệnh 016: chỉ còn Đã xác nhận / Chưa xác nhận trên giao diện
  // (trạng thái cũ cho_duyet/tranh_chap xếp vào Chưa xác nhận).
  return status === 'da_xac_nhan'
    ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
    : 'bg-stone-100 text-stone-700 border-stone-300';
}

/**
 * Trang xác nhận theo chi /xac-nhan/<id người đứng đầu chi>: chỉ hiện con
 * cháu của người đó (gồm vợ của họ), KHÔNG hiện số điện thoại/địa chỉ.
 * Mỗi người: nút vàng "Xác nhận" (gõ tên, tích xanh ngay — lệnh 016) và
 * nút "Sửa" (form đề xuất hiện có, pending_requests type='xac_nhan').
 */
export function ConfirmationPage({
  rootId,
  members,
  pendingRequests,
  available,
  loading,
  onSubmitDung,
  onOpenProposal,
}: Props) {
  const [byName, setByName] = useState(() => loadLs(LS_NAME_KEY));
  const [relation, setRelation] = useState(() => loadLs(LS_RELATION_KEY));
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'chua' | 'da_xac_nhan'>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const root = members.find((m) => m.id === rootId) ?? null;
  const branch = useMemo(
    () => (root ? branchMembers(members, root.id) : []),
    [members, root],
  );
  const counts = useMemo(() => {
    const c = { chua: 0, da_xac_nhan: 0 };
    for (const m of branch) c[m.xac_nhan === 'da_xac_nhan' ? 'da_xac_nhan' : 'chua'] += 1;
    return c;
  }, [branch]);

  const visible = branch.filter((m) => {
    if (filter !== 'all' && (m.xac_nhan === 'da_xac_nhan' ? 'da_xac_nhan' : 'chua') !== filter) return false;
    const q = query.trim().toLocaleLowerCase('vi-VN');
    return !q || m.ho_ten.toLocaleLowerCase('vi-VN').includes(q) || m.id.toLowerCase().includes(q);
  });

  const handleDung = async (member: Member) => {
    setErrorMsg('');
    if (!byName.trim()) {
      setErrorMsg('Vui lòng gõ họ tên của bạn ở ô phía trên trước khi bấm "Xác nhận".');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    try {
      localStorage.setItem(LS_NAME_KEY, byName.trim());
      localStorage.setItem(LS_RELATION_KEY, relation.trim());
    } catch {
      // ignore
    }
    setBusyId(member.id);
    try {
      await onSubmitDung(member, byName);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không lưu được lượt xác nhận.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="min-h-dvh bg-[#fdf8ef] text-stone-900">
      <header className="sticky top-0 z-40 bg-gradient-to-r from-red-950 via-red-900 to-red-950 text-amber-50 px-4 py-4 shadow-md">
        <div className="max-w-3xl mx-auto">
          <div className="flex items-center justify-between gap-3">
          <a href="/" className="inline-flex items-center gap-1 text-xs font-semibold text-amber-200 hover:text-white">
            <ArrowLeft className="w-3.5 h-3.5" /> Về sơ đồ gia phả
          </a>
          <a href="/" aria-label="Đóng" className="w-12 h-12 shrink-0 flex items-center justify-center rounded-xl bg-white/15 hover:bg-white/25 text-white"><X className="w-7 h-7" /></a>
          </div>
          <h1 className="mt-1.5 flex items-center gap-2 font-extrabold text-lg sm:text-xl text-amber-100">
            <ShieldCheck className="w-5 h-5 text-amber-300" /> Xác nhận thông tin cả họ
          </h1>
          {root ? (
            <p className="mt-1 text-sm text-amber-100/90">
              Chi của <strong>{root.ho_ten}</strong> (Đời {root.doi}) — {branch.length} người gồm
              con cháu và vợ của họ. Đã xác nhận {counts.da_xac_nhan}/{branch.length} • Chưa
              xác nhận {counts.chua}.
            </p>
          ) : (
            <p className="mt-1 text-sm text-amber-100/90">
              {loading ? 'Đang tải dữ liệu…' : `Không tìm thấy người đứng đầu chi với mã "${rootId}".`}
            </p>
          )}
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-4 space-y-4">
        {!available && (
          <div className="rounded-xl border border-amber-400 bg-amber-50 p-4 text-sm text-amber-950">
            <strong>Luồng xác nhận chưa kích hoạt.</strong> {XAC_NHAN_NOT_ACTIVATED_MSG} Trang này
            chỉ xem được danh sách; nút "Xác nhận"/"Sửa" sẽ hoạt động sau khi Admin chạy migration.
          </div>
        )}

        <section className="rounded-xl border border-amber-300 bg-white p-4 space-y-3">
          <div className="font-bold text-red-900 text-sm">Bạn là ai? (điền một lần, máy tự nhớ)</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <label className="block">
              <span className="font-semibold text-stone-700">Họ tên của bạn *</span>
              <input
                value={byName}
                onChange={(e) => setByName(e.target.value)}
                placeholder="VD: Mẫu Văn An"
                className="mt-1 w-full px-3 py-2 rounded-lg border border-stone-300 bg-white"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-stone-700">Quan hệ (chỉ cần khi gửi Sửa)</span>
              <input
                value={relation}
                onChange={(e) => setRelation(e.target.value)}
                placeholder="VD: con trai / cháu nội / con dâu…"
                className="mt-1 w-full px-3 py-2 rounded-lg border border-stone-300 bg-white"
              />
            </label>
          </div>
          <p className="text-xs text-stone-600 leading-relaxed">
            Cách xác nhận: đọc thông tin từng người — <strong>đúng</strong> thì bấm nút vàng
            "Xác nhận" (chuyển "Đã xác nhận" màu xanh ngay, app tự ghi tên bạn và giờ bấm),{' '}
            <strong>sai/thiếu</strong> thì bấm "Sửa" để gửi đề xuất cho Admin duyệt. Admin có
            thể gỡ xác nhận; sửa thông tin sau khi đã xác nhận thì tích xanh tự mất để xác
            nhận lại. Trang này không hiện số điện thoại/địa chỉ.
          </p>
          {errorMsg && (
            <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-800">
              {errorMsg}
            </div>
          )}
        </section>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm tên trong chi…"
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-amber-300 bg-white text-sm"
            />
          </div>
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as typeof filter)}
            className="px-3 py-2 rounded-xl border border-amber-300 bg-white text-sm font-semibold"
          >
            <option value="all">Tất cả ({branch.length})</option>
            <option value="chua">Chưa xác nhận ({counts.chua})</option>
            <option value="da_xac_nhan">Đã xác nhận ({counts.da_xac_nhan})</option>
          </select>
        </div>

        <div className="space-y-2.5 pb-8">
          {visible.map((m) => {
            const isConfirmed = m.xac_nhan === 'da_xac_nhan';
            const who = confirmerLabel(m);
            const untick = untickNote(m);
            const pendingCount = pendingRequests.filter(
              (r) => r.status === 'PENDING' && r.target_id === m.id,
            ).length;
            const father = m.id_bo ? members.find((x) => x.id === m.id_bo) : undefined;
            const husband = m.id_chong ? members.find((x) => x.id === m.id_chong) : undefined;
            return (
              <article key={m.id} className="rounded-xl border border-stone-200 bg-white p-3.5 shadow-2xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="font-bold text-stone-900">
                      {m.ho_ten}
                      {m.chua_xac_minh && (
                        <span className="ml-1.5 text-amber-700" title="Chưa xác minh (dấu ? trên cây)">?</span>
                      )}
                    </h2>
                    <p className="text-xs text-stone-500">
                      Đời {m.doi} • {VAI_TRO_LABELS[m.vai_tro]} •{' '}
                      {m.trang_thai === 'da_mat' ? 'Đã mất' : 'Còn sống'}
                      {father ? ` • Con của ${father.ho_ten}` : ''}
                      {husband ? ` • Vợ của ${husband.ho_ten}` : ''}
                    </p>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full border text-[11px] font-bold shrink-0 ${confirmationStatusBadgeClass(m.xac_nhan)}`}
                  >
                    {isConfirmed ? XAC_NHAN_LABELS.da_xac_nhan : XAC_NHAN_LABELS.chua}
                  </span>
                </div>
                <dl className="mt-2 grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-1 text-xs">
                  <div><dt className="text-stone-500 inline">Năm sinh: </dt><dd className="inline font-medium">{m.nam_sinh || '—'}</dd></div>
                  <div><dt className="text-stone-500 inline">Ngày mất: </dt><dd className="inline font-medium">{m.ngay_mat || '—'}</dd></div>
                  <div><dt className="text-stone-500 inline">Ngày giỗ: </dt><dd className="inline font-medium">{m.ngay_gio_am ? `${m.ngay_gio_am} ÂL` : '—'}</dd></div>
                  {m.nghe_nghiep && (
                    <div><dt className="text-stone-500 inline">Nghề nghiệp: </dt><dd className="inline font-medium">{m.nghe_nghiep}</dd></div>
                  )}
                  {(m.hoc_vi || m.hoc_ham) && (
                    <div><dt className="text-stone-500 inline">Học vị/hàm: </dt><dd className="inline font-medium">{[m.hoc_vi, m.hoc_ham].filter(Boolean).join(' / ')}</dd></div>
                  )}
                  {m.giai_thuong && (
                    <div><dt className="text-stone-500 inline">Giải thưởng: </dt><dd className="inline font-medium">{m.giai_thuong}</dd></div>
                  )}
                </dl>
                {m.ghi_chu && <p className="mt-1.5 text-xs text-stone-600">Ghi chú: {m.ghi_chu}</p>}
                {(who || untick || pendingCount > 0) && (
                  <p className="mt-2 text-xs text-stone-600">
                    {who && `${who}${m.xac_nhan_luc ? ` lúc ${new Date(m.xac_nhan_luc).toLocaleString('vi-VN')}` : ''}`}
                    {untick && `${untick}${m.xac_nhan_luc ? ` lúc ${new Date(m.xac_nhan_luc).toLocaleString('vi-VN')}` : ''}`}
                    {pendingCount > 0 && `${who || untick ? ' • ' : ''}${pendingCount} đề xuất sửa đang chờ Admin duyệt`}
                  </p>
                )}
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={!available || busyId === m.id || isConfirmed}
                    onClick={() => void handleDung(m)}
                    className={
                      isConfirmed
                        ? 'px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold inline-flex items-center gap-1.5'
                        : 'px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-45 text-amber-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer'
                    }
                  >
                    <Check className="w-3.5 h-3.5" />
                    {isConfirmed ? 'Đã xác nhận' : busyId === m.id ? 'Đang lưu…' : 'Xác nhận'}
                  </button>
                  <button
                    type="button"
                    disabled={!available}
                    onClick={() => onOpenProposal(m, byName.trim(), relation.trim())}
                    className="px-3.5 py-2 rounded-xl bg-white border border-amber-400 hover:bg-amber-50 disabled:opacity-45 text-amber-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" /> Sửa (gửi đề xuất)
                  </button>
                </div>
              </article>
            );
          })}
          {root && visible.length === 0 && (
            <div className="text-center py-10 text-sm text-stone-500">
              Không có người nào khớp bộ lọc/tìm kiếm.
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
