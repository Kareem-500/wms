import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  Bell,
  Boxes,
  Building2,
  CheckSquare,
  ChevronDown,
  ClipboardCheck,
  DatabaseBackup,
  FileSpreadsheet,
  Globe,
  KeyRound,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  Package,
  PackageCheck,
  RotateCcw,
  ScanBarcode,
  Search,
  Shield,
  ShoppingBag,
  ShoppingCart,
  Truck,
  Users,
  Wallet,
  Warehouse,
  WifiOff,
  X,
} from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { flushOfflineQueue, subscribeOfflineQueue } from '../../services/offlineQueue';
import { AuthUser, Language, NavModule } from '../../types';

interface TopbarProps {
  user: AuthUser;
  lang: Language;
  onToggleLang: () => void;
  activeModule: NavModule;
  onSelectModule: (mod: NavModule) => void;
  activeWarehouseId: string;
  onWarehouseChange: (whId: string) => void;
  warehouses: Array<{ id: string; code: string; name: string; name_ar: string }>;
  globalSearch: string;
  onGlobalSearchChange: (val: string) => void;
  onLogout: () => void;
}

interface DeptItem {
  id: NavModule;
  label: string;
  icon: React.FC<{ className?: string }>;
  requiredPerm?: string;
}

interface DeptGroup {
  id: 'control' | 'sales' | 'warehouse' | 'logistics' | 'admin';
  label: string;
  specialtyNote: string;
  items: DeptItem[];
}

export const Topbar: React.FC<TopbarProps> = ({
  user,
  lang,
  onToggleLang,
  activeModule,
  onSelectModule,
  activeWarehouseId,
  onWarehouseChange,
  warehouses,
  globalSearch,
  onGlobalSearchChange,
  onLogout,
}) => {
  const t = useTranslation(lang);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifications, setNotifications] = useState<Array<Record<string, unknown>>>([]);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwdMsg, setPwdMsg] = useState('');
  const [offlineState, setOfflineState] = useState<{ count: number; online: boolean }>({ count: 0, online: true });

  const notifRef = useRef<HTMLDivElement | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);

  const hasPerm = (p?: string) => !p || user.permissions.includes(p);

  const departmentGroups: DeptGroup[] = useMemo(() => {
    const raw: DeptGroup[] = [
      {
        id: 'control',
        label: t.deptControl,
        specialtyNote: lang === 'ar' ? 'المتابعة المركزية والطلبات' : 'Unified Order Control',
        items: [
          { id: 'invoices_all', label: t.navInvoicesAll, icon: FileSpreadsheet },
          { id: 'dashboard', label: t.navDashboard, icon: LayoutDashboard },
        ],
      },
      {
        id: 'sales',
        label: t.deptSales,
        specialtyNote: lang === 'ar' ? 'المبيعات والعملاء والأصناف' : 'Commercial & Catalog',
        items: [
          { id: 'sales', label: t.navSales, icon: ShoppingCart, requiredPerm: 'orders.read' },
          { id: 'crm', label: t.navCRM, icon: Users, requiredPerm: 'customers.read' },
          { id: 'products', label: t.navProducts, icon: Package, requiredPerm: 'products.read' },
        ],
      },
      {
        id: 'warehouse',
        label: t.deptWarehouses,
        specialtyNote: lang === 'ar' ? 'العمليات ومستودعات أنشاص 1–4' : 'Operations & Anshas 1–4',
        items: [
          { id: 'operations', label: t.navOperations, icon: ClipboardCheck, requiredPerm: 'operations.review' },
          { id: 'warehouses_workspace', label: t.navWarehousesWorkspace, icon: Building2, requiredPerm: 'warehouse.read' },
          { id: 'picking', label: t.navPicking, icon: PackageCheck, requiredPerm: 'warehouse.read' },
          { id: 'inventory', label: t.navInventory, icon: Boxes, requiredPerm: 'warehouse.read' },
          { id: 'wms', label: t.navWMS, icon: MapPin, requiredPerm: 'warehouse.read' },
          { id: 'transfers', label: t.navTransfers, icon: ArrowLeftRight, requiredPerm: 'warehouse.read' },
        ],
      },
      {
        id: 'logistics',
        label: t.deptLogistics,
        specialtyNote: lang === 'ar' ? 'التعبئة والشحن والتسليم والمرتجعات' : 'Fulfillment, 3PL & RMA',
        items: [
          { id: 'packing', label: t.navPacking, icon: ScanBarcode, requiredPerm: 'packing.execute' },
          { id: 'shipping', label: t.navShipping, icon: Truck },
          { id: 'delivery', label: t.navDelivery, icon: CheckSquare },
          { id: 'returns', label: t.navReturns, icon: RotateCcw },
          { id: 'purchasing', label: t.navPurchasing, icon: ShoppingBag },
        ],
      },
      {
        id: 'admin',
        label: t.deptAdmin,
        specialtyNote: lang === 'ar' ? 'الحسابات والتقارير والصلاحيات' : 'GL Finance, Reports & RBAC',
        items: [
          { id: 'finance', label: t.navFinance, icon: Wallet, requiredPerm: 'finance.read' },
          { id: 'reports', label: t.navReports, icon: BarChart3, requiredPerm: 'reports.read' },
          { id: 'admin', label: t.navAdmin, icon: Shield, requiredPerm: 'admin.users' },
          { id: 'settings', label: t.navSettings, icon: DatabaseBackup, requiredPerm: 'admin.users' },
        ],
      },
    ];

    return raw
      .map((grp) => ({
        ...grp,
        items: grp.items.filter((item) => hasPerm(item.requiredPerm)),
      }))
      .filter((grp) => grp.items.length > 0);
  }, [lang, user.permissions, t]);

  const activeDepartment = useMemo(() => {
    return (
      departmentGroups.find((g) => g.items.some((it) => it.id === activeModule)) ||
      departmentGroups[0]
    );
  }, [departmentGroups, activeModule]);

  const loadNotifications = async () => {
    try {
      const res = await apiRequest<{ notifications: Array<Record<string, unknown>> }>('/notifications');
      setNotifications(res.notifications || []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadNotifications();
  }, [user.id]);

  useEffect(() => {
    return subscribeOfflineQueue((st) => {
      setOfflineState({ count: st.count, online: st.online });
    });
  }, []);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const unreadCount = notifications.filter((n) => Number(n.is_read) === 0).length;

  const markRead = async (id: string) => {
    try {
      await apiRequest(`/notifications/${id}/read`, { method: 'POST' });
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: 1 } : n)));
    } catch {
      // ignore
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdMsg('');
    try {
      await apiRequest('/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setPwdMsg(lang === 'ar' ? 'تم تحديث كلمة المرور بنجاح.' : 'Password updated successfully.');
      setCurrentPassword('');
      setNewPassword('');
    } catch (err) {
      setPwdMsg(err instanceof Error ? err.message : 'Failed to update password');
    }
  };

  const displayName = lang === 'ar' ? user.nameAr : user.name;
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('') || 'AP';

  return (
    <>
      <header className="no-print sticky top-0 z-30 bg-[#FFFFFF] border-b border-[#E5E7EB]">
        {/* Row 1: Brand + Rounded Search + Department Switcher + Bell & User Profile */}
        <div className="h-16 px-4 sm:px-6 flex items-center justify-between gap-3">
          {/* Start: Brand + Search */}
          <div className="flex items-center gap-4 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-[#E5E7EB] text-[#0F172A] hover:bg-[#F4F6F9]"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => onSelectModule('invoices_all')}
              className="flex items-center gap-2.5 shrink-0 text-start group"
            >
              <span className="w-8 h-8 rounded-lg bg-[#EFF6FF] border border-[#DBEAFE] flex items-center justify-center shrink-0">
                <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" aria-hidden="true">
                  <path d="M4 7.5L12 3.5L20 7.5L12 11.5L4 7.5Z" fill="#2563EB" />
                  <path d="M4 12L12 16L20 12" stroke="#0EA5E9" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M4 16.5L12 20.5L20 16.5" stroke="#1D4ED8" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
              <span className="leading-tight">
                <span className="block text-[15px] font-bold tracking-tight text-[#0F172A] group-hover:text-[#2563EB] transition-colors">
                  APT ERP + WMS
                </span>
                <span className="hidden sm:block text-[10px] font-medium text-[#64748B]">
                  {lang === 'ar' ? 'إدارة الموارد والمستودعات' : 'Enterprise & Warehouse'}
                </span>
              </span>
            </button>

            <div className="hidden md:flex items-center relative w-52 xl:w-72">
              <Search className="w-4 h-4 text-[#94A3B8] absolute start-3 pointer-events-none" />
              <input
                type="text"
                value={globalSearch}
                onChange={(e) => onGlobalSearchChange(e.target.value)}
                placeholder={lang === 'ar' ? 'بحث في الطلبات، الفواتير، الأصناف...' : 'Search orders, SKUs, customers...'}
                className="w-full h-9 ps-9 pe-3 text-xs bg-[#F4F6F9] border border-transparent rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:bg-[#FFFFFF] focus:border-[#CBD5E1] transition-colors"
              />
            </div>
          </div>

          {/* Center: Department Specialty Tabs (Desktop) */}
          <nav className="hidden lg:flex items-center gap-1 overflow-x-auto no-scrollbar" aria-label="Departments">
            {departmentGroups.map((grp) => {
              const isActive = activeDepartment?.id === grp.id;
              return (
                <button
                  key={grp.id}
                  type="button"
                  onClick={() => {
                    if (!grp.items.some((it) => it.id === activeModule) && grp.items[0]) {
                      onSelectModule(grp.items[0].id);
                    }
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs whitespace-nowrap transition-colors ${
                    isActive
                      ? 'bg-[#0F172A] text-white font-semibold'
                      : 'text-[#475569] hover:text-[#0F172A] hover:bg-[#F4F6F9] font-medium'
                  }`}
                >
                  {grp.label}
                </button>
              );
            })}
          </nav>

          {/* End: Warehouse Filter + Language + Round Bell + User Profile */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden xl:flex items-center gap-1.5 bg-[#F4F6F9] border border-[#E5E7EB]/70 rounded-lg px-2.5 h-9">
              <Warehouse className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
              <select
                value={activeWarehouseId}
                onChange={(e) => onWarehouseChange(e.target.value)}
                className="text-xs font-medium text-[#0F172A] bg-transparent focus:outline-none cursor-pointer"
                aria-label={t.activeWarehouse}
              >
                <option value="">{t.allWarehouses}</option>
                {warehouses.map((wh) => (
                  <option key={wh.id} value={wh.id}>
                    {wh.code} — {lang === 'ar' ? wh.name_ar : wh.name}
                  </option>
                ))}
              </select>
            </div>

            {(!offlineState.online || offlineState.count > 0) && (
              <button
                type="button"
                onClick={() => void flushOfflineQueue()}
                className="inline-flex items-center gap-1.5 px-2.5 h-9 text-xs font-semibold rounded-lg border border-[#FDE68A] bg-[#FEF3C7] text-[#92400E] hover:bg-amber-100 transition-colors"
                title={lang === 'ar' ? 'مزامنة العمليات المحفوظة محلياً' : 'Sync offline queued operations'}
              >
                <WifiOff className="w-3.5 h-3.5 shrink-0" />
                <span className="tabular-nums">
                  {!offlineState.online
                    ? lang === 'ar'
                      ? `غير متصل (${offlineState.count})`
                      : `Offline (${offlineState.count})`
                    : lang === 'ar'
                    ? `مزامنة (${offlineState.count})`
                    : `Sync Queue (${offlineState.count})`}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={onToggleLang}
              className="inline-flex items-center gap-1 px-2.5 h-9 text-xs font-medium rounded-lg bg-[#F4F6F9] hover:bg-[#E2E8F0]/70 text-[#0F172A] transition-colors"
              title={lang === 'en' ? 'Switch to Arabic' : 'Switch to English'}
            >
              <Globe className="w-3.5 h-3.5 text-[#64748B]" />
              <span>{lang === 'en' ? 'AR' : 'EN'}</span>
            </button>

            {/* Circular Notification Bell */}
            <div className="relative" ref={notifRef}>
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((v) => !v);
                  if (!notifOpen) loadNotifications();
                }}
                className="relative w-9 h-9 rounded-full bg-[#F4F6F9] hover:bg-[#E2E8F0]/70 text-[#475569] flex items-center justify-center transition-colors"
                aria-label={t.notifications}
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -end-0.5 min-w-4 h-4 px-1 rounded-full bg-[#DC2626] text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute end-0 mt-2 w-80 bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl shadow-lg z-50 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-[#E5E7EB] flex items-center justify-between bg-[#F8FAFC]">
                    <span className="text-xs font-semibold text-[#0F172A]">{t.notifications}</span>
                    <button type="button" onClick={() => setNotifOpen(false)} className="text-[#64748B] hover:text-[#0F172A]">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-[#E5E7EB]">
                    {notifications.length === 0 ? (
                      <div className="p-4 text-xs text-[#64748B] text-center">{t.noRecords}</div>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={String(n.id)}
                          type="button"
                          onClick={() => markRead(String(n.id))}
                          className={`w-full text-start px-4 py-2.5 hover:bg-[#F8FAFC] transition-colors ${
                            Number(n.is_read) === 0 ? 'bg-blue-50/40' : ''
                          }`}
                        >
                          <div className="text-xs font-medium text-[#0F172A]">
                            {lang === 'ar' ? String(n.title_ar || n.title) : String(n.title)}
                          </div>
                          <div className="text-[11px] text-[#64748B] mt-0.5">
                            {lang === 'ar' ? String(n.message_ar || n.message) : String(n.message)}
                          </div>
                          <div className="text-[10px] text-[#94A3B8] mt-1 tabular-nums">{String(n.created_at)}</div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* User Avatar + Name Dropdown */}
            <div className="relative" ref={profileRef}>
              <button
                type="button"
                onClick={() => setProfileOpen((v) => !v)}
                className="flex items-center gap-2 ps-1.5 pe-2.5 py-1 rounded-full hover:bg-[#F4F6F9] transition-colors"
              >
                <span className="w-8 h-8 rounded-full bg-[#0F172A] text-white text-xs font-semibold flex items-center justify-center shrink-0">
                  {initials}
                </span>
                <span className="hidden sm:block text-start leading-tight">
                  <span className="block text-xs font-semibold text-[#0F172A] max-w-28 truncate">{displayName}</span>
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-[#64748B] hidden sm:block" />
              </button>

              {profileOpen && (
                <div className="absolute end-0 mt-2 w-64 bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl shadow-lg z-50 overflow-hidden text-xs">
                  <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E5E7EB]">
                    <div className="font-semibold text-[#0F172A]">{displayName}</div>
                    <div className="text-[11px] text-[#64748B] truncate">{user.email}</div>
                    <div className="mt-1.5 text-[11px] font-medium text-[#2563EB]">
                      {user.departmentName} · {user.roleName}
                    </div>
                  </div>
                  <div className="p-1.5 space-y-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        setPwdOpen(true);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-[#0F172A] hover:bg-[#F4F6F9] text-start"
                    >
                      <KeyRound className="w-3.5 h-3.5 text-[#64748B]" />
                      <span>{t.accountSettings}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        onLogout();
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-[#DC2626] hover:bg-red-50 text-start"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>{t.logout}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Row 2: Active Department Specialty Sub-Navigation Strip */}
        {activeDepartment && (
          <div className="border-t border-[#F1F5F9] bg-[#FFFFFF] px-4 sm:px-6">
            <div className="flex items-center justify-between gap-4 overflow-x-auto">
              <div className="flex items-center gap-1 min-w-0">
                <span className="hidden md:inline-block text-[11px] font-semibold text-[#94A3B8] whitespace-nowrap pe-3 border-e border-[#E5E7EB] me-2">
                  {activeDepartment.specialtyNote}
                </span>
                {activeDepartment.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeModule === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectModule(item.id)}
                      className={`h-10 px-3 inline-flex items-center gap-1.5 text-xs whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                        active
                          ? 'border-[#0F172A] text-[#0F172A] font-semibold'
                          : 'border-transparent text-[#64748B] hover:text-[#0F172A] font-medium'
                      }`}
                    >
                      <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#0F172A]' : 'text-[#94A3B8]'}`} />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="hidden sm:flex items-center gap-2 shrink-0 text-[11px] text-[#64748B]">
                <span>{user.departmentName}</span>
                {activeWarehouseId && (
                  <>
                    <span>·</span>
                    <span className="font-mono font-semibold text-[#0F172A]">{activeWarehouseId}</span>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Mobile Drawer for Small Viewports */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div className="relative z-10 w-80 max-w-[85vw] h-full bg-[#FFFFFF] border-e border-[#E5E7EB] flex flex-col">
            <div className="h-14 px-4 border-b border-[#E5E7EB] flex items-center justify-between">
              <span className="text-sm font-bold text-[#0F172A]">APT ERP + WMS</span>
              <button type="button" onClick={() => setMobileMenuOpen(false)} className="p-1 text-[#64748B]">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 border-b border-[#E5E7EB] space-y-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute start-2.5 top-2.5" />
                <input
                  type="text"
                  value={globalSearch}
                  onChange={(e) => onGlobalSearchChange(e.target.value)}
                  placeholder={t.searchGlobal}
                  className="w-full ps-8 pe-3 py-1.5 text-xs bg-[#F4F6F9] border border-[#E5E7EB] rounded-lg"
                />
              </div>
              <select
                value={activeWarehouseId}
                onChange={(e) => onWarehouseChange(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-[#F4F6F9] border border-[#E5E7EB] rounded-lg"
              >
                <option value="">{t.allWarehouses}</option>
                {warehouses.map((wh) => (
                  <option key={wh.id} value={wh.id}>
                    {wh.code} — {lang === 'ar' ? wh.name_ar : wh.name}
                  </option>
                ))}
              </select>
            </div>

            <nav className="flex-1 overflow-y-auto p-3 space-y-4">
              {departmentGroups.map((grp) => (
                <div key={grp.id}>
                  <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                    {grp.label}
                  </div>
                  <div className="space-y-0.5">
                    {grp.items.map((item) => {
                      const Icon = item.icon;
                      const active = activeModule === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            onSelectModule(item.id);
                            setMobileMenuOpen(false);
                          }}
                          className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs text-start ${
                            active ? 'bg-[#0F172A] text-white font-semibold' : 'text-[#0F172A] hover:bg-[#F4F6F9]'
                          }`}
                        >
                          <Icon className="w-4 h-4 shrink-0" />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>
          </div>
          <div className="flex-1 bg-slate-900/35" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Password Modal */}
      {pwdOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-sm bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl shadow-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#0F172A]">{t.accountSettings}</h3>
              <button type="button" onClick={() => setPwdOpen(false)} className="text-[#64748B] hover:text-[#0F172A]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handlePasswordChange} className="p-4 space-y-3">
              {pwdMsg && <div className="text-xs p-2.5 rounded-lg bg-[#F4F6F9] border border-[#E5E7EB] text-[#0F172A]">{pwdMsg}</div>}
              <div>
                <label className="block text-xs font-medium text-[#0F172A] mb-1">
                  {lang === 'ar' ? 'كلمة المرور الحالية' : 'Current Password'}
                </label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm border border-[#E5E7EB] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#0F172A] mb-1">
                  {lang === 'ar' ? 'كلمة المرور الجديدة (8 أحرف فأكثر)' : 'New Password (min 8 chars)'}
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm border border-[#E5E7EB] rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setPwdOpen(false)} className="px-3 py-1.5 text-xs border border-[#E5E7EB] rounded-lg">
                  {t.close}
                </button>
                <button type="submit" className="px-3.5 py-1.5 text-xs bg-[#0F172A] text-white rounded-lg font-medium hover:bg-[#1E293B]">
                  {t.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
