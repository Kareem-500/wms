import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileCheck2, History, Printer, RotateCcw, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { DOCUMENT_TEMPLATES, getDocumentTemplate, normalizeDocumentType } from '../../services/documentTemplates';
import { buildStandaloneDocumentHtml, exportPrintReadyHtml, printIsolatedHtml } from '../../services/isolatedPrintEngine';
import { AuthUser, Language } from '../../types';
import { ButtonSpinner, CenteredSpinner } from '../ui/LoadingSpinner';

export interface ContextualPrintTarget {
  docType: string;
  refs: string[]; // 1 ref for single-doc, >1 refs for batch print
  titleHint?: string;
  documentInstanceId?: string; // If set, loads exact immutable snapshot from /documents/:id
}

interface ContextualPrintModalProps {
  target: ContextualPrintTarget | null;
  user: AuthUser;
  lang: Language;
  onClose: () => void;
  onPrinted?: () => void;
}

export const ContextualPrintModal: React.FC<ContextualPrintModalProps> = ({
  target,
  user,
  lang,
  onClose,
  onPrinted,
}) => {
  const [docType, setDocType] = useState(normalizeDocumentType(target?.docType || 'sales_order'));
  const [documents, setDocuments] = useState<Array<Record<string, any>>>([]);
  const [instanceMeta, setInstanceMeta] = useState<Record<string, any> | null>(null);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<Array<{ refId: string; reason: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [error, setError] = useState('');
  const [printSuccessMsg, setPrintSuccessMsg] = useState('');
  const printLockRef = useRef(false);

  const canViewFinance =
    !['Warehouse', 'Packing', 'Shipping'].includes(user.departmentCode) &&
    (user.permissions.includes('finance.read') ||
      user.departmentCode === 'Sales' ||
      user.departmentCode === 'Administration' ||
      user.departmentCode === 'Management');

  const canGenerateSnapshot = user.permissions.includes('documents.generate') || user.departmentCode === 'Administration';
  const canReprint = user.permissions.includes('print.reprint') || user.departmentCode === 'Administration';

  const currentTemplate = getDocumentTemplate(docType);
  const entityFilteredTemplates = DOCUMENT_TEMPLATES.filter((d) => {
    if (d.financeOnly && !canViewFinance) return false;
    return d.entityType === currentTemplate.entityType;
  });

  const loadSnapshotById = async (instanceId: string) => {
    setLoading(true);
    setError('');
    setPrintSuccessMsg('');
    setSkipped([]);
    setBatchId(null);
    try {
      const res = await apiRequest<{ instance: Record<string, any>; snapshot: Record<string, any> }>(
        `/documents/${encodeURIComponent(instanceId)}`
      );
      setInstanceMeta(res.instance);
      setDocType(normalizeDocumentType(String(res.instance.document_type || 'sales_order')));
      setDocuments([res.snapshot]);
    } catch (err) {
      setDocuments([]);
      setInstanceMeta(null);
      setError(err instanceof Error ? err.message : 'Unable to load immutable document snapshot');
    } finally {
      setLoading(false);
    }
  };

  const loadDocuments = async (dtRaw: string, refs: string[]) => {
    if (!refs || refs.length === 0) return;
    const dt = normalizeDocumentType(dtRaw);
    setLoading(true);
    setError('');
    setPrintSuccessMsg('');
    setSkipped([]);
    setBatchId(null);
    setInstanceMeta(null);
    try {
      if (refs.length === 1) {
        const doc = await apiRequest<Record<string, any>>(`/print/document/${dt}/${encodeURIComponent(refs[0])}`);
        setDocuments([doc]);
      } else {
        const res = await apiRequest<{
          batchId?: string;
          documents: Array<Record<string, any>>;
          skipped: Array<{ refId: string; reason: string }>;
        }>('/print/documents/batch', {
          method: 'POST',
          body: { docType: dt, refIds: refs },
        });
        setBatchId(res.batchId || null);
        setDocuments(res.documents || []);
        setSkipped(res.skipped || []);
      }
    } catch (err) {
      setDocuments([]);
      setError(err instanceof Error ? err.message : 'Unable to load printable document');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!target) return;
    setShowHistory(false);
    if (target.documentInstanceId) {
      loadSnapshotById(target.documentInstanceId);
    } else {
      const normalized = normalizeDocumentType(target.docType);
      const safeDoc =
        !canViewFinance && ['proforma_invoice', 'customer_invoice'].includes(normalized)
          ? 'sales_order'
          : normalized;
      setDocType(safeDoc);
      loadDocuments(safeDoc, target.refs);
    }
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [target]);

  const isolatedHtml = useMemo(() => {
    if (documents.length === 0) return '';
    return buildStandaloneDocumentHtml(documents, lang, user.name, canViewFinance);
  }, [documents, lang, user.name, canViewFinance]);

  if (!target) return null;

  const isSnapshotMode = Boolean(target.documentInstanceId || instanceMeta);
  const isBatch = target.refs.length > 1 && !isSnapshotMode;
  const combinedHistory: Array<Record<string, any>> = documents.flatMap((d) =>
    Array.isArray(d.printHistory) ? d.printHistory : []
  );

  const isCancelledInstance = instanceMeta?.status === 'Cancelled';
  const isReprintBlocked =
    Boolean(instanceMeta) &&
    (Number(instanceMeta?.print_attempts || 0) > 0 || instanceMeta?.status === 'Printed') &&
    !canReprint;

  const handleSaveSnapshot = async () => {
    if (!target.refs[0] || savingSnapshot || isBatch) return;
    setSavingSnapshot(true);
    setError('');
    try {
      const res = await apiRequest<{ instance: Record<string, any>; snapshot: Record<string, any> }>('/documents/generate', {
        method: 'POST',
        body: { docType, refId: target.refs[0] },
      });
      setInstanceMeta(res.instance);
      setDocuments([res.snapshot]);
      setPrintSuccessMsg(
        lang === 'ar'
          ? `تم حفظ نسخة مستند ثابتة (${res.instance.document_number}).`
          : `Immutable document snapshot saved (${res.instance.document_number}).`
      );
      onPrinted?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save document snapshot');
    } finally {
      setSavingSnapshot(false);
    }
  };

  const handleRetryFailed = async () => {
    if (skipped.length === 0 || retrying) return;
    setRetrying(true);
    setError('');
    try {
      const res = await apiRequest<{
        batchId: string;
        documents: Array<Record<string, any>>;
        skipped: Array<{ refId: string; reason: string }>;
      }>('/print/documents/batch/retry', {
        method: 'POST',
        body: {
          docType,
          failedRefIds: skipped.map((s) => s.refId),
          originalBatchId: batchId,
        },
      });
      if (res.documents?.length) {
        setDocuments((prev) => [...prev, ...res.documents]);
      }
      setSkipped(res.skipped || []);
      setPrintSuccessMsg(
        lang === 'ar'
          ? `تمت إعادة المحاولة: نجح ${res.documents?.length || 0} وتبقى ${res.skipped?.length || 0}.`
          : `Retry finished: ${res.documents?.length || 0} recovered, ${res.skipped?.length || 0} still skipped.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Retry failed');
    } finally {
      setRetrying(false);
    }
  };

  const handlePrintNow = async () => {
    if (documents.length === 0 || !isolatedHtml || printLockRef.current || isCancelledInstance || isReprintBlocked) return;
    printLockRef.current = true;
    setPrinting(true);
    setError('');
    setPrintSuccessMsg('');
    const idempotencyKey = `PRT-${docType}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    try {
      if (instanceMeta?.id) {
        const res = await apiRequest<{ status: string; printAttempts: number; isReprint: boolean }>(
          `/documents/${encodeURIComponent(String(instanceMeta.id))}/print`,
          {
            method: 'POST',
            idempotencyKey,
            body: { copies: 1, printerName: 'Isolated Document Print', idempotencyKey },
          }
        );
        setInstanceMeta((prev) => (prev ? { ...prev, status: res.status, print_attempts: res.printAttempts } : prev));
        setPrintSuccessMsg(
          lang === 'ar'
            ? `تم تسجيل الطباعة للمستند ${instanceMeta.document_number}.`
            : `Print recorded for ${instanceMeta.document_number} (Attempt #${res.printAttempts}).`
        );
      } else if (documents.length > 1) {
        const items = documents.map((d) => ({
          orderNumber: String(d.order?.order_number || d.purchaseOrder?.po_number || d.transfer?.transfer_number || d.referenceNumber),
          referenceNumber: String(d.referenceNumber || d.order?.order_number || ''),
        }));
        await apiRequest('/print/log/batch', {
          method: 'POST',
          idempotencyKey,
          body: {
            documentType: docType,
            batchId: batchId || undefined,
            idempotencyKey,
            items,
            copies: 1,
            printerName: 'Isolated Document Print',
          },
        });
        setPrintSuccessMsg(
          lang === 'ar'
            ? `تم تسجيل دفعة طباعة لعدد ${documents.length} مستند.`
            : `Batch print job recorded for ${documents.length} documents.`
        );
      } else {
        const docData = documents[0];
        const orderNum = String(
          docData.order?.order_number || docData.purchaseOrder?.po_number || docData.transfer?.transfer_number || docData.referenceNumber
        );
        await apiRequest('/print/log', {
          method: 'POST',
          idempotencyKey,
          body: {
            documentType: docType,
            orderNumber: orderNum,
            referenceNumber: String(docData.referenceNumber || orderNum),
            paperSize: `${currentTemplate.paperSize} ${currentTemplate.orientation}`,
            copies: 1,
            printerName: 'Isolated Document Print',
            idempotencyKey,
          },
        });
        setPrintSuccessMsg(lang === 'ar' ? 'تم إرسال المستند للطباعة المعزولة.' : 'Document sent to isolated print renderer.');
      }

      onPrinted?.();
      await printIsolatedHtml(isolatedHtml);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to execute document print');
    } finally {
      printLockRef.current = false;
      setPrinting(false);
    }
  };

  const handleExportHtml = () => {
    if (!isolatedHtml) return;
    const refPart = instanceMeta?.document_number || documents[0]?.referenceNumber || docType;
    exportPrintReadyHtml(isolatedHtml, `${docType}-${refPart}.html`);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3"
      onClick={onClose}
    >
      <div
        className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl w-full max-w-5xl max-h-[93vh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Contextual Print Toolbar — Completely isolated from print output */}
        <div className="px-5 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3 bg-[#FFFFFF]">
          <div className="flex flex-wrap items-center gap-2">
            {!isSnapshotMode ? (
              <select
                value={docType}
                onChange={(e) => {
                  const next = normalizeDocumentType(e.target.value);
                  setDocType(next);
                  loadDocuments(next, target.refs);
                }}
                className="h-8 px-2.5 text-xs border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] text-[#0F172A] font-medium"
              >
                {entityFilteredTemplates.map((d) => (
                  <option key={d.id} value={d.id}>
                    {lang === 'ar' ? d.ar : d.en}
                  </option>
                ))}
              </select>
            ) : (
              <span className="h-8 inline-flex items-center px-2.5 text-xs border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] text-[#0F172A] font-semibold">
                {lang === 'ar' ? currentTemplate.ar : currentTemplate.en}
              </span>
            )}

            <span className="text-xs text-[#475569] font-mono bg-[#F1F5F9] border border-[#E2E8F0] px-2 py-1 rounded">
              {instanceMeta?.document_number
                ? `${instanceMeta.document_number} · ${instanceMeta.status}`
                : isBatch
                ? lang === 'ar'
                  ? `الدفعة: ${documents.length} جاهز من ${target.refs.length}`
                  : `Batch: ${documents.length} ready / ${target.refs.length} selected`
                : target.titleHint || target.refs[0]}
            </span>

            {!isBatch && !instanceMeta && canGenerateSnapshot && documents.length === 1 && (
              <button
                type="button"
                disabled={savingSnapshot}
                onClick={handleSaveSnapshot}
                className="inline-flex items-center gap-1 h-8 px-2.5 text-xs rounded-lg border border-[#E2E8F0] bg-white text-[#334155] hover:bg-[#F8FAFC] font-medium disabled:opacity-50"
              >
                {savingSnapshot ? <ButtonSpinner /> : <FileCheck2 className="w-3.5 h-3.5" />}
                <span>{lang === 'ar' ? 'حفظ نسخة رسمية' : 'Lock Snapshot'}</span>
              </button>
            )}

            {combinedHistory.length > 0 && (
              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                className={`inline-flex items-center gap-1 h-8 px-2.5 text-xs rounded-lg border font-medium transition-colors ${
                  showHistory
                    ? 'bg-[#0F172A] text-white border-[#0F172A]'
                    : 'bg-white text-[#475569] border-[#E2E8F0] hover:bg-[#F8FAFC]'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span>{lang === 'ar' ? 'السجل' : 'History'} ({combinedHistory.length})</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!isolatedHtml || loading}
              onClick={handleExportHtml}
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs rounded-lg border border-[#E2E8F0] bg-white text-[#334155] hover:bg-[#F8FAFC] font-medium disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'تصدير' : 'Export'}</span>
            </button>

            <button
              type="button"
              disabled={documents.length === 0 || loading || printing || isCancelledInstance || isReprintBlocked}
              onClick={handlePrintNow}
              className="inline-flex items-center gap-1.5 h-8 px-4 text-xs rounded-lg bg-[#0F172A] text-white font-semibold hover:bg-[#334155] disabled:opacity-40"
            >
              {printing ? <ButtonSpinner light /> : <Printer className="w-3.5 h-3.5" />}
              <span>
                {isBatch
                  ? lang === 'ar'
                    ? `طباعة (${documents.length})`
                    : `Print (${documents.length})`
                  : lang === 'ar'
                  ? 'طباعة'
                  : 'Print'}
              </span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="inline-flex items-center justify-center h-8 w-8 rounded-lg bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#334155]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Status / Stage Gate / Partial Batch Failure Alerts */}
        {(error || skipped.length > 0 || printSuccessMsg || isCancelledInstance || isReprintBlocked) && (
          <div className="px-5 space-y-2 pt-2.5">
            {isCancelledInstance && (
              <div className="p-2.5 rounded-lg border border-[#FECACA] bg-[#FEE2E2] text-xs text-[#991B1B] font-medium">
                {lang === 'ar'
                  ? 'تم إلغاء هذا المستند ولا يمكن طباعته.'
                  : 'This document instance is Cancelled and cannot be printed.'}
              </div>
            )}
            {isReprintBlocked && (
              <div className="p-2.5 rounded-lg border border-[#FDE68A] bg-[#FEF3C7] text-xs text-[#92400E] font-medium">
                {lang === 'ar'
                  ? 'إعادة الطباعة تتطلب صلاحية print.reprint.'
                  : 'Reprinting this document requires supervisor reprint authorization (print.reprint).'}
              </div>
            )}
            {error && (
              <div className="p-2.5 rounded-lg border border-[#FECACA] bg-[#FEE2E2] text-xs text-[#991B1B] font-medium">
                {error}
              </div>
            )}
            {printSuccessMsg && (
              <div className="p-2.5 rounded-lg border border-[#BBF7D0] bg-[#DCFCE7] text-xs text-[#166534] font-medium">
                {printSuccessMsg}
              </div>
            )}
            {skipped.length > 0 && (
              <div className="p-2.5 rounded-lg border border-[#FDE68A] bg-[#FEF3C7] text-xs text-[#92400E] flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="font-semibold mb-1">
                    {lang === 'ar'
                      ? `تم تخطي ${skipped.length} مستند بسبب الصلاحيات أو المرحلة التشغيلية:`
                      : `${skipped.length} document(s) skipped due to permissions or operational stage:`}
                  </div>
                  <div className="space-y-0.5">
                    {skipped.map((s) => (
                      <div key={s.refId} className="font-mono text-[11px]">
                        {s.refId}: {s.reason}
                      </div>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={retrying}
                  onClick={handleRetryFailed}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-[#92400E] text-white text-[11px] font-semibold hover:bg-[#78350F] disabled:opacity-50"
                >
                  {retrying ? <ButtonSpinner light /> : <RotateCcw className="w-3 h-3" />}
                  <span>{lang === 'ar' ? 'إعادة المحاولة' : 'Retry Failed'}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Print History Panel */}
        {showHistory && (
          <div className="px-5 pt-3">
            <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg overflow-hidden max-h-44 overflow-y-auto">
              <div className="px-4 py-2 border-b border-[#E2E8F0] font-semibold text-xs text-[#0F172A] bg-[#F8FAFC]">
                {lang === 'ar' ? 'سجل الطباعة وإعادة الطباعة' : 'Document Print & Reprint Audit History'}
              </div>
              <table className="w-full text-xs">
                <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="px-3 py-1.5 text-start">Printed At</th>
                    <th className="px-3 py-1.5 text-start">Document</th>
                    <th className="px-3 py-1.5 text-start">Ref #</th>
                    <th className="px-3 py-1.5 text-start">Batch</th>
                    <th className="px-3 py-1.5 text-start">Printed By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {combinedHistory.map((h) => (
                    <tr key={String(h.id)}>
                      <td className="px-3 py-1.5 tabular-nums text-[#64748B]">{String(h.printed_at)}</td>
                      <td className="px-3 py-1.5 font-medium">{String(h.document_type)}</td>
                      <td className="px-3 py-1.5 font-mono">{String(h.reference_number)}</td>
                      <td className="px-3 py-1.5 font-mono text-[#64748B]">{String(h.batch_id || '—')}</td>
                      <td className="px-3 py-1.5">{String(h.printed_by_name)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Isolated Document Preview Frame (WYSIWYG — 100% identical to printed output) */}
        <div className="flex-1 bg-[#F1F5F9] p-3 overflow-hidden flex flex-col min-h-[60vh]">
          {loading ? (
            <CenteredSpinner className="py-16" />
          ) : documents.length === 0 && !error ? (
            <div className="py-12 text-center text-xs text-[#64748B]">
              {lang === 'ar' ? 'لا توجد مستندات جاهزة للطباعة.' : 'No eligible documents ready to print.'}
            </div>
          ) : isolatedHtml ? (
            <iframe
              title="Isolated Document Print Preview"
              srcDoc={isolatedHtml}
              className="w-full flex-1 bg-white border border-[#CBD5E1] rounded-lg shadow-inner"
            />
          ) : null}
        </div>
      </div>
    </div>
  );
};
