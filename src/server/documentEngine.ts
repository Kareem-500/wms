/**
 * APT ERP + WMS — Centralized Operational Document Engine,
 * Stage Gating, Location Enrichment & Immutable Snapshot Lifecycle
 */

import crypto from 'node:crypto';
import { db, nextSequenceCode, withTransaction } from './db';
import { AuthedRequest, logAudit } from './auth';
import { canViewFinancialAmounts, hasPermission, redactFinancialsForUser } from './rbac';
import { getWarehouseZoneLocation } from './locationTraceability';

export type PaperOrientation = 'portrait' | 'landscape';

export interface DocumentSpec {
  docType: string;
  referenceType: string;
  labelEn: string;
  labelAr: string;
  paperSize: 'A4';
  orientation: PaperOrientation;
  isCustomerFacing: boolean;
  financeOnly: boolean;
  hideFinancials: boolean;
}

export const DOCUMENT_SPEC_MAP: Record<string, DocumentSpec> = {
  sales_order: {
    docType: 'sales_order',
    referenceType: 'SalesOrder',
    labelEn: 'Sales Order',
    labelAr: 'أمر بيع',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: true,
    financeOnly: false,
    hideFinancials: false,
  },
  picking_list: {
    docType: 'picking_list',
    referenceType: 'PickingOrder',
    labelEn: 'Picking List',
    labelAr: 'قائمة التجهيز والالتقاط',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: true,
  },
  picking_confirmation: {
    docType: 'picking_confirmation',
    referenceType: 'PickingOrder',
    labelEn: 'Picking Confirmation',
    labelAr: 'تأكيد الالتقاط',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: true,
  },
  packing_list: {
    docType: 'packing_list',
    referenceType: 'PackingOrder',
    labelEn: 'Packing Document',
    labelAr: 'مستند التعبئة والتغليف',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: true,
  },
  carton_labels: {
    docType: 'carton_labels',
    referenceType: 'PackingOrder',
    labelEn: 'Carton Shipping Labels',
    labelAr: 'ملصقات الكراتين للشحن',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: true,
  },
  proforma_invoice: {
    docType: 'proforma_invoice',
    referenceType: 'Invoice',
    labelEn: 'Pro Forma Invoice',
    labelAr: 'فاتورة مبدئية',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: true,
    financeOnly: true,
    hideFinancials: false,
  },
  customer_invoice: {
    docType: 'customer_invoice',
    referenceType: 'Invoice',
    labelEn: 'Tax Invoice',
    labelAr: 'فاتورة ضريبية',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: true,
    financeOnly: true,
    hideFinancials: false,
  },
  delivery_permission: {
    docType: 'delivery_permission',
    referenceType: 'SalesOrder',
    labelEn: 'Delivery Permission',
    labelAr: 'إذن تسليم / صرف',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: true,
  },
  bill_of_lading: {
    docType: 'bill_of_lading',
    referenceType: 'ShippingOrder',
    labelEn: 'Shipping Document / Bill of Lading',
    labelAr: 'بوليصة ومستند الشحن',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: true,
    financeOnly: false,
    hideFinancials: true,
  },
  pod: {
    docType: 'pod',
    referenceType: 'DeliveryConfirmation',
    labelEn: 'Proof of Delivery (POD)',
    labelAr: 'إثبات التسليم',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: true,
    financeOnly: false,
    hideFinancials: true,
  },
  warehouse_receiving_report: {
    docType: 'warehouse_receiving_report',
    referenceType: 'PurchaseOrder',
    labelEn: 'Warehouse Receiving Report',
    labelAr: 'تقرير استلام المستودع',
    paperSize: 'A4',
    orientation: 'landscape',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: false,
  },
  container_receiving_report: {
    docType: 'container_receiving_report',
    referenceType: 'PurchaseOrder',
    labelEn: 'Warehouse / Container Receiving Report',
    labelAr: 'تقرير استلام الحاوية والمستودع',
    paperSize: 'A4',
    orientation: 'landscape',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: false,
  },
  container_receiving_inspection: {
    docType: 'container_receiving_inspection',
    referenceType: 'PurchaseOrder',
    labelEn: 'Container Receiving Inspection',
    labelAr: 'فحص استلام الحاوية',
    paperSize: 'A4',
    orientation: 'landscape',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: true,
  },
  stock_transfer: {
    docType: 'stock_transfer',
    referenceType: 'Transfer',
    labelEn: 'Warehouse Transfer Order',
    labelAr: 'أمر تحويل بين المستودعات',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: true,
  },
  transfer_receipt: {
    docType: 'transfer_receipt',
    referenceType: 'Transfer',
    labelEn: 'Warehouse Transfer Receipt',
    labelAr: 'إيصال استلام تحويل مستودعي',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: true,
  },
  location_movement: {
    docType: 'location_movement',
    referenceType: 'LocationMovement',
    labelEn: 'Location Movement Voucher',
    labelAr: 'سند حركة موقع تخزيني',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: true,
  },
  inventory_adjustment: {
    docType: 'inventory_adjustment',
    referenceType: 'InventoryAdjustment',
    labelEn: 'Inventory Adjustment Voucher',
    labelAr: 'سند تسوية مخزنية',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: false,
  },
  stock_transaction_report: {
    docType: 'stock_transaction_report',
    referenceType: 'LocationHistory',
    labelEn: 'Stock Transaction & Location History Report',
    labelAr: 'تقرير حركات المخزون والمواقع',
    paperSize: 'A4',
    orientation: 'landscape',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: true,
  },
  return_receipt: {
    docType: 'return_receipt',
    referenceType: 'Return',
    labelEn: 'Return Receiving Document (RMA)',
    labelAr: 'مستند استلام مرتجعات',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: false,
  },
};

function stripFinancialFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripFinancialFields);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (['unit_price', 'line_total', 'subtotal', 'tax_amount', 'discount_amount', 'total_amount', 'unit_cost', 'standard_cost', 'credit_amount'].includes(k)) {
        out[k] = null;
      } else {
        out[k] = stripFinancialFields(v);
      }
    }
    return out;
  }
  return value;
}

export type DocumentBuildResult =
  | {
      status: 200;
      data: Record<string, any>;
      meta: {
        documentType: string;
        referenceType: string;
        referenceId: string;
        referenceNumber: string;
        paperSize: 'A4';
        orientation: PaperOrientation;
        isCustomerFacing: boolean;
      };
    }
  | { status: 403 | 404 | 422; error: string };

export function buildContextualDocumentPayload(
  docTypeRaw: string,
  refId: string,
  user: NonNullable<AuthedRequest['user']>
): DocumentBuildResult {
  const docType = docTypeRaw === 'delivery_note' ? 'pod' : docTypeRaw;
  const spec = DOCUMENT_SPEC_MAP[docType];
  if (!spec) {
    return { status: 404, error: `Unsupported document type: ${docType}` };
  }

  if (spec.financeOnly && !canViewFinancialAmounts(user)) {
    return { status: 403, error: 'Financial document printing is restricted for this department.' };
  }

  const baseMeta = {
    paperSize: spec.paperSize,
    orientation: spec.orientation,
    isCustomerFacing: spec.isCustomerFacing,
    labelEn: spec.labelEn,
    labelAr: spec.labelAr,
  };

  // 1. STOCK TRANSFER & TRANSFER RECEIPT
  if (docType === 'stock_transfer' || docType === 'transfer_receipt') {
    const trf = db
      .prepare(
        `SELECT t.*, fw.name AS from_warehouse_name, fw.name_ar AS from_warehouse_name_ar, fw.code AS from_warehouse_code,
                tw.name AS to_warehouse_name, tw.name_ar AS to_warehouse_name_ar, tw.code AS to_warehouse_code
         FROM transfers t
         LEFT JOIN warehouses fw ON fw.id = t.from_warehouse_id
         LEFT JOIN warehouses tw ON tw.id = t.to_warehouse_id
         WHERE t.id = ? OR t.transfer_number = ?`
      )
      .get(refId, refId) as Record<string, any> | undefined;
    if (!trf) return { status: 404, error: 'Warehouse transfer not found.' };
    if (String(trf.status) === 'Cancelled') {
      return { status: 422, error: `Cannot generate document for cancelled transfer ${trf.transfer_number}.` };
    }
    if (docType === 'transfer_receipt' && String(trf.status) !== 'Received') {
      return {
        status: 422,
        error: `Transfer Receipt can only be generated after transfer receipt is completed (current status: ${trf.status}).`,
      };
    }

    const rawLines = db
      .prepare(
        `SELECT tl.*, pb.barcode, p.name_ar, p.unit_of_measure
         FROM transfer_lines tl
         LEFT JOIN products p ON p.id = tl.product_id
         LEFT JOIN product_barcodes pb ON pb.product_id = tl.product_id AND pb.is_primary = 1
         WHERE tl.transfer_id = ?`
      )
      .all(trf.id) as Array<Record<string, any>>;

    const fallbackSrc = db
      .prepare('SELECT id, code FROM warehouse_locations WHERE warehouse_id = ? AND is_blocked = 0 ORDER BY id LIMIT 1')
      .get(trf.from_warehouse_id) as { id: string; code: string } | undefined;
    const fallbackDest = db
      .prepare('SELECT id, code FROM warehouse_locations WHERE warehouse_id = ? AND is_blocked = 0 ORDER BY id LIMIT 1')
      .get(trf.to_warehouse_id) as { id: string; code: string } | undefined;

    const lines = rawLines.map((l) => ({
      ...l,
      source_location_code: l.source_location_code || fallbackSrc?.code || 'N/A',
      dest_location_code: l.dest_location_code || fallbackDest?.code || 'N/A',
    }));

    const referenceNumber = docType === 'transfer_receipt' ? `TRR-${String(trf.transfer_number).replace('TRF-', '')}` : String(trf.transfer_number);
    const printHistory = db
      .prepare('SELECT * FROM print_jobs WHERE document_type = ? AND (reference_number = ? OR order_number = ?) ORDER BY printed_at DESC')
      .all(docType, referenceNumber, trf.transfer_number);

    const data = stripFinancialFields({
      docType,
      ...baseMeta,
      referenceNumber,
      transfer: trf,
      lines,
      printHistory,
    }) as Record<string, any>;

    return {
      status: 200,
      data,
      meta: {
        documentType: docType,
        referenceType: spec.referenceType,
        referenceId: String(trf.id),
        referenceNumber,
        paperSize: spec.paperSize,
        orientation: spec.orientation,
        isCustomerFacing: spec.isCustomerFacing,
      },
    };
  }

  // 2. WAREHOUSE / CONTAINER RECEIVING REPORT & CONTAINER RECEIVING INSPECTION
  if (docType === 'warehouse_receiving_report' || docType === 'container_receiving_report' || docType === 'container_receiving_inspection') {
    const po = db
      .prepare(
        `SELECT po.*, s.code AS supplier_code, s.name AS supplier_name, s.name_ar AS supplier_name_ar, s.city AS supplier_city,
                w.code AS warehouse_code, w.name AS warehouse_name, w.name_ar AS warehouse_name_ar, w.address AS warehouse_address
         FROM purchase_orders po
         JOIN suppliers s ON s.id = po.supplier_id
         JOIN warehouses w ON w.id = po.warehouse_id
         WHERE po.id = ? OR po.po_number = ?`
      )
      .get(refId, refId) as Record<string, any> | undefined;
    if (!po) return { status: 404, error: 'Purchase Order / Receiving document not found.' };

    const receivedStatuses = new Set(['Received', 'Fully Received', 'Partially Received']);
    const isReceived = receivedStatuses.has(String(po.status));
    const isInspected = Boolean(po.inspection_status && String(po.inspection_status) !== 'Pending');
    if (!isReceived && !(docType === 'container_receiving_inspection' && isInspected)) {
      return {
        status: 422,
        error: `${spec.labelEn} cannot be generated before warehouse receiving is recorded (current PO status: ${po.status}).`,
      };
    }

    const rcvZone = getWarehouseZoneLocation(String(po.warehouse_id), 'RECEIVING');
    const fallbackStorage = db
      .prepare("SELECT id, code FROM warehouse_locations WHERE warehouse_id = ? AND is_blocked = 0 AND is_frozen = 0 AND location_type IN ('STORAGE', 'PICKING') ORDER BY id LIMIT 1")
      .get(po.warehouse_id) as { id: string; code: string } | undefined;

    const rawLines = db
      .prepare(
        `SELECT pol.*, pb.barcode, p.name_ar, p.unit_of_measure
         FROM purchase_order_lines pol
         LEFT JOIN products p ON p.id = pol.product_id
         LEFT JOIN product_barcodes pb ON pb.product_id = pol.product_id AND pb.is_primary = 1
         WHERE pol.purchase_order_id = ?`
      )
      .all(po.id) as Array<Record<string, any>>;

    const lines = rawLines.map((l) => ({
      ...l,
      receiving_location_code: rcvZone?.code || 'RCV-DOCK',
      dest_location_code: l.dest_location_code || fallbackStorage?.code || rcvZone?.code || 'STORAGE',
      inspection_status: l.inspection_status || po.inspection_status || 'Passed',
    }));

    const grnRef =
      docType === 'container_receiving_inspection'
        ? `CRI-${String(po.po_number).replace('PO-', '')}`
        : `GRN-${String(po.po_number).replace('PO-', '')}`;
    const printHistory = db
      .prepare('SELECT * FROM print_jobs WHERE document_type = ? AND (reference_number = ? OR order_number = ?) ORDER BY printed_at DESC')
      .all(docType, grnRef, po.po_number);

    const rawPayload = {
      docType,
      ...baseMeta,
      referenceNumber: grnRef,
      purchaseOrder: {
        ...po,
        receiving_zone_code: rcvZone?.code || 'RCV-DOCK',
      },
      lines,
      printHistory,
    };
    const finalPayload = spec.hideFinancials
      ? (stripFinancialFields(rawPayload) as Record<string, any>)
      : (redactFinancialsForUser(rawPayload, user) as Record<string, any>);

    return {
      status: 200,
      data: finalPayload,
      meta: {
        documentType: docType,
        referenceType: spec.referenceType,
        referenceId: String(po.id),
        referenceNumber: grnRef,
        paperSize: spec.paperSize,
        orientation: spec.orientation,
        isCustomerFacing: spec.isCustomerFacing,
      },
    };
  }

  // 3. LOCATION MOVEMENT VOUCHER
  if (docType === 'location_movement') {
    const mv = db
      .prepare('SELECT * FROM location_movements WHERE id = ? OR movement_number = ?')
      .get(refId, refId) as Record<string, any> | undefined;
    if (!mv) return { status: 404, error: 'Location movement record not found.' };
    if (String(mv.movement_status) !== 'Posted') {
      return {
        status: 422,
        error: `Location Movement document can only be generated after movement is Posted (current status: ${mv.movement_status}).`,
      };
    }

    const printHistory = db
      .prepare('SELECT * FROM print_jobs WHERE document_type = ? AND reference_number = ? ORDER BY printed_at DESC')
      .all(docType, mv.movement_number);

    const data = stripFinancialFields({
      docType,
      ...baseMeta,
      referenceNumber: mv.movement_number,
      movement: mv,
      printHistory,
    }) as Record<string, any>;

    return {
      status: 200,
      data,
      meta: {
        documentType: docType,
        referenceType: spec.referenceType,
        referenceId: String(mv.id),
        referenceNumber: String(mv.movement_number),
        paperSize: spec.paperSize,
        orientation: spec.orientation,
        isCustomerFacing: spec.isCustomerFacing,
      },
    };
  }

  // 4. INVENTORY ADJUSTMENT VOUCHER
  if (docType === 'inventory_adjustment') {
    const tx = db
      .prepare(
        `SELECT it.*, p.search_name, p.name_ar, pb.barcode, w.name AS warehouse_name, w.name_ar AS warehouse_name_ar,
                COALESCE(sl.code, dl.code) AS location_code, COALESCE(sl.zone, dl.zone) AS location_zone
         FROM inventory_transactions it
         LEFT JOIN products p ON p.id = it.product_id
         LEFT JOIN product_barcodes pb ON pb.product_id = it.product_id AND pb.is_primary = 1
         LEFT JOIN warehouses w ON w.id = it.warehouse_id
         LEFT JOIN warehouse_locations sl ON sl.id = it.source_location_id
         LEFT JOIN warehouse_locations dl ON dl.id = it.destination_location_id
         WHERE (it.tx_type IN ('STOCK_ADJUSTMENT', 'ADJUSTMENT', 'CYCLE_COUNT') OR it.ref_doc_type = 'ADJUSTMENT')
           AND (it.id = ? OR it.tx_number = ? OR it.ref_doc_number = ?)
         ORDER BY it.timestamp DESC LIMIT 1`
      )
      .get(refId, refId, refId) as Record<string, any> | undefined;

    if (!tx) return { status: 404, error: 'Inventory adjustment record not found.' };

    const referenceNumber = String(tx.ref_doc_number || tx.tx_number);
    const printHistory = db
      .prepare('SELECT * FROM print_jobs WHERE document_type = ? AND reference_number = ? ORDER BY printed_at DESC')
      .all(docType, referenceNumber);

    const payload = redactFinancialsForUser(
      {
        docType,
        ...baseMeta,
        referenceNumber,
        adjustment: tx,
        printHistory,
      },
      user
    ) as Record<string, any>;

    return {
      status: 200,
      data: payload,
      meta: {
        documentType: docType,
        referenceType: spec.referenceType,
        referenceId: String(tx.id),
        referenceNumber,
        paperSize: spec.paperSize,
        orientation: spec.orientation,
        isCustomerFacing: spec.isCustomerFacing,
      },
    };
  }

  // 5. STOCK TRANSACTION & LOCATION HISTORY REPORT
  if (docType === 'stock_transaction_report') {
    let whereClause = "WHERE movement_status = 'Posted'";
    const params: string[] = [];
    let scopeLabel = 'All Warehouses & Items';

    if (refId && refId !== 'ALL') {
      const wh = db.prepare('SELECT id, name FROM warehouses WHERE id = ? OR code = ?').get(refId, refId) as
        | { id: string; name: string }
        | undefined;
      if (wh) {
        whereClause += ' AND (source_warehouse_id = ? OR dest_warehouse_id = ?)';
        params.push(wh.id, wh.id);
        scopeLabel = `Warehouse: ${wh.name} (${wh.id})`;
      } else {
        const prod = db.prepare('SELECT id, code, search_name FROM products WHERE id = ? OR code = ?').get(refId, refId) as
          | { id: string; code: string; search_name: string }
          | undefined;
        if (!prod) {
          return { status: 404, error: `No warehouse or item found matching '${refId}'.` };
        }
        whereClause += ' AND product_id = ?';
        params.push(prod.id);
        scopeLabel = `Item: ${prod.code} — ${prod.search_name}`;
      }
    }

    const movements = db
      .prepare(`SELECT * FROM location_movements ${whereClause} ORDER BY created_at DESC, id DESC LIMIT 200`)
      .all(...params) as Array<Record<string, any>>;

    const referenceNumber = `STR-${refId === 'ALL' ? 'ALL' : refId}`;
    const printHistory = db
      .prepare('SELECT * FROM print_jobs WHERE document_type = ? AND reference_number = ? ORDER BY printed_at DESC')
      .all(docType, referenceNumber);

    const data = stripFinancialFields({
      docType,
      ...baseMeta,
      referenceNumber,
      scopeLabel,
      generatedAt: new Date().toISOString().replace('T', ' ').substring(0, 19),
      movements,
      printHistory,
    }) as Record<string, any>;

    return {
      status: 200,
      data,
      meta: {
        documentType: docType,
        referenceType: spec.referenceType,
        referenceId: refId || 'ALL',
        referenceNumber,
        paperSize: spec.paperSize,
        orientation: spec.orientation,
        isCustomerFacing: spec.isCustomerFacing,
      },
    };
  }

  // 6. RETURN RECEIVING DOCUMENT (RMA)
  if (docType === 'return_receipt') {
    const rma = db
      .prepare(
        `SELECT r.*, c.name AS customer_name, c.name_ar AS customer_name_ar, c.city AS customer_city, c.address AS customer_address,
                w.name AS warehouse_name, w.name_ar AS warehouse_name_ar
         FROM returns r
         JOIN customers c ON c.id = r.customer_id
         LEFT JOIN warehouses w ON w.id = r.warehouse_id
         WHERE r.id = ? OR r.rma_number = ?`
      )
      .get(refId, refId) as Record<string, any> | undefined;
    if (!rma) return { status: 404, error: 'Return RMA not found.' };

    const qLoc = db
      .prepare("SELECT id, code FROM warehouse_locations WHERE id = ? OR (warehouse_id = ? AND zone LIKE '%Quarantine%') LIMIT 1")
      .get(rma.quarantine_location_id || '', rma.warehouse_id) as { id: string; code: string } | undefined;

    const lines = db
      .prepare(
        `SELECT rl.*, pb.barcode, p.name_ar
         FROM return_lines rl
         LEFT JOIN products p ON p.id = rl.product_id
         LEFT JOIN product_barcodes pb ON pb.product_id = rl.product_id AND pb.is_primary = 1
         WHERE rl.return_id = ?`
      )
      .all(rma.id);

    const printHistory = db
      .prepare('SELECT * FROM print_jobs WHERE document_type = ? AND reference_number = ? ORDER BY printed_at DESC')
      .all(docType, rma.rma_number);

    const payload = redactFinancialsForUser(
      {
        docType,
        ...baseMeta,
        referenceNumber: rma.rma_number,
        rma: {
          ...rma,
          quarantine_location_code: rma.quarantine_location_code || qLoc?.code || 'C-05-Q',
        },
        lines,
        printHistory,
      },
      user
    ) as Record<string, any>;

    return {
      status: 200,
      data: payload,
      meta: {
        documentType: docType,
        referenceType: spec.referenceType,
        referenceId: String(rma.id),
        referenceNumber: String(rma.rma_number),
        paperSize: spec.paperSize,
        orientation: spec.orientation,
        isCustomerFacing: spec.isCustomerFacing,
      },
    };
  }

  // 7. ORDER-CENTRIC DOCUMENTS (Sales Order, Picking List, Picking Confirmation, Packing List, Carton Labels, Pro Forma, Tax Invoice, Delivery Permission, BOL, POD)
  let resolvedOrderId = refId;
  const invLookup = db
    .prepare('SELECT sales_order_id FROM invoices WHERE id = ? OR invoice_number = ? LIMIT 1')
    .get(refId, refId) as { sales_order_id: string } | undefined;
  if (invLookup?.sales_order_id) {
    resolvedOrderId = invLookup.sales_order_id;
  } else {
    const pkLookup = db
      .prepare('SELECT sales_order_id FROM picking_orders WHERE id = ? OR picking_number = ? LIMIT 1')
      .get(refId, refId) as { sales_order_id: string } | undefined;
    if (pkLookup?.sales_order_id) {
      resolvedOrderId = pkLookup.sales_order_id;
    } else {
      const shLookup = db
        .prepare('SELECT sales_order_id FROM shipping_orders WHERE id = ? OR shipment_number = ? OR bol_number = ? LIMIT 1')
        .get(refId, refId, refId) as { sales_order_id: string } | undefined;
      if (shLookup?.sales_order_id) {
        resolvedOrderId = shLookup.sales_order_id;
      }
    }
  }

  const order = db
    .prepare(
      `SELECT so.*, c.code AS customer_code, c.name AS customer_name, c.name_ar AS customer_name_ar,
              c.address AS customer_address, c.city AS customer_city, c.phone AS customer_phone, c.tax_number AS customer_tax,
              c.weekly_holiday AS customer_weekly_holiday, c.delivery_restrictions AS customer_delivery_restrictions,
              w.code AS warehouse_code, w.name AS warehouse_name, w.name_ar AS warehouse_name_ar, w.address AS warehouse_address
       FROM sales_orders so
       JOIN customers c ON c.id = so.customer_id
       JOIN warehouses w ON w.id = so.warehouse_id
       WHERE (so.id = ? OR so.order_number = ?) AND so.deleted_at IS NULL`
    )
    .get(resolvedOrderId, resolvedOrderId) as Record<string, any> | undefined;

  if (!order) return { status: 404, error: 'Sales order not found.' };

  const orderStatus = String(order.status);
  if (orderStatus === 'Cancelled' && docType !== 'sales_order') {
    return { status: 422, error: `Cannot generate ${spec.labelEn} for cancelled order ${order.order_number}.` };
  }

  const rawLines = db
    .prepare(
      `SELECT sol.*, pb.barcode, p.unit_of_measure
       FROM sales_order_lines sol
       LEFT JOIN products p ON p.id = sol.product_id
       LEFT JOIN product_barcodes pb ON pb.product_id = sol.product_id AND pb.is_primary = 1
       WHERE sol.sales_order_id = ?`
    )
    .all(order.id) as Array<Record<string, any>>;

  const picking = db
    .prepare('SELECT * FROM picking_orders WHERE sales_order_id = ? ORDER BY created_at DESC LIMIT 1')
    .get(order.id) as Record<string, any> | undefined;
  let pickingLines: Array<Record<string, any>> = [];
  if (picking) {
    pickingLines = db
      .prepare(
        `SELECT pl.*, wl.zone AS location_zone, COALESCE(pl.barcode, pb.barcode) AS barcode
         FROM picking_lines pl
         LEFT JOIN warehouse_locations wl ON wl.code = pl.location_code
         LEFT JOIN product_barcodes pb ON pb.product_id = pl.product_id AND pb.is_primary = 1
         WHERE pl.picking_order_id = ?`
      )
      .all(picking.id) as Array<Record<string, any>>;
    picking.lines = pickingLines;
  }

  const packing = db
    .prepare('SELECT * FROM packing_orders WHERE sales_order_id = ? ORDER BY started_at DESC LIMIT 1')
    .get(order.id) as Record<string, any> | undefined;

  const cartons = db.prepare('SELECT * FROM cartons WHERE sales_order_id = ?').all(order.id) as Array<Record<string, any>>;
  for (const c of cartons) {
    c.items = db.prepare('SELECT * FROM carton_items WHERE carton_id = ?').all(c.id);
  }
  const shipping = (db.prepare('SELECT * FROM shipping_orders WHERE sales_order_id = ? ORDER BY id DESC LIMIT 1').get(order.id) as
    | Record<string, any>
    | undefined) || null;
  const pod = (db
    .prepare('SELECT * FROM delivery_confirmations WHERE sales_order_id = ? ORDER BY confirmed_at DESC LIMIT 1')
    .get(order.id) as Record<string, any> | undefined) || null;
  const invoice = (db
    .prepare('SELECT * FROM invoices WHERE sales_order_id = ? ORDER BY issue_date DESC LIMIT 1')
    .get(order.id) as Record<string, any> | undefined) || null;

  // --- OPERATIONAL STAGE GATES ---
  const PICKING_LIST_ALLOWED = new Set([
    'Allocated',
    'Picking Pending',
    'Picking In Progress',
    'Partially Picked',
    'Picked',
    'Packed',
    'Ready to Ship',
    'Shipped',
    'Partially Delivered',
    'Delivered',
    'Closed',
  ]);
  const PICKING_CONFIRMED_ALLOWED = new Set([
    'Partially Picked',
    'Picked',
    'Packed',
    'Ready to Ship',
    'Shipped',
    'Partially Delivered',
    'Delivered',
    'Closed',
  ]);
  const PACKED_ALLOWED = new Set(['Packed', 'Ready to Ship', 'Shipped', 'Partially Delivered', 'Delivered', 'Closed']);
  const DELIVERY_PERM_ALLOWED = new Set(['Picked', 'Packed', 'Ready to Ship', 'Shipped', 'Partially Delivered', 'Delivered', 'Closed']);
  const SHIPPED_ALLOWED = new Set(['Shipped', 'Partially Delivered', 'Delivered', 'Closed']);
  const DELIVERED_ALLOWED = new Set(['Delivered', 'Partially Delivered', 'Closed']);

  if (docType === 'picking_list' && !PICKING_LIST_ALLOWED.has(orderStatus) && !picking) {
    return {
      status: 422,
      error: `Picking List cannot be generated before inventory is allocated and released to picking (current status: ${orderStatus}).`,
    };
  }

  if (docType === 'picking_confirmation') {
    const hasConfirmedPick =
      PICKING_CONFIRMED_ALLOWED.has(orderStatus) ||
      pickingLines.some((pl) => Number(pl.picked_qty || 0) > 0) ||
      rawLines.some((l) => Number(l.picked_qty || 0) > 0);
    if (!hasConfirmedPick) {
      return {
        status: 422,
        error: `Picking Confirmation cannot be generated before picking quantities are confirmed (current status: ${orderStatus}).`,
      };
    }
  }

  if (docType === 'packing_list') {
    const isPacked = PACKED_ALLOWED.has(orderStatus) || packing?.status === 'Completed';
    if (!isPacked) {
      return {
        status: 422,
        error: `Packing Document cannot be generated before packing validation is completed (current status: ${orderStatus}).`,
      };
    }
  }

  if (docType === 'carton_labels') {
    if (cartons.length === 0 && !PACKED_ALLOWED.has(orderStatus)) {
      return {
        status: 422,
        error: `Carton Shipping Labels require at least one packed carton (current status: ${orderStatus}).`,
      };
    }
  }

  if (docType === 'delivery_permission' && !DELIVERY_PERM_ALLOWED.has(orderStatus)) {
    return {
      status: 422,
      error: `Delivery Permission requires order to be Picked or Packed before release (current status: ${orderStatus}).`,
    };
  }

  if (docType === 'bill_of_lading' && !shipping && !SHIPPED_ALLOWED.has(orderStatus)) {
    return {
      status: 422,
      error: `Shipping Document / Bill of Lading cannot be generated before shipping dispatch is authorized (current status: ${orderStatus}).`,
    };
  }

  if (docType === 'pod') {
    if (!pod || !DELIVERED_ALLOWED.has(orderStatus)) {
      return {
        status: 422,
        error: `Proof of Delivery (POD) cannot be generated or printed before delivery confirmation is completed (current status: ${orderStatus}).`,
      };
    }
  }

  // Enrich lines with accurate operational source/staging locations (EXCEPT POD which never exposes internal stock bins)
  const packZone = getWarehouseZoneLocation(String(order.warehouse_id), 'PACKING');
  const stageZone = getWarehouseZoneLocation(String(order.warehouse_id), 'STAGING');
  const packingLocationCode = packing?.packing_location_code || packZone?.code || 'PACK-STN';
  const stagingLocationCode = shipping?.staging_location_code || stageZone?.code || 'STAGE-DOCK';

  const lines = rawLines.map((l) => {
    if (docType === 'pod') {
      // POD strictly shows delivered items & customer delivery destination ONLY — no internal stock bin and non-financial!
      return {
        id: l.id,
        item_code: l.item_code,
        search_name: l.search_name,
        name_ar: l.name_ar,
        barcode: l.barcode || '',
        ordered_qty: l.ordered_qty,
        shipped_qty: l.shipped_qty,
        delivered_qty: l.delivered_qty,
        unit_price: null,
        line_total: null,
      };
    }

    const matchedPick = pickingLines.find((pl) => pl.sales_order_line_id === l.id || pl.product_id === l.product_id);
    const resRow = db
      .prepare(
        `SELECT wl.code AS location_code
         FROM inventory_reservations ir
         JOIN warehouse_locations wl ON wl.id = ir.location_id
         WHERE ir.sales_order_id = ? AND ir.product_id = ?
         ORDER BY ir.created_at DESC LIMIT 1`
      )
      .get(order.id, l.product_id) as { location_code: string } | undefined;
    const invFallback = db
      .prepare(
        `SELECT wl.code AS location_code
         FROM inventory i
         JOIN warehouse_locations wl ON wl.id = i.location_id
         WHERE i.product_id = ? AND i.warehouse_id = ? AND i.physical_qty > 0
         ORDER BY i.physical_qty DESC LIMIT 1`
      )
      .get(l.product_id, order.warehouse_id) as { location_code: string } | undefined;

    const sourceBin = matchedPick?.location_code || resRow?.location_code || invFallback?.location_code || 'A-01-01';
    return {
      ...l,
      source_warehouse_id: order.warehouse_id,
      source_warehouse_name: order.warehouse_name,
      source_location_code: sourceBin,
      packing_location_code: packingLocationCode,
      staging_location_code: stagingLocationCode,
    };
  });

  const refNumber =
    docType === 'picking_list'
      ? (picking?.picking_number as string) || order.order_number
      : docType === 'picking_confirmation'
      ? `PKC-${String(picking?.picking_number || order.order_number).replace(/^(PK|SO)-/, '')}`
      : docType === 'packing_list'
      ? `PCK-${String(order.order_number).replace('SO-', '')}`
      : docType === 'bill_of_lading'
      ? (shipping?.bol_number as string) || order.order_number
      : docType === 'delivery_permission'
      ? `DPR-${String(order.order_number).replace('SO-', '')}`
      : docType === 'pod'
      ? (pod?.id as string) || `POD-${order.order_number}`
      : docType === 'customer_invoice' || docType === 'proforma_invoice'
      ? (invoice?.invoice_number as string) || order.order_number
      : order.order_number;

  const printHistory = db
    .prepare('SELECT * FROM print_jobs WHERE order_number = ? OR reference_number = ? ORDER BY printed_at DESC')
    .all(order.order_number, refNumber);

  const rawPayload: Record<string, any> = {
    docType,
    ...baseMeta,
    referenceNumber: refNumber,
    order: docType === 'pod'
      ? {
          id: order.id,
          order_number: order.order_number,
          order_date: order.order_date,
          status: order.status,
          delivery_method: order.delivery_method,
          carrier_name: order.carrier_name,
          tracking_number: order.tracking_number,
          customer_code: order.customer_code,
          customer_name: order.customer_name,
          customer_name_ar: order.customer_name_ar,
          customer_address: order.customer_address,
          customer_city: order.customer_city,
          customer_phone: order.customer_phone,
          total_amount: null,
        }
      : {
          ...order,
          packing_location_code: packingLocationCode,
          staging_location_code: stagingLocationCode,
        },
    lines,
    picking: docType === 'pod' ? null : picking || null,
    packing: docType === 'pod' ? null : packing ? { ...packing, packing_location_code: packingLocationCode } : { packing_location_code: packingLocationCode },
    cartons,
    shipping: shipping
      ? docType === 'pod'
        ? {
            shipment_number: shipping.shipment_number,
            bol_number: shipping.bol_number,
            delivery_type: shipping.delivery_type,
            shipping_company: shipping.shipping_company,
            driver_name: shipping.driver_name,
            vehicle_plate: shipping.vehicle_plate,
            tracking_number: shipping.tracking_number,
            total_cartons: shipping.total_cartons,
            total_weight_kg: shipping.total_weight_kg,
            dispatch_date: shipping.dispatch_date,
          }
        : { ...shipping, staging_location_code: stagingLocationCode }
      : null,
    pod,
    invoice: spec.hideFinancials ? null : invoice,
    printHistory,
  };

  const finalPayload = spec.hideFinancials
    ? (stripFinancialFields(rawPayload) as Record<string, any>)
    : (redactFinancialsForUser(rawPayload, user) as Record<string, any>);

  return {
    status: 200,
    data: finalPayload,
    meta: {
      documentType: docType,
      referenceType: spec.referenceType,
      referenceId: String(order.id),
      referenceNumber: refNumber,
      paperSize: spec.paperSize,
      orientation: spec.orientation,
      isCustomerFacing: spec.isCustomerFacing,
    },
  };
}

export function generateDocumentInstance(params: {
  docType: string;
  refId: string;
  user: NonNullable<AuthedRequest['user']>;
  batchId?: string | null;
  ip?: string;
}) {
  const built = buildContextualDocumentPayload(params.docType, params.refId, params.user);
  if (built.status !== 200) {
    return { ok: false as const, code: built.status, error: built.error };
  }

  return withTransaction(() => {
    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
    const prevRow = db
      .prepare('SELECT MAX(version) AS max_ver FROM document_instances WHERE document_type = ? AND reference_id = ?')
      .get(built.meta.documentType, built.meta.referenceId) as { max_ver: number | null };
    const version = Number(prevRow?.max_ver || 0) + 1;
    const id = `DOCI-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const docNumber = nextSequenceCode('document_instances', 'document_number', 'DOC-2026-', 4);

    // Embed immutable document metadata inside the snapshot itself
    const snapshot = {
      ...built.data,
      documentInstanceId: id,
      documentNumber: docNumber,
      documentVersion: version,
      snapshotGeneratedAt: now,
      snapshotGeneratedBy: params.user.name,
    };

    db.prepare(
      `INSERT INTO document_instances (
        id, document_number, document_type, reference_type, reference_id, reference_number,
        version, status, paper_size, orientation, snapshot_json,
        generated_by_id, generated_by_name, generated_at,
        print_attempts, batch_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Generated', ?, ?, ?, ?, ?, ?, 0, ?)`
    ).run(
      id,
      docNumber,
      built.meta.documentType,
      built.meta.referenceType,
      built.meta.referenceId,
      built.meta.referenceNumber,
      version,
      built.meta.paperSize,
      built.meta.orientation,
      JSON.stringify(snapshot),
      params.user.id,
      params.user.name,
      now,
      params.batchId || null
    );

    logAudit(
      params.user,
      'Documents',
      'GENERATE_DOCUMENT',
      'DocumentInstance',
      id,
      docNumber,
      `Generated ${built.meta.documentType} v${version} for ${built.meta.referenceNumber} (${built.meta.paperSize} ${built.meta.orientation})`,
      params.ip
    );

    return {
      ok: true as const,
      instance: {
        id,
        document_number: docNumber,
        document_type: built.meta.documentType,
        reference_type: built.meta.referenceType,
        reference_id: built.meta.referenceId,
        reference_number: built.meta.referenceNumber,
        version,
        status: 'Generated',
        paper_size: built.meta.paperSize,
        orientation: built.meta.orientation,
        generated_by_id: params.user.id,
        generated_by_name: params.user.name,
        generated_at: now,
        print_attempts: 0,
        batch_id: params.batchId || null,
      },
      snapshot,
    };
  });
}

export function recordDocumentInstancePrint(params: {
  instanceId: string;
  user: NonNullable<AuthedRequest['user']>;
  copies?: number;
  printerName?: string;
  idempotencyKey?: string | null;
  ip?: string;
}) {
  return withTransaction(() => {
    const inst = db
      .prepare('SELECT * FROM document_instances WHERE id = ? OR document_number = ?')
      .get(params.instanceId, params.instanceId) as Record<string, any> | undefined;
    if (!inst) return { ok: false as const, code: 404, error: 'Document instance not found.' };

    if (String(inst.status) === 'Cancelled') {
      return { ok: false as const, code: 422, error: `Document ${inst.document_number} is Cancelled and cannot be printed.` };
    }

    const isReprint = Number(inst.print_attempts || 0) > 0 || String(inst.status) === 'Printed';
    if (isReprint && !hasPermission(params.user, 'print.reprint')) {
      return { ok: false as const, code: 403, error: 'Permission denied: print.reprint required to reprint an already printed document.' };
    }

    if (params.idempotencyKey) {
      const existingJob = db
        .prepare('SELECT id, printed_at, document_version, is_reprint FROM print_jobs WHERE idempotency_key = ?')
        .get(params.idempotencyKey) as
        | { id: string; printed_at: string; document_version: number; is_reprint: number }
        | undefined;
      if (existingJob) {
        return {
          ok: true as const,
          idempotentReplay: true,
          printJobId: existingJob.id,
          documentNumber: inst.document_number,
          status: inst.status,
          printAttempts: Number(inst.print_attempts || 0),
          isReprint: Boolean(existingJob.is_reprint),
        };
      }
    }

    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
    const nextAttempts = Number(inst.print_attempts || 0) + 1;
    const jobId = `PRT-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;

    // NOTE: Printing strictly updates print metadata & print_jobs ONLY — NEVER mutates inventory or order statuses!
    db.prepare(
      `UPDATE document_instances
       SET status = 'Printed', printed_by_id = ?, printed_by_name = ?, printed_at = ?,
           print_attempts = ?, last_print_status = 'Succeeded'
       WHERE id = ?`
    ).run(params.user.id, params.user.name, now, nextAttempts, inst.id);

    db.prepare(
      `INSERT INTO print_jobs (id, document_type, order_number, reference_number, paper_size, copies, printer_name, document_version, is_reprint, batch_id, idempotency_key, printed_by_id, printed_by_name, printed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      jobId,
      String(inst.document_type),
      String(inst.reference_number),
      String(inst.reference_number),
      `${inst.paper_size} ${inst.orientation}`,
      Math.max(1, Number(params.copies || 1)),
      params.printerName || 'Isolated Document Print',
      nextAttempts,
      isReprint ? 1 : 0,
      inst.batch_id || null,
      params.idempotencyKey || null,
      params.user.id,
      params.user.name,
      now
    );

    logAudit(
      params.user,
      'Printing',
      isReprint ? 'REPRINT_DOCUMENT_INSTANCE' : 'PRINT_DOCUMENT_INSTANCE',
      'DocumentInstance',
      String(inst.id),
      String(inst.document_number),
      `${isReprint ? `Reprint #${nextAttempts}` : 'Initial print'} of ${inst.document_type} (${inst.reference_number})`,
      params.ip
    );

    return {
      ok: true as const,
      idempotentReplay: false,
      printJobId: jobId,
      documentNumber: String(inst.document_number),
      status: 'Printed',
      printAttempts: nextAttempts,
      isReprint,
      printedAt: now,
    };
  });
}

export function cancelDocumentInstance(params: {
  instanceId: string;
  user: NonNullable<AuthedRequest['user']>;
  reason: string;
  ip?: string;
}) {
  return withTransaction(() => {
    const inst = db
      .prepare('SELECT * FROM document_instances WHERE id = ? OR document_number = ?')
      .get(params.instanceId, params.instanceId) as Record<string, any> | undefined;
    if (!inst) return { ok: false as const, code: 404, error: 'Document instance not found.' };
    if (String(inst.status) === 'Cancelled') {
      return { ok: false as const, code: 422, error: `Document ${inst.document_number} is already cancelled.` };
    }

    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
    db.prepare(
      `UPDATE document_instances
       SET status = 'Cancelled', cancelled_by_id = ?, cancelled_by_name = ?, cancelled_at = ?, cancel_reason = ?
       WHERE id = ?`
    ).run(params.user.id, params.user.name, now, params.reason || 'Cancelled by authorized user', inst.id);

    logAudit(
      params.user,
      'Documents',
      'CANCEL_DOCUMENT',
      'DocumentInstance',
      String(inst.id),
      String(inst.document_number),
      `Cancelled ${inst.document_type} (${inst.reference_number}): ${params.reason || 'Cancelled'}`,
      params.ip
    );

    return { ok: true as const, documentNumber: String(inst.document_number), status: 'Cancelled' };
  });
}
