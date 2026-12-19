import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Bell,
  Calendar,
  ChevronDown,
  ChevronUp,
  Database,
  Filter,
  FolderTree,
  History,
  KeyRound,
  Printer,
  Search,
  Send,
  ShieldCheck,
  Smartphone,
  Users,
  Wifi,
  WifiOff,
  Wrench,
  X,
} from 'lucide-react';
import { AdminBranchEditorTab } from './components/AdminBranchEditorTab';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AdminDirectEditModal } from './components/AdminDirectEditModal';
import { ApprovalQueueModal } from './components/ApprovalQueueModal';
import {
  AdminBackupModal,
  LoginModal,
  PwaInstallModal,
} from './components/AuthAndBackupModal';
import { KinshipModal } from './components/KinshipModal';
import { LunarCalendarModal } from './components/LunarCalendarModal';
import { MemberDetailDrawer } from './components/MemberDetailDrawer';
import { ChangeHistoryModal, formatChangeTime } from './components/ChangeHistory';
import { OrgChartCanvas } from './components/OrgChartCanvas';
import { PrintModal } from './components/PrintModal';
import { ProposalModal } from './components/ProposalModal';
import { StatisticsModal } from './components/StatisticsModal';
import { ConfirmationPage } from './components/ConfirmationPage';
import { ConfirmationListModal } from './components/ConfirmationListModal';
import type { FinalExportReason } from './components/FinalExportSection';
import { SymbolLegend } from './components/SymbolBadges';
import { TreeControlActions, TreeDisplayControls } from './components/TreeDisplayControls';
import { useGenealogyStore } from './hooks/useGenealogyStore';
import { CsvColumnKey, Member, MemberChange } from './types/genealogy';
import { detectDataWarnings, hasOcrWarningText } from './utils/genealogyRules';
import { motherConfirmNote } from './utils/motherProposal';
import { daysLeftLabel, upcomingAnniversaries } from './utils/lunar';

export function App() {
  const store = useGenealogyStore();

  // Main workspace tab: ORG_CHART vs ADMIN_BRANCH_EDITOR (Admin only!)
  const [activeTab, setActiveTab] = useState<'ORG_CHART' | 'ADMIN_EDITOR'>('ORG_CHART');

  // Header starts collapsed so the tree gets the screen (esp. on phones);
  // tap the down arrow to expand when needed. Choice persists (key v2).
  const [headerCollapsed, setHeaderCollapsed] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('gia_pha_header_collapsed_v2');
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const toggleHeaderCollapsed = () => {
    setHeaderCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('gia_pha_header_collapsed_v2', next ? '1' : '0');
      } catch {
        /* ignore storage errors */
      }
      return next;
    });
  };

  // If user logs out of admin while inside ADMIN_EDITOR, return to ORG_CHART
  useEffect(() => {
    if (store.role !== 'admin' && activeTab === 'ADMIN_EDITOR') {
      setActiveTab('ORG_CHART');
    }
  }, [activeTab, store.role]);

  // Search & Filter states
  const [searchQuery, setSearchQuery] = useState('');
  const [searchDropdownOpen, setSearchDropdownOpen] = useState(false);

  const [filterDoi, setFilterDoi] = useState<number | 'all'>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | 'con_song' | 'da_mat'>('all');
  const [filterAcademic, setFilterAcademic] = useState<'all' | 'hoc_vi' | 'liet_sy'>('all');
  const [filterNeedsCheck, setFilterNeedsCheck] = useState<boolean>(false);
  const [showFilterBar, setShowFilterBar] = useState<boolean>(false);
  const [showFilteredResultsDrawer, setShowFilteredResultsDrawer] = useState<boolean>(false);

  // Selected / Focused states on Org Chart
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [highlightedMemberId, setHighlightedMemberId] = useState<string | null>(null);
  const [focusedRootId, setFocusedRootId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ memberId: string; nonce: number } | null>(
    null
  );

  // Modals state
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [lunarModalOpen, setLunarModalOpen] = useState(false);
  const [statsModalOpen, setStatsModalOpen] = useState(false);
  const [printModalOpen, setPrintModalOpen] = useState(false);
  const [kinshipModalOpen, setKinshipModalOpen] = useState(false);
  const [kinshipInitialMember, setKinshipInitialMember] = useState<Member | null>(null);
  const [approvalModalOpen, setApprovalModalOpen] = useState(false);
  // Lệnh 016: danh sách "Xác nhận: X / tổng" cho mọi người đã đăng nhập.
  const [confirmationListOpen, setConfirmationListOpen] = useState(false);
  // Mục 4: link theo chi /xac-nhan/<id> (SPA, cấu hình triển khai đã rewrite mọi
  // đường dẫn về index.html) — vẫn qua cổng mật khẩu Thành viên ở dưới.
  const confirmationRootId = useMemo(() => {
    const match = window.location.pathname.match(/^\/xac-nhan\/([^/]+)\/?$/);
    return match ? decodeURIComponent(match[1]) : null;
  }, []);
  const [changeHistoryModalOpen, setChangeHistoryModalOpen] = useState(false);
  const [proposalState, setProposalState] = useState<{
    open: boolean;
    member: Member | null;
    mode: 'edit' | 'add_child' | 'add_spouse';
    /** Gửi từ trang xác nhận theo chi: type='xac_nhan', ẩn SĐT/địa chỉ. */
    fromConfirmation?: boolean;
    senderName?: string;
    senderRelation?: string;
  }>({
    open: false,
    member: null,
    mode: 'edit',
  });
  const [directEditState, setDirectEditState] = useState<{
    open: boolean;
    member: Member | null;
    isNew: boolean;
  }>({
    open: false,
    member: null,
    isNew: false,
  });

  // PWA beforeinstallprompt capture
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<any>(null);
  const [pwaModalOpen, setPwaModalOpen] = useState(false);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  // Close search dropdown on outside click
  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('[data-search-wrap]')) {
        setSearchDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const selectedMember = useMemo(
    () => (selectedMemberId ? store.members.find((m) => m.id === selectedMemberId) ?? null : null),
    [selectedMemberId, store.members]
  );

  // Real-time warnings
  const warnings = useMemo(() => detectDataWarnings(store.members), [store.members]);
  const warningMemberIds = useMemo(() => new Set(warnings.map((w) => w.memberId)), [warnings]);

  const pendingTargetIds = useMemo(
    () => new Set(store.pendingOnly.map((r) => r.target_id)),
    [store.pendingOnly]
  );

  // Live search matches
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLocaleLowerCase('vi-VN');
    if (!q) return [];
    return store.members
      .filter(
        (m) =>
          m.ho_ten.toLocaleLowerCase('vi-VN').includes(q) ||
          m.id.toLocaleLowerCase('vi-VN').includes(q) ||
          m.nam_sinh.toLocaleLowerCase('vi-VN').includes(q) ||
          m.ngay_gio_am.toLocaleLowerCase('vi-VN').includes(q) ||
          m.nghe_nghiep.toLocaleLowerCase('vi-VN').includes(q) ||
          m.dia_chi.toLocaleLowerCase('vi-VN').includes(q) ||
          m.ghi_chu.toLocaleLowerCase('vi-VN').includes(q)
      )
      .slice(0, 25);
  }, [searchQuery, store.members]);

  // Multi-criteria Filter calculation
  const isAnyFilterActive =
    filterDoi !== 'all' ||
    filterStatus !== 'all' ||
    filterAcademic !== 'all' ||
    filterNeedsCheck;

  const filteredMembers = useMemo(() => {
    if (!isAnyFilterActive) return [];
    return store.members.filter((m) => {
      if (filterDoi !== 'all' && m.doi !== filterDoi) return false;
      if (filterStatus !== 'all' && m.trang_thai !== filterStatus) return false;
      if (filterAcademic === 'hoc_vi' && !m.hoc_vi.trim() && !m.hoc_ham.trim()) return false;
      if (filterAcademic === 'liet_sy') {
        const txt = `${m.giai_thuong} ${m.ghi_chu}`.toLocaleUpperCase('vi-VN');
        if (!txt.includes('LIỆT SỸ') && !txt.includes('LIỆT SĨ')) return false;
      }
      if (filterNeedsCheck && !warningMemberIds.has(m.id) && !hasOcrWarningText(m.ghi_chu)) {
        return false;
      }
      return true;
    });
  }, [
    filterAcademic,
    filterDoi,
    filterNeedsCheck,
    filterStatus,
    isAnyFilterActive,
    store.members,
    warningMemberIds,
  ]);

  const matchingFilterIds = useMemo(
    () => (isAnyFilterActive ? new Set(filteredMembers.map((m) => m.id)) : null),
    [filteredMembers, isAnyFilterActive]
  );

  const jumpAndFocusMember = (member: Member, openDrawer = true) => {
    setActiveTab('ORG_CHART');
    // If focusedRootId is set and target isn't inside it, clear focusedRootId so we can jump anywhere
    if (focusedRootId) {
      setFocusedRootId(null);
    }
    setHighlightedMemberId(member.id);
    setFocusRequest({ memberId: member.id, nonce: Date.now() });
    if (openDrawer) {
      setSelectedMemberId(member.id);
    }
    setTimeout(() => {
      setHighlightedMemberId((cur) => (cur === member.id ? null : cur));
    }, 3500);
  };

  const resetFilters = () => {
    setFilterDoi('all');
    setFilterStatus('all');
    setFilterAcademic('all');
    setFilterNeedsCheck(false);
    setShowFilteredResultsDrawer(false);
  };

  // Bản Nâng cấp: nhắc giỗ trong app — giỗ (âm lịch) trong 30 ngày tới.
  const upcomingGio = useMemo(() => {
    if (store.role === 'guest') return [];
    // Nhắc giỗ cá nhân: đã chọn danh sách thì banner chỉ hiện giỗ đã chọn;
    // chưa chọn ai thì hiện tất cả như cũ.
    const pool =
      store.gioSelectedIds.length > 0
        ? store.members.filter((m) => store.gioSelectedIds.includes(m.id))
        : store.members;
    return upcomingAnniversaries(pool, 30);
  }, [store.gioSelectedIds, store.members, store.role]);
  const [gioBannerDismissed, setGioBannerDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('gia_pha_gio_banner_dismissed') === new Date().toDateString();
    } catch {
      return false;
    }
  });
  const dismissGioBanner = () => {
    setGioBannerDismissed(true);
    try {
      localStorage.setItem('gia_pha_gio_banner_dismissed', new Date().toDateString());
    } catch {
      /* ignore */
    }
  };
  // Điện thoại: danh sách giỗ xổ xuống + panel "Hướng dẫn hiển thị" xổ xuống.
  const [gioListOpen, setGioListOpen] = useState(false);
  const [displayGuideOpen, setDisplayGuideOpen] = useState(false);
  // 3 thao tác mở/thu cây do OrgChartCanvas đăng ký (một nguồn trạng thái).
  const [treeActions, setTreeActions] = useState<TreeControlActions | null>(null);
  const registerTreeControls = React.useCallback((actions: TreeControlActions | null) => {
    setTreeActions(actions);
  }, []);


  // Ô tìm kiếm dùng chung: màn rộng nằm trong header, điện thoại nằm ngoài
  // header bên phải nút "Hướng dẫn hiển thị" — một trạng thái duy nhất.
  const renderSearchBox = (variant: 'header' | 'mobile', wrapClassName: string) => (
    <div data-search-wrap className={wrapClassName}>
      <Search
        className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none ${
          variant === 'header' ? 'text-amber-200/70' : 'text-amber-900/50'
        }`}
      />
      <input
        type="text"
        value={searchQuery}
        onFocus={() => {
          setSearchDropdownOpen(true);
          setDisplayGuideOpen(false);
        }}
        onChange={(e) => {
          setSearchQuery(e.target.value);
          setSearchDropdownOpen(true);
        }}
        placeholder="Tìm họ tên, năm sinh, ngày giỗ..."
        className={
          variant === 'header'
            ? 'w-full pl-9 pr-8 py-1.5 rounded-xl bg-red-950/70 border border-amber-300/35 text-xs sm:text-sm text-white placeholder:text-amber-200/55 focus:outline-none focus:ring-2 focus:ring-amber-400'
            : 'w-full pl-9 pr-8 py-1.5 rounded-xl bg-white border border-amber-300 text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-400'
        }
      />
      {searchQuery && (
        <button
          type="button"
          onClick={() => setSearchQuery('')}
          className={`absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer ${
            variant === 'header'
              ? 'text-amber-200/70 hover:text-white'
              : 'text-stone-400 hover:text-stone-700'
          }`}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
      {searchDropdownOpen && searchQuery.trim() && (
        <div
          className={`absolute mt-1.5 bg-white text-stone-900 rounded-xl shadow-2xl border border-stone-200 max-h-72 overflow-y-auto z-50 divide-y divide-stone-100 ${
            variant === 'header'
              ? 'left-0 right-0'
              : 'right-0 w-[min(22rem,calc(100vw-1.5rem))]'
          }`}
        >
          {searchResults.length === 0 ? (
            <div className="p-3 text-xs text-stone-500 text-center">
              Không tìm thấy thành viên khớp với "{searchQuery}"
            </div>
          ) : (
            searchResults.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setSearchDropdownOpen(false);
                  jumpAndFocusMember(m, true);
                }}
                className="w-full px-3.5 py-2 text-left hover:bg-amber-50 flex items-center justify-between gap-2 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="font-bold text-xs text-stone-900 truncate">{m.ho_ten}</div>
                  <div className="text-[11px] text-stone-500 truncate">
                    Đời {m.doi}
                    {m.nam_sinh ? `• Sinh: ${m.nam_sinh}` : ''}
                    {m.ngay_gio_am ? `• Giỗ: ${m.ngay_gio_am} ÂL` : ''}
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                    m.vai_tro === 'xuat_dinh'
                      ? 'bg-red-100 text-red-800'
                      : m.vai_tro === 'vo_dau'
                        ? 'bg-stone-200 text-stone-800'
                        : 'bg-sky-100 text-sky-800'
                  }`}
                >
                  {m.vai_tro === 'xuat_dinh'
                    ? 'Suất đinh'
                    : m.vai_tro === 'vo_dau'
                      ? 'Vợ/Dâu'
                      : 'Con gái'}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );

  const generationsList = useMemo(() => {
    const set = new Set(store.members.map((m) => m.doi));
    return Array.from(set).sort((a, b) => a - b);
  }, [store.members]);

  // Summary counts shown in the header
  const summaryCounts = useMemo(() => {
    let alive = 0;
    let deceased = 0;
    let martyrs = 0;
    for (const m of store.members) {
      if (m.trang_thai === 'da_mat') deceased += 1;
      else alive += 1;
      if ((m.ghi_chu || '').includes('LIỆT SỸ')) martyrs += 1;
    }
    return { alive, deceased, martyrs };
  }, [store.members]);

  // Mục 4 xuất bản cuối (PNG/CSV): ghi lý do vào nhật ký + bảng exports.
  const logFinalExport = async (reasons: FinalExportReason[], fileName: string) => {
    await store.logFinalExportReasons(reasons, store.editorName);
    await store.recordExport({
      fileName,
      peopleCount: store.members.length,
      changesCount: 0,
      exportedBy: store.editorName.trim(),
      note:
        reasons.length === 0
          ? 'Xuất bản cuối: toàn họ đã xác nhận đủ.'
          : `Xuất bản cuối, người chưa xác nhận kèm lý do: ${reasons
              .map((r) => `${r.hoTen}: ${r.reason}`)
              .join(' | ')}`,
    });
  };

  // Password gate: guests must enter the member/admin password before seeing
  // any genealogy data (tree, stats, search, calendars). Passwords are checked
  // client-side by the store (serverless auth is a later step).
  if (store.role === 'guest') {
    return (
      <div className="h-dvh w-screen flex flex-col items-center justify-center overflow-hidden bg-[#f7ead0] text-stone-900 px-4">
        <div className="relative w-full max-w-xl">
          <img
            src="/images/ui-title-banner.png"
            alt="Gia phả dòng tộc"
            className="w-full h-auto rounded-xl shadow-lg border-2 border-amber-700/40"
          />
        </div>
        <div className="mt-6 max-w-md w-full bg-white/85 backdrop-blur border border-amber-900/25 rounded-2xl shadow-xl p-6 text-center">
          <h1 className="font-display font-bold text-xl text-red-900">
            Gia phả dòng tộc
          </h1>
          <p className="mt-2 text-sm text-stone-600 leading-relaxed">
            Phả đồ chỉ dành cho người trong họ. Vui lòng nhập mật khẩu Thành viên
            hoặc Quản trị để xem thông tin gia phả và chỉnh sửa.
          </p>
          <button
            type="button"
            onClick={() => setLoginModalOpen(true)}
            className="mt-4 w-full py-2.5 rounded-xl bg-red-800 hover:bg-red-900 text-white font-bold text-sm shadow cursor-pointer transition"
          >
            Nhập mật khẩu để xem gia phả
          </button>
          <p className="mt-3 text-[11px] text-stone-500">
            Mật khẩu do trưởng họ giữ. Đăng xuất sẽ khóa lại phả đồ.
          </p>
        </div>
        <LoginModal
          open={loginModalOpen}
          currentRole={store.role}
          onLogin={store.loginWithPassword}
          onLogout={store.logout}
          onClose={() => setLoginModalOpen(false)}
        />
      </div>
    );
  }

  // Trang xác nhận theo chi (đã qua cổng mật khẩu ở trên).
  if (confirmationRootId) {
    return (
      <div className="min-h-dvh bg-[#fdf8ef]">
        <ConfirmationPage
          rootId={confirmationRootId}
          members={store.members}
          pendingRequests={store.pendingOnly}
          available={store.confirmationAvailable}
          loading={store.loading}
          onSubmitDung={(member, byName) => store.confirmMember(member, byName)}
          onOpenProposal={(member, senderName, relation) =>
            setProposalState({
              open: true,
              member,
              mode: 'edit',
              fromConfirmation: true,
              senderName,
              senderRelation: relation,
            })
          }
        />
        <ProposalModal
          open={proposalState.open}
          targetMember={proposalState.member}
          initialMode="edit"
          allMembers={store.members}
          pendingRequests={store.pendingOnly}
          role={store.role}
          onLoginPassword={store.loginWithPassword}
          generateNextMemberId={store.generateNextMemberId}
          onSubmitProposal={store.submitPendingRequest}
          onClose={() => setProposalState({ open: false, member: null, mode: 'edit' })}
          requestTypeOverride="xac_nhan"
          hidePrivateFields
          editOnly
          initialSenderName={proposalState.senderName}
          initialNote={
            proposalState.senderRelation
              ? `Xác nhận cả họ — quan hệ của người gửi với người được xác nhận: ${proposalState.senderRelation}. `
              : undefined
          }
        />
        {store.toast && (
          <div
            className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-[60] px-4 py-2.5 rounded-xl shadow-xl border text-xs sm:text-sm font-bold max-w-[92vw] ${
              store.toast.tone === 'error'
                ? 'bg-rose-900 text-white border-rose-400'
                : store.toast.tone === 'info'
                  ? 'bg-stone-900 text-amber-100 border-amber-400/50'
                  : 'bg-emerald-900 text-white border-emerald-400'
            }`}
          >
            <span>{store.toast.message}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="h-dvh w-screen flex flex-col overflow-hidden bg-[#fdf8ef] text-stone-900">
      {/* Top Heritage Header */}
      <header
        className={`sticky top-0 bg-gradient-to-r from-red-950 via-red-900 to-red-950 text-amber-50 border-b-2 border-amber-500/60 px-3 sm:px-5 shadow-md shrink-0 z-30 ${
          headerCollapsed ? 'py-1.5' : 'py-2 sm:py-2.5'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Brand Title & Realtime Indicator */}
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-amber-400/15 border border-amber-300/60 flex items-center justify-center font-serif font-extrabold text-amber-300 text-base sm:text-lg shrink-0 shadow-inner">
              {(store.settings.ten_ho?.trim() || 'MẪU').charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-extrabold text-sm sm:text-lg tracking-tight text-amber-100 truncate">
                  GIA PHẢ DÒNG TỘC
                </h1>
                {/* Realtime Connection Pill */}
                <span
                  className={`hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    store.realtimeStatus === 'connected'
                      ? 'bg-emerald-950/70 text-emerald-300 border-emerald-500/40'
                      : store.realtimeStatus === 'local'
                        ? 'bg-amber-950/70 text-amber-200 border-amber-400/40'
                        : 'bg-stone-800 text-stone-300 border-stone-600'
                  }`}
                  title={
                    store.realtimeStatus === 'connected'
                      ? 'Đã kết nối đồng bộ tức thì với máy chủ gia phả'
                      : 'Chưa đăng nhập — đang xem dữ liệu mẫu; đăng nhập để xem dữ liệu thật'
                  }
                >
                  {store.realtimeStatus === 'connected' ? (
                    <>
                      <Wifi className="w-3 h-3 text-emerald-400" /> Real-time
                    </>
                  ) : (
                    <>
                      <WifiOff className="w-3 h-3 text-amber-300" /> Local ({store.members.length})
                    </>
                  )}
                </span>
              </div>
              {!headerCollapsed && (
                <p className="text-[11px] text-amber-200/80 truncate">
                  Tổng {store.members.length} người • {generationsList.length} đời • Còn sống{' '}
                  {summaryCounts.alive} • Đã mất {summaryCounts.deceased} • Liệt sỹ{' '}
                  {summaryCounts.martyrs}
                </p>
              )}
              {!headerCollapsed && <SymbolLegend />}
            </div>
            {/* Thu gọn / Mở rộng phần đầu (để xem cây rộng hơn trên điện thoại) */}
            <button
              type="button"
              onClick={toggleHeaderCollapsed}
              className="shrink-0 p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-amber-100 border border-white/15 transition cursor-pointer"
              title={
                headerCollapsed
                  ? 'Mở rộng phần đầu'
                  : 'Thu gọn phần đầu để xem cây rộng hơn'
              }
            >
              {headerCollapsed ? (
                <ChevronDown className="w-4 h-4" />
              ) : (
                <ChevronUp className="w-4 h-4" />
              )}
            </button>
          </div>

          {/* Màn rộng (tablet ngang/PC): chú giải màu + Đời 1–4/Mở hết/Thu gọn
              nằm trên vùng đỏ trống của header, cạnh tiêu đề — không nổi che cây. */}
          {activeTab === 'ORG_CHART' && (
            <div className="hidden lg:flex items-center order-2 px-3 py-1.5 rounded-xl bg-black/25 border border-amber-300/25">
              <TreeDisplayControls actions={treeActions} variant="header" />
            </div>
          )}

          {/* Tab switcher gọn khi phần đầu đã thu gọn (chỉ Admin) */}
          {headerCollapsed && store.role === 'admin' && (
            <div className="flex items-center gap-1.5 text-xs order-2">
              <button
                type="button"
                onClick={() => setActiveTab('ORG_CHART')}
                className={`px-2.5 py-1 rounded-lg font-bold inline-flex items-center gap-1 transition cursor-pointer ${
                  activeTab === 'ORG_CHART'
                    ? 'bg-amber-400 text-amber-950'
                    : 'bg-white/10 text-amber-100 hover:bg-white/20'
                }`}
              >
                <FolderTree className="w-3.5 h-3.5" />
                Sơ đồ
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('ADMIN_EDITOR')}
                className={`px-2.5 py-1 rounded-lg font-bold inline-flex items-center gap-1 transition cursor-pointer ${
                  activeTab === 'ADMIN_EDITOR'
                    ? 'bg-amber-400 text-amber-950'
                    : 'bg-white/10 text-amber-100 hover:bg-white/20'
                }`}
              >
                <Wrench className="w-3.5 h-3.5" />
                Sửa &amp; Nối
              </button>
            </div>
          )}

          {/* Lệnh 016: "Xác nhận X / tổng" vẫn hiện khi phần đầu thu gọn */}
          {headerCollapsed && (
            <button
              type="button"
              onClick={() => setConfirmationListOpen(true)}
              className="order-2 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
              title="Danh sách đã xác nhận / chưa xác nhận"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Xác nhận: {store.members.filter((m) => m.xac_nhan === 'da_xac_nhan').length} / {store.members.length}
            </button>
          )}

          {/* Search: màn rộng trong header; điện thoại chuyển ra ngoài
              header, cạnh nút "Hướng dẫn hiển thị" (không trùng hai ô). */}
          {renderSearchBox(
            'header',
            `relative flex-1 max-w-md min-w-[180px] order-3 w-full lg:w-auto ${
              headerCollapsed ? 'hidden' : 'hidden lg:block'
            }`,
          )}

          {/* Action Buttons & 3-Tier Role Controls */}
          <div
            className={`flex flex-wrap items-center gap-1.5 order-2 lg:order-4 ${
              headerCollapsed ? 'hidden' : ''
            }`}
          >
            {/* Filter Toggle */}
            <button
              type="button"
              onClick={() => setShowFilterBar((v) => !v)}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1 border transition cursor-pointer ${
                isAnyFilterActive || showFilterBar
                  ? 'bg-amber-400 text-amber-950 border-amber-300 font-bold'
                  : 'bg-white/10 hover:bg-white/20 text-amber-50 border-white/15'
              }`}
              title="Bộ lọc theo Đời, Sống/Mất, Học vị, Cần kiểm tra"
            >
              <Filter className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Lọc</span>
              {isAnyFilterActive && (
                <span className="px-1.5 rounded-full bg-red-900 text-white text-[10px]">
                  {filteredMembers.length}
                </span>
              )}
            </button>

            {/* Lunar Death Anniversary Calendar */}
            <button
              type="button"
              onClick={() => setLunarModalOpen(true)}
              className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-amber-50 border border-white/15 text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer"
              title="Lịch giỗ Âm lịch 12 tháng"
            >
              <Calendar className="w-3.5 h-3.5 text-amber-300" />
              <span className="hidden sm:inline">Lịch giỗ</span>
            </button>

            {/* Clan Statistics */}
            <button
              type="button"
              onClick={() => setStatsModalOpen(true)}
              className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-amber-50 border border-white/15 text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer"
              title="Thống kê dòng họ"
            >
              <BarChart3 className="w-3.5 h-3.5 text-amber-300" />
              <span className="hidden sm:inline">Thống kê</span>
            </button>

            {/* Print family tree as image (nhóm B) */}
            <button
              type="button"
              onClick={() => setPrintModalOpen(true)}
              className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-amber-50 border border-white/15 text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer"
              title="In ấn gia phả — xuất ảnh PNG, lịch sử ấn bản, tra cứu phạm húy"
            >
              <Printer className="w-3.5 h-3.5 text-amber-300" />
              <span className="hidden sm:inline">In ấn</span>
            </button>

            {/* Automatic Kinship Calculator */}
            <button
              type="button"
              onClick={() => {
                setKinshipInitialMember(selectedMember);
                setKinshipModalOpen(true);
              }}
              className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-amber-50 border border-white/15 text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer"
              title="Tra cứu danh xưng tự động giữa 2 thành viên"
            >
              <Users className="w-3.5 h-3.5 text-amber-300" />
              <span className="hidden xl:inline">Xưng hô</span>
            </button>

            {/* Lệnh 016: Xác nhận X / tổng — mọi người đã đăng nhập */}
            <button
              type="button"
              onClick={() => setConfirmationListOpen(true)}
              className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
              title="Danh sách đã xác nhận / chưa xác nhận"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>
                Xác nhận: {store.members.filter((m) => m.xac_nhan === 'da_xac_nhan').length} / {store.members.length}
              </span>
            </button>

            {/* Member Quick Proposal Button (visible when role === 'member') */}
            {store.role === 'member' && (
              <button
                type="button"
                onClick={() => {
                  const target = selectedMember || store.members[0];
                  if (target) {
                    setProposalState({ open: true, member: target, mode: 'edit' });
                  }
                }}
                className="px-2.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-amber-950 text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Đề xuất</span>
              </button>
            )}

            {/* ADMIN EXCLUSIVE CONTROLS (Strictly hidden from Guest & Member!) */}
            {store.role === 'admin' && (
              <>
                {/* FIFO Approval Queue & Password Config */}
                <button
                  type="button"
                  onClick={() => setApprovalModalOpen(true)}
                  className="relative px-2.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-amber-950 text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
                  title="Phê duyệt hàng chờ FIFO & Đổi mật khẩu"
                >
                  <Bell className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Duyệt</span>
                  <span className="px-1.5 py-0.2 rounded-full bg-red-900 text-white text-[10px]">
                    {store.pendingOnly.length}
                  </span>
                </button>

                {/* Nhật ký sửa tổng (kể cả Admin) */}
                <button
                  type="button"
                  onClick={() => setChangeHistoryModalOpen(true)}
                  className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-amber-50 border border-white/15 text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
                  title="Lịch sử thay đổi — nhật ký sửa kể cả Admin"
                >
                  <History className="w-3.5 h-3.5 text-amber-300" />
                  <span className="hidden md:inline">Lịch sử thay đổi</span>
                </button>

                {/* Exclusive CSV / JSON Export & Import */}
                <button
                  type="button"
                  onClick={() => setBackupModalOpen(true)}
                  className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
                  title="Độc quyền Admin: Xuất/Nhập CSV (23 cột UTF-8 BOM) & JSON"
                >
                  <Database className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">CSV / JSON</span>
                </button>
              </>
            )}

            {/* PWA Install Guide / Native Install Button */}
            <button
              type="button"
              onClick={() => setPwaModalOpen(true)}
              className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-amber-200 border border-white/15 transition cursor-pointer"
              title="Cài đặt App ra màn hình chính Điện thoại / Máy tính (PWA)"
            >
              <Smartphone className="w-4 h-4" />
            </button>

            {/* Role Badge / Login Switcher */}
            <button
              type="button"
              onClick={() => setLoginModalOpen(true)}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1 border transition cursor-pointer ${
                store.role === 'admin'
                  ? 'bg-emerald-400 text-emerald-950 border-emerald-200'
                  : store.role === 'member'
                    ? 'bg-sky-300 text-sky-950 border-sky-200'
                    : 'bg-black/30 hover:bg-black/45 text-amber-100 border-amber-300/30'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>
                {store.role === 'admin'
                  ? 'Admin'
                  : store.role === 'member'
                    ? 'Thành viên'
                    : 'Khách'}
              </span>
              <ChevronDown className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Admin Exclusive Workspace Tab Bar (Only rendered when logged in as Admin!) */}
        {store.role === 'admin' && !headerCollapsed && (
          <div className="mt-1.5 pt-1.5 border-t border-white/15 flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setActiveTab('ORG_CHART')}
              className={`px-3 py-1 rounded-lg font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
                activeTab === 'ORG_CHART'
                  ? 'bg-amber-400 text-amber-950 shadow-2xs'
                  : 'bg-white/10 text-amber-100 hover:bg-white/20'
              }`}
            >
              <FolderTree className="w-3.5 h-3.5" /> Sơ đồ Gia phả chính
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('ADMIN_EDITOR')}
              className={`px-3 py-1 rounded-lg font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
                activeTab === 'ADMIN_EDITOR'
                  ? 'bg-amber-400 text-amber-950 shadow-2xs'
                  : 'bg-white/10 text-amber-100 hover:bg-white/20'
              }`}
            >
              <Wrench className="w-3.5 h-3.5" /> 🛠️ Sửa thông tin & Nối nhánh
              {warnings.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-red-800 text-amber-200 text-[10px]">
                  {warnings.length}
                </span>
              )}
            </button>
          </div>
        )}
      </header>

      {/* Collapsible Filter Bar (for Guest, Member, Admin on Org Chart) */}
      {showFilterBar && activeTab === 'ORG_CHART' && (
        <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0 z-20">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-red-900">Bộ lọc phả đồ:</span>

            <select
              value={filterDoi}
              onChange={(e) =>
                setFilterDoi(e.target.value === 'all' ? 'all' : Number(e.target.value))
              }
              className="px-2.5 py-1 rounded-lg border border-amber-300 bg-white font-semibold"
            >
              <option value="all">Tất cả Đời (1–{generationsList[generationsList.length - 1] || 9})</option>
              {generationsList.map((d) => (
                <option key={d} value={d}>
                  Đời thứ {d}
                </option>
              ))}
            </select>

            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value as any)}
              className="px-2.5 py-1 rounded-lg border border-amber-300 bg-white font-semibold"
            >
              <option value="all">Sống & Đã mất</option>
              <option value="con_song">Còn sống</option>
              <option value="da_mat">Đã mất</option>
            </select>

            <select
              value={filterAcademic}
              onChange={(e) => setFilterAcademic(e.target.value as any)}
              className="px-2.5 py-1 rounded-lg border border-amber-300 bg-white font-semibold"
            >
              <option value="all">Tất cả Học vị / Danh hiệu</option>
              <option value="hoc_vi">Có Học vị / Học hàm</option>
              <option value="liet_sy">Liệt sỹ</option>
            </select>

            <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-amber-300 bg-white font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={filterNeedsCheck}
                onChange={(e) => setFilterNeedsCheck(e.target.checked)}
              />
              <span>⚠ Cần kiểm tra (OCR / Đứt nhánh)</span>
            </label>
          </div>

          <div className="flex items-center gap-2">
            {isAnyFilterActive && (
              <>
                <button
                  type="button"
                  onClick={() => setShowFilteredResultsDrawer((v) => !v)}
                  className="px-2.5 py-1 rounded-lg bg-red-800 text-white font-bold cursor-pointer"
                >
                  Xem {filteredMembers.length} kết quả
                </button>
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-2.5 py-1 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 text-stone-700 font-semibold cursor-pointer"
                >
                  Xóa lọc
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Filtered Results Quick Jump Bar */}
      {isAnyFilterActive && showFilteredResultsDrawer && activeTab === 'ORG_CHART' && (
        <div className="px-4 py-2 bg-white border-b border-stone-200 max-h-40 overflow-y-auto shrink-0 z-20">
          <div className="flex items-center justify-between text-xs mb-1.5">
            <strong className="text-stone-800">
              Kết quả lọc ({filteredMembers.length} thành viên) — Bấm vào tên để tự trượt tới thẻ:
            </strong>
            <button
              type="button"
              onClick={() => setShowFilteredResultsDrawer(false)}
              className="text-stone-500 hover:text-stone-900 font-semibold cursor-pointer"
            >
              Đóng ✕
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {filteredMembers.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => jumpAndFocusMember(m, true)}
                className={`px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer ${
                  m.vai_tro === 'xuat_dinh'
                    ? 'bg-red-50 border-red-200 text-red-900 hover:bg-red-100'
                    : m.vai_tro === 'vo_dau'
                      ? 'bg-stone-100 border-stone-300 text-stone-900 hover:bg-stone-200'
                      : 'bg-sky-50 border-sky-200 text-sky-900 hover:bg-sky-100'
                }`}
              >
                [Đ{m.doi}] {m.ho_ten}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Điện thoại (<lg): chú giải màu + Đời 1–4/Mở hết/Thu gọn gom vào
          nút xổ xuống "Hướng dẫn hiển thị" phía trên cây — cây rộng tối đa. */}
      <div className="lg:hidden relative px-3 py-1.5 bg-amber-50 border-b border-amber-200 shrink-0 z-20">
        <div className="flex items-center gap-2">
          {activeTab === 'ORG_CHART' && (
            <button
              type="button"
              onClick={() => setDisplayGuideOpen((v) => !v)}
              aria-expanded={displayGuideOpen}
              className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-amber-300 text-xs font-bold text-red-900 cursor-pointer"
            >
              Hướng dẫn hiển thị
              {displayGuideOpen ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          )}
          {renderSearchBox('mobile', 'relative flex-1 min-w-0')}
        </div>
        {activeTab === 'ORG_CHART' && displayGuideOpen && (
          <div className="absolute left-3 right-3 top-full mt-1 bg-white border border-amber-300 rounded-xl shadow-xl px-3 py-2.5 z-30">
            <TreeDisplayControls
              actions={treeActions}
              variant="panel"
              onAction={() => setDisplayGuideOpen(false)}
            />
          </div>
        )}
      </div>

      {/* Nhắc giỗ sắp tới (30 ngày) — hiện sau đăng nhập, bấm tên để tới thẻ.
          Điện thoại: hàng gọn xổ xuống thành danh sách; màn rộng: chip ngang. */}
      {upcomingGio.length > 0 && !gioBannerDismissed && (
        <div className="px-3 sm:px-4 py-2 bg-amber-100 border-b border-amber-300 shrink-0 z-20">
          {/* Điện thoại */}
          <div className="sm:hidden">
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => setGioListOpen((v) => !v)}
                aria-expanded={gioListOpen}
                className="flex-1 min-w-0 inline-flex items-center gap-1.5 font-bold text-amber-950 cursor-pointer text-left"
              >
                <Bell className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  Giỗ sắp tới ({upcomingGio.length}) • {upcomingGio[0].member.ho_ten} •{' '}
                  {daysLeftLabel(upcomingGio[0].daysLeft)}
                </span>
                {gioListOpen ? (
                  <ChevronUp className="w-4 h-4 shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 shrink-0" />
                )}
              </button>
              <button
                type="button"
                aria-label="Ẩn nhắc giỗ hôm nay"
                onClick={dismissGioBanner}
                className="shrink-0 p-1 rounded-lg hover:bg-amber-200 text-amber-900 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {gioListOpen && (
              <div className="mt-2 space-y-1.5 max-h-64 overflow-y-auto">
                {upcomingGio.map((item) => (
                  <button
                    key={item.member.id}
                    type="button"
                    onClick={() => {
                      setGioListOpen(false);
                      jumpAndFocusMember(item.member, true);
                    }}
                    className="w-full px-2.5 py-2 rounded-lg bg-white border border-amber-300 hover:bg-amber-50 text-left cursor-pointer"
                  >
                    <span className="block text-xs font-bold text-amber-950">
                      {item.member.ho_ten}
                    </span>
                    <span className="block text-[11px] text-amber-900">
                      Giỗ {item.lunarText} ÂL ({item.solarDate.getDate()}/
                      {item.solarDate.getMonth() + 1}/{item.solarDate.getFullYear()} DL) •{' '}
                      {daysLeftLabel(item.daysLeft)}
                    </span>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setGioListOpen(false)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-amber-200/70 hover:bg-amber-200 text-xs font-bold text-amber-950 cursor-pointer"
                >
                  Thu lại
                </button>
              </div>
            )}
          </div>
          {/* Màn rộng: chip xuống hàng, hiện trọn vẹn, không cuộn ngang/cắt chữ */}
          <div className="hidden sm:flex items-start gap-2 text-xs min-w-0">
            <span className="font-bold text-amber-950 flex items-center gap-1 shrink-0 pt-1">
              <Bell className="w-3.5 h-3.5" /> Giỗ sắp tới{store.gioSelectedIds.length > 0 ? ' (đã chọn)' : ''}:
            </span>
            <div className="flex flex-1 min-w-0 flex-wrap gap-1.5 py-0.5">
              {upcomingGio.map((item) => (
                <button
                  key={item.member.id}
                  type="button"
                  onClick={() => jumpAndFocusMember(item.member, true)}
                  className="shrink-0 px-2 py-0.5 lg:text-[11px] rounded-lg bg-white border border-amber-300 hover:bg-amber-50 font-semibold text-amber-950 whitespace-nowrap cursor-pointer"
                  title={`Giỗ ${item.lunarText} Âm lịch (${item.solarDate.getDate()}/${item.solarDate.getMonth() + 1}/${item.solarDate.getFullYear()} Dương lịch)`}
                >
                  {item.member.ho_ten} • Giỗ {item.lunarText} ÂL (
                  {item.solarDate.getDate()}/{item.solarDate.getMonth() + 1} DL) •{' '}
                  {daysLeftLabel(item.daysLeft)}
                </button>
              ))}
            </div>
            <button
              type="button"
              aria-label="Ẩn nhắc giỗ hôm nay"
              onClick={dismissGioBanner}
              className="shrink-0 p-1 rounded-lg hover:bg-amber-200 text-amber-900 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      {/* Main workspace: error boundary so a crash in one tab never blanks the whole app */}
      <ErrorBoundary resetKeys={[activeTab]} onReset={() => setActiveTab('ORG_CHART')}>
      {activeTab === 'ORG_CHART' ? (
        <OrgChartCanvas
          members={store.members}
          selectedMemberId={selectedMemberId}
          highlightedMemberId={highlightedMemberId}
          focusedRootId={focusedRootId}
          onSetFocusedRootId={setFocusedRootId}
          onSelectMember={(m) => setSelectedMemberId(m.id)}
          matchingFilterIds={matchingFilterIds}
          pendingTargetIds={pendingTargetIds}
          warningMemberIds={warningMemberIds}
          focusRequest={focusRequest}
          avatarUrls={store.avatarUrls}
          hideLegendBar
          onRegisterTreeControls={registerTreeControls}
        />
      ) : (
        <AdminBranchEditorTab
          members={store.members}
          unlocked={store.editTabUnlocked}
          onVerifyPassword={store.verifyAdminForEditTab}
          undoStack={store.undoStack}
          editorName={store.editorName}
          onEditorNameChange={store.setEditorName}
          onCommitCompared={(plan, label, ctx, consumeUndo) =>
            store.commitComparedChanges({
              plan,
              label,
              source: ctx.source,
              confirmedBy: ctx.confirmedBy,
              changedBy: ctx.changedBy,
              consumeUndo,
            })
          }
          fetchChangesForMembers={store.fetchChangesForMembers}
          fetchFreshMembers={store.fetchFreshMembers}
          prepareProposed={store.prepareProposedWithSpouseSync}
          onOpenDirectEditModal={(member, isNew = false) =>
            setDirectEditState({ open: true, member, isNew })
          }
          generateNextMemberId={store.generateNextMemberId}
          avatarUrls={store.avatarUrls}
        />
      )}
      </ErrorBoundary>

      {/* Side Drawer / Bottom Sheet for Member Details */}
      <MemberDetailDrawer
        key={selectedMember?.id ?? 'none'}
        member={selectedMember}
        allMembers={store.members}
        pendingRequests={store.pendingOnly}
        role={store.role}
        media={selectedMember ? store.media.filter((x) => x.member_id === selectedMember.id) : []}
        stories={selectedMember ? store.stories.filter((x) => x.member_id === selectedMember.id) : []}
        mediaAvailable={store.mediaAvailable}
        storiesAvailable={store.storiesAvailable}
        avatarUrl={selectedMember ? store.avatarUrls.get(selectedMember.id) : undefined}
        onUploadAvatar={store.uploadAvatar}
        onRemoveAvatar={store.removeAvatar}
        onAddPhotos={store.addPhotos}
        onUpdateCaption={store.updateMediaCaption}
        onDeleteMedia={store.deleteMedia}
        onSaveStory={store.saveStory}
        onDeleteStory={store.deleteStory}
        onAssignChildMother={(child, motherId) => {
          const motherName = motherId
            ? (store.members.find((m) => m.id === motherId)?.ho_ten ?? motherId)
            : '';
          return store.adminUpdateMembers(
            [{ ...child, id_me: motherId }],
            motherId
              ? `Gán mẹ cho ${child.ho_ten}: ${motherName}`
              : `Gỡ gán mẹ của ${child.ho_ten}`,
          );
        }}
        confirmationAvailable={store.confirmationAvailable}
        editorName={store.editorName}
        onConfirmMember={(member, byName) => store.confirmMember(member, byName)}
        onRevokeConfirmation={
          store.role === 'admin'
            ? (member, adminName) => store.adminRevokeConfirmation(member, adminName)
            : undefined
        }
        onConfirmChildMother={async (mother, changes, byName) => {
          // Lệnh 021 lần 3: Thành viên ghi qua RPC set_child_mother (chỉ đổi
          // id_me); đường lưu của Admin (save_members) không nhận Thành viên.
          await store.memberSetChildMother(mother, changes, byName, motherConfirmNote(mother, changes, byName));
        }}
        gioSelected={
          selectedMember ? store.gioSelectedIds.includes(selectedMember.id) : false
        }
        onToggleGioSelected={store.toggleGioSelected}
        fetchMemberChanges={store.fetchMemberChanges}
        onRestoreChange={async (member, change: MemberChange) => {
          // Khôi phục old_value qua đường sửa trực tiếp (ghi dòng nhật ký
          // mới, không xóa dòng cũ). Chưa điền "Bạn là ai" thì nhắc điền
          // trong form sửa Admin trước.
          if (!store.editorName.trim()) {
            store.showToast(
              'Chưa khôi phục được: cần điền "Bạn là ai" trong form Sửa trực tiếp (Admin) trước để ghi nhật ký.',
              'error',
            );
            throw new Error('Thiếu tên người sửa');
          }
          const field = change.field as CsvColumnKey;
          const raw = change.old_value ?? '';
          const restored: Member = {
            ...member,
            [field]:
              field === 'doi' || field === 'thu_tu'
                ? Math.max(1, parseInt(raw, 10) || 1)
                : field === 'chua_xac_minh'
                  ? raw === '1' || raw === 'true'
                  : raw,
          } as Member;
          await store.adminUpdateMembers(
            [restored],
            `Khôi phục ${field} của ${member.ho_ten} từ lịch sử`,
            false,
            {
              source: 'admin_direct',
              confirmedBy: `Khôi phục từ lịch sử ngày ${formatChangeTime(change.created_at)}`,
              changedBy: store.editorName.trim(),
            },
          );
        }}
        showToast={store.showToast}
        onClose={() => setSelectedMemberId(null)}
        onNavigateToMember={(m) => jumpAndFocusMember(m, true)}
        onFocusSubtree={(id) => setFocusedRootId(id)}
        onOpenProposalModal={(member, mode = 'edit') =>
          setProposalState({ open: true, member, mode })
        }
        onOpenDirectAdminEdit={(member) =>
          setDirectEditState({ open: true, member, isNew: false })
        }
        onOpenKinshipFromMember={(member) => {
          setKinshipInitialMember(member);
          setKinshipModalOpen(true);
        }}
      />

      {/* Modals */}
      <LunarCalendarModal
        open={lunarModalOpen}
        members={store.members}
        onClose={() => setLunarModalOpen(false)}
        onSelectMember={(m) => jumpAndFocusMember(m, true)}
        gioSelectedIds={store.gioSelectedIds}
        gioRemindDays={store.gioRemindDays}
        editorName={store.editorName}
        onToggleGioSelected={store.toggleGioSelected}
        onClearGioSelected={store.clearGioSelected}
        onGioRemindDaysChange={store.setGioRemindDays}
        showToast={store.showToast}
      />

      <StatisticsModal
        open={statsModalOpen}
        members={store.members}
        onClose={() => setStatsModalOpen(false)}
      />

      <PrintModal
        open={printModalOpen}
        members={store.members}
        settings={store.settings}
        avatarUrls={store.avatarUrls}
        onClose={() => setPrintModalOpen(false)}
        isAdmin={store.role === 'admin'}
        editorName={store.editorName}
        onEditorNameChange={store.setEditorName}
        onLogFinalExport={logFinalExport}
      />

      <ConfirmationListModal
        open={confirmationListOpen}
        members={store.members}
        onOpenMember={(member) => {
          setConfirmationListOpen(false);
          jumpAndFocusMember(member, true);
        }}
        onClose={() => setConfirmationListOpen(false)}
      />

      <KinshipModal
        open={kinshipModalOpen}
        members={store.members}
        initialMemberA={kinshipInitialMember}
        onClose={() => setKinshipModalOpen(false)}
      />

      <ProposalModal
        open={proposalState.open}
        targetMember={proposalState.member}
        initialMode={proposalState.mode}
        allMembers={store.members}
        pendingRequests={store.pendingOnly}
        role={store.role}
        onLoginPassword={store.loginWithPassword}
        generateNextMemberId={store.generateNextMemberId}
        onSubmitProposal={store.submitPendingRequest}
        onClose={() => setProposalState({ open: false, member: null, mode: 'edit' })}
      />

      {store.role === 'admin' && (
        <>
          <ApprovalQueueModal
            open={approvalModalOpen}
            members={store.members}
            requests={store.requests}
            settings={store.settings}
            onApprove={store.approvePendingRequest}
            onReject={store.rejectPendingRequest}
            onUpdatePasswords={store.updatePasswords}
            onUpdateReminderSettings={store.updateReminderSettings}
            onClose={() => setApprovalModalOpen(false)}
          />

          <AdminBackupModal
            open={backupModalOpen}
            members={store.members}
            requests={store.requests}
            needsSeed={store.needsSeed}
            editorName={store.editorName}
            onEditorNameChange={store.setEditorName}
            onSeedBundled={store.seedBundledCsv}
            onCommitImport={(plan, label, ctx) =>
              store.commitComparedChanges({
                plan,
                label,
                source: 'import_csv',
                confirmedBy: ctx.confirmedBy,
                changedBy: ctx.changedBy,
              })
            }
            fetchAllMemberChanges={store.fetchAllMemberChanges}
            fetchChangesForMembers={store.fetchChangesForMembers}
            fetchChangesSince={store.fetchChangesSince}
            fetchFreshMembers={store.fetchFreshMembers}
            getLastExportAt={store.getLastExportAt}
            recordExport={store.recordExport}
            prepareProposed={store.prepareProposedWithSpouseSync}
            onVerifyAdminPassword={store.verifyAdminPassword}
            onLogFinalExportReasons={(reasons) =>
              store.logFinalExportReasons(reasons, store.editorName).then(() => undefined)
            }
            onClose={() => setBackupModalOpen(false)}
          />

          <ChangeHistoryModal
            open={changeHistoryModalOpen}
            members={store.members}
            fetchChangeHistory={store.fetchChangeHistory}
            onClose={() => setChangeHistoryModalOpen(false)}
          />

          <AdminDirectEditModal
            open={directEditState.open}
            member={directEditState.member}
            allMembers={store.members}
            isNew={directEditState.isNew}
            editorName={store.editorName}
            onEditorNameChange={store.setEditorName}
            onSave={(updated, label, ctx) =>
              store.adminUpdateMembers([updated], label, false, ctx)
            }
            onDelete={store.adminDeleteMember}
            onClose={() => setDirectEditState({ open: false, member: null, isNew: false })}
          />
        </>
      )}
      <LoginModal
        open={loginModalOpen}
        currentRole={store.role}
        onLogin={store.loginWithPassword}
        onLogout={store.logout}
        onClose={() => setLoginModalOpen(false)}
      />

      <PwaInstallModal
        open={pwaModalOpen}
        canNativeInstall={Boolean(deferredInstallPrompt)}
        onTriggerNativeInstall={async () => {
          if (!deferredInstallPrompt) return;
          deferredInstallPrompt.prompt();
          await deferredInstallPrompt.userChoice;
          setDeferredInstallPrompt(null);
        }}
        onClose={() => setPwaModalOpen(false)}
      />

      {/* Toast Notification */}
      {store.toast && (
        <div
          className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl shadow-xl border text-xs sm:text-sm font-bold flex items-center gap-2 max-w-[92vw] ${
            store.toast.tone === 'error'
              ? 'bg-rose-900 text-white border-rose-400'
              : store.toast.tone === 'info'
                ? 'bg-stone-900 text-amber-100 border-amber-400/50'
                : 'bg-emerald-900 text-white border-emerald-400'
          }`}
        >
          <span>{store.toast.message}</span>
        </div>
      )}
    </div>
  );
}

export default App;
