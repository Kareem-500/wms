import React, { useEffect, useState } from 'react';
import { Calendar, CheckCircle2, DollarSign, FileText, Printer, RefreshCw, X } from 'lucide-react';
import { apiRequest, formatMoney } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';
import { ButtonSpinner, TableSkeleton } from '../ui/LoadingSpinner';
import { StatusIndicator } from '../ui/StatusIndicator';

interface FinanceViewProps {
  user: AuthUser;
  lang: Language;
  onPrintInvoice: (orderNumber: string | string[], docType: string, titleHint?: string) => void;
}

export const FinanceView: React.FC<FinanceViewProps> = ({ user, lang, onPrintInvoice }) => {
  const t = useTranslation(lang);
  const [tab, setTab] = useState<'invoices' | 'accounts' | 'journal' | 'balances'>('invoices');
  const [data, setData] = useState<{
    invoices: Array<Record<string, unknown>>;
    accounts: Array<Record<string, unknown>>;
    journalEntries: Array<Record<string, unknown>>;
    customerBalances: Array<Record<string, unknown>>;
    closableOrders: Array<Record<string, unknown>>;
  }>({ invoices: [], accounts: [], journalEntries: [], customerBalances: [], closableOrders: [] });
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [payTarget, setPayTarget] = useState<Record<string, unknown> | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [selectedInvoiceRefs, setSelectedInvoiceRefs] = useState<string[]>([]);
  const [holidayFilter, setHolidayFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<typeof data>('/finance/summary');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Access restricted');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const filteredInvoices = data.invoices.filter((inv) => {
    if (holidayFilter !== 'ALL' && String(inv.customer_weekly_holiday || 'Friday') !== holidayFilter) return false;
    if (statusFilter !== 'ALL' && String(inv.payment_status || '') !== statusFilter) return false;
    return true;
  });

  const allSelected =
    filteredInvoices.length > 0 &&
    filteredInvoices.every((inv) => selectedInvoiceRefs.includes(String(inv.sales_order_number)));

  const toggleSelectAll = () => {
    if (allSelected) {
      const visible = new Set(filteredInvoices.map((i) => String(i.sales_order_number)));
      setSelectedInvoiceRefs((prev) => prev.filter((r) => !visible.has(r)));
    } else {
      const merged = new Set([
        ...selectedInvoiceRefs,
        ...filteredInvoices.map((i) => String(i.sales_order_number)),
      ]);
      setSelectedInvoiceRefs(Array.from(merged));
    }
  };

  const toggleSelectInvoice = (orderRef: string) => {
    setSelectedInvoiceRefs((prev) =>
      prev.includes(orderRef) ? prev.filter((r) => r !== orderRef) : [...prev, orderRef]
    );
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      await apiRequest(`/finance/invoices/${payTarget.id}/payment`, {
        method: 'POST',
        body: { amount: payAmount },
      });
      setPayTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCloseOrder = async (orderId: string) => {
    if (submitting) return;
    setSubmitting(true);
    setError('');
    try {
      await apiRequest(`/finance/orders/${orderId}/close`, { method: 'POST' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to close order');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="w-full space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0F172A] tracking-tight">{t.navFinance}</h1>
          <p className="text-xs text-[#64748B] mt-0.5">
            {lang === 'ar'
              ? 'الفواتير الضريبية، الطباعة المجمعة للفواتير، التحصيل، أرصدة العملاء، والقيود المحاسبية'
              : 'Sales Invoices, Batch Invoice Printing, Customer Balances, Chart of Accounts & Double-Entry GL'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {tab === 'invoices' && selectedInvoiceRefs.length > 0 && user.permissions.includes('print.execute') && (
            <button
              type="button"
              onClick={() =>
                onPrintInvoice(
                  selectedInvoiceRefs,
                  'customer_invoice',
                  `${lang === 'ar' ? 'طباعة مجمعة للفواتير' : 'Batch Customer Invoices'} (${selectedInvoiceRefs.length})`
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 h-9 text-xs font-semibold rounded-lg bg-[#0F172A] text-white hover:bg-[#1E293B]"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>
                {lang === 'ar'
                  ? `طباعة الفواتير المحددة (${selectedInvoiceRefs.length})`
                  : `Batch Print Invoices (${selectedInvoiceRefs.length})`}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 h-9 text-xs font-medium border border-[#E2E8F0] rounded-lg bg-[#FFFFFF] hover:bg-[#F8FAFC]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t.refresh}</span>
          </button>
        </div>
      </div>

      {error && <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-[#991B1B]">{error}</div>}

      {/* Tabs & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl p-2">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'invoices', label: lang === 'ar' ? 'الفواتير والتحصيل' : 'Invoices & Settlements' },
            { id: 'balances', label: lang === 'ar' ? 'أرصدة العملاء' : 'Customer Balances' },
            { id: 'accounts', label: lang === 'ar' ? 'شجرة الحسابات' : 'Chart of Accounts' },
            { id: 'journal', label: lang === 'ar' ? 'دفتر اليومية العام' : 'Double-Entry Journal' },
          ].map((tb) => (
            <button
              key={tb.id}
              type="button"
              onClick={() => setTab(tb.id as typeof tab)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                tab === tb.id ? 'bg-[#0F172A] text-white' : 'bg-[#F8FAFC] text-[#0F172A] hover:bg-[#F1F5F9]'
              }`}
            >
              {tb.label}
            </button>
          ))}
        </div>

        {tab === 'invoices' && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={holidayFilter}
              onChange={(e) => setHolidayFilter(e.target.value)}
              className="h-8 px-2.5 border border-[#E2E8F0] rounded-lg bg-[#FFFFFF] text-[#334155]"
            >
              <option value="ALL">{lang === 'ar' ? 'عطلة العميل: الكل' : 'Customer Holiday: All'}</option>
              {['Friday', 'Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'].map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-8 px-2.5 border border-[#E2E8F0] rounded-lg bg-[#FFFFFF] text-[#334155]"
            >
              <option value="ALL">{lang === 'ar' ? 'حالة الدفع: الكل' : 'Payment Status: All'}</option>
              <option value="Paid">Paid</option>
              <option value="Partial">Partial</option>
              <option value="Unpaid">Unpaid</option>
            </select>
            {selectedInvoiceRefs.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedInvoiceRefs([])}
                className="h-8 px-2.5 text-xs text-[#991B1B] hover:bg-[#FEE2E2] rounded-lg font-medium"
              >
                {lang === 'ar' ? 'مسح التحديد' : 'Clear Selection'}
              </button>
            )}
          </div>
        )}
      </div>

      {tab === 'invoices' && (
        <div className="space-y-4">
          <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl overflow-hidden">
            <div className="overflow-x-auto w-full">
              <table className="w-full text-xs">
                <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="px-3 py-2.5 text-start w-10">
                      <input type="checkbox" checked={allSelected} onChange={toggleSelectAll} aria-label="Select all invoices" />
                    </th>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.invoiceNo}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">Type</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.orderNo}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.customer}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'عطلة العميل' : 'Customer Holiday'}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">Total</th>
                    <th className="px-4 py-2.5 text-start font-semibold">Paid</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.status}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {loading && data.invoices.length === 0 ? (
                    <TableSkeleton cols={10} rows={5} />
                  ) : filteredInvoices.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-[#64748B]">{t.noRecords}</td>
                    </tr>
                  ) : (
                    filteredInvoices.map((inv) => {
                      const remaining = Number(inv.total_amount) - Number(inv.paid_amount);
                      const orderRef = String(inv.sales_order_number);
                      const checked = selectedInvoiceRefs.includes(orderRef);
                      return (
                        <tr key={String(inv.id)} className={checked ? 'bg-[#F8FAFC]' : 'hover:bg-[#F8FAFC]'}>
                          <td className="px-3 py-2.5">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSelectInvoice(orderRef)}
                              aria-label={`Select ${inv.invoice_number}`}
                            />
                          </td>
                          <td className="px-4 py-2.5 font-mono font-semibold text-[#0F172A]">{String(inv.invoice_number)}</td>
                          <td className="px-4 py-2.5 text-[#64748B]">{String(inv.invoice_type)}</td>
                          <td className="px-4 py-2.5 font-mono text-[#0F172A]">{orderRef}</td>
                          <td className="px-4 py-2.5">{lang === 'ar' ? String(inv.customer_name_ar) : String(inv.customer_name)}</td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1 text-[#334155]">
                              <Calendar className="w-3 h-3 text-[#64748B]" />
                              <span>{String(inv.customer_weekly_holiday || 'Friday')}</span>
                            </span>
                          </td>
                          <td className="px-4 py-2.5 tabular-nums font-semibold">{formatMoney(inv.total_amount)}</td>
                          <td className="px-4 py-2.5 tabular-nums text-[#166534]">{formatMoney(inv.paid_amount)}</td>
                          <td className="px-4 py-2.5"><StatusIndicator status={String(inv.payment_status)} /></td>
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-1.5">
                              {remaining > 0.01 && user.permissions.includes('finance.write') && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPayTarget(inv);
                                    setPayAmount(Math.round(remaining * 100) / 100);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#166534] text-white font-medium hover:bg-[#14532D]"
                                >
                                  <DollarSign className="w-3 h-3" />
                                  <span>{lang === 'ar' ? 'تحصيل' : 'Pay'}</span>
                                </button>
                              )}
                              {user.permissions.includes('print.execute') && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onPrintInvoice(
                                      orderRef,
                                      inv.invoice_type === 'Pro Forma Invoice' ? 'proforma_invoice' : 'customer_invoice'
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#E2E8F0] rounded-lg hover:bg-[#F8FAFC] text-[#0F172A]"
                                >
                                  <FileText className="w-3 h-3" />
                                  <span>{lang === 'ar' ? 'طباعة' : 'Print'}</span>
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

          {data.closableOrders.length > 0 && user.permissions.includes('finance.write') && (
            <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-[#E2E8F0]">
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  {lang === 'ar' ? 'طلبات جاهزة للإغلاق النهائي (Closed)' : 'Delivered/Settled Orders Ready for Financial Close'}
                </h2>
              </div>
              <div className="divide-y divide-[#E2E8F0]">
                {data.closableOrders.map((co) => (
                  <div key={String(co.id)} className="px-4 py-2.5 flex items-center justify-between text-xs hover:bg-[#F8FAFC]">
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-semibold text-[#0F172A]">{String(co.order_number)}</span>
                      <StatusIndicator status={String(co.status)} />
                      <span className="tabular-nums font-medium">{formatMoney(co.total_amount)}</span>
                    </div>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleCloseOrder(String(co.id))}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#0F172A] text-white font-medium hover:bg-[#1E293B] disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      <span>{lang === 'ar' ? 'إغلاق الطلب نهائيًا' : 'Close Order'}</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'balances' && (
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl overflow-hidden">
          <div className="overflow-x-auto w-full">
            <table className="w-full text-xs">
              <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-4 py-2.5 text-start font-semibold">Code</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t.customer}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Credit Limit</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Current AR Balance</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t.status}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {loading && data.customerBalances.length === 0 ? (
                  <TableSkeleton cols={5} rows={4} />
                ) : (
                  data.customerBalances.map((cb) => (
                    <tr key={String(cb.id)} className="hover:bg-[#F8FAFC]">
                      <td className="px-4 py-2.5 font-mono">{String(cb.code)}</td>
                      <td className="px-4 py-2.5 font-medium text-[#0F172A]">{lang === 'ar' ? String(cb.name_ar) : String(cb.name)}</td>
                      <td className="px-4 py-2.5 tabular-nums">{formatMoney(cb.credit_limit)}</td>
                      <td className="px-4 py-2.5 tabular-nums font-bold">{formatMoney(cb.current_balance)}</td>
                      <td className="px-4 py-2.5"><StatusIndicator status={Number(cb.is_on_hold) === 1 ? 'On Hold' : 'Active'} /></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'accounts' && (
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl overflow-hidden">
          <div className="overflow-x-auto w-full">
            <table className="w-full text-xs">
              <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-4 py-2.5 text-start font-semibold">Account #</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Account Name</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Type</th>
                  <th className="px-4 py-2.5 text-start font-semibold">GL Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {loading && data.accounts.length === 0 ? (
                  <TableSkeleton cols={4} rows={5} />
                ) : (
                  data.accounts.map((acc) => (
                    <tr key={String(acc.code)} className="hover:bg-[#F8FAFC]">
                      <td className="px-4 py-2.5 font-mono font-semibold text-[#0F172A]">{String(acc.code)}</td>
                      <td className="px-4 py-2.5">{lang === 'ar' ? String(acc.name_ar) : String(acc.name)}</td>
                      <td className="px-4 py-2.5 font-mono text-[#64748B]">{String(acc.type)}</td>
                      <td className="px-4 py-2.5 tabular-nums font-bold">{formatMoney(acc.balance)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'journal' && (
        <div className="space-y-3">
          {data.journalEntries.map((je) => (
            <div key={String(je.id)} className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl overflow-hidden text-xs">
              <div className="px-4 py-2.5 bg-[#F1F5F9] border-b border-[#E2E8F0] flex items-center justify-between">
                <div>
                  <span className="font-mono font-bold text-[#0F172A]">{String(je.entry_number)}</span>
                  <span className="mx-2 text-[#64748B]">·</span>
                  <span className="text-[#64748B]">{String(je.description)}</span>
                </div>
                <span className="tabular-nums font-semibold text-[#166534]">Balanced: {formatMoney(je.total_debit)}</span>
              </div>
              <div className="overflow-x-auto w-full">
                <table className="w-full text-xs">
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {((je.lines as Array<Record<string, unknown>>) || []).map((jl) => (
                      <tr key={String(jl.id)} className="hover:bg-[#F8FAFC]">
                        <td className="px-4 py-2 font-mono w-28">{String(jl.account_code)}</td>
                        <td className="px-4 py-2">{String(jl.account_name)}</td>
                        <td className="px-4 py-2 tabular-nums text-end w-36">{Number(jl.debit) > 0 ? formatMoney(jl.debit) : '—'}</td>
                        <td className="px-4 py-2 tabular-nums text-end w-36">{Number(jl.credit) > 0 ? formatMoney(jl.credit) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}

      {payTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          onClick={() => !submitting && setPayTarget(null)}
        >
          <div
            className="w-full max-w-sm bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#0F172A]">Record Payment — {String(payTarget.invoice_number)}</h3>
              <button type="button" onClick={() => !submitting && setPayTarget(null)}>
                <X className="w-4 h-4 text-[#64748B]" />
              </button>
            </div>
            <form onSubmit={handleRecordPayment} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Payment Amount (EGP)</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={payAmount}
                  onChange={(e) => setPayAmount(Number(e.target.value))}
                  className="w-full h-9 px-3 border border-[#E2E8F0] rounded-lg tabular-nums"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" disabled={submitting} onClick={() => setPayTarget(null)} className="h-9 px-3 border border-[#E2E8F0] rounded-lg">
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 h-9 px-4 bg-[#166534] text-white rounded-lg font-semibold disabled:opacity-60"
                >
                  {submitting ? <ButtonSpinner light /> : null}
                  <span>Post Receipt</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
