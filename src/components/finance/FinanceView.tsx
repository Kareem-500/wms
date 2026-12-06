import React, { useEffect, useState } from 'react';
import { CheckCircle2, DollarSign, FileText, RefreshCw, X } from 'lucide-react';
import { apiRequest, formatMoney } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';
import { StatusIndicator } from '../ui/StatusIndicator';

interface FinanceViewProps {
  user: AuthUser;
  lang: Language;
  onPrintInvoice: (orderNumber: string, docType: string) => void;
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
  const [error, setError] = useState('');
  const [payTarget, setPayTarget] = useState<Record<string, unknown> | null>(null);
  const [payAmount, setPayAmount] = useState(0);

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

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    setError('');
    try {
      await apiRequest(`/finance/invoices/${payTarget.id}/payment`, {
        method: 'POST',
        body: { amount: payAmount },
      });
      setPayTarget(null);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment failed');
    }
  };

  const handleCloseOrder = async (orderId: string) => {
    setError('');
    try {
      await apiRequest(`/finance/orders/${orderId}/close`, { method: 'POST' });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to close order');
    }
  };

  return (
    <div className="w-full space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0F172A] tracking-tight">{t.navFinance}</h1>
          <p className="text-xs text-[#64748B] mt-0.5">
            {lang === 'ar'
              ? 'الفواتير الضريبية، التحصيل، أرصدة العملاء، شجرة الحسابات، والقيود المحاسبية المزدوجة'
              : 'Sales Invoices, Pro Forma Invoices, Customer Balances, Chart of Accounts, and Double-Entry GL'}
          </p>
        </div>
        <button type="button" onClick={load} className="inline-flex items-center gap-1.5 px-3 h-9 text-xs font-medium border border-[#E5E7EB] rounded-lg bg-[#FFFFFF] hover:bg-[#F8FAFC]">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{t.refresh}</span>
        </button>
      </div>

      {error && <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-[#DC2626]">{error}</div>}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-2 shadow-xs">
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
            className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors ${tab === tb.id ? 'bg-[#0F172A] text-white' : 'bg-[#F8FAFC] text-[#0F172A] hover:bg-[#F1F5F9]'}`}
          >
            {tb.label}
          </button>
        ))}
      </div>

      {tab === 'invoices' && (
        <div className="space-y-4">
          <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden shadow-xs">
            <div className="overflow-x-auto w-full">
              <table className="w-full text-xs">
                <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E5E7EB]">
                  <tr>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.invoiceNo}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">Type</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.orderNo}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.customer}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">Total</th>
                    <th className="px-4 py-2.5 text-start font-semibold">Paid</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.status}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB]">
                  {data.invoices.map((inv) => {
                    const remaining = Number(inv.total_amount) - Number(inv.paid_amount);
                    return (
                      <tr key={String(inv.id)} className="hover:bg-[#F8FAFC]">
                        <td className="px-4 py-2.5 font-mono font-semibold text-[#0F172A]">{String(inv.invoice_number)}</td>
                        <td className="px-4 py-2.5 text-[#64748B]">{String(inv.invoice_type)}</td>
                        <td className="px-4 py-2.5 font-mono text-[#2563EB]">{String(inv.sales_order_number)}</td>
                        <td className="px-4 py-2.5">{lang === 'ar' ? String(inv.customer_name_ar) : String(inv.customer_name)}</td>
                        <td className="px-4 py-2.5 tabular-nums font-semibold">{formatMoney(inv.total_amount)}</td>
                        <td className="px-4 py-2.5 tabular-nums text-[#16A34A]">{formatMoney(inv.paid_amount)}</td>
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
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#16A34A] text-white font-medium hover:bg-green-700"
                              >
                                <DollarSign className="w-3 h-3" />
                                <span>{lang === 'ar' ? 'تحصيل' : 'Record Payment'}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onPrintInvoice(String(inv.sales_order_number), inv.invoice_type === 'Pro Forma Invoice' ? 'proforma_invoice' : 'customer_invoice')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#E5E7EB] rounded-lg hover:bg-[#F8FAFC]"
                            >
                              <FileText className="w-3 h-3" />
                              <span>Print</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {data.closableOrders.length > 0 && user.permissions.includes('finance.write') && (
            <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden shadow-xs">
              <div className="px-4 py-3 border-b border-[#E5E7EB]">
                <h2 className="text-sm font-semibold text-[#0F172A]">{lang === 'ar' ? 'طلبات جاهزة للإغلاق النهائي (Closed)' : 'Delivered/Settled Orders Ready for Financial Close'}</h2>
              </div>
              <div className="divide-y divide-[#E5E7EB]">
                {data.closableOrders.map((co) => (
                  <div key={String(co.id)} className="px-4 py-2.5 flex items-center justify-between text-xs hover:bg-[#F8FAFC]">
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-semibold text-[#0F172A]">{String(co.order_number)}</span>
                      <StatusIndicator status={String(co.status)} />
                      <span className="tabular-nums font-medium">{formatMoney(co.total_amount)}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCloseOrder(String(co.id))}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#0F172A] text-white font-medium hover:bg-[#1E293B]"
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
        <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto w-full">
            <table className="w-full text-xs">
              <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E5E7EB]">
                <tr>
                  <th className="px-4 py-2.5 text-start font-semibold">Code</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t.customer}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Credit Limit</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Current AR Balance</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t.status}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {data.customerBalances.map((cb) => (
                  <tr key={String(cb.id)} className="hover:bg-[#F8FAFC]">
                    <td className="px-4 py-2.5 font-mono">{String(cb.code)}</td>
                    <td className="px-4 py-2.5 font-medium text-[#0F172A]">{lang === 'ar' ? String(cb.name_ar) : String(cb.name)}</td>
                    <td className="px-4 py-2.5 tabular-nums">{formatMoney(cb.credit_limit)}</td>
                    <td className="px-4 py-2.5 tabular-nums font-bold">{formatMoney(cb.current_balance)}</td>
                    <td className="px-4 py-2.5"><StatusIndicator status={Number(cb.is_on_hold) === 1 ? 'On Hold' : 'Active'} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'accounts' && (
        <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto w-full">
            <table className="w-full text-xs">
              <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E5E7EB]">
                <tr>
                  <th className="px-4 py-2.5 text-start font-semibold">Account #</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Account Name</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Type</th>
                  <th className="px-4 py-2.5 text-start font-semibold">GL Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {data.accounts.map((acc) => (
                  <tr key={String(acc.code)} className="hover:bg-[#F8FAFC]">
                    <td className="px-4 py-2.5 font-mono font-semibold text-[#0F172A]">{String(acc.code)}</td>
                    <td className="px-4 py-2.5">{lang === 'ar' ? String(acc.name_ar) : String(acc.name)}</td>
                    <td className="px-4 py-2.5 font-mono text-[#64748B]">{String(acc.type)}</td>
                    <td className="px-4 py-2.5 tabular-nums font-bold">{formatMoney(acc.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'journal' && (
        <div className="space-y-3">
          {data.journalEntries.map((je) => (
            <div key={String(je.id)} className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden text-xs shadow-xs">
              <div className="px-4 py-2.5 bg-[#F1F5F9] border-b border-[#E5E7EB] flex items-center justify-between">
                <div>
                  <span className="font-mono font-bold text-[#0F172A]">{String(je.entry_number)}</span>
                  <span className="mx-2 text-[#64748B]">·</span>
                  <span className="text-[#64748B]">{String(je.description)}</span>
                </div>
                <span className="tabular-nums font-semibold text-[#16A34A]">Balanced: {formatMoney(je.total_debit)}</span>
              </div>
              <div className="overflow-x-auto w-full">
                <table className="w-full text-xs">
                  <tbody className="divide-y divide-[#E5E7EB]">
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-sm bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold">Record Payment — {String(payTarget.invoice_number)}</h3>
              <button type="button" onClick={() => setPayTarget(null)}><X className="w-4 h-4 text-[#64748B]" /></button>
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
                  className="w-full px-3 py-2 border border-[#E5E7EB] rounded tabular-nums"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setPayTarget(null)} className="px-3 py-1.5 border border-[#E5E7EB] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#16A34A] text-white rounded font-medium">Post Receipt</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
