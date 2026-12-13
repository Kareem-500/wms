import React, { useEffect, useState } from 'react';
import { ArrowRightLeft, CheckCircle2, Plus, Printer, RefreshCw, Truck, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';
import { StatusIndicator } from '../ui/StatusIndicator';

interface TransfersViewProps {
  user: AuthUser;
  lang: Language;
  onPrintTransfer: (transferNumber: string, docType?: 'stock_transfer' | 'transfer_receipt') => void;
}

export const TransfersView: React.FC<TransfersViewProps> = ({ user, lang, onPrintTransfer }) => {
  const t = useTranslation(lang);
  const [transfers, setTransfers] = useState<Array<Record<string, unknown>>>([]);
  const [warehouses, setWarehouses] = useState<Array<Record<string, unknown>>>([]);
  const [products, setProducts] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [fromWh, setFromWh] = useState('WH-ANS1');
  const [toWh, setToWh] = useState('WH-ANS2');
  const [productId, setProductId] = useState('ITEM-001');
  const [qty, setQty] = useState(10);
  const [notes, setNotes] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const [trf, wh, pr] = await Promise.all([
        apiRequest<{ transfers: Array<Record<string, unknown>> }>('/transfers'),
        apiRequest<{ warehouses: Array<Record<string, unknown>> }>('/warehouses'),
        apiRequest<{ products: Array<Record<string, unknown>> }>('/products'),
      ]);
      setTransfers(trf.transfers || []);
      setWarehouses(wh.warehouses || []);
      setProducts(pr.products || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/transfers', {
        method: 'POST',
        body: { fromWarehouseId: fromWh, toWarehouseId: toWh, notes, lines: [{ productId, quantity: qty }] },
      });
      setModalOpen(false);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create transfer');
    }
  };

  const act = async (id: string, action: 'dispatch' | 'receive') => {
    setError('');
    try {
      await apiRequest(`/transfers/${id}/${action}`, { method: 'POST' });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    }
  };

  return (
    <div className="space-y-4 w-full">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#0F172A]">{t.navTransfers}</h1>
          <p className="text-xs text-[#64748B]">
            {lang === 'ar'
              ? 'أوامر التحويل المخزني بين مستودعات الشركة مع الصرف والاستلام'
              : 'Inter-warehouse stock transfer orders with outbound dispatch and inbound putaway'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={load} className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium border border-[#E5E7EB] rounded-lg bg-[#FFFFFF] hover:bg-[#F8FAFC]">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t.refresh}</span>
          </button>
          {user.permissions.includes('transfers.execute') && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-lg bg-[#0F172A] text-white hover:bg-[#1E293B]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'إنشاء تحويل مخزني' : 'New Transfer'}</span>
            </button>
          )}
        </div>
      </div>

      {error && <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-[#DC2626]">{error}</div>}

      <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden w-full">
        <div className="overflow-x-auto w-full">
          <table className="w-full text-xs">
            <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E5E7EB]">
              <tr>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Transfer #</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'المسار' : 'Route'}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'الأصناف' : 'Items'}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.status}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.actions}</th>
              </tr>
            </thead>
          <tbody className="divide-y divide-[#E5E7EB]">
            {transfers.map((trf) => {
              const lines = (trf.lines as Array<Record<string, unknown>>) || [];
              return (
                <tr key={String(trf.id)} className="hover:bg-[#F7F8FA]">
                  <td className="px-4 py-2.5 font-mono font-semibold text-[#172033]">{String(trf.transfer_number)}</td>
                  <td className="px-4 py-2.5 font-medium">
                    <span className="inline-flex items-center gap-1.5">
                      <span>{String(trf.from_warehouse_id)}</span>
                      <ArrowRightLeft className="w-3 h-3 text-[#64748B]" />
                      <span>{String(trf.to_warehouse_id)}</span>
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-[#64748B]">
                    {lines
                      .map(
                        (l) =>
                          `${l.item_code} (${l.quantity})${
                            l.source_location_code || l.dest_location_code
                              ? ` [${l.source_location_code || '?'} → ${l.dest_location_code || '?'}]`
                              : ''
                          }`
                      )
                      .join(', ')}
                  </td>
                  <td className="px-4 py-2.5">
                    <StatusIndicator status={String(trf.status)} />
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      {user.permissions.includes('print.execute') && (
                        <>
                          <button
                            type="button"
                            onClick={() => onPrintTransfer(String(trf.transfer_number), 'stock_transfer')}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-[#E5E7EB] rounded hover:bg-[#FFFFFF]"
                          >
                            <Printer className="w-3 h-3" />
                            <span>{lang === 'ar' ? 'أمر التحويل' : 'Transfer Doc'}</span>
                          </button>
                          {trf.status === 'Received' && (
                            <button
                              type="button"
                              onClick={() => onPrintTransfer(String(trf.transfer_number), 'transfer_receipt')}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-[#BBF7D0] bg-[#DCFCE7] text-[#166534] rounded font-medium hover:bg-[#BBF7D0]"
                            >
                              <Printer className="w-3 h-3" />
                              <span>{lang === 'ar' ? 'إيصال الاستلام' : 'Transfer Receipt'}</span>
                            </button>
                          )}
                        </>
                      )}
                      {user.permissions.includes('transfers.execute') && (
                        <>
                          {trf.status === 'Pending Approval' && (
                            <button
                              type="button"
                              onClick={() => act(String(trf.id), 'dispatch')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded bg-[#2563EB] text-white"
                            >
                              <Truck className="w-3 h-3" />
                              <span>{lang === 'ar' ? 'صرف للشحن' : 'Dispatch'}</span>
                            </button>
                          )}
                          {trf.status === 'In-Transit' && (
                            <button
                              type="button"
                              onClick={() => act(String(trf.id), 'receive')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded bg-[#16A34A] text-white"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>{lang === 'ar' ? 'استلام بالمستودع' : 'Receive Putaway'}</span>
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold">{lang === 'ar' ? 'تحويل مخزني جديد' : 'Create Warehouse Transfer'}</h3>
              <button type="button" onClick={() => setModalOpen(false)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={handleCreate} className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">From Warehouse</label>
                  <select value={fromWh} onChange={(e) => setFromWh(e.target.value)} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded">
                    {warehouses.map((w) => <option key={String(w.id)} value={String(w.id)}>{String(w.code)}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">To Warehouse</label>
                  <select value={toWh} onChange={(e) => setToWh(e.target.value)} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded">
                    {warehouses.map((w) => <option key={String(w.id)} value={String(w.id)}>{String(w.code)}</option>)}
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Product</label>
                <select value={productId} onChange={(e) => setProductId(e.target.value)} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded">
                  {products.map((p) => <option key={String(p.id)} value={String(p.id)}>{String(p.code)} — {String(p.search_name)}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Quantity</label>
                <input type="number" min={1} value={qty} onChange={(e) => setQty(Number(e.target.value))} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded tabular-nums" />
              </div>
              <div>
                <label className="block font-medium mb-1">Notes</label>
                <input value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-3 py-1.5 border border-[#E5E7EB] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#2563EB] text-white rounded font-medium">{t.create}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
