import React, { useEffect, useState } from 'react';
import { Ban, Download, Eye, FileText, Printer, RefreshCw } from 'lucide-react';
import { apiRequest, exportRowsToCsv } from '../../services/api';
import { getDocumentTemplate } from '../../services/documentTemplates';
import { useTranslation } from '../../services/i18n';
import { buildStandaloneReportHtml, printIsolatedHtml } from '../../services/isolatedPrintEngine';
import { AuthUser, Language } from '../../types';
import { TableSkeleton } from '../ui/LoadingSpinner';
import { StatusIndicator } from '../ui/StatusIndicator';

interface ReportsViewProps {
  user: AuthUser;
  lang: Language;
  activeWarehouseId: string;
  onOpenPrint?: (refs: string | string[], docType: string, titleHint?: string, documentInstanceId?: string) => void;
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
  { id: 'inventory_movements', en: '10. Location & Stock Movement History', ar: '10. سجل حركات المواقع والمخزون', finance: false },
  { id: 'customer_balances', en: '11. Customer AR Balances', ar: '11. أرصدة وحسابات العملاء', finance: true },
  { id: 'revenue_profitability', en: '12. Revenue & Margin Analysis', ar: '12. تحليل الإيرادات والربحية', finance: true },
  { id: 'pending_exceptions', en: '13. Pending Exceptions & Holds', ar: '13. الاستثناءات والطلبات المعلقة', finance: false },
  { id: 'employee_productivity', en: '14. Employee Productivity', ar: '14. إنتاجية الموظفين والأقسام', finance: false },
  { id: 'printing_history', en: '15. Printing Audit History', ar: '15. سجل عمليات الطباعة', finance: false },
  { id: 'audit_summary', en: '16. Security & Audit Trail Summary', ar: '16. ملخص سجل التدقيق والرقابة', finance: false },
];

export const ReportsView: React.FC<ReportsViewProps> = ({ user, lang, activeWarehouseId, onOpenPrint }) => {
  const t = useTranslation(lang);
  const canViewFinanceReports =
    user.permissions.includes('reports.finance') ||
    ['Finance', 'Management', 'Administration'].includes(user.departmentCode);
  const canCancelDocs = user.permissions.includes('documents.cancel') || user.departmentCode === 'Administration';

  const visibleReports = REPORT_CATALOG.filter((r) => !r.finance || canViewFinanceReports);
  const [viewMode, setViewMode] = useState<'reports' | 'documents'>('reports');
  const [selectedReport, setSelectedReport] = useState(visibleReports[0]?.id || 'orders_by_status');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [docInstances, setDocInstances] = useState<Array<Record<string, unknown>>>([]);
  const [docSearch, setDocSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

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

  const loadDocInstances = async () => {
    setLoading(true);
    setError('');
    try {
      const qs = docSearch.trim() ? `?search=${encodeURIComponent(docSearch.trim())}` : '';
      const res = await apiRequest<{ documents: Array<Record<string, unknown>> }>(`/documents${qs}`);
      setDocInstances(res.documents || []);
    } catch (err) {
      setDocInstances([]);
      setError(err instanceof Error ? err.message : 'Failed to load document snapshots');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (viewMode === 'reports') {
      loadReport();
    } else {
      loadDocInstances();
    }
  }, [viewMode, selectedReport, activeWarehouseId]);

  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
  const activeReportMeta = REPORT_CATALOG.find((r) => r.id === selectedReport);

  const handlePrintIsolatedReport = async () => {
    if (rows.length === 0 || printing) return;
    setPrinting(true);
    setError('');
    try {
      const filtersSummary = [
        activeWarehouseId ? `Warehouse: ${activeWarehouseId}` : 'All Warehouses',
        dateFrom ? `From: ${dateFrom}` : '',
        dateTo ? `To: ${dateTo}` : '',
      ]
        .filter(Boolean)
        .join(' · ');

      const html = buildStandaloneReportHtml({
        title: activeReportMeta ? (lang === 'ar' ? activeReportMeta.ar : activeReportMeta.en) : selectedReport,
        subtitle: lang === 'ar' ? 'تقرير تشغيلي مطبوع عبر محرك المستندات المعزول (A4 أفقي)' : 'Isolated Enterprise Report Printout (A4 Landscape)',
        columns,
        rows: rows as Array<Record<string, any>>,
        lang,
        preparedBy: user.name,
        filtersSummary,
      });
      await printIsolatedHtml(html);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to print report');
    } finally {
      setPrinting(false);
    }
  };

  const handleCancelDocument = async (id: string, docNumber: string) => {
    setError('');
    setMsg('');
    try {
      await apiRequest(`/documents/${encodeURIComponent(id)}/cancel`, {
        method: 'POST',
        body: { reason: `Cancelled from Document Registry by ${user.name}` },
      });
      setMsg(lang === 'ar' ? `تم إلغاء المستند ${docNumber}.` : `Document ${docNumber} cancelled.`);
      loadDocInstances();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel document');
    }
  };

  return (
    <div className="w-full space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4">
          <div>
            <h1 className="text-xl font-bold text-[#0F172A] tracking-tight">{t.navReports}</h1>
            <p className="text-xs text-[#64748B] mt-0.5">
              {lang === 'ar'
                ? 'تقارير تشغيلية ومالية مع محرك طباعة معزول وسجل المستندات الرسمية الثابتة'
                : 'Operational & financial reports with isolated A4 document printing & immutable document snapshot registry'}
            </p>
          </div>
          <div className="inline-flex border border-[#E2E8F0] rounded-lg bg-[#FFFFFF] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('reports')}
              className={`px-3 py-1.5 rounded-md font-medium ${
                viewMode === 'reports' ? 'bg-[#0F172A] text-white' : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              {lang === 'ar' ? 'التقارير (16)' : 'Enterprise Reports (16)'}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('documents')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium ${
                viewMode === 'documents' ? 'bg-[#0F172A] text-white' : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'سجل المستندات الرسمية' : 'Document Registry'}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenPrint && user.permissions.includes('print.execute') && (
            <button
              type="button"
              onClick={() => onOpenPrint(activeWarehouseId || 'ALL', 'stock_transaction_report', activeWarehouseId || 'All Warehouses')}
              className="inline-flex items-center gap-1.5 px-3 h-9 text-xs font-medium rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F8FAFC] text-[#0F172A]"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'تقرير حركات المواقع' : 'Stock Transaction Report'}</span>
            </button>
          )}
          {viewMode === 'reports' && (
            <>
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
                disabled={rows.length === 0 || printing}
                onClick={handlePrintIsolatedReport}
                className="inline-flex items-center gap-1.5 px-3.5 h-9 text-xs font-medium rounded-lg bg-[#0F172A] text-white hover:bg-[#1E293B] shadow-xs disabled:opacity-40"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{t.print}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {error && <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-[#DC2626]">{error}</div>}
      {msg && <div className="p-3 rounded-lg border border-[#BBF7D0] bg-[#DCFCE7] text-xs text-[#166534]">{msg}</div>}

      {viewMode === 'reports' ? (
        <>
          <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-3 flex flex-wrap items-end gap-3 text-xs shadow-xs">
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

          <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden shadow-xs">
            <div className="px-4 py-3 border-b border-[#E5E7EB] flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#0F172A]">
                {activeReportMeta?.[lang === 'ar' ? 'ar' : 'en']}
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
        </>
      ) : (
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">
                {lang === 'ar' ? 'سجل المستندات الرسمية والنسخ الثابتة' : 'Immutable Document Instances & Print History'}
              </h2>
              <p className="text-[11px] text-[#64748B]">
                {lang === 'ar'
                  ? 'كل مستند يتم إنشاؤه يحفظ لقطة ثابتة للمواقع والكميات لا تتغير لاحقاً'
                  : 'Every generated document preserves an immutable historical snapshot of locations and quantities'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={docSearch}
                onChange={(e) => setDocSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && loadDocInstances()}
                placeholder={lang === 'ar' ? 'بحث برقم المستند أو المرجع...' : 'Search doc # or ref...'}
                className="h-8 px-2.5 text-xs border border-[#E2E8F0] rounded-lg bg-white"
              />
              <button
                type="button"
                onClick={loadDocInstances}
                className="inline-flex items-center gap-1 h-8 px-3 text-xs font-medium border border-[#E2E8F0] rounded-lg bg-white hover:bg-[#F1F5F9]"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>{t.refresh}</span>
              </button>
            </div>
          </div>
          <div className="overflow-x-auto w-full">
            <table className="w-full text-xs">
              <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-4 py-2.5 text-start font-semibold">Doc #</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'نوع المستند' : 'Document Type'}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'المرجع' : 'Reference #'}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'التنسيق' : 'Layout'}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t.status}</th>
                  <th className="px-4 py-2.5 text-end font-semibold">{lang === 'ar' ? 'مرات الطباعة' : 'Prints'}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'أصدر بواسطة' : 'Generated By'}</th>
                  <th className="px-4 py-2.5 text-end font-semibold">{t.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {docInstances.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-[#64748B]">
                      {lang === 'ar' ? 'لا توجد نسخ مستندات محفوظة بعد.' : 'No locked document snapshots generated yet.'}
                    </td>
                  </tr>
                ) : (
                  docInstances.map((d) => {
                    const tpl = getDocumentTemplate(String(d.document_type));
                    return (
                      <tr key={String(d.id)} className="hover:bg-[#F8FAFC]">
                        <td className="px-4 py-2.5 font-mono font-semibold text-[#0F172A]">{String(d.document_number)}</td>
                        <td className="px-4 py-2.5">{lang === 'ar' ? tpl.ar : tpl.en}</td>
                        <td className="px-4 py-2.5 font-mono text-[#334155]">{String(d.reference_number)}</td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-[#64748B]">
                          {String(d.paper_size)} {String(d.orientation)}
                        </td>
                        <td className="px-4 py-2.5"><StatusIndicator status={String(d.status)} /></td>
                        <td className="px-4 py-2.5 text-end tabular-nums font-semibold">{String(d.print_attempts || 0)}</td>
                        <td className="px-4 py-2.5 text-[#64748B]">
                          <div>{String(d.generated_by_name)}</div>
                          <div className="text-[10px] tabular-nums">{String(d.generated_at)}</div>
                        </td>
                        <td className="px-4 py-2.5 text-end">
                          <div className="inline-flex items-center gap-1.5">
                            {onOpenPrint && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenPrint(
                                    String(d.reference_number),
                                    String(d.document_type),
                                    String(d.document_number),
                                    String(d.id)
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E2E8F0] bg-white hover:bg-[#F1F5F9] text-[#0F172A] font-medium"
                              >
                                <Eye className="w-3 h-3" />
                                <span>{lang === 'ar' ? 'عرض / طباعة' : 'View / Print'}</span>
                              </button>
                            )}
                            {canCancelDocs && String(d.status) !== 'Cancelled' && (
                              <button
                                type="button"
                                onClick={() => handleCancelDocument(String(d.id), String(d.document_number))}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#FECACA] bg-[#FEE2E2] text-[#991B1B] font-medium hover:bg-[#FECACA]"
                              >
                                <Ban className="w-3 h-3" />
                                <span>{lang === 'ar' ? 'إلغاء' : 'Cancel'}</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
