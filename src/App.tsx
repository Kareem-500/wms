/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { apiRequest, isEmbeddedMode, setAuthToken, setOnUnauthorized } from './services/api';
import { AuthUser, Language, NavModule } from './types';
import { LoginView } from './components/auth/LoginView';
import { Topbar } from './components/layout/Topbar';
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

export default function App() {
  const [lang, setLang] = useState<Language>('en');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authStatus, setAuthStatus] = useState<{
    requiresAdminSetup: boolean;
    adminEmail: string;
    backendOffline?: boolean;
    embeddedMode?: boolean;
  } | null>(null);
  const [activeModule, setActiveModule] = useState<NavModule>('invoices_all');
  const [activeWarehouseId, setActiveWarehouseId] = useState('');
  const [warehouses, setWarehouses] = useState<Array<{ id: string; code: string; name: string; name_ar: string }>>([]);
  const [globalSearch, setGlobalSearch] = useState('');
  const [inspectedOrderId, setInspectedOrderId] = useState<string | null>(null);
  const [contextualPrintTarget, setContextualPrintTarget] = useState<ContextualPrintTarget | null>(null);

  useEffect(() => {
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = lang;
  }, [lang]);

  const checkStatus = async () => {
    try {
      const st = await apiRequest<{ requiresAdminSetup: boolean; adminEmail?: string }>('/auth/status');
      setAuthStatus({
        requiresAdminSetup: Boolean(st.requiresAdminSetup),
        adminEmail: st.adminEmail || 'admin@apt-corp.com',
        backendOffline: false,
        embeddedMode: isEmbeddedMode(),
      });
    } catch {
      setAuthStatus({ requiresAdminSetup: false, adminEmail: 'admin@apt-corp.com', backendOffline: true, embeddedMode: false });
    }
  };

  useEffect(() => {
    checkStatus();
    setOnUnauthorized(() => {
      setUser(null);
      checkStatus();
    });
  }, []);

  useEffect(() => {
    if (!user) return;
    apiRequest<{ warehouses: Array<{ id: string; code: string; name: string; name_ar: string }> }>('/warehouses')
      .then((res) => setWarehouses(res.warehouses || []))
      .catch(() => setWarehouses([]));
  }, [user]);

  const handleLogout = async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
    checkStatus();
  };

  const handlePrintContextual = (refs: string | string[], docType: string, titleHint?: string) => {
    const refArray = Array.isArray(refs) ? refs : [refs];
    if (refArray.length === 0) return;
    setContextualPrintTarget({ docType, refs: refArray, titleHint });
  };

  if (!authStatus) {
    return (
      <div className="min-h-screen bg-[#F4F6F9] flex items-center justify-center text-xs text-[#64748B]">
        Initializing APT ERP + WMS...
      </div>
    );
  }

  if (!user) {
    return (
      <LoginView
        requiresAdminSetup={authStatus.requiresAdminSetup}
        adminEmail={authStatus.adminEmail}
        backendOffline={Boolean(authStatus.backendOffline)}
        embeddedMode={Boolean(authStatus.embeddedMode)}
        onRetryConnection={checkStatus}
        lang={lang}
        onToggleLang={() => setLang((l) => (l === 'en' ? 'ar' : 'en'))}
        onAuthenticated={(u) => {
          setUser(u);
          setActiveModule('invoices_all');
        }}
      />
    );
  }

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="min-h-screen bg-[#F4F6F9] text-[#0F172A] flex flex-col">
      <Topbar
        user={user}
        lang={lang}
        onToggleLang={() => setLang((l) => (l === 'en' ? 'ar' : 'en'))}
        activeModule={activeModule}
        onSelectModule={setActiveModule}
        activeWarehouseId={activeWarehouseId}
        onWarehouseChange={setActiveWarehouseId}
        warehouses={warehouses}
        globalSearch={globalSearch}
        onGlobalSearchChange={setGlobalSearch}
        onLogout={handleLogout}
      />

      <main className="flex-1 w-full px-4 sm:px-6 py-5 min-w-0">
          {activeModule === 'invoices_all' && (
            <InvoicesAllHomeView
              user={user}
              lang={lang}
              activeWarehouseId={activeWarehouseId}
              globalSearch={globalSearch}
              onNavigate={setActiveModule}
              onInspectOrder={setInspectedOrderId}
              onPrintOrder={(refs, docType, hint) => handlePrintContextual(refs, docType, hint)}
            />
          )}
          {activeModule === 'dashboard' && (
            <DashboardView
              user={user}
              lang={lang}
              activeWarehouseId={activeWarehouseId}
              onNavigate={setActiveModule}
              onInspectOrder={setInspectedOrderId}
            />
          )}
          {activeModule === 'sales' && (
            <SalesOrdersView
              user={user}
              lang={lang}
              activeWarehouseId={activeWarehouseId}
              onInspectOrder={setInspectedOrderId}
              onPrintOrder={(orderNumber, docType) => handlePrintContextual(orderNumber, docType || 'sales_order')}
            />
          )}
          {activeModule === 'crm' && <CRMView user={user} lang={lang} />}
          {activeModule === 'products' && <ProductsView user={user} lang={lang} />}
          {activeModule === 'operations' && (
            <OperationsControlView
              user={user}
              lang={lang}
              activeWarehouseId={activeWarehouseId}
              onNavigate={setActiveModule}
            />
          )}
          {activeModule === 'inventory' && (
            <InventoryLedgerView user={user} lang={lang} activeWarehouseId={activeWarehouseId} />
          )}
          {activeModule === 'wms' && (
            <WMSLocationsView user={user} lang={lang} activeWarehouseId={activeWarehouseId} />
          )}
          {activeModule === 'warehouses_workspace' && (
            <WarehouseWorkspacesView
              user={user}
              lang={lang}
              onInspectOrder={setInspectedOrderId}
              onPrintPicking={(ordNum) => handlePrintContextual(ordNum, 'picking_list')}
              onNavigate={setActiveModule}
            />
          )}
          {activeModule === 'transfers' && (
            <TransfersView
              user={user}
              lang={lang}
              onPrintTransfer={(trfNum) => handlePrintContextual(trfNum, 'stock_transfer')}
            />
          )}
          {activeModule === 'picking' && (
            <PickingView
              user={user}
              lang={lang}
              activeWarehouseId={activeWarehouseId}
              onPrintPicking={(ordNum) => handlePrintContextual(ordNum, 'picking_list')}
            />
          )}
          {activeModule === 'packing' && (
            <PackingStationView
              user={user}
              lang={lang}
              onPrintPacking={(ordNum, docType) => handlePrintContextual(ordNum, docType)}
            />
          )}
          {activeModule === 'shipping' && (
            <ShippingView
              user={user}
              lang={lang}
              onPrintBol={(ordNum) => handlePrintContextual(ordNum, 'bill_of_lading')}
            />
          )}
          {activeModule === 'delivery' && (
            <DeliveryPODView
              user={user}
              lang={lang}
              onPrintPod={(ordNum) => handlePrintContextual(ordNum, 'delivery_note')}
            />
          )}
          {activeModule === 'returns' && (
            <ReturnsView
              user={user}
              lang={lang}
              onPrintRma={(rmaNum) => handlePrintContextual(rmaNum, 'return_receipt')}
            />
          )}
          {activeModule === 'purchasing' && <PurchasingView user={user} lang={lang} />}
          {activeModule === 'finance' && (
            <FinanceView user={user} lang={lang} onPrintInvoice={(ordNum, docType) => handlePrintContextual(ordNum, docType)} />
          )}
          {activeModule === 'reports' && (
            <ReportsView user={user} lang={lang} activeWarehouseId={activeWarehouseId} />
          )}
          {activeModule === 'admin' && <AdminView lang={lang} />}
          {activeModule === 'settings' && <SettingsView lang={lang} />}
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
