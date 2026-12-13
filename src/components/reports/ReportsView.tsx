import React, { useEffect, useState } from 'react';
import { Download, Printer, RefreshCw } from 'lucide-react';
import { apiRequest, exportRowsToCsv } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';
import { TableSkeleton } from '../ui/LoadingSpinner';

interface ReportsViewProps {
  user: AuthUser;
  lang: Language;
  activeWarehouseId: string;
}

const REPORT_CATALOG = [
  { id: 'daily_sales', en: '1. Daily Sales Summary', ar: '1. ملخص المبيعات اليومية', finance: true },
  { id: 'orders_by_status', en: '2. Orders by Status', ar: '2. أوامر البيع حسب الحالة', finance: false },
  { id: 'warehouse_inventory', en: '3. Warehouse Inventory & Valuation', ar: '3. مخزون المستودعات والتقييم', finance: false },
  { id: 'low_stock_shortage', en: '4. Low Stock & Reorder Alert', ar: '4. نواقص المخزون ونقطة إعادة الطلب', finance: false },
  { id: 'picking_performance', en: '5. Picking Performance Report', ar: '5. أداء التجهيز والانتقاء', finance: false },
  { id: 'packing_performance', en: '6. Packing & Carton Report', ar: '6. أداء التعبئة والطرود', finance: false },
  { id: 'shipping_performance', en: '7. Shipping & Carrier Report', ar: '7. أداء الشحن والناقلين', finance: false },
  { id: 'delivery_status', en: '8. Proof of Delivery (POD) Report', ar: '8. تقارير إثبات التسليم (POD)', finance: false },
  { id: 'returns_rma', en: '9. Returns & Quarantine RMA', ar: '9. تقارير المرتجعات والحجر', finance: false },
  { id: 'inventory_movements', en: '10. Inventory Movements Ledger', ar: '10. حركات المخزون التفصيلية', finance: false },
  { id: 'customer_balances', en: '11. Customer AR Balances', ar: '11. أرصدة وحسابات العملاء', finance: true },
  { id: 'revenue_profitability', en: '12. Revenue & Margin Analysis', ar: '12. تحليل الإيرادات والربحية', finance: true },
  { id: 'pending_exceptions', en: '13. Pending Exceptions & Holds', ar: '13. الاستثناءات والطلبات المعلقة', finance: false },
  { id: 'employee_productivity', en: '14. Employee Productivity', ar: '14. إنتاجية الموظفين والأقسام', finance: false },
  { id: 'printing_history', en: '15. Printing Audit History', ar: '15. سجل عمليات الطباعة', finance: false },
  { id: 'audit_summary', en: '16. Security & Audit Trail Summary', ar: '16. ملخص سجل التدقيق والرقابة', finance: false },
];

export const ReportsView: React.FC<ReportsViewProps> = ({ user, lang, activeWarehouseId }) => {
  const t = useTranslation(lang);
  const canViewFinanceReports =
    user.permissions.includes('reports.finance') ||
    ['Finance', 'Management', 'Administration'].includes(user.departmentCode);

  const visibleReports = REPORT_CATALOG.filter((r) => !r.finance || canViewFinanceReports);
  const [selectedReport, setSelectedReport] = useState(visibleReports[0]?.id || 'orders_by_status');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const loadReport = async (repId = selectedReport) => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (activeWarehouseId) qs.set('warehouseId', activeWarehouseId);
      if (dateFrom) qs.set('dateFrom', dateFrom);
      if (dateTo) qs.set('dateTo', dateTo);
      const res = await apiRequest<{ rows: Array<Record<string, unknown>> }>(`/reports/${repId}?${qs.toString()}`);
      setRows(res.rows || []);
    } catch (err) {
      setRows([]);
      setError(err instanceof Error ? err.message : 'Failed to load report');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReport();
  }, [selectedReport, activeWarehouseId]);

  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];

  return (
    <div className="w-full space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0F172A] tracking-tight">{t.navReports}</h1>
          <p className="text-xs text-[#64748B] mt-0.5">
            {lang === 'ar'
              ? '16 تقريرًا تشغيليًا وماليًا مباشرًا من قاعدة البيانات الموحدة مع تصدير CSV والطباعة'
              : '16 real-time SQLite operational and financial reports with RBAC protection & CSV/Print export'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={rows.length === 0}
            onClick={() => exportRowsToCsv(`${selectedReport}.csv`, rows)}
            className="inline-flex items-center gap-1.5 px-3 h-9 text-xs font-medium rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] hover:bg-[#F8FAFC] disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t.exportCsv}</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 h-9 text-xs font-medium rounded-lg bg-[#0F172A] text-white hover:bg-[#1E293B] shadow-xs"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>{t.print}</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="no-print bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-3 flex flex-wrap items-end gap-3 text-xs shadow-xs">
        <div className="min-w-64 flex-1 sm:flex-initial">
          <label className="block font-medium text-[#0F172A] mb-1">{lang === 'ar' ? 'اختر التقرير' : 'Select Report'}</label>
          <select
            value={selectedReport}
            onChange={(e) => setSelectedReport(e.target.value)}
            className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded-lg bg-[#FFFFFF]"
          >
            {visibleReports.map((r) => (
              <option key={r.id} value={r.id}>{lang === 'ar' ? r.ar : r.en}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block font-medium text-[#0F172A] mb-1">{lang === 'ar' ? 'من تاريخ' : 'From Date'}</label>
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="px-2.5 py-1.5 border border-[#E5E7EB] rounded-lg" />
        </div>
        <div>
          <label className="block font-medium text-[#0F172A] mb-1">{lang === 'ar' ? 'إلى تاريخ' : 'To Date'}</label>
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="px-2.5 py-1.5 border border-[#E5E7EB] rounded-lg" />
        </div>
        <button
          type="button"
          onClick={() => loadReport()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E5E7EB] font-medium hover:bg-[#F1F5F9]"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{t.refresh}</span>
        </button>
      </div>

      {error && <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-[#DC2626]">{error}</div>}

      <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden shadow-xs">
        <div className="px-4 py-3 border-b border-[#E5E7EB] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#0F172A]">
            {REPORT_CATALOG.find((r) => r.id === selectedReport)?.[lang === 'ar' ? 'ar' : 'en']}
          </h2>
          <span className="text-xs text-[#64748B] tabular-nums">{rows.length} rows</span>
        </div>
        <div className="overflow-x-auto w-full">
          <table className="w-full text-xs">
            <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E5E7EB]">
              <tr>
                {columns.map((col) => (
                  <th key={col} className="px-4 py-2.5 text-start font-semibold uppercase tracking-wider text-[11px]">
                    {col.replace(/_/g, ' ')}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {loading && rows.length === 0 ? (
                <TableSkeleton cols={Math.max(4, columns.length)} rows={6} />
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={Math.max(1, columns.length)} className="px-4 py-8 text-center text-[#64748B]">
                    {t.noRecords}
                  </td>
                </tr>
              ) : (
                rows.map((r, i) => (
                  <tr key={i} className="hover:bg-[#F8FAFC]">
                    {columns.map((col) => {
                      const val = r[col];
                      const display = val === null || val === undefined ? '—' : typeof val === 'number' ? val.toLocaleString('en-US') : String(val);
                      return (
                        <td key={col} className="px-4 py-2 tabular-nums text-[#0F172A]">
                          {display}
                        </td>
                      );
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
