import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  ChevronDown,
  Clock,
  FileText,
  Layers,
  LogOut,
  Menu,
  Package,
  Search,
  Settings,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { flushOfflineQueue, subscribeOfflineQueue } from '../../services/offlineQueue';
import { AuthUser, Language, NavModule } from '../../types';
import { ButtonSpinner, Spinner } from '../ui/LoadingSpinner';

export const MAX_VISIBLE_TABS = 6;

export interface ModuleItemMeta {
  id: NavModule;
  groupId: TopGroupId;
  labelEn: string;
  labelAr: string;
  shortEn: string;
  shortAr: string;
  requiredPerm?: string;
}

export type TopGroupId =
  | 'home'
  | 'sales'
  | 'operations'
  | 'warehouse'
  | 'inventory'
  | 'reports'
  | 'settings';

export interface TopGroupDef {
  id: TopGroupId;
  labelEn: string;
  labelAr: string;
  items: ModuleItemMeta[];
}

export function buildNavigationGroups(permissions: string[]): TopGroupDef[] {
  const hasPerm = (p?: string) => !p || permissions.includes(p);
  const raw: TopGroupDef[] = [
    {
      id: 'home',
      labelEn: 'Home',
      labelAr: 'الرئيسية',
      items: [
        { id: 'invoices_all', groupId: 'home', labelEn: 'Orders & Invoices', labelAr: 'الطلبات والفواتير', shortEn: 'Orders & Invoices', shortAr: 'الطلبات والفواتير' },
        { id: 'dashboard', groupId: 'home', labelEn: 'Executive Dashboard', labelAr: 'لوحة المؤشرات', shortEn: 'Dashboard', shortAr: 'لوحة المؤشرات' },
      ],
    },
    {
      id: 'sales',
      labelEn: 'Sales',
      labelAr: 'المبيعات',
      items: [
        { id: 'sales', groupId: 'sales', labelEn: 'Sales Orders', labelAr: 'أوامر البيع', shortEn: 'Sales Orders', shortAr: 'أوامر البيع', requiredPerm: 'orders.read' },
        { id: 'crm', groupId: 'sales', labelEn: 'Customers & Holidays', labelAr: 'العملاء والإجازات', shortEn: 'Customers', shortAr: 'العملاء', requiredPerm: 'customers.read' },
        { id: 'returns', groupId: 'sales', labelEn: 'Returns & RMA', labelAr: 'المرتجعات (RMA)', shortEn: 'Returns', shortAr: 'المرتجعات' },
      ],
    },
    {
      id: 'operations',
      labelEn: 'Operations',
      labelAr: 'العمليات',
      items: [
        { id: 'operations', groupId: 'operations', labelEn: 'Ops Review & FEFO', labelAr: 'مراجعة العمليات', shortEn: 'Ops Control', shortAr: 'مراجعة العمليات', requiredPerm: 'operations.review' },
        { id: 'purchasing', groupId: 'operations', labelEn: 'Purchasing & GRN', labelAr: 'المشتريات والاستلام', shortEn: 'Purchasing & GRN', shortAr: 'المشتريات' },
      ],
    },
    {
      id: 'warehouse',
      labelEn: 'Warehouse',
      labelAr: 'المستودع',
      items: [
        { id: 'warehouses_workspace', groupId: 'warehouse', labelEn: 'Anshas 1–4 Hubs', labelAr: 'مستودعات أنشاص 1–4', shortEn: 'Anshas 1–4', shortAr: 'أنشاص 1–4', requiredPerm: 'warehouse.read' },
        { id: 'wms', groupId: 'warehouse', labelEn: 'Bins & Cycle Count', labelAr: 'المواقع والجرد', shortEn: 'Bins & Count', shortAr: 'المواقع والجرد', requiredPerm: 'warehouse.read' },
        { id: 'picking', groupId: 'warehouse', labelEn: 'Picking Tasks', labelAr: 'مهام التجهيز', shortEn: 'Picking', shortAr: 'التجهيز', requiredPerm: 'warehouse.read' },
        { id: 'packing', groupId: 'warehouse', labelEn: 'Packing & Scan', labelAr: 'التعبئة والباركود', shortEn: 'Packing', shortAr: 'التعبئة', requiredPerm: 'packing.execute' },
        { id: 'shipping', groupId: 'warehouse', labelEn: 'Shipping & Dispatch', labelAr: 'الشحن والنقل', shortEn: 'Shipping', shortAr: 'الشحن' },
        { id: 'delivery', groupId: 'warehouse', labelEn: 'Delivery & POD', labelAr: 'التسليم (POD)', shortEn: 'Delivery & POD', shortAr: 'التسليم' },
        { id: 'transfers', groupId: 'warehouse', labelEn: 'Inter-WH Transfers', labelAr: 'التحويلات المخزنية', shortEn: 'Transfers', shortAr: 'التحويلات', requiredPerm: 'warehouse.read' },
      ],
    },
    {
      id: 'inventory',
      labelEn: 'Inventory',
      labelAr: 'المخزون',
      items: [
        { id: 'inventory', groupId: 'inventory', labelEn: 'Inventory & Ledger', labelAr: 'المخزون والدفتر', shortEn: 'Inventory Ledger', shortAr: 'دفتر المخزون', requiredPerm: 'warehouse.read' },
        { id: 'products', groupId: 'inventory', labelEn: 'Item Master & SKUs', labelAr: 'دليل الأصناف', shortEn: 'Item Master', shortAr: 'الأصناف', requiredPerm: 'products.read' },
      ],
    },
    {
      id: 'reports',
      labelEn: 'Reports',
      labelAr: 'التقارير',
      items: [
        { id: 'reports', groupId: 'reports', labelEn: 'Reports & Analytics', labelAr: 'التقارير والتحليلات', shortEn: 'Reports', shortAr: 'التقارير', requiredPerm: 'reports.read' },
        { id: 'finance', groupId: 'reports', labelEn: 'Finance & GL', labelAr: 'الحسابات العامة', shortEn: 'Finance & GL', shortAr: 'المالية', requiredPerm: 'finance.read' },
      ],
    },
    {
      id: 'settings',
      labelEn: 'Settings',
      labelAr: 'الإعدادات',
      items: [
        { id: 'settings', groupId: 'settings', labelEn: 'System Settings', labelAr: 'إعدادات النظام', shortEn: 'Settings', shortAr: 'الإعدادات', requiredPerm: 'admin.users' },
        { id: 'admin', groupId: 'settings', labelEn: 'Users & RBAC', labelAr: 'المستخدمون والصلاحيات', shortEn: 'Users & RBAC', shortAr: 'المستخدمون', requiredPerm: 'admin.users' },
      ],
    },
  ];

  return raw
    .map((grp) => ({ ...grp, items: grp.items.filter((it) => hasPerm(it.requiredPerm)) }))
    .filter((grp) => grp.items.length > 0);
}

interface TopbarProps {
  user: AuthUser;
  lang: Language;
  onToggleLang: () => void;
  activeModule: NavModule;
  openTabs: NavModule[];
  onSelectModule: (mod: NavModule) => void;
  onCloseTab: (mod: NavModule) => void;
  onCloseOtherTabs: (keepMod: NavModule) => void;
  onCloseAllTabs: () => void;
  activeWarehouseId: string;
  onWarehouseChange: (whId: string) => void;
  warehouses: Array<{ id: string; code: string; name: string; name_ar: string }>;
  onInspectOrder: (orderId: string) => void;
  onLogout: () => void;
}

interface GlobalSearchResult {
  orders: Array<Record<string, any>>;
  invoices: Array<Record<string, any>>;
  customers: Array<Record<string, any>>;
  products: Array<Record<string, any>>;
}

export const Topbar: React.FC<TopbarProps> = ({
  user,
  lang,
  onToggleLang,
  activeModule,
  openTabs,
  onSelectModule,
  onCloseTab,
  onCloseOtherTabs,
  onCloseAllTabs,
  activeWarehouseId,
  onWarehouseChange,
  warehouses,
  onInspectOrder,
  onLogout,
}) => {
  const t = useTranslation(lang);
  const [profileOpen, setProfileOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [tabActionsOpen, setTabActionsOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifications, setNotifications] = useState<Array<Record<string, unknown>>>([]);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [pwdSaving, setPwdSaving] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwdMsg, setPwdMsg] = useState('');
  const [offlineState, setOfflineState] = useState<{ count: number; online: boolean }>({ count: 0, online: true });

  // Global Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<GlobalSearchResult>({
    orders: [],
    invoices: [],
    customers: [],
    products: [],
  });

  const headerRef = useRef<HTMLElement | null>(null);

  const navGroups = useMemo(() => buildNavigationGroups(user.permissions), [user.permissions]);

  const allItemsMap = useMemo(() => {
    const map = new Map<NavModule, ModuleItemMeta>();
    for (const grp of navGroups) {
      for (const item of grp.items) {
        map.set(item.id, item);
      }
    }
    return map;
  }, [navGroups]);

  const activeGroup = useMemo(() => {
    return navGroups.find((g) => g.items.some((it) => it.id === activeModule)) || navGroups[0];
  }, [navGroups, activeModule]);

  const validOpenTabs = useMemo(
    () => openTabs.filter((id) => allItemsMap.has(id)),
    [openTabs, allItemsMap]
  );
  const visibleTabs = validOpenTabs.slice(0, MAX_VISIBLE_TABS);
  const overflowTabs = validOpenTabs.slice(MAX_VISIBLE_TABS);

  const loadNotifications = async () => {
    try {
      const res = await apiRequest<{ notifications: Array<Record<string, unknown>> }>('/notifications');
      setNotifications(res.notifications || []);
    } catch {
      // ignore offline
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

  // Debounced Global Search
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults({ orders: [], invoices: [], customers: [], products: [] });
      setSearching(false);
      return;
    }
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await apiRequest<GlobalSearchResult>(`/search/global?q=${encodeURIComponent(q)}`);
        setSearchResults(res);
      } catch {
        setSearchResults({ orders: [], invoices: [], customers: [], products: [] });
      } finally {
        setSearching(false);
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
        setAlertsOpen(false);
        setOverflowOpen(false);
        setTabActionsOpen(false);
        setSearchOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setProfileOpen(false);
        setAlertsOpen(false);
        setOverflowOpen(false);
        setTabActionsOpen(false);
        setSearchOpen(false);
        setMobileMenuOpen(false);
        setPwdOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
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
    if (pwdSaving) return;
    setPwdSaving(true);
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
    } finally {
      setPwdSaving(false);
    }
  };

  const displayName = lang === 'ar' ? user.nameAr : user.name;
  const totalSearchHits =
    searchResults.orders.length +
    searchResults.invoices.length +
    searchResults.customers.length +
    searchResults.products.length;

  return (
    <>
      <header ref={headerRef} className="no-print sticky top-0 z-30 bg-[#FFFFFF] border-b border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        {/* LAYER 1: Fixed Compact Horizontal Global Header (Zero Print Button) */}
        <div className="h-12 px-3 sm:px-5 flex items-center justify-between gap-2.5">
          {/* Start: Mobile Trigger + APT ERP + WMS Logo + 7 Top-Level Modules */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className="lg:hidden inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#F1F5F9] text-[#0F172A] hover:bg-[#E2E8F0] shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => onSelectModule('invoices_all')}
              className="flex items-center gap-2 pe-3 border-e border-[#E2E8F0] whitespace-nowrap shrink-0 group"
            >
              <span className="w-6 h-6 rounded-md bg-[#0F172A] text-white text-[10px] font-bold flex items-center justify-center tracking-tight">
                APT
              </span>
              <span className="text-xs sm:text-sm font-bold tracking-tight text-[#0F172A]">
                APT ERP + WMS
              </span>
            </button>

            {/* Primary Global Navigation Items */}
            <nav className="hidden lg:flex items-center gap-0.5" aria-label="Global Navigation">
              {navGroups.map((grp) => {
                const isActive = activeGroup?.id === grp.id;
                return (
                  <button
                    key={grp.id}
                    type="button"
                    onClick={() => {
                      if (!isActive || !grp.items.some((i) => i.id === activeModule)) {
                        onSelectModule(grp.items[0].id);
                      }
                    }}
                    className={`h-8 px-2.5 rounded-md text-xs whitespace-nowrap shrink-0 transition-colors ${
                      isActive
                        ? 'bg-[#0F172A] text-white font-semibold'
                        : 'text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] font-medium'
                    }`}
                  >
                    {lang === 'ar' ? grp.labelAr : grp.labelEn}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* End: Global Search + Offline Queue + Notifications + User Profile + EN/AR Switcher */}
          <div className="flex items-center gap-1.5 shrink-0">
            {/* Live Global Search */}
            <div className="relative hidden md:block w-48 xl:w-64">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute start-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onFocus={() => setSearchOpen(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchOpen(true);
                }}
                placeholder={lang === 'ar' ? 'بحث شامل (طلب، فاتورة، عميل، صنف)...' : 'Global search (SO, INV, Customer, SKU)...'}
                className="w-full h-8 ps-8 pe-7 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:bg-white focus:border-[#64748B]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchOpen(false);
                  }}
                  aria-label="Clear search"
                  className="absolute end-2 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#0F172A]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}

              {searchOpen && searchQuery.trim().length >= 2 && (
                <div className="absolute end-0 mt-1.5 w-80 sm:w-96 bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-xl z-40 overflow-hidden">
                  {searching ? (
                    <div className="py-6 flex items-center justify-center">
                      <Spinner size="sm" />
                    </div>
                  ) : totalSearchHits === 0 ? (
                    <div className="px-4 py-5 text-xs text-center text-[#64748B]">
                      {lang === 'ar' ? 'لا توجد نتائج مطابقة.' : 'No matching records found.'}
                    </div>
                  ) : (
                    <div className="max-h-80 overflow-y-auto divide-y divide-[#E2E8F0] text-xs">
                      {searchResults.orders.length > 0 && (
                        <div className="p-2">
                          <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B] flex items-center gap-1">
                            <FileText className="w-3 h-3" /> {lang === 'ar' ? 'أوامر البيع' : 'Sales Orders'}
                          </div>
                          {searchResults.orders.map((o) => (
                            <button
                              key={String(o.id)}
                              type="button"
                              onClick={() => {
                                setSearchOpen(false);
                                onInspectOrder(String(o.id));
                              }}
                              className="w-full text-start px-2.5 py-1.5 rounded-md hover:bg-[#F1F5F9] flex items-center justify-between gap-2"
                            >
                              <span className="font-mono font-semibold text-[#0F172A]">{String(o.order_number)}</span>
                              <span className="text-[#64748B] truncate">{String(o.customer_name)}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.invoices.length > 0 && (
                        <div className="p-2">
                          <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B] flex items-center gap-1">
                            <Layers className="w-3 h-3" /> {lang === 'ar' ? 'الفواتير' : 'Invoices'}
                          </div>
                          {searchResults.invoices.map((inv) => (
                            <button
                              key={String(inv.id)}
                              type="button"
                              onClick={() => {
                                setSearchOpen(false);
                                if (inv.sales_order_id) onInspectOrder(String(inv.sales_order_id));
                                else onSelectModule('finance');
                              }}
                              className="w-full text-start px-2.5 py-1.5 rounded-md hover:bg-[#F1F5F9] flex items-center justify-between gap-2"
                            >
                              <span className="font-mono font-semibold text-[#0F172A]">{String(inv.invoice_number)}</span>
                              <span className="text-[#64748B] truncate">{String(inv.customer_name)}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.customers.length > 0 && (
                        <div className="p-2">
                          <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B] flex items-center gap-1">
                            <Users className="w-3 h-3" /> {lang === 'ar' ? 'العملاء' : 'Customers'}
                          </div>
                          {searchResults.customers.map((c) => (
                            <button
                              key={String(c.id)}
                              type="button"
                              onClick={() => {
                                setSearchOpen(false);
                                onSelectModule('crm');
                              }}
                              className="w-full text-start px-2.5 py-1.5 rounded-md hover:bg-[#F1F5F9] flex items-center justify-between gap-2"
                            >
                              <span className="font-medium text-[#0F172A] truncate">{lang === 'ar' ? String(c.name_ar) : String(c.name)}</span>
                              <span className="text-[11px] text-[#64748B] shrink-0">{String(c.weekly_holiday || 'Friday')}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.products.length > 0 && (
                        <div className="p-2">
                          <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B] flex items-center gap-1">
                            <Package className="w-3 h-3" /> {lang === 'ar' ? 'الأصناف' : 'Products'}
                          </div>
                          {searchResults.products.map((p) => (
                            <button
                              key={String(p.id)}
                              type="button"
                              onClick={() => {
                                setSearchOpen(false);
                                onSelectModule('products');
                              }}
                              className="w-full text-start px-2.5 py-1.5 rounded-md hover:bg-[#F1F5F9] flex items-center justify-between gap-2"
                            >
                              <span className="font-mono font-semibold text-[#0F172A]">{String(p.code)}</span>
                              <span className="text-[#64748B] truncate">{String(p.search_name)}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {(!offlineState.online || offlineState.count > 0) && (
              <button
                type="button"
                onClick={() => void flushOfflineQueue()}
                className="h-8 px-2.5 text-xs font-semibold rounded-lg border border-[#FDE68A] bg-[#FEF3C7] text-[#92400E] hover:bg-amber-100 whitespace-nowrap shrink-0 tabular-nums"
              >
                {!offlineState.online
                  ? lang === 'ar'
                    ? `غير متصل (${offlineState.count})`
                    : `Offline (${offlineState.count})`
                  : lang === 'ar'
                  ? `مزامنة (${offlineState.count})`
                  : `Sync (${offlineState.count})`}
              </button>
            )}

            {/* Notifications */}
            <div className="relative">
              <button
                type="button"
                aria-label={t.notifications}
                onClick={() => {
                  setProfileOpen(false);
                  setOverflowOpen(false);
                  setTabActionsOpen(false);
                  setAlertsOpen((v) => !v);
                  if (!alertsOpen) loadNotifications();
                }}
                className="relative inline-flex items-center justify-center h-8 w-8 rounded-lg text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] transition-colors"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -end-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[#DC2626] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              {alertsOpen && (
                <div className="absolute end-0 mt-1.5 w-80 bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-xl z-40 overflow-hidden">
                  <div className="px-3.5 py-2.5 border-b border-[#E2E8F0] flex items-center justify-between bg-[#F8FAFC]">
                    <span className="text-xs font-semibold text-[#0F172A]">{t.notifications}</span>
                    <button
                      type="button"
                      onClick={() => setAlertsOpen(false)}
                      className="text-xs text-[#64748B] hover:text-[#0F172A]"
                    >
                      {t.close}
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-[#E2E8F0]">
                    {notifications.length === 0 ? (
                      <div className="p-4 text-xs text-[#64748B] text-center">{t.noRecords}</div>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={String(n.id)}
                          type="button"
                          onClick={() => markRead(String(n.id))}
                          className={`w-full text-start px-3.5 py-2.5 hover:bg-[#F8FAFC] transition-colors ${
                            Number(n.is_read) === 0 ? 'bg-[#FEF9C3]/40' : ''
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

            {/* User Profile Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setAlertsOpen(false);
                  setOverflowOpen(false);
                  setTabActionsOpen(false);
                  setProfileOpen((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap shrink-0 max-w-40"
              >
                <span className="truncate">{displayName}</span>
                <ChevronDown className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
              </button>

              {profileOpen && (
                <div className="absolute end-0 mt-1.5 w-64 bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-xl z-40 overflow-hidden text-xs">
                  <div className="px-3.5 py-2.5 bg-[#F8FAFC] border-b border-[#E2E8F0]">
                    <div className="font-semibold text-[#0F172A]">{displayName}</div>
                    <div className="text-[11px] text-[#64748B] truncate">{user.email}</div>
                    <div className="mt-1 text-[11px] font-medium text-[#334155]">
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
                      className="w-full px-3 py-2 rounded-lg text-[#0F172A] hover:bg-[#F1F5F9] text-start inline-flex items-center gap-2"
                    >
                      <Settings className="w-3.5 h-3.5 text-[#64748B]" />
                      <span>{t.accountSettings}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        onLogout();
                      }}
                      className="w-full px-3 py-2 rounded-lg text-[#B91C1C] hover:bg-[#FEE2E2]/60 text-start font-medium inline-flex items-center gap-2"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>{t.logout}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* EN / AR Language Switcher */}
            <button
              type="button"
              onClick={onToggleLang}
              className="h-8 px-2.5 text-xs font-semibold rounded-lg bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#0F172A] whitespace-nowrap shrink-0 transition-colors"
              title={lang === 'en' ? 'Switch to Arabic (RTL)' : 'Switch to English (LTR)'}
            >
              {lang === 'en' ? 'AR' : 'EN'}
            </button>
          </div>
        </div>

        {/* LAYER 2: Dedicated Top Tab Bar — Open Page Management (Max 6 Visible + Overflow History) */}
        <div className="px-3 sm:px-5 py-1.5 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto no-scrollbar">
            {visibleTabs.map((tabId) => {
              const meta = allItemsMap.get(tabId);
              if (!meta) return null;
              const isActive = activeModule === tabId;
              return (
                <div
                  key={tabId}
                  className={`inline-flex items-center rounded-lg text-xs whitespace-nowrap shrink-0 transition-colors border ${
                    isActive
                      ? 'bg-[#FFFFFF] border-[#0F172A] text-[#0F172A] font-semibold shadow-xs'
                      : 'bg-[#F1F5F9] border-[#E2E8F0] text-[#475569] hover:bg-[#FFFFFF] hover:text-[#0F172A] font-medium'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectModule(tabId)}
                    className="ps-3 pe-1.5 py-1 text-xs leading-tight inline-flex items-center gap-1.5"
                  >
                    {isActive && <span className="w-1.5 h-1.5 rounded-full bg-[#0F172A]" />}
                    <span>{lang === 'ar' ? meta.shortAr : meta.shortEn}</span>
                  </button>
                  {validOpenTabs.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCloseTab(tabId);
                      }}
                      className="pe-2 ps-0.5 py-1 text-[#64748B] hover:text-[#DC2626] leading-none"
                      aria-label={`Close ${meta.shortEn}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* Overflow History Menu (for 7th+ open pages) + Tab Bulk Controls */}
          <div className="flex items-center gap-1.5 shrink-0">
            {overflowTabs.length > 0 && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setTabActionsOpen(false);
                    setOverflowOpen((v) => !v);
                  }}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg border border-[#CBD5E1] bg-white text-[11px] font-semibold text-[#0F172A] hover:bg-[#F1F5F9] whitespace-nowrap"
                >
                  <Clock className="w-3 h-3 text-[#64748B]" />
                  <span>
                    {lang === 'ar' ? `+${overflowTabs.length} صفحات مفتوحة` : `+${overflowTabs.length} History`}
                  </span>
                  <ChevronDown className="w-3 h-3 text-[#64748B]" />
                </button>

                {overflowOpen && (
                  <div className="absolute end-0 mt-1.5 w-60 bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-xl z-40 py-1 text-xs">
                    <div className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#64748B] border-b border-[#E2E8F0]">
                      {lang === 'ar' ? 'الصفحات المفتوحة السابقة (محفوظة الحالة)' : 'Overflow Open Pages (State Preserved)'}
                    </div>
                    {overflowTabs.map((tabId) => {
                      const meta = allItemsMap.get(tabId);
                      if (!meta) return null;
                      return (
                        <div key={tabId} className="flex items-center justify-between px-2 py-1 hover:bg-[#F1F5F9]">
                          <button
                            type="button"
                            onClick={() => {
                              onSelectModule(tabId);
                              setOverflowOpen(false);
                            }}
                            className="flex-1 text-start px-1.5 py-1 text-[#0F172A] font-medium truncate"
                          >
                            {lang === 'ar' ? meta.labelAr : meta.labelEn}
                          </button>
                          <button
                            type="button"
                            onClick={() => onCloseTab(tabId)}
                            aria-label={`Close ${meta.labelEn}`}
                            className="p-1 text-[#64748B] hover:text-[#DC2626]"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {validOpenTabs.length > 1 && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setOverflowOpen(false);
                    setTabActionsOpen((v) => !v);
                  }}
                  className="inline-flex items-center gap-1 h-7 px-2 rounded-lg border border-[#E2E8F0] bg-white text-[11px] font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9]"
                >
                  <span>{lang === 'ar' ? 'إدارة التبويبات' : 'Tabs'}</span>
                  <ChevronDown className="w-3 h-3" />
                </button>
                {tabActionsOpen && (
                  <div className="absolute end-0 mt-1.5 w-44 bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-xl z-40 p-1 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        onCloseOtherTabs(activeModule);
                        setTabActionsOpen(false);
                      }}
                      className="w-full text-start px-2.5 py-1.5 rounded-lg text-[#0F172A] hover:bg-[#F1F5F9]"
                    >
                      {lang === 'ar' ? 'إغلاق التبويبات الأخرى' : 'Close Other Pages'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onCloseAllTabs();
                        setTabActionsOpen(false);
                      }}
                      className="w-full text-start px-2.5 py-1.5 rounded-lg text-[#B91C1C] hover:bg-[#FEE2E2]/60"
                    >
                      {lang === 'ar' ? 'إغلاق جميع الصفحات' : 'Close All Pages'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* LAYER 3: Separate Contextual Module Navigation Bar */}
        {activeGroup && (
          <div className="px-3 sm:px-5 py-1.5 border-t border-[#E2E8F0] bg-[#FFFFFF] flex items-center justify-between gap-3">
            <nav className="flex items-center gap-1 overflow-x-auto no-scrollbar" aria-label="Module Contextual Navigation">
              <span className="text-[11px] font-semibold text-[#64748B] uppercase tracking-wider pe-2 border-e border-[#E2E8F0] whitespace-nowrap shrink-0">
                {lang === 'ar' ? activeGroup.labelAr : activeGroup.labelEn}
              </span>
              {activeGroup.items.map((item) => {
                const isCurrent = activeModule === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectModule(item.id)}
                    className={`px-2.5 py-1 rounded-md text-xs whitespace-nowrap shrink-0 transition-colors ${
                      isCurrent
                        ? 'bg-[#F1F5F9] text-[#0F172A] font-semibold border border-[#CBD5E1]'
                        : 'text-[#64748B] hover:text-[#0F172A] hover:bg-[#F8FAFC] font-medium border border-transparent'
                    }`}
                  >
                    {lang === 'ar' ? item.labelAr : item.labelEn}
                  </button>
                );
              })}
            </nav>

            {/* Contextual Active Warehouse Scope Selector */}
            <div className="hidden sm:flex items-center gap-1.5 shrink-0">
              <select
                value={activeWarehouseId}
                onChange={(e) => onWarehouseChange(e.target.value)}
                className="h-7 px-2.5 text-xs font-medium text-[#0F172A] bg-[#F8FAFC] border border-[#E2E8F0] rounded-md focus:outline-none focus:border-[#64748B] cursor-pointer max-w-44 truncate"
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
          </div>
        )}
      </header>

      {/* Responsive Mobile Navigation Drawer (Small Screens Only) */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div className="relative z-10 w-72 max-w-[85vw] h-full bg-[#FFFFFF] border-e border-[#E2E8F0] flex flex-col shadow-xl">
            <div className="h-12 px-4 border-b border-[#E2E8F0] flex items-center justify-between">
              <span className="text-sm font-bold text-[#0F172A]">APT ERP + WMS</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1 text-[#64748B] hover:text-[#0F172A]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 border-b border-[#E2E8F0]">
              <select
                value={activeWarehouseId}
                onChange={(e) => onWarehouseChange(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg"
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
              {navGroups.map((grp) => (
                <div key={grp.id}>
                  <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                    {lang === 'ar' ? grp.labelAr : grp.labelEn}
                  </div>
                  <div className="space-y-0.5">
                    {grp.items.map((item) => {
                      const active = activeModule === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            onSelectModule(item.id);
                            setMobileMenuOpen(false);
                          }}
                          className={`w-full px-2.5 py-2 rounded-lg text-xs text-start ${
                            active
                              ? 'bg-[#0F172A] text-white font-semibold'
                              : 'text-[#334155] hover:bg-[#F1F5F9]'
                          }`}
                        >
                          {lang === 'ar' ? item.labelAr : item.labelEn}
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

      {/* Password Settings Modal */}
      {pwdOpen && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={() => !pwdSaving && setPwdOpen(false)}>
          <div className="w-full max-w-sm bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#0F172A]">{t.accountSettings}</h3>
              <button
                type="button"
                disabled={pwdSaving}
                onClick={() => setPwdOpen(false)}
                className="text-[#64748B] hover:text-[#0F172A]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handlePasswordChange} className="p-4 space-y-3">
              {pwdMsg && (
                <div className="text-xs p-2.5 rounded-lg bg-[#F1F5F9] border border-[#E2E8F0] text-[#0F172A]">
                  {pwdMsg}
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-[#0F172A] mb-1">
                  {lang === 'ar' ? 'كلمة المرور الحالية' : 'Current Password'}
                </label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-lg"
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
                  className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={pwdSaving}
                  onClick={() => setPwdOpen(false)}
                  className="px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-lg hover:bg-[#F8FAFC]"
                >
                  {t.close}
                </button>
                <button
                  type="submit"
                  disabled={pwdSaving}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs bg-[#0F172A] text-white rounded-lg font-medium hover:bg-[#334155] disabled:opacity-50"
                >
                  {pwdSaving && <ButtonSpinner light />}
                  <span>{t.save}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
