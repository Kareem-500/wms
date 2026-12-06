import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Lock, Plus, RefreshCw, Search, SlidersHorizontal, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';
import { FinancialCell } from '../ui/FinancialCell';
import { PaginationBar } from '../ui/PaginationBar';
import { StatusIndicator } from '../ui/StatusIndicator';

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
  const [showFilters, setShowFilters] = useState(true);
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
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

  const kpis = useMemo(() => {
    const physical = inventory.reduce((s, r) => s + Number(r.physical_qty || 0), 0);
    const reserved = inventory.reduce((s, r) => s + Number(r.reserved_qty || 0), 0);
    const blocked = inventory.reduce((s, r) => s + Number(r.blocked_qty || 0), 0);
    const available = inventory.reduce((s, r) => s + Number(r.available_qty || 0), 0);
    return {
      bins: inventory.length,
      physical,
      reserved,
      blocked,
      available,
    };
  }, [inventory]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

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
    <div className="space-y-4 w-full">
      {/* Header Row Matching Screenshot */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4">
          <h1 className="text-xl font-bold tracking-tight text-[#0F172A]">{t.navInventory}</h1>
          <div className="inline-flex border border-[#E5E7EB] rounded-lg bg-[#FFFFFF] p-0.5">
            <button
              type="button"
              onClick={() => setTab('balances')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                tab === 'balances' ? 'bg-[#0F172A] text-white' : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              {lang === 'ar' ? 'أرصدة المواقع' : 'Stock Balances'}
            </button>
            <button
              type="button"
              onClick={() => setTab('ledger')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                tab === 'ledger' ? 'bg-[#0F172A] text-white' : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              {lang === 'ar' ? 'دفتر حركات المخزون' : 'Immutable Ledger'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-medium rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] text-[#0F172A] hover:bg-[#F8FAFC]"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#475569]" />
            <span>{t.filterBy}</span>
          </button>

          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] text-[#0F172A] hover:bg-[#F8FAFC]"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#475569] ${loading ? 'animate-spin' : ''}`} />
            <span>{t.refresh}</span>
          </button>

          {user.permissions.includes('warehouse.write') && inventory[0] && (
            <button
              type="button"
              onClick={() => {
                setSelectedRow(inventory[0]);
                setModalMode('adjust');
                setQtyInput(5);
                setReasonInput('');
              }}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-lg bg-[#0F172A] text-white hover:bg-[#1E293B]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'تسوية مخزنية' : 'Adjust Inventory'}</span>
            </button>
          )}
        </div>
      </div>

      {/* 5-Column Divided KPI Strip Matching Reference Screenshot */}
      <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x rtl:divide-x-reverse divide-[#E5E7EB]">
        <div className="px-5 py-3.5">
          <div className="text-[11px] font-medium text-[#64748B]">{lang === 'ar' ? 'مواقع الأصناف' : 'Total Stock Lines'}</div>
          <div className="text-xl font-bold text-[#0F172A] mt-1 tabular-nums">{kpis.bins}</div>
        </div>
        <div className="px-5 py-3.5">
          <div className="text-[11px] font-medium text-[#64748B]">{lang === 'ar' ? 'الرصيد الفعلي' : 'Physical Units'}</div>
          <div className="text-xl font-bold text-[#0F172A] mt-1 tabular-nums">{kpis.physical.toLocaleString('en-US')}</div>
        </div>
        <div className="px-5 py-3.5">
          <div className="text-[11px] font-medium text-[#64748B]">{lang === 'ar' ? 'المحجوز للطلبات' : 'Reserved Units'}</div>
          <div className="text-xl font-bold text-[#2563EB] mt-1 tabular-nums">{kpis.reserved.toLocaleString('en-US')}</div>
        </div>
        <div className="px-5 py-3.5">
          <div className="text-[11px] font-medium text-[#64748B]">{lang === 'ar' ? 'المحظور / المعلق' : 'Blocked Units'}</div>
          <div className="text-xl font-bold text-[#D97706] mt-1 tabular-nums">{kpis.blocked.toLocaleString('en-US')}</div>
        </div>
        <div className="px-5 py-3.5">
          <div className="text-[11px] font-medium text-[#64748B]">{lang === 'ar' ? 'المتاح للتخصيص' : 'Available Stock'}</div>
          <div className="text-xl font-bold text-[#16A34A] mt-1 tabular-nums">{kpis.available.toLocaleString('en-US')}</div>
        </div>
      </div>

      {error && <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-[#DC2626]">{error}</div>}

      {showFilters && (
        <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:w-80">
            <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute start-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={lang === 'ar' ? 'بحث بكود الصنف، الباركود، أو موقع التخزين...' : 'Search SKU, item name, barcode, or bin...'}
              className="w-full h-9 ps-9 pe-3 text-xs bg-[#F4F6F9] border border-transparent rounded-lg focus:outline-none focus:bg-[#FFFFFF] focus:border-[#CBD5E1]"
            />
          </div>
          <span className="text-xs text-[#64748B] tabular-nums">
            {lang === 'ar' ? `${inventory.length} سجل مخزني` : `${inventory.length} location balances`}
          </span>
        </div>
      )}

      {tab === 'balances' ? (
        <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden w-full">
          <div className="overflow-x-auto w-full">
            <table className="w-full text-xs text-start">
              <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E5E7EB]">
                <tr>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.itemCode}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.itemName}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.warehouse} / Bin</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'فعلي' : 'Physical'}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'محجوز' : 'Reserved'}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'مقيد' : 'Blocked'}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'متاح' : 'Available'}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.status}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'التكلفة' : 'Unit Cost'}</th>
                  <th className="px-4 py-3 text-end font-semibold text-[11px]">{t.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {inventory.map((row) => {
                  const rowId = String(row.id);
                  const expanded = expandedIds.includes(rowId);
                  const avail = Number(row.available_qty || 0);
                  const stockState = avail <= 0 ? 'Out of Stock' : Number(row.blocked_qty || 0) > 0 ? 'Warning' : 'In Stock';

                  return (
                    <React.Fragment key={rowId}>
                      <tr className={`hover:bg-[#F8FAFC] transition-colors ${expanded ? 'bg-[#F8FAFC]' : ''}`}>
                        <td className="px-4 py-3 font-mono font-semibold text-[#0F172A]">{String(row.item_code)}</td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-[#0F172A]">{lang === 'ar' ? String(row.name_ar) : String(row.search_name)}</div>
                          <div className="text-[11px] text-[#94A3B8] font-mono">
                            SKU: {String(row.item_code)} · {String(row.location_code)}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-[#475569]">
                          {String(row.warehouse_id)} · {String(row.location_code)}
                        </td>
                        <td className="px-4 py-3 tabular-nums font-medium">{String(row.physical_qty)}</td>
                        <td className="px-4 py-3 tabular-nums text-[#2563EB] font-medium">{String(row.reserved_qty)}</td>
                        <td className="px-4 py-3 tabular-nums text-[#D97706] font-medium">{String(row.blocked_qty)}</td>
                        <td className="px-4 py-3 tabular-nums font-bold text-[#16A34A]">{String(row.available_qty)}</td>
                        <td className="px-4 py-3"><StatusIndicator status={stockState} /></td>
                        <td className="px-4 py-3"><FinancialCell value={row.standard_cost} canView={canViewFinance} /></td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1.5">
                            {user.permissions.includes('warehouse.write') && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedRow(row);
                                    setModalMode('adjust');
                                    setQtyInput(5);
                                    setReasonInput('');
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#E5E7EB] rounded-md bg-[#FFFFFF] hover:bg-[#F8FAFC]"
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
                                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#E5E7EB] rounded-md bg-[#FFFFFF] hover:bg-amber-50 text-[#D97706]"
                                >
                                  <Lock className="w-3 h-3" />
                                  <span>{lang === 'ar' ? 'حظر' : 'Block'}</span>
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => toggleExpand(rowId)}
                              className="p-1.5 rounded-md hover:bg-[#E2E8F0]/60 text-[#64748B] hover:text-[#0F172A]"
                              title={lang === 'ar' ? 'التفاصيل' : 'Toggle details'}
                            >
                              {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                            </button>
                          </div>
                        </td>
                      </tr>

                      {expanded && (
                        <tr className="bg-[#F8FAFC]">
                          <td colSpan={10} className="px-6 py-4 border-b border-[#E5E7EB]">
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                              <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg p-3.5 space-y-1.5">
                                <div className="text-[11px] font-semibold text-[#64748B]">
                                  {lang === 'ar' ? 'معلومات الصنف' : 'Item Details'}
                                </div>
                                <div className="text-xs font-semibold text-[#0F172A]">
                                  {lang === 'ar' ? String(row.name_ar) : String(row.search_name)}
                                </div>
                                <div className="text-[11px] font-mono text-[#64748B]">Code: {String(row.item_code)}</div>
                              </div>

                              <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg p-3.5 space-y-1.5">
                                <div className="text-[11px] font-semibold text-[#64748B]">
                                  {lang === 'ar' ? 'المستودع والخانة التخزينية' : 'Warehouse & Bin Placement'}
                                </div>
                                <div className="text-xs font-mono font-semibold text-[#0F172A]">{String(row.warehouse_id)}</div>
                                <div className="text-[11px] font-mono text-[#64748B]">Bin Location: {String(row.location_code)}</div>
                              </div>

                              <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg p-3.5 space-y-2">
                                <div className="text-[11px] font-semibold text-[#64748B]">
                                  {lang === 'ar' ? 'تفصيل الأرصدة' : 'Balance Breakdown'}
                                </div>
                                <div className="grid grid-cols-4 gap-2 text-xs tabular-nums">
                                  <div>
                                    <div className="text-[10px] text-[#94A3B8]">Phys</div>
                                    <div className="font-bold text-[#0F172A]">{String(row.physical_qty)}</div>
                                  </div>
                                  <div>
                                    <div className="text-[10px] text-[#94A3B8]">Res</div>
                                    <div className="font-bold text-[#2563EB]">{String(row.reserved_qty)}</div>
                                  </div>
                                  <div>
                                    <div className="text-[10px] text-[#94A3B8]">Blk</div>
                                    <div className="font-bold text-[#D97706]">{String(row.blocked_qty)}</div>
                                  </div>
                                  <div>
                                    <div className="text-[10px] text-[#94A3B8]">Avail</div>
                                    <div className="font-bold text-[#16A34A]">{String(row.available_qty)}</div>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden w-full">
          <div className="overflow-x-auto w-full">
            <table className="w-full text-xs text-start">
              <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E5E7EB]">
                <tr>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">TX #</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.date}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.itemCode}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.warehouse}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Type</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.qty}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Reference</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">User</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {transactions.map((tx) => (
                  <tr key={String(tx.id)} className="hover:bg-[#F8FAFC]">
                    <td className="px-4 py-3 font-mono font-medium text-[#0F172A]">{String(tx.tx_number)}</td>
                    <td className="px-4 py-3 tabular-nums text-[#64748B]">{String(tx.timestamp)}</td>
                    <td className="px-4 py-3 font-mono">{String(tx.product_code)}</td>
                    <td className="px-4 py-3">{String(tx.warehouse_id)}</td>
                    <td className="px-4 py-3 font-mono text-[11px]">{String(tx.tx_type)}</td>
                    <td className={`px-4 py-3 tabular-nums font-bold ${Number(tx.quantity) < 0 ? 'text-[#DC2626]' : 'text-[#16A34A]'}`}>
                      {Number(tx.quantity) > 0 ? `+${String(tx.quantity)}` : String(tx.quantity)}
                    </td>
                    <td className="px-4 py-3 font-mono text-[#64748B]">{String(tx.ref_doc_number)}</td>
                    <td className="px-4 py-3 text-[#64748B]">{String(tx.user_name)}</td>
                    <td className="px-4 py-3 text-[#64748B]">{String(tx.reason)}</td>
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
          <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl shadow-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#0F172A]">
                {modalMode === 'adjust' ? (lang === 'ar' ? 'تسوية كمية المخزون' : 'Stock Adjustment') : lang === 'ar' ? 'حظر كمية مخزنية' : 'Block Stock Quantity'}
              </h3>
              <button type="button" onClick={() => setModalMode(null)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={submitModal} className="p-5 space-y-3 text-xs">
              <div className="p-2.5 bg-[#F4F6F9] rounded-lg border border-[#E5E7EB]">
                <div className="font-mono font-semibold text-[#0F172A]">{String(selectedRow.item_code)} · {String(selectedRow.location_code)}</div>
                <div className="text-[#64748B] mt-0.5">{String(selectedRow.search_name)}</div>
              </div>
              <div>
                <label className="block font-medium text-[#0F172A] mb-1">
                  {modalMode === 'adjust' ? (lang === 'ar' ? 'التغير في الكمية (+/-)' : 'Quantity Delta (+/-)') : lang === 'ar' ? 'الكمية المراد حظرها' : 'Quantity to Block'}
                </label>
                <input
                  type="number"
                  required
                  value={qtyInput}
                  onChange={(e) => setQtyInput(Number(e.target.value))}
                  className="w-full px-3 py-1.5 border border-[#E5E7EB] rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block font-medium text-[#0F172A] mb-1">{lang === 'ar' ? 'السبب الإلزامي' : 'Mandatory Reason'}</label>
                <input
                  type="text"
                  required
                  value={reasonInput}
                  onChange={(e) => setReasonInput(e.target.value)}
                  className="w-full px-3 py-1.5 border border-[#E5E7EB] rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalMode(null)} className="px-3 py-1.5 border border-[#E5E7EB] rounded-lg">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#0F172A] text-white rounded-lg font-medium hover:bg-[#1E293B]">{t.submit}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
