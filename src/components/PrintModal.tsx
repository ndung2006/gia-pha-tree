import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, Printer, Download, Search, BookOpen, Image as ImageIcon } from 'lucide-react';
import type { AppSettings, Member } from '../types/genealogy';
import { checkStatsConsistency, computeDataStats } from '../utils/dataRules.mjs';
import { api } from '../lib/api';
import { FinalExportSection, type FinalExportReason } from './FinalExportSection';
import { isMobileOrIOS, MOBILE_EXPORT_WARNING } from '../utils/device';
import {
  countScopeMembers,
  downloadCanvasPng,
  filterMembersForScope,
  findNameMatches,
  hardPrintPlanInfo,
  posterPlanInfo,
  renderHardPrintCanvas,
  renderPosterCanvas,
  renderPrintCanvas,
  type PrintScope,
  type PrintScopeKind,
} from '../utils/printExport';

interface Props {
  open: boolean;
  onClose: () => void;
  members: Member[];
  settings?: AppSettings;
  /** Bản Nâng cấp: member_id → URL ảnh đại diện để in kèm trên ô. */
  avatarUrls?: Map<string, string>;
  /** Mục 4 xuất bản cuối: chỉ Admin; ghi lý do vào nhật ký + exports. */
  isAdmin?: boolean;
  editorName?: string;
  onEditorNameChange?: (name: string) => void;
  onLogFinalExport?: (reasons: FinalExportReason[], fileName: string) => Promise<void>;
}

interface PrintEdition {
  id: string;
  created_at: string;
  scope_kind: string;
  scope_label: string;
  people_count: number;
  file_name: string;
}

// Phần in đúng 2 lựa chọn (lệnh CL 012 + bổ sung):
// khổ 120×240 đủ đời. Lựa chọn 1 (hàng ngang) được chọn sẵn khi mở hộp in.
type PrintChoice = 'hard' | 'poster';
const PRINT_CHOICES: { id: PrintChoice; title: string; desc: string; fileName: string }[] = [
  {
    id: 'hard',
    title: 'Xuất bản in gia phả',
    desc: 'Hàng ngang mỗi đời một hàng, line đỏ/xanh không chồng — in cứng treo nhà thờ họ, khổ 120×240',
    fileName: 'ban-in-gia-pha-120x240.png',
  },
  {
    id: 'poster',
    title: 'Xuất phả đồ trực quan',
    desc: 'Xếp theo cành, cha nằm giữa trên các con — xem trực quan, khổ 120×240',
    fileName: 'pha-do-truc-quan-120x240.png',
  },
];

function formatEditionDate(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(
    2,
    '0',
  )}/${d.getFullYear()} ${String(d.getHours()).padStart(2, '0')}:${String(
    d.getMinutes(),
  ).padStart(2, '0')}`;
}

export function PrintModal({ open, onClose, members, settings, avatarUrls, isAdmin, editorName = '', onEditorNameChange, onLogFinalExport }: Props) {
  const [scopeKind] = useState<PrintScopeKind>('poster');
  const [printChoice, setPrintChoice] = useState<PrintChoice>('hard');
  const [branchRootId, setBranchRootId] = useState<string>('');
  const [oneGenDoi, setOneGenDoi] = useState<number>(6);
  const [calligraphyLeft, setCalligraphyLeft] = useState(
    () => localStorage.getItem('gia_pha_thu_phap_trai') ?? '',
  );
  const [calligraphyRight, setCalligraphyRight] = useState(
    () => localStorage.getItem('gia_pha_thu_phap_phai') ?? '',
  );
  const [previewState, setPreviewState] = useState<
    { kind: 'idle' } | { kind: 'loading' } | { kind: 'ready'; width: number; height: number; people: number } | { kind: 'error'; message: string }
  >({ kind: 'idle' });
  const [downloading, setDownloading] = useState(false);
  const onMobile = useMemo(() => isMobileOrIOS(), []);
  const [downloadMsg, setDownloadMsg] = useState('');
  const [editions, setEditions] = useState<PrintEdition[]>([]);
  const [editionsNote, setEditionsNote] = useState('');
  const [tabooQuery, setTabooQuery] = useState('');
  const [tabooSearched, setTabooSearched] = useState('');
  const previewRef = useRef<HTMLCanvasElement>(null);
  const renderToken = useRef(0);

  const scope: PrintScope = useMemo(
    () => ({
      kind: scopeKind,
      branchRootId: scopeKind === 'branch' ? branchRootId : undefined,
      doi: scopeKind === 'oneGen' ? oneGenDoi : undefined,
    }),
    [scopeKind, branchRootId, oneGenDoi],
  );

  // Các tổ có thể làm gốc chi: người có con (không phải vợ), xếp theo đời rồi thứ tự.
  const branchRoots = useMemo(() => {
    const hasKids = new Set(members.filter((m) => m.id_bo).map((m) => m.id_bo));
    return members
      .filter((m) => m.vai_tro !== 'vo_dau' && hasKids.has(m.id))
      .sort((a, b) => a.doi - b.doi || a.thu_tu - b.thu_tu);
  }, [members]);

  useEffect(() => {
    if (!open) return;
    if (scopeKind === 'branch' && !branchRootId && branchRoots.length > 0) {
      setBranchRootId(branchRoots[0].id);
    }
  }, [open, scopeKind, branchRootId, branchRoots]);

  const scopeCount = useMemo(
    () => (open ? countScopeMembers(members, scope) : 0),
    [open, members, scope],
  );
  const planInfo = useMemo(
    () => (open ? (printChoice === 'hard' ? hardPrintPlanInfo(members) : posterPlanInfo(members)) : ''),
    [open, printChoice, members],
  );
  const choiceInfo = PRINT_CHOICES.find((c) => c.id === printChoice)!;

  const loadEditions = useCallback(async () => {
    try {
      const data = await api.get<{ editions: PrintEdition[] }>('/api/print-editions');
      setEditions(data.editions ?? []);
      setEditionsNote('');
    } catch {
      setEditionsNote('Chưa đọc được lịch sử ấn bản từ máy chủ.');
    }
  }, []);

  useEffect(() => {
    if (open) loadEditions();
  }, [open, loadEditions]);

  // Vẽ ảnh xem trước (tỉ lệ nhỏ) mỗi khi phạm vi đổi.
  useEffect(() => {
    if (!open) return;
    if (scopeKind === 'branch' && !branchRootId) return;
    const token = ++renderToken.current;
    setPreviewState({ kind: 'loading' });
    let cancelled = false;
    (printChoice === 'hard' ? renderHardPrintCanvas : renderPosterCanvas)(
      filterMembersForScope(members, scope),
      { targetWidth: 1200, calligraphyLeft, calligraphyRight , ten_ho: settings?.ten_ho, cau_doi_trai: settings?.cau_doi_trai, cau_doi_phai: settings?.cau_doi_phai },
    ).then((r) => ({
      canvas: r.canvas,
      width: r.canvas.width,
      height: r.canvas.height,
      peopleCount: filterMembersForScope(members, scope).length,
    }))
      .then((res) => {
        if (cancelled || token !== renderToken.current) return;
        const canvas = previewRef.current;
        if (canvas) {
          canvas.width = res.width;
          canvas.height = res.height;
          const ctx = canvas.getContext('2d');
          if (ctx) ctx.drawImage(res.canvas, 0, 0);
        }
        setPreviewState({ kind: 'ready', width: res.width, height: res.height, people: res.peopleCount });
      })
      .catch((err: unknown) => {
        if (cancelled || token !== renderToken.current) return;
        setPreviewState({
          kind: 'error',
          message: err instanceof Error ? err.message : 'Không vẽ được ảnh xem trước.',
        });
      });
    return () => {
      cancelled = true;
    };
  }, [open, scope, scopeKind, branchRootId, members, avatarUrls, calligraphyLeft, calligraphyRight, printChoice]);

  const handleDownload = async () => {
    // Lệnh 011 bước 2: canvas 9600×4800 điện thoại không tạo được.
    if (window.innerWidth < 768) {
      setDownloadMsg(`${choiceInfo.title}: Hãy xuất bản in trên máy tính (ảnh khổ lớn 9600×4800px). Điện thoại chỉ xem trước được.`);
      return;
    }
    // Lệnh 021: máy tính bảng / iOS màn rộng vẫn cho tải nhưng phải xác nhận đã đọc cảnh báo.
    if (onMobile && !window.confirm(`${MOBILE_EXPORT_WARNING}\n\nVẫn tải ảnh trên thiết bị này?`)) {
      return;
    }
    setDownloading(true);
    setDownloadMsg('');
    try {
      // R8: số liệu sắp in phải khớp members tại lúc in; lệch thì chặn in.
      const scopeMembers = filterMembersForScope(members, scope);
      const scopeStats = computeDataStats(scopeMembers);
      const r8Issues = checkStatsConsistency(
        members,
        { total: scopeCount, alive: scopeStats.alive, dead: scopeStats.dead },
        scopeMembers,
      );
      if (r8Issues.length > 0) {
        setDownloadMsg(
          `Chặn in (R8): ${r8Issues.map((i) => i.message).join(' ')} Hãy tải lại trang để lấy dữ liệu mới nhất.`,
        );
        return;
      }
      const res = await (printChoice === 'hard' ? renderHardPrintCanvas : renderPosterCanvas)(
        scopeMembers,
        { calligraphyLeft, calligraphyRight , ten_ho: settings?.ten_ho, cau_doi_trai: settings?.cau_doi_trai, cau_doi_phai: settings?.cau_doi_phai },
      ).then((r) => ({
        canvas: r.canvas,
        fileName: choiceInfo.fileName,
        label: r.label,
        width: r.canvas.width,
        height: r.canvas.height,
        peopleCount: scopeMembers.length,
      }));
      downloadCanvasPng(res.canvas, res.fileName);
      setDownloadMsg(`Đã tải ảnh ${res.fileName} (${res.width}×${res.height}px, ${res.peopleCount} người).`);
      try {
        await api.post('/api/print-editions', {
          scope_kind: scope.kind,
          scope_label: res.label,
          people_count: res.peopleCount,
          file_name: res.fileName,
        });
        loadEditions();
      } catch (err) {
        setDownloadMsg(
          (msg) =>
            `${msg} (Chưa lưu được ấn bản vào lịch sử: ${err instanceof Error ? err.message : 'lỗi không rõ'})`,
        );
      }
    } catch (err: unknown) {
      setDownloadMsg(
        `Không tải được ảnh: ${err instanceof Error ? err.message : 'lỗi không rõ.'}`,
      );
    } finally {
      setDownloading(false);
    }
  };


  // Mục 4: xuất bản cuối = PNG đủ đời qua cổng xác nhận (lý do từng
  // người chưa xác nhận ghi vào nhật ký + exports trước khi tải ảnh).
  const handleFinalExport = async (reasons: FinalExportReason[]) => {
    if (onMobile && !window.confirm(`${MOBILE_EXPORT_WARNING}\n\nVẫn xuất bản cuối trên thiết bị này?`)) {
      throw new Error('Đã dừng xuất: hãy mở app trên máy tính để xuất bản cuối.');
    }
    const finalScope: PrintScope = { kind: 'all' };
    const scopeMembers = filterMembersForScope(members, finalScope);
    const scopeStats = computeDataStats(scopeMembers);
    const r8Issues = checkStatsConsistency(
      members,
      { total: scopeMembers.length, alive: scopeStats.alive, dead: scopeStats.dead },
      scopeMembers,
    );
    if (r8Issues.length > 0) {
      throw new Error(`Chặn in (R8): ${r8Issues.map((i) => i.message).join(' ')}`);
    }
    const res = await renderPosterCanvas(scopeMembers, {
      calligraphyLeft,
      calligraphyRight,
    }).then((r) => ({
      canvas: r.canvas,
      fileName: 'pha-do-truc-quan-120x240.png',
      label: r.label,
      width: r.canvas.width,
      height: r.canvas.height,
      peopleCount: scopeMembers.length,
    }));
    const d = new Date();
    const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const fileName = `gia-pha-mau-ban-cuoi-${ymd}.png`;
    if (onLogFinalExport) await onLogFinalExport(reasons, fileName);
    downloadCanvasPng(res.canvas, fileName);
    setDownloadMsg(
      `Đã tải bản cuối ${fileName} (${res.width}×${res.height}px, ${res.peopleCount} người).`,
    );
    try {
      await api.post('/api/print-editions', {
        scope_kind: 'all',
        scope_label: `Bản cuối — ${res.label}`,
        people_count: res.peopleCount,
        file_name: fileName,
      });
      loadEditions();
    } catch {
      // Lịch sử ấn bản lỗi không chặn bản in đã tải.
    }
  };

  const tabooResults = useMemo(
    () => (tabooSearched ? findNameMatches(members, tabooSearched) : []),
    [tabooSearched, members],
  );

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3 border-b border-stone-200 sticky top-0 bg-white rounded-t-2xl z-10">
          <h2 className="flex items-center gap-2 font-bold text-lg text-red-900">
            <Printer className="w-5 h-5" /> In ấn gia phả
          </h2>
          <button
            type="button"
            className="p-1.5 rounded-lg hover:bg-stone-100 text-stone-600 cursor-pointer"
            onClick={onClose}
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-6">
          {/* B1 — Chọn phạm vi + xem trước + tải ảnh */}
          <section>
            <h3 className="font-bold text-stone-800 mb-2 flex items-center gap-2">
              <ImageIcon className="w-4 h-4 text-red-800" /> 1. Xuất ảnh PNG khổ 120×240
            </h3>
            <p className="text-sm text-stone-600 mb-3">
              Ảnh khổ 120×240 đủ đời, nền rồng + chiếu thư, chồng đỏ, vợ đen,
              con gái xanh. Chọn một trong hai bản dưới đây để mang ra tiệm in khổ lớn.
            </p>
            {onMobile && (
              <div
                role="alert"
                className="mb-3 rounded-xl border-2 border-amber-500 bg-amber-50 px-3 py-2 text-sm text-amber-900"
              >
                <b>Lưu ý khi xuất trên điện thoại:</b> {MOBILE_EXPORT_WARNING}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2 mb-3">
              {PRINT_CHOICES.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPrintChoice(opt.id)}
                  className={`text-left rounded-xl border-2 px-3 py-2 cursor-pointer transition ${
                    printChoice === opt.id
                      ? 'border-red-700 bg-red-50'
                      : 'border-stone-200 bg-white hover:border-stone-300'
                  }`}
                >
                  <div className="font-bold text-sm text-stone-900">{opt.title}</div>
                  <div className="text-xs text-stone-600">{opt.desc}</div>
                  <div className="text-xs font-semibold text-red-800 mt-1">{scopeCount} người</div>
                </button>
              ))}
            </div>
            <div className="text-sm text-stone-700 mb-2">
              Đang chọn: <b>{choiceInfo.title}</b> — khổ 120×240 đủ đời — <b>{scopeCount} người</b>
            </div>
            <div className="text-xs text-stone-500 mb-2">{planInfo}</div>
            <div className="rounded-xl border border-stone-200 bg-[#f7ead0] overflow-auto max-h-[46vh]">
              {previewState.kind === 'loading' && (
                <div className="p-8 text-center text-sm text-stone-600">
                  Đang vẽ ảnh xem trước…
                </div>
              )}
              {previewState.kind === 'error' && (
                <div className="p-8 text-center text-sm text-red-700">{previewState.message}</div>
              )}
              <canvas
                ref={previewRef}
                className={`w-full h-auto block ${previewState.kind === 'ready' ? '' : 'hidden'}`}
              />
            </div>
            {previewState.kind === 'ready' && (
              <div className="text-xs text-stone-500 mt-1">
                Xem trước {previewState.width}×{previewState.height}px — ảnh tải về có độ phân
                giải cao hơn (tối đa ~16.384px chiều dài).
              </div>
            )}
            <button
              type="button"
              onClick={handleDownload}
              disabled={downloading || previewState.kind === 'loading'}
              className="mt-3 px-4 py-2 rounded-xl bg-red-800 hover:bg-red-900 disabled:opacity-50 text-white text-sm font-bold inline-flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              {downloading ? 'Đang vẽ ảnh…' : `Tải ảnh PNG — ${choiceInfo.fileName}`}
            </button>
            {downloadMsg && (
              <div className="text-sm text-stone-700 mt-2">{downloadMsg}</div>
            )}
          </section>



          {isAdmin && onEditorNameChange && (
            <FinalExportSection
              members={members}
              buttonLabel="Xuất bản cuối (PNG đủ đời)"
              editorName={editorName}
              onEditorNameChange={onEditorNameChange}
              onProceed={handleFinalExport}
            />
          )}

          {/* B2 — Lịch sử ấn bản */}
          <section>
            <h3 className="font-bold text-stone-800 mb-2 flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-red-800" /> 2. Lịch sử ấn bản (chu kỳ 5–10 năm)
            </h3>
            <p className="text-sm text-stone-600 mb-2">
              Mỗi lần tải ảnh sẽ lưu 1 ấn bản (ngày in + phạm vi + số người) để lần in sau
              đối chiếu xem đã thêm/bớt ai, sửa gì.
            </p>
            {editionsNote && <div className="text-sm text-amber-700 mb-2">{editionsNote}</div>}
            {editions.length === 0 ? (
              <div className="text-sm text-stone-500">Chưa có ấn bản nào.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-stone-500 border-b border-stone-200">
                      <th className="py-1.5 pr-2 font-semibold">Ngày in</th>
                      <th className="py-1.5 pr-2 font-semibold">Phạm vi</th>
                      <th className="py-1.5 pr-2 font-semibold">Số người</th>
                      <th className="py-1.5 font-semibold">Tên file</th>
                    </tr>
                  </thead>
                  <tbody>
                    {editions.map((e) => (
                      <tr key={e.id} className="border-b border-stone-100">
                        <td className="py-1.5 pr-2 whitespace-nowrap">{formatEditionDate(e.created_at)}</td>
                        <td className="py-1.5 pr-2">{e.scope_label}</td>
                        <td className="py-1.5 pr-2">{e.people_count}</td>
                        <td className="py-1.5 text-stone-500 break-all">{e.file_name}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* B3 — Tra cứu phạm húy */}
          <section>
            <h3 className="font-bold text-stone-800 mb-2 flex items-center gap-2">
              <Search className="w-4 h-4 text-red-800" /> 3. Tra cứu phạm húy (đặt tên cho con)
            </h3>
            <p className="text-sm text-stone-600 mb-2">
              Nhập tên định đặt cho con — app kiểm tra tên gọi có trùng với bề trên nào
              không (so không dấu). Trùng tên bề trên thì nên tránh theo tục lệ.
            </p>
            <div className="flex gap-2">
              <input
                value={tabooQuery}
                onChange={(e) => setTabooQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') setTabooSearched(tabooQuery);
                }}
                placeholder="Ví dụ: Mẫu Văn Chính 01…"
                className="flex-1 rounded-xl border border-stone-300 px-3 py-2 text-sm"
              />
              <button
                type="button"
                onClick={() => setTabooSearched(tabooQuery)}
                className="px-4 py-2 rounded-xl bg-red-800 hover:bg-red-900 text-white text-sm font-bold cursor-pointer"
              >
                Kiểm tra
              </button>
            </div>
            {tabooSearched && (
              <div className="mt-3">
                {tabooResults.length === 0 ? (
                  <div className="text-sm text-emerald-700 font-semibold">
                    Không trùng tên gọi với ai trong họ — tên “{tabooSearched}” dùng được.
                  </div>
                ) : (
                  <div>
                    <div className="text-sm text-red-700 font-semibold mb-1">
                      Trùng tên gọi với {tabooResults.length} người — nên tránh:
                    </div>
                    <ul className="text-sm space-y-1">
                      {tabooResults.map(({ member, givenName }) => (
                        <li key={member.id} className="flex flex-wrap gap-x-2">
                          <span className="font-bold">{member.ho_ten}</span>
                          <span className="text-stone-600">
                            (tên gọi: {givenName} • Đời {member.doi} • Thứ {member.thu_tu}
                            {member.trang_thai === 'da_mat' ? ' • Đã mất' : ' • Còn sống'})
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
