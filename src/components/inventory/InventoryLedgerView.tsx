import React, { useEffect, useState } from 'react';
import { Lock, Plus, RefreshCw, Search, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';
import { FinancialCell } from '../ui/FinancialCell';
import { PaginationBar } from '../ui/PaginationBar';

interface InventoryLedgerViewProps {
  user: AuthUser;
  lang: Language;
  activeWarehouseId: string;
}

export const InventoryLedgerView: React.FC<InventoryLedgerViewProps> = ({ user, lang, activeWarehouseId }) => {
  const t = useTranslation(lang);
  const [tab, setTab] = useState<'balances' | 'ledger'>('balances');
  const [inventory, setInventory] = useState<Array<Record<string, unknown>>>([]);
  const [transactions, setTransactions] = useState<Array<Record<string, unknown>>>([]);
  const [txTotal, setTxTotal] = useState(0);
  const [txPage, setTxPage] = useState(1);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Adjust / Block Modal
  const [modalMode, setModalMode] = useState<'adjust' | 'block' | null>(null);
  const [selectedRow, setSelectedRow] = useState<Record<string, unknown> | null>(null);
  const [qtyInput, setQtyInput] = useState(5);
  const [reasonInput, setReasonInput] = useState('');

  const canViewFinance =
    !['Warehouse', 'Packing', 'Shipping'].includes(user.departmentCode) &&
    (user.permissions.includes('finance.read') || user.departmentCode === 'Sales' || user.departmentCode === 'Administration' || user.departmentCode === 'Management');

  const load = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (activeWarehouseId) qs.set('warehouseId', activeWarehouseId);
      if (search.trim()) qs.set('search', search.trim());
      const [invRes, txRes] = await Promise.all([
        apiRequest<{ inventory: Array<Record<string, unknown>> }>(`/inventory?${qs.toString()}`),
        apiRequest<{ transactions: Array<Record<string, unknown>>; total: number }>(`/inventory/transactions?page=${txPage}&pageSize=15`),
      ]);
      setInventory(invRes.inventory || []);
      setTransactions(txRes.transactions || []);
      setTxTotal(txRes.total || 0);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [activeWarehouseId, search, txPage]);

  const submitModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRow || !reasonInput.trim()) return;
    setError('');
    try {
      if (modalMode === 'adjust') {
        await apiRequest('/inventory/adjust', {
          method: 'POST',
          body: {
            productId: selectedRow.product_id,
            warehouseId: selectedRow.warehouse_id,
            locationId: selectedRow.location_id,
            quantityDelta: qtyInput,
            reason: reasonInput.trim(),
          },
        });
      } else if (modalMode === 'block') {
        await apiRequest('/inventory/block', {
          method: 'POST',
          body: {
            productId: selectedRow.product_id,
            warehouseId: selectedRow.warehouse_id,
            locationId: selectedRow.location_id,
            quantity: qtyInput,
            reason: reasonInput.trim(),
          },
        });
      }
      setModalMode(null);
      setReasonInput('');
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Operation failed');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-[#172033]">{t.navInventory}</h1>
          <p className="text-xs text-[#64748B]">
            {lang === 'ar'
              ? 'أرصدة المخزون على مستوى الموقع (فعلي / محجوز / مقيد / تالف / متاح) وسجل الحركات غير القابل للتعديل'
              : 'Location-level inventory balances and immutable Inventory Ledger transactions'}
          </p>
        </div>
        <button type="button" onClick={load} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs border border-[#E5E7EB] rounded bg-[#FFFFFF]">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{t.refresh}</span>
        </button>
      </div>

      {error && <div className="p-3 rounded border border-red-200 bg-red-50 text-xs text-[#DC2626]">{error}</div>}

      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg p-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('balances')}
            className={`px-3 py-1.5 text-xs font-medium rounded ${tab === 'balances' ? 'bg-[#2563EB] text-white' : 'bg-[#F7F8FA] text-[#172033]'}`}
          >
            {lang === 'ar' ? 'أرصدة المواقع' : 'Stock Balances'}
          </button>
          <button
            type="button"
            onClick={() => setTab('ledger')}
            className={`px-3 py-1.5 text-xs font-medium rounded ${tab === 'ledger' ? 'bg-[#2563EB] text-white' : 'bg-[#F7F8FA] text-[#172033]'}`}
          >
            {lang === 'ar' ? 'دفتر حركات المخزون' : 'Immutable Ledger'}
          </button>
        </div>
        <div className="relative w-64">
          <Search className="w-3.5 h-3.5 text-[#64748B] absolute start-2.5 top-2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={lang === 'ar' ? 'كود الصنف أو الموقع...' : 'Filter SKU, barcode, bin...'}
            className="w-full ps-8 pe-3 py-1.5 text-xs border border-[#E5E7EB] rounded"
          />
        </div>
      </div>

      {tab === 'balances' ? (
        <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F7F8FA] text-[#64748B] border-b border-[#E5E7EB]">
                <tr>
                  <th className="px-4 py-2.5 text-start font-semibold">{t.itemCode}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t.itemName}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t.warehouse} / Bin</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'فعلي' : 'Physical'}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'محجوز' : 'Reserved'}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'مقيد' : 'Blocked'}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'متاح' : 'Available'}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'التكلفة' : 'Unit Cost'}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {inventory.map((row) => (
                  <tr key={String(row.id)} className="hover:bg-[#F7F8FA]">
                    <td className="px-4 py-2.5 font-mono font-semibold">{String(row.item_code)}</td>
                    <td className="px-4 py-2.5">{lang === 'ar' ? String(row.name_ar) : String(row.search_name)}</td>
                    <td className="px-4 py-2.5 font-mono text-[#64748B]">
                      {String(row.warehouse_id)} · {String(row.location_code)}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums font-medium">{String(row.physical_qty)}</td>
                    <td className="px-4 py-2.5 tabular-nums text-[#2563EB]">{String(row.reserved_qty)}</td>
                    <td className="px-4 py-2.5 tabular-nums text-[#D97706]">{String(row.blocked_qty)}</td>
                    <td className="px-4 py-2.5 tabular-nums font-bold text-[#16A34A]">{String(row.available_qty)}</td>
                    <td className="px-4 py-2.5"><FinancialCell value={row.standard_cost} canView={canViewFinance} /></td>
                    <td className="px-4 py-2.5">
                      {user.permissions.includes('warehouse.write') && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedRow(row);
                              setModalMode('adjust');
                              setQtyInput(5);
                              setReasonInput('');
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 border border-[#E5E7EB] rounded hover:bg-[#FFFFFF]"
                          >
                            <Plus className="w-3 h-3" />
                            <span>{lang === 'ar' ? 'تسوية' : 'Adjust'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedRow(row);
                              setModalMode('block');
                              setQtyInput(1);
                              setReasonInput('');
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 border border-[#E5E7EB] rounded hover:bg-amber-50 text-[#D97706]"
                          >
                            <Lock className="w-3 h-3" />
                            <span>{lang === 'ar' ? 'حظر' : 'Block'}</span>
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F7F8FA] text-[#64748B] border-b border-[#E5E7EB]">
                <tr>
                  <th className="px-4 py-2.5 text-start font-semibold">TX #</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t.date}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t.itemCode}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t.warehouse}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Type</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t.qty}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Reference</th>
                  <th className="px-4 py-2.5 text-start font-semibold">User</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {transactions.map((tx) => (
                  <tr key={String(tx.id)} className="hover:bg-[#F7F8FA]">
                    <td className="px-4 py-2 font-mono font-medium">{String(tx.tx_number)}</td>
                    <td className="px-4 py-2 tabular-nums text-[#64748B]">{String(tx.timestamp)}</td>
                    <td className="px-4 py-2 font-mono">{String(tx.product_code)}</td>
                    <td className="px-4 py-2">{String(tx.warehouse_id)}</td>
                    <td className="px-4 py-2 font-mono text-[11px]">{String(tx.tx_type)}</td>
                    <td className={`px-4 py-2 tabular-nums font-bold ${Number(tx.quantity) < 0 ? 'text-[#DC2626]' : 'text-[#16A34A]'}`}>
                      {Number(tx.quantity) > 0 ? `+${String(tx.quantity)}` : String(tx.quantity)}
                    </td>
                    <td className="px-4 py-2 font-mono text-[#64748B]">{String(tx.ref_doc_number)}</td>
                    <td className="px-4 py-2 text-[#64748B]">{String(tx.user_name)}</td>
                    <td className="px-4 py-2 text-[#64748B]">{String(tx.reason)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar page={txPage} pageSize={15} total={txTotal} onPageChange={setTxPage} lang={lang} />
        </div>
      )}

      {modalMode && selectedRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold">
                {modalMode === 'adjust' ? (lang === 'ar' ? 'تسوية كمية المخزون' : 'Stock Adjustment') : lang === 'ar' ? 'حظر كمية مخزنية' : 'Block Stock Quantity'}
              </h3>
              <button type="button" onClick={() => setModalMode(null)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={submitModal} className="p-5 space-y-3 text-xs">
              <div className="p-2.5 bg-[#F7F8FA] rounded border border-[#E5E7EB]">
                <div className="font-mono font-semibold">{String(selectedRow.item_code)} · {String(selectedRow.location_code)}</div>
                <div className="text-[#64748B] mt-0.5">{String(selectedRow.search_name)}</div>
              </div>
              <div>
                <label className="block font-medium mb-1">
                  {modalMode === 'adjust' ? (lang === 'ar' ? 'التغير في الكمية (+/-)' : 'Quantity Delta (+/-)') : lang === 'ar' ? 'الكمية المراد حظرها' : 'Quantity to Block'}
                </label>
                <input
                  type="number"
                  required
                  value={qtyInput}
                  onChange={(e) => setQtyInput(Number(e.target.value))}
                  className="w-full px-3 py-1.5 border border-[#E5E7EB] rounded tabular-nums"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">{lang === 'ar' ? 'السبب الإلزامي' : 'Mandatory Reason'}</label>
                <input
                  type="text"
                  required
                  value={reasonInput}
                  onChange={(e) => setReasonInput(e.target.value)}
                  className="w-full px-3 py-1.5 border border-[#E5E7EB] rounded"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalMode(null)} className="px-3 py-1.5 border border-[#E5E7EB] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#2563EB] text-white rounded font-medium">{t.submit}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
