import React from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  Boxes,
  Building2,
  CheckSquare,
  ClipboardCheck,
  DatabaseBackup,
  FileSpreadsheet,
  LayoutDashboard,
  MapPin,
  Package,
  PackageCheck,
  RotateCcw,
  ScanBarcode,
  Shield,
  ShoppingBag,
  ShoppingCart,
  Truck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language, NavModule } from '../../types';

interface SidebarProps {
  activeModule: NavModule;
  onSelectModule: (mod: NavModule) => void;
  user: AuthUser;
  lang: Language;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

interface NavItem {
  id: NavModule;
  label: string;
  icon: React.FC<{ className?: string }>;
  requiredPerm?: string;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeModule,
  onSelectModule,
  user,
  lang,
  mobileOpen,
  onCloseMobile,
}) => {
  const t = useTranslation(lang);
  const hasPerm = (p?: string) => !p || user.permissions.includes(p);

  const groups: Array<{ title: string; items: NavItem[] }> = [
    {
      title: lang === 'ar' ? 'الرئيسية والمتابعة' : 'Workspace',
      items: [
        { id: 'invoices_all', label: t.navInvoicesAll, icon: FileSpreadsheet },
        { id: 'dashboard', label: t.navDashboard, icon: LayoutDashboard },
      ],
    },
    {
      title: lang === 'ar' ? 'المبيعات والعمليات' : 'Commercial & Operations',
      items: [
        { id: 'sales', label: t.navSales, icon: ShoppingCart, requiredPerm: 'orders.read' },
        { id: 'crm', label: t.navCRM, icon: Users, requiredPerm: 'customers.read' },
        { id: 'products', label: t.navProducts, icon: Package, requiredPerm: 'products.read' },
        { id: 'operations', label: t.navOperations, icon: ClipboardCheck, requiredPerm: 'operations.review' },
      ],
    },
    {
      title: lang === 'ar' ? 'المستودعات والتنفيذ (أنشاص 1-4)' : 'Warehouse & Fulfillment (Anshas 1–4)',
      items: [
        { id: 'warehouses_workspace', label: t.navWarehousesWorkspace, icon: Building2, requiredPerm: 'warehouse.read' },
        { id: 'picking', label: t.navPicking, icon: PackageCheck, requiredPerm: 'warehouse.read' },
        { id: 'inventory', label: t.navInventory, icon: Boxes, requiredPerm: 'warehouse.read' },
        { id: 'wms', label: t.navWMS, icon: MapPin, requiredPerm: 'warehouse.read' },
        { id: 'transfers', label: t.navTransfers, icon: ArrowLeftRight, requiredPerm: 'warehouse.read' },
        { id: 'packing', label: t.navPacking, icon: ScanBarcode, requiredPerm: 'packing.execute' },
        { id: 'shipping', label: t.navShipping, icon: Truck },
        { id: 'delivery', label: t.navDelivery, icon: CheckSquare },
        { id: 'returns', label: t.navReturns, icon: RotateCcw },
        { id: 'purchasing', label: t.navPurchasing, icon: ShoppingBag },
      ],
    },
    {
      title: lang === 'ar' ? 'المالية والتقارير والإدارة' : 'Finance, Reports & Admin',
      items: [
        { id: 'finance', label: t.navFinance, icon: Wallet, requiredPerm: 'finance.read' },
        { id: 'reports', label: t.navReports, icon: BarChart3, requiredPerm: 'reports.read' },
        { id: 'admin', label: t.navAdmin, icon: Shield, requiredPerm: 'admin.users' },
        { id: 'settings', label: t.navSettings, icon: DatabaseBackup, requiredPerm: 'admin.users' },
      ],
    },
  ];

  const navBody = (
    <div className="h-full flex flex-col bg-[#FFFFFF] border-e border-[#E5E7EB] w-64">
      <div className="h-14 px-4 border-b border-[#E5E7EB] flex items-center justify-between shrink-0">
        <div>
          <div className="text-sm font-bold tracking-tight text-[#172033]">APT ERP + WMS</div>
          <div className="text-[11px] text-[#64748B]">{lang === 'ar' ? 'المنظومة الموحدة' : 'Unified Platform'}</div>
        </div>
        <button type="button" onClick={onCloseMobile} className="lg:hidden p-1 text-[#64748B] hover:text-[#172033]">
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto py-3 px-2.5 space-y-5">
        {groups.map((grp) => {
          const visible = grp.items.filter((it) => hasPerm(it.requiredPerm));
          if (visible.length === 0) return null;
          return (
            <div key={grp.title}>
              <div className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                {grp.title}
              </div>
              <div className="space-y-0.5">
                {visible.map((item) => {
                  const Icon = item.icon;
                  const active = activeModule === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onSelectModule(item.id);
                        onCloseMobile();
                      }}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded text-xs font-medium transition-colors text-start ${
                        active
                          ? 'bg-[#F7F8FA] text-[#2563EB] font-semibold'
                          : 'text-[#172033] hover:bg-[#F7F8FA]'
                      }`}
                    >
                      <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#2563EB]' : 'text-[#64748B]'}`} />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>
    </div>
  );

  return (
    <>
      <aside className="no-print hidden lg:block shrink-0">{navBody}</aside>
      {mobileOpen && (
        <div className="no-print fixed inset-0 z-40 lg:hidden flex">
          <div className="relative z-50 h-full">{navBody}</div>
          <div className="flex-1 bg-slate-900/35" onClick={onCloseMobile} />
        </div>
      )}
    </>
  );
};
