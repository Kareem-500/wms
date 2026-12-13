/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, isEmbeddedMode, setAuthToken, setOnUnauthorized } from './services/api';
import { AuthUser, Language, NavModule } from './types';
import { LoginView } from './components/auth/LoginView';
import { buildNavigationGroups, MAX_VISIBLE_TABS, Topbar } from './components/layout/Topbar';
import { FullPageLoader } from './components/ui/LoadingSpinner';
import { InvoicesAllHomeView } from './components/home/InvoicesAllHomeView';
import { DashboardView } from './components/dashboard/DashboardView';
import { SalesOrdersView } from './components/sales/SalesOrdersView';
import { OrderDetailModal } from './components/sales/OrderDetailModal';
import { CRMView } from './components/crm/CRMView';
import { ProductsView } from './components/products/ProductsView';
import { OperationsControlView } from './components/operations/OperationsControlView';
import { InventoryLedgerView } from './components/inventory/InventoryLedgerView';
import { WMSLocationsView } from './components/wms/WMSLocationsView';
import { WarehouseWorkspacesView } from './components/wms/WarehouseWorkspacesView';
import { TransfersView } from './components/transfers/TransfersView';
import { PickingView } from './components/picking/PickingView';
import { PackingStationView } from './components/packing/PackingStationView';
import { ShippingView } from './components/shipping/ShippingView';
import { DeliveryPODView } from './components/delivery/DeliveryPODView';
import { ReturnsView } from './components/returns/ReturnsView';
import { PurchasingView } from './components/purchasing/PurchasingView';
import { FinanceView } from './components/finance/FinanceView';
import { ContextualPrintModal, ContextualPrintTarget } from './components/printing/ContextualPrintModal';
import { ReportsView } from './components/reports/ReportsView';
import { AdminView } from './components/admin/AdminView';
import { SettingsView } from './components/admin/SettingsView';

const WORKSPACE_PREF_KEY = 'workspace_tabs_v2';

function getPermittedModules(user: AuthUser): Set<NavModule> {
  const groups = buildNavigationGroups(user.permissions);
  const set = new Set<NavModule>();
  for (const g of groups) {
    for (const item of g.items) set.add(item.id);
  }
  return set;
}

function buildInitialTabs(user: AuthUser): NavModule[] {
  const permitted = getPermittedModules(user);
  const defaults: NavModule[] = ['invoices_all', 'sales', 'picking', 'shipping', 'delivery'];
  const filtered = defaults.filter((m) => permitted.has(m));
  return filtered.length > 0 ? filtered.slice(0, MAX_VISIBLE_TABS) : ['invoices_all'];
}

export default function App() {
  const [lang, setLang] = useState<Language>('en');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [authStatus, setAuthStatus] = useState<{
    requiresAdminSetup: boolean;
    adminEmail: string;
    backendOffline?: boolean;
    embeddedMode?: boolean;
  } | null>(null);
  const [activeModule, setActiveModule] = useState<NavModule>('invoices_all');
  const [openTabs, setOpenTabs] = useState<NavModule[]>(['invoices_all']);
  const [activeWarehouseId, setActiveWarehouseId] = useState('');
  const [warehouses, setWarehouses] = useState<Array<{ id: string; code: string; name: string; name_ar: string }>>([]);
  const [inspectedOrderId, setInspectedOrderId] = useState<string | null>(null);
  const [contextualPrintTarget, setContextualPrintTarget] = useState<ContextualPrintTarget | null>(null);
  const prefsHydratedRef = useRef(false);

  useEffect(() => {
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = lang;
  }, [lang]);

  const restoreUserWorkspace = useCallback(async (authedUser: AuthUser) => {
    const permitted = getPermittedModules(authedUser);
    try {
      const pref = await apiRequest<{ columns: NavModule[] | null; filters: { activeModule?: NavModule; lang?: Language } | null }>(
        `/preferences/table/${WORKSPACE_PREF_KEY}`,
        { suppressUnauthorized: true }
      );
      const savedTabs = Array.isArray(pref.columns)
        ? Array.from(new Set(pref.columns.filter((m): m is NavModule => permitted.has(m))))
        : [];
      const resolvedTabs = savedTabs.length > 0 ? savedTabs : buildInitialTabs(authedUser);
      const savedActive = pref.filters?.activeModule && permitted.has(pref.filters.activeModule)
        ? pref.filters.activeModule
        : resolvedTabs[0];
      if (pref.filters?.lang === 'ar' || pref.filters?.lang === 'en') {
        setLang(pref.filters.lang);
      }
      // Ensure active tab is present in visible range (position 0 if overflowed)
      const activeIdx = resolvedTabs.indexOf(savedActive);
      const orderedTabs =
        activeIdx === -1
          ? [savedActive, ...resolvedTabs]
          : activeIdx >= MAX_VISIBLE_TABS
          ? [savedActive, ...resolvedTabs.filter((t) => t !== savedActive)]
          : resolvedTabs;
      setOpenTabs(orderedTabs);
      setActiveModule(savedActive);
    } catch {
      const initial = buildInitialTabs(authedUser);
      setOpenTabs(initial);
      setActiveModule(initial[0]);
    } finally {
      prefsHydratedRef.current = true;
    }
  }, []);

  const bootstrapSession = useCallback(async () => {
    try {
      const st = await apiRequest<{ requiresAdminSetup: boolean; adminEmail?: string }>('/auth/status', {
        suppressUnauthorized: true,
      });
      setAuthStatus({
        requiresAdminSetup: Boolean(st.requiresAdminSetup),
        adminEmail: st.adminEmail || 'admin@apt-corp.com',
        backendOffline: false,
        embeddedMode: isEmbeddedMode(),
      });

      // Attempt automatic cookie-backed session restoration on load/refresh
      if (!st.requiresAdminSetup) {
        try {
          const me = await apiRequest<{ user: AuthUser }>('/auth/me', { suppressUnauthorized: true });
          if (me?.user) {
            setUser(me.user);
            await restoreUserWorkspace(me.user);
          }
        } catch {
          // Not logged in yet; stay on login screen cleanly
        }
      }
    } catch {
      setAuthStatus({
        requiresAdminSetup: false,
        adminEmail: 'admin@apt-corp.com',
        backendOffline: true,
        embeddedMode: false,
      });
    } finally {
      setSessionChecked(true);
    }
  }, [restoreUserWorkspace]);

  useEffect(() => {
    bootstrapSession();
    setOnUnauthorized(() => {
      prefsHydratedRef.current = false;
      setUser(null);
      apiRequest<{ requiresAdminSetup: boolean; adminEmail?: string }>('/auth/status', { suppressUnauthorized: true })
        .then((st) =>
          setAuthStatus({
            requiresAdminSetup: Boolean(st.requiresAdminSetup),
            adminEmail: st.adminEmail || 'admin@apt-corp.com',
            backendOffline: false,
            embeddedMode: isEmbeddedMode(),
          })
        )
        .catch(() => {});
    });
  }, [bootstrapSession]);

  useEffect(() => {
    if (!user) return;
    apiRequest<{ warehouses: Array<{ id: string; code: string; name: string; name_ar: string }> }>('/warehouses')
      .then((res) => setWarehouses(res.warehouses || []))
      .catch(() => setWarehouses([]));
  }, [user]);

  // Persist open tabs & last active page for the authenticated user
  useEffect(() => {
    if (!user || !prefsHydratedRef.current) return;
    const timer = setTimeout(() => {
      apiRequest(`/preferences/table/${WORKSPACE_PREF_KEY}`, {
        method: 'PUT',
        suppressUnauthorized: true,
        body: {
          columns: openTabs,
          filters: { activeModule, lang },
        },
      }).catch(() => {});
    }, 350);
    return () => clearTimeout(timer);
  }, [user, openTabs, activeModule, lang]);

  // Tab management rule: max 6 visible; opening a 7th+ or activating an overflow page moves it to index 0 while preserving all older open tabs in history
  const handleSelectModule = useCallback((mod: NavModule) => {
    setActiveModule(mod);
    setOpenTabs((prev) => {
      const idx = prev.indexOf(mod);
      if (idx !== -1) {
        // Already visible in first 6 slots -> keep stable position
        if (idx < MAX_VISIBLE_TABS) return prev;
        // Was in overflow history -> promote to first position without dropping any tab
        return [mod, ...prev.filter((t) => t !== mod)];
      }
      // Opening a brand-new tab: if adding exceeds 6 visible, put most recently visited at index 0
      if (prev.length >= MAX_VISIBLE_TABS) {
        return [mod, ...prev];
      }
      return [...prev, mod];
    });
  }, []);

  const handleCloseTab = useCallback(
    (mod: NavModule) => {
      setOpenTabs((prev) => {
        if (prev.length <= 1) return prev;
        const idx = prev.indexOf(mod);
        const next = prev.filter((id) => id !== mod);
        if (activeModule === mod) {
          const fallback = next[Math.max(0, Math.min(idx - 1, MAX_VISIBLE_TABS - 1))] || next[0];
          setActiveModule(fallback);
        }
        return next;
      });
    },
    [activeModule]
  );

  const handleCloseOtherTabs = useCallback((keepMod: NavModule) => {
    setOpenTabs([keepMod]);
    setActiveModule(keepMod);
  }, []);

  const handleCloseAllTabs = useCallback(() => {
    setOpenTabs(['invoices_all']);
    setActiveModule('invoices_all');
  }, []);

  const handleLogout = async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST', suppressUnauthorized: true });
    } catch {
      // ignore
    }
    prefsHydratedRef.current = false;
    setAuthToken(null);
    setUser(null);
    setOpenTabs(['invoices_all']);
    setActiveModule('invoices_all');
  };

  const handlePrintContextual = (refs: string | string[], docType: string, titleHint?: string, documentInstanceId?: string) => {
    const refArray = Array.isArray(refs) ? refs : [refs];
    if (refArray.length === 0 && !documentInstanceId) return;
    setContextualPrintTarget({ docType, refs: refArray, titleHint, documentInstanceId });
  };

  if (!sessionChecked || !authStatus) {
    return <FullPageLoader />;
  }

  if (!user) {
    return (
      <LoginView
        requiresAdminSetup={authStatus.requiresAdminSetup}
        adminEmail={authStatus.adminEmail}
        backendOffline={Boolean(authStatus.backendOffline)}
        embeddedMode={Boolean(authStatus.embeddedMode)}
        onRetryConnection={bootstrapSession}
        lang={lang}
        onToggleLang={() => setLang((l) => (l === 'en' ? 'ar' : 'en'))}
        onAuthenticated={async (u) => {
          setUser(u);
          await restoreUserWorkspace(u);
        }}
      />
    );
  }

  // Keep all open tabs mounted so filters, selections, and form drafts persist seamlessly across tab switches
  const isMounted = (mod: NavModule) => openTabs.includes(mod) || activeModule === mod;

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
      <Topbar
        user={user}
        lang={lang}
        onToggleLang={() => setLang((l) => (l === 'en' ? 'ar' : 'en'))}
        activeModule={activeModule}
        openTabs={openTabs}
        onSelectModule={handleSelectModule}
        onCloseTab={handleCloseTab}
        onCloseOtherTabs={handleCloseOtherTabs}
        onCloseAllTabs={handleCloseAllTabs}
        activeWarehouseId={activeWarehouseId}
        onWarehouseChange={setActiveWarehouseId}
        warehouses={warehouses}
        onInspectOrder={setInspectedOrderId}
        onLogout={handleLogout}
      />

      <main className="flex-1 w-full px-3 sm:px-5 py-4 min-w-0">
        {isMounted('invoices_all') && (
          <div className={activeModule === 'invoices_all' ? 'block' : 'hidden'}>
            <InvoicesAllHomeView
              user={user}
              lang={lang}
              activeWarehouseId={activeWarehouseId}
              globalSearch=""
              onNavigate={handleSelectModule}
              onInspectOrder={setInspectedOrderId}
              onPrintOrder={(refs, docType, hint) => handlePrintContextual(refs, docType, hint)}
            />
          </div>
        )}
        {isMounted('dashboard') && (
          <div className={activeModule === 'dashboard' ? 'block' : 'hidden'}>
            <DashboardView
              user={user}
              lang={lang}
              activeWarehouseId={activeWarehouseId}
              onNavigate={handleSelectModule}
              onInspectOrder={setInspectedOrderId}
            />
          </div>
        )}
        {isMounted('sales') && (
          <div className={activeModule === 'sales' ? 'block' : 'hidden'}>
            <SalesOrdersView
              user={user}
              lang={lang}
              activeWarehouseId={activeWarehouseId}
              onInspectOrder={setInspectedOrderId}
              onPrintOrder={(orderNumber, docType) => handlePrintContextual(orderNumber, docType || 'sales_order')}
            />
          </div>
        )}
        {isMounted('crm') && (
          <div className={activeModule === 'crm' ? 'block' : 'hidden'}>
            <CRMView user={user} lang={lang} />
          </div>
        )}
        {isMounted('products') && (
          <div className={activeModule === 'products' ? 'block' : 'hidden'}>
            <ProductsView user={user} lang={lang} />
          </div>
        )}
        {isMounted('operations') && (
          <div className={activeModule === 'operations' ? 'block' : 'hidden'}>
            <OperationsControlView
              user={user}
              lang={lang}
              activeWarehouseId={activeWarehouseId}
              onNavigate={handleSelectModule}
            />
          </div>
        )}
        {isMounted('inventory') && (
          <div className={activeModule === 'inventory' ? 'block' : 'hidden'}>
            <InventoryLedgerView
              user={user}
              lang={lang}
              activeWarehouseId={activeWarehouseId}
              onOpenPrint={(refs, docType, hint) => handlePrintContextual(refs, docType, hint)}
            />
          </div>
        )}
        {isMounted('wms') && (
          <div className={activeModule === 'wms' ? 'block' : 'hidden'}>
            <WMSLocationsView
              user={user}
              lang={lang}
              activeWarehouseId={activeWarehouseId}
              onOpenPrint={(refs, docType, hint) => handlePrintContextual(refs, docType, hint)}
            />
          </div>
        )}
        {isMounted('warehouses_workspace') && (
          <div className={activeModule === 'warehouses_workspace' ? 'block' : 'hidden'}>
            <WarehouseWorkspacesView
              user={user}
              lang={lang}
              onInspectOrder={setInspectedOrderId}
              onPrintPicking={(ordNum) => handlePrintContextual(ordNum, 'picking_list')}
              onNavigate={handleSelectModule}
            />
          </div>
        )}
        {isMounted('transfers') && (
          <div className={activeModule === 'transfers' ? 'block' : 'hidden'}>
            <TransfersView
              user={user}
              lang={lang}
              onPrintTransfer={(trfNum, docType) => handlePrintContextual(trfNum, docType || 'stock_transfer')}
            />
          </div>
        )}
        {isMounted('picking') && (
          <div className={activeModule === 'picking' ? 'block' : 'hidden'}>
            <PickingView
              user={user}
              lang={lang}
              activeWarehouseId={activeWarehouseId}
              onPrintPicking={(ordNum) => handlePrintContextual(ordNum, 'picking_list')}
            />
          </div>
        )}
        {isMounted('packing') && (
          <div className={activeModule === 'packing' ? 'block' : 'hidden'}>
            <PackingStationView
              user={user}
              lang={lang}
              onPrintPacking={(ordNum, docType) => handlePrintContextual(ordNum, docType)}
            />
          </div>
        )}
        {isMounted('shipping') && (
          <div className={activeModule === 'shipping' ? 'block' : 'hidden'}>
            <ShippingView
              user={user}
              lang={lang}
              onPrintBol={(ordNum) => handlePrintContextual(ordNum, 'bill_of_lading')}
            />
          </div>
        )}
        {isMounted('delivery') && (
          <div className={activeModule === 'delivery' ? 'block' : 'hidden'}>
            <DeliveryPODView
              user={user}
              lang={lang}
              onPrintPod={(ordNum) => handlePrintContextual(ordNum, 'pod')}
              onPrintDeliveryPermission={(ordNum) => handlePrintContextual(ordNum, 'delivery_permission')}
            />
          </div>
        )}
        {isMounted('returns') && (
          <div className={activeModule === 'returns' ? 'block' : 'hidden'}>
            <ReturnsView
              user={user}
              lang={lang}
              onPrintRma={(rmaNum) => handlePrintContextual(rmaNum, 'return_receipt')}
            />
          </div>
        )}
        {isMounted('purchasing') && (
          <div className={activeModule === 'purchasing' ? 'block' : 'hidden'}>
            <PurchasingView
              user={user}
              lang={lang}
              onPrintReceivingReport={(poNum, docType) => handlePrintContextual(poNum, docType || 'warehouse_receiving_report')}
            />
          </div>
        )}
        {isMounted('finance') && (
          <div className={activeModule === 'finance' ? 'block' : 'hidden'}>
            <FinanceView
              user={user}
              lang={lang}
              onPrintInvoice={(ordNum, docType, hint) => handlePrintContextual(ordNum, docType, hint)}
            />
          </div>
        )}
        {isMounted('reports') && (
          <div className={activeModule === 'reports' ? 'block' : 'hidden'}>
            <ReportsView
              user={user}
              lang={lang}
              activeWarehouseId={activeWarehouseId}
              onOpenPrint={(refs, docType, hint, docInstanceId) => handlePrintContextual(refs, docType, hint, docInstanceId)}
            />
          </div>
        )}
        {isMounted('admin') && (
          <div className={activeModule === 'admin' ? 'block' : 'hidden'}>
            <AdminView lang={lang} />
          </div>
        )}
        {isMounted('settings') && (
          <div className={activeModule === 'settings' ? 'block' : 'hidden'}>
            <SettingsView lang={lang} />
          </div>
        )}
      </main>

      <OrderDetailModal
        orderId={inspectedOrderId}
        user={user}
        lang={lang}
        onClose={() => setInspectedOrderId(null)}
        onPrintOrder={(ordNum, docType) => handlePrintContextual(ordNum, docType)}
      />

      <ContextualPrintModal
        target={contextualPrintTarget}
        user={user}
        lang={lang}
        onClose={() => setContextualPrintTarget(null)}
      />
    </div>
  );
}
