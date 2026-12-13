import React, { useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { flushOfflineQueue, subscribeOfflineQueue } from '../../services/offlineQueue';
import { AuthUser, Language, NavModule } from '../../types';

interface TopbarProps {
  user: AuthUser;
  lang: Language;
  onToggleLang: () => void;
  activeModule: NavModule;
  openTabs: NavModule[];
  onSelectModule: (mod: NavModule) => void;
  onCloseTab: (mod: NavModule) => void;
  activeWarehouseId: string;
  onWarehouseChange: (whId: string) => void;
  warehouses: Array<{ id: string; code: string; name: string; name_ar: string }>;
  onDirectPrint: () => void;
  onLogout: () => void;
}

interface DeptItem {
  id: NavModule;
  labelEn: string;
  labelAr: string;
  shortEn: string;
  shortAr: string;
  requiredPerm?: string;
}

interface DeptGroup {
  id: 'workspace' | 'documents' | 'warehouse' | 'fulfillment' | 'directory' | 'finance' | 'admin';
  labelEn: string;
  labelAr: string;
  items: DeptItem[];
}

export const Topbar: React.FC<TopbarProps> = ({
  user,
  lang,
  onToggleLang,
  activeModule,
  openTabs,
  onSelectModule,
  onCloseTab,
  activeWarehouseId,
  onWarehouseChange,
  warehouses,
  onDirectPrint,
  onLogout,
}) => {
  const t = useTranslation(lang);
  const [openDeptDropdown, setOpenDeptDropdown] = useState<string | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifications, setNotifications] = useState<Array<Record<string, unknown>>>([]);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwdMsg, setPwdMsg] = useState('');
  const [offlineState, setOfflineState] = useState<{ count: number; online: boolean }>({ count: 0, online: true });

  const headerRef = useRef<HTMLElement | null>(null);

  const hasPerm = (p?: string) => !p || user.permissions.includes(p);

  const departmentGroups: DeptGroup[] = useMemo(() => {
    const raw: DeptGroup[] = [
      {
        id: 'workspace',
        labelEn: 'Workspace',
        labelAr: 'سطح العمل',
        items: [
          { id: 'invoices_all', labelEn: 'Orders & Invoices', labelAr: 'الطلبات والفواتير', shortEn: 'Orders / Invoices', shortAr: 'الطلبات والفواتير' },
          { id: 'dashboard', labelEn: 'Executive Dashboard', labelAr: 'لوحة المؤشرات', shortEn: 'Dashboard', shortAr: 'المؤشرات' },
        ],
      },
      {
        id: 'documents',
        labelEn: 'Documents',
        labelAr: 'المستندات',
        items: [
          { id: 'sales', labelEn: 'Sales Orders', labelAr: 'أوامر البيع', shortEn: 'Sales Orders', shortAr: 'أوامر البيع', requiredPerm: 'orders.read' },
          { id: 'purchasing', labelEn: 'Purchasing & GRN', labelAr: 'المشتريات والاستلام', shortEn: 'Receipts / PO', shortAr: 'المشتريات والاستلام' },
          { id: 'returns', labelEn: 'Returns & RMA', labelAr: 'المرتجعات (RMA)', shortEn: 'Returns', shortAr: 'المرتجعات' },
        ],
      },
      {
        id: 'warehouse',
        labelEn: 'Warehouse',
        labelAr: 'المستودع',
        items: [
          { id: 'inventory', labelEn: 'Inventory & Ledger', labelAr: 'المخزون والدفتر', shortEn: 'Inventory', shortAr: 'المخزون', requiredPerm: 'warehouse.read' },
          { id: 'wms', labelEn: 'Bins & Cycle Count', labelAr: 'المواقع والجرد', shortEn: 'Bins / Audit', shortAr: 'المواقع والجرد', requiredPerm: 'warehouse.read' },
          { id: 'warehouses_workspace', labelEn: 'Anshas 1–4 Hubs', labelAr: 'مستودعات أنشاص 1–4', shortEn: 'Anshas 1–4', shortAr: 'أنشاص 1–4', requiredPerm: 'warehouse.read' },
          { id: 'transfers', labelEn: 'Inter-WH Transfers', labelAr: 'التحويلات المخزنية', shortEn: 'Transfers', shortAr: 'التحويلات', requiredPerm: 'warehouse.read' },
          { id: 'operations', labelEn: 'Ops Review & FEFO', labelAr: 'مراجعة العمليات', shortEn: 'Ops Control', shortAr: 'مراجعة العمليات', requiredPerm: 'operations.review' },
        ],
      },
      {
        id: 'fulfillment',
        labelEn: 'Logistics',
        labelAr: 'الشحن والتجهيز',
        items: [
          { id: 'picking', labelEn: 'Picking Tasks', labelAr: 'مهام التجهيز', shortEn: 'Picking', shortAr: 'التجهيز', requiredPerm: 'warehouse.read' },
          { id: 'packing', labelEn: 'Packing & Scan', labelAr: 'التعبئة والباركود', shortEn: 'Packing', shortAr: 'التعبئة', requiredPerm: 'packing.execute' },
          { id: 'shipping', labelEn: 'Shipping & Dispatch', labelAr: 'الشحن والنقل', shortEn: 'Shipments', shortAr: 'الشحن' },
          { id: 'delivery', labelEn: 'Delivery & POD', labelAr: 'التسليم (POD)', shortEn: 'Delivery POD', shortAr: 'التسليم' },
        ],
      },
      {
        id: 'directory',
        labelEn: 'Directory',
        labelAr: 'الدليل',
        items: [
          { id: 'products', labelEn: 'Item Master & SKUs', labelAr: 'دليل الأصناف', shortEn: 'Items', shortAr: 'الأصناف', requiredPerm: 'products.read' },
          { id: 'crm', labelEn: 'Customers (CRM)', labelAr: 'دليل العملاء', shortEn: 'Customers', shortAr: 'العملاء', requiredPerm: 'customers.read' },
        ],
      },
      {
        id: 'finance',
        labelEn: 'Finance',
        labelAr: 'المالية',
        items: [
          { id: 'finance', labelEn: 'Finance & GL', labelAr: 'الحسابات العامة', shortEn: 'Finance GL', shortAr: 'الحسابات', requiredPerm: 'finance.read' },
          { id: 'reports', labelEn: 'Reports & Analytics', labelAr: 'التقارير', shortEn: 'Reports', shortAr: 'التقارير', requiredPerm: 'reports.read' },
        ],
      },
      {
        id: 'admin',
        labelEn: 'Admin',
        labelAr: 'الإدارة',
        items: [
          { id: 'admin', labelEn: 'Users & RBAC', labelAr: 'المستخدمون والصلاحيات', shortEn: 'Users & RBAC', shortAr: 'المستخدمون', requiredPerm: 'admin.users' },
          { id: 'settings', labelEn: 'Settings & Backup', labelAr: 'الإعدادات والنسخ', shortEn: 'Settings', shortAr: 'الإعدادات', requiredPerm: 'admin.users' },
        ],
      },
    ];

    return raw
      .map((grp) => ({
        ...grp,
        items: grp.items.filter((item) => hasPerm(item.requiredPerm)),
      }))
      .filter((grp) => grp.items.length > 0);
  }, [user.permissions]);

  const allItemsMap = useMemo(() => {
    const map = new Map<NavModule, DeptItem>();
    for (const grp of departmentGroups) {
      for (const item of grp.items) {
        map.set(item.id, item);
      }
    }
    return map;
  }, [departmentGroups]);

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
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setOpenDeptDropdown(null);
        setProfileOpen(false);
        setAlertsOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenDeptDropdown(null);
        setProfileOpen(false);
        setAlertsOpen(false);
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
  const visibleOpenTabs = openTabs.filter((tabId) => allItemsMap.has(tabId));

  return (
    <>
      <header ref={headerRef} className="no-print sticky top-0 z-30 bg-[#FFFFFF] border-b border-[#E5E7EB]">
        {/* Row 1: Compact Text-Only Main Header (Zero Images / Zero Icons / Zero Avatars) */}
        <div className="h-12 px-4 sm:px-5 flex items-center justify-between gap-3">
          {/* Start: Mobile Menu Text + Brand Text Wordmark + All Department Sections */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden px-2.5 py-1.5 text-xs font-medium rounded bg-[#F3F4F6] text-[#1F2937] hover:bg-[#E5E7EB] whitespace-nowrap shrink-0"
            >
              {lang === 'ar' ? 'الأقسام' : 'Menu'}
            </button>

            <button
              type="button"
              onClick={() => {
                setOpenDeptDropdown(null);
                onSelectModule('invoices_all');
              }}
              className="text-sm font-bold tracking-tight text-[#111827] whitespace-nowrap shrink-0 pe-3 border-e border-[#E5E7EB]"
            >
              APT WMS
            </button>

            {/* Compact Department Specialty Links (Text-Only) */}
            <nav className="hidden lg:flex items-center gap-0.5" aria-label="Departments">
              {departmentGroups.map((grp) => {
                const isActive = activeDepartment?.id === grp.id;
                const isDropOpen = openDeptDropdown === grp.id;
                return (
                  <div key={grp.id} className="relative">
                    <button
                      type="button"
                      onClick={() => {
                        if (grp.items.length === 1) {
                          onSelectModule(grp.items[0].id);
                          setOpenDeptDropdown(null);
                        } else {
                          setOpenDeptDropdown((cur) => (cur === grp.id ? null : grp.id));
                        }
                      }}
                      className={`px-3 py-1.5 rounded-md text-xs whitespace-nowrap shrink-0 transition-colors ${
                        isActive
                          ? 'bg-[#F3F4F6] text-[#111827] font-semibold'
                          : 'text-[#6B7280] hover:text-[#111827] hover:bg-[#F9FAFB] font-medium'
                      }`}
                    >
                      {lang === 'ar' ? grp.labelAr : grp.labelEn}
                    </button>

                    {isDropOpen && grp.items.length > 1 && (
                      <div className="absolute start-0 mt-1.5 w-52 bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg py-1 z-50">
                        {grp.items.map((item) => {
                          const itemActive = activeModule === item.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                onSelectModule(item.id);
                                setOpenDeptDropdown(null);
                              }}
                              className={`w-full text-start px-3 py-2 text-xs transition-colors flex items-center justify-between ${
                                itemActive
                                  ? 'bg-[#FEF9C3] text-[#111827] font-semibold'
                                  : 'text-[#374151] hover:bg-[#F3F4F6]'
                              }`}
                            >
                              <span className="truncate">{lang === 'ar' ? item.labelAr : item.labelEn}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </nav>
          </div>

          {/* End: Warehouse Selector + Offline Queue (if any) + Print (word only) + AR/EN + User Text Menu */}
          <div className="flex items-center gap-1.5 shrink-0">
            <select
              value={activeWarehouseId}
              onChange={(e) => onWarehouseChange(e.target.value)}
              className="hidden md:block h-8 px-2.5 text-xs font-medium text-[#1F2937] bg-[#F3F4F6] hover:bg-[#E5E7EB]/80 border border-transparent rounded-md focus:outline-none focus:border-[#CBD5E1] cursor-pointer max-w-44 truncate"
              aria-label={t.activeWarehouse}
            >
              <option value="">{t.allWarehouses}</option>
              {warehouses.map((wh) => (
                <option key={wh.id} value={wh.id}>
                  {wh.code} — {lang === 'ar' ? wh.name_ar : wh.name}
                </option>
              ))}
            </select>

            {(!offlineState.online || offlineState.count > 0) && (
              <button
                type="button"
                onClick={() => void flushOfflineQueue()}
                className="h-8 px-2.5 text-xs font-semibold rounded-md border border-[#FDE68A] bg-[#FEF3C7] text-[#92400E] hover:bg-amber-100 whitespace-nowrap shrink-0 tabular-nums"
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

            {/* Direct Native Browser Print — Word Only, Zero Settings */}
            <button
              type="button"
              onClick={onDirectPrint}
              className="h-8 px-3 text-xs font-medium rounded-md bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#111827] whitespace-nowrap shrink-0 transition-colors"
            >
              {lang === 'ar' ? 'Print' : 'Print'}
            </button>

            {/* Bilingual AR / EN Toggle (Text-Only) */}
            <button
              type="button"
              onClick={onToggleLang}
              className="h-8 px-2.5 text-xs font-semibold rounded-md bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#111827] whitespace-nowrap shrink-0 transition-colors"
              title={lang === 'en' ? 'Switch to Arabic (RTL)' : 'Switch to English (LTR)'}
            >
              {lang === 'en' ? 'AR' : 'EN'}
            </button>

            {/* Alerts Text Toggle */}
            <div className="relative hidden sm:block">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(false);
                  setOpenDeptDropdown(null);
                  setAlertsOpen((v) => !v);
                  if (!alertsOpen) loadNotifications();
                }}
                className="h-8 px-2.5 text-xs font-medium rounded-md text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6] whitespace-nowrap shrink-0 transition-colors tabular-nums"
              >
                {lang === 'ar' ? 'تنبيهات' : 'Alerts'}
                {unreadCount > 0 ? ` (${unreadCount})` : ''}
              </button>

              {alertsOpen && (
                <div className="absolute end-0 mt-1.5 w-80 bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg z-50 overflow-hidden">
                  <div className="px-3.5 py-2 border-b border-[#E5E7EB] flex items-center justify-between bg-[#F9FAFB]">
                    <span className="text-xs font-semibold text-[#111827]">{t.notifications}</span>
                    <button
                      type="button"
                      onClick={() => setAlertsOpen(false)}
                      className="text-xs text-[#6B7280] hover:text-[#111827]"
                    >
                      {t.close}
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-[#E5E7EB]">
                    {notifications.length === 0 ? (
                      <div className="p-4 text-xs text-[#6B7280] text-center">{t.noRecords}</div>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={String(n.id)}
                          type="button"
                          onClick={() => markRead(String(n.id))}
                          className={`w-full text-start px-3.5 py-2.5 hover:bg-[#F9FAFB] transition-colors ${
                            Number(n.is_read) === 0 ? 'bg-[#FEF9C3]/40' : ''
                          }`}
                        >
                          <div className="text-xs font-medium text-[#111827]">
                            {lang === 'ar' ? String(n.title_ar || n.title) : String(n.title)}
                          </div>
                          <div className="text-[11px] text-[#6B7280] mt-0.5">
                            {lang === 'ar' ? String(n.message_ar || n.message) : String(n.message)}
                          </div>
                          <div className="text-[10px] text-[#9CA3AF] mt-1 tabular-nums">{String(n.created_at)}</div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Text-Only User Menu (No Avatar Image) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setAlertsOpen(false);
                  setOpenDeptDropdown(null);
                  setProfileOpen((v) => !v);
                }}
                className="h-8 px-2.5 text-xs font-medium rounded-md text-[#1F2937] hover:bg-[#F3F4F6] whitespace-nowrap shrink-0 max-w-36 truncate transition-colors"
              >
                {displayName}
              </button>

              {profileOpen && (
                <div className="absolute end-0 mt-1.5 w-60 bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg z-50 overflow-hidden text-xs">
                  <div className="px-3.5 py-2.5 bg-[#F9FAFB] border-b border-[#E5E7EB]">
                    <div className="font-semibold text-[#111827]">{displayName}</div>
                    <div className="text-[11px] text-[#6B7280] truncate">{user.email}</div>
                    <div className="mt-1 text-[11px] font-medium text-[#374151]">
                      {user.departmentName} · {user.roleName}
                    </div>
                  </div>
                  <div className="p-1 space-y-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        setPwdOpen(true);
                      }}
                      className="w-full px-3 py-2 rounded text-[#1F2937] hover:bg-[#F3F4F6] text-start"
                    >
                      {t.accountSettings}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        onLogout();
                      }}
                      className="w-full px-3 py-2 rounded text-[#B91C1C] hover:bg-[#FEF2F2] text-start font-medium"
                    >
                      {t.logout}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Row 2: Signature Warm Yellow Open Workspace Tabs + Active Department Specialty Links */}
        <div className="px-4 sm:px-5 py-1.5 border-t border-[#F1F5F9] bg-[#FFFFFF] flex items-center justify-between gap-3 overflow-x-auto no-scrollbar">
          {/* Warm Yellow Open Workspace Tabs (Intekey WMS Style) */}
          <div className="flex items-center gap-1.5 min-w-0">
            {visibleOpenTabs.map((tabId) => {
              const meta = allItemsMap.get(tabId);
              if (!meta) return null;
              const isActive = activeModule === tabId;
              return (
                <div
                  key={tabId}
                  className={`inline-flex items-center rounded-md text-xs whitespace-nowrap shrink-0 transition-colors border ${
                    isActive
                      ? 'bg-[#FBF090] border-[#E5C742] text-[#111827] font-semibold'
                      : 'bg-[#FEF7B8] border-transparent text-[#374151] hover:bg-[#FBF090] font-medium'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectModule(tabId)}
                    className="ps-3 pe-1.5 py-1 text-xs leading-tight"
                  >
                    {lang === 'ar' ? meta.shortAr : meta.shortEn}
                  </button>
                  {visibleOpenTabs.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCloseTab(tabId);
                      }}
                      className="pe-2 ps-0.5 py-1 text-[11px] text-[#6B7280] hover:text-[#111827] leading-none"
                      aria-label={`Close ${meta.shortEn}`}
                    >
                      ×
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* Active Department Quick Specialty Switcher (Right side, text-only) */}
          {activeDepartment && activeDepartment.items.length > 1 && (
            <div className="hidden xl:flex items-center gap-1 shrink-0 ps-3 border-s border-[#E5E7EB]">
              <span className="text-[11px] text-[#9CA3AF] pe-1 whitespace-nowrap">
                {lang === 'ar' ? activeDepartment.labelAr : activeDepartment.labelEn}:
              </span>
              {activeDepartment.items.map((item) => {
                const isCurrent = activeModule === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectModule(item.id)}
                    className={`px-2 py-1 rounded text-[11px] whitespace-nowrap transition-colors ${
                      isCurrent
                        ? 'bg-[#F3F4F6] text-[#111827] font-semibold'
                        : 'text-[#6B7280] hover:text-[#111827] hover:bg-[#F9FAFB]'
                    }`}
                  >
                    {lang === 'ar' ? item.shortAr : item.shortEn}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </header>

      {/* Responsive Mobile Drawer (Small Viewports Only) */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div className="relative z-10 w-72 max-w-[85vw] h-full bg-[#FFFFFF] border-e border-[#E5E7EB] flex flex-col">
            <div className="h-12 px-4 border-b border-[#E5E7EB] flex items-center justify-between">
              <span className="text-sm font-bold text-[#111827]">APT WMS</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="px-2 py-1 text-xs text-[#6B7280] hover:text-[#111827]"
              >
                {t.close}
              </button>
            </div>

            <div className="p-3 border-b border-[#E5E7EB]">
              <select
                value={activeWarehouseId}
                onChange={(e) => onWarehouseChange(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-[#F3F4F6] border border-[#E5E7EB] rounded"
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
                  <div className="px-2 pb-1 text-[11px] font-semibold text-[#9CA3AF]">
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
                          className={`w-full px-2.5 py-2 rounded text-xs text-start ${
                            active
                              ? 'bg-[#FBF090] text-[#111827] font-semibold'
                              : 'text-[#374151] hover:bg-[#F3F4F6]'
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
          <div className="flex-1 bg-slate-900/30" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Password Modal */}
      {pwdOpen && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-sm bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#111827]">{t.accountSettings}</h3>
              <button
                type="button"
                onClick={() => setPwdOpen(false)}
                className="text-xs text-[#6B7280] hover:text-[#111827]"
              >
                {t.close}
              </button>
            </div>
            <form onSubmit={handlePasswordChange} className="p-4 space-y-3">
              {pwdMsg && (
                <div className="text-xs p-2.5 rounded bg-[#F3F4F6] border border-[#E5E7EB] text-[#111827]">
                  {pwdMsg}
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-[#111827] mb-1">
                  {lang === 'ar' ? 'كلمة المرور الحالية' : 'Current Password'}
                </label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm border border-[#E5E7EB] rounded"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#111827] mb-1">
                  {lang === 'ar' ? 'كلمة المرور الجديدة (8 أحرف فأكثر)' : 'New Password (min 8 chars)'}
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm border border-[#E5E7EB] rounded"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPwdOpen(false)}
                  className="px-3 py-1.5 text-xs border border-[#E5E7EB] rounded hover:bg-[#F3F4F6]"
                >
                  {t.close}
                </button>
                <button
                  type="submit"
                  className="px-3.5 py-1.5 text-xs bg-[#1F2937] text-white rounded font-medium hover:bg-[#111827]"
                >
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
