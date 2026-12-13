export type DocumentTemplateId =
  | 'sales_order'
  | 'proforma_invoice'
  | 'customer_invoice'
  | 'picking_list'
  | 'picking_confirmation'
  | 'packing_list'
  | 'carton_labels'
  | 'delivery_permission'
  | 'bill_of_lading'
  | 'pod'
  | 'warehouse_receiving_report'
  | 'container_receiving_report'
  | 'container_receiving_inspection'
  | 'stock_transfer'
  | 'transfer_receipt'
  | 'location_movement'
  | 'inventory_adjustment'
  | 'stock_transaction_report'
  | 'return_receipt';

export type PaperOrientation = 'portrait' | 'landscape';

export interface DocumentTemplateDefinition {
  id: DocumentTemplateId;
  en: string;
  ar: string;
  category: 'internal_warehouse' | 'customer_financial' | 'logistics_delivery';
  paperSize: 'A4';
  orientation: PaperOrientation;
  isCustomerFacing: boolean;
  financeOnly: boolean;
  hideFinancials: boolean;
  requiresDeliveryConfirmation?: boolean;
  entityType: 'order' | 'transfer' | 'purchase_order' | 'return' | 'location_movement' | 'adjustment' | 'stock_report';
}

export const DOCUMENT_TEMPLATES: DocumentTemplateDefinition[] = [
  {
    id: 'customer_invoice',
    en: 'Customer Tax Invoice',
    ar: 'فاتورة العميل الضريبية',
    category: 'customer_financial',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: true,
    financeOnly: true,
    hideFinancials: false,
    entityType: 'order',
  },
  {
    id: 'proforma_invoice',
    en: 'Pro Forma Invoice',
    ar: 'فاتورة مبدئية',
    category: 'customer_financial',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: true,
    financeOnly: true,
    hideFinancials: false,
    entityType: 'order',
  },
  {
    id: 'sales_order',
    en: 'Sales Order',
    ar: 'أمر البيع',
    category: 'customer_financial',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: true,
    financeOnly: false,
    hideFinancials: false,
    entityType: 'order',
  },
  {
    id: 'picking_list',
    en: 'Warehouse Picking List',
    ar: 'قائمة التجهيز والالتقاط',
    category: 'internal_warehouse',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: true,
    entityType: 'order',
  },
  {
    id: 'picking_confirmation',
    en: 'Picking Confirmation',
    ar: 'تأكيد الالتقاط',
    category: 'internal_warehouse',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: true,
    entityType: 'order',
  },
  {
    id: 'packing_list',
    en: 'Packing Document',
    ar: 'مستند التعبئة والتغليف',
    category: 'internal_warehouse',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: true,
    entityType: 'order',
  },
  {
    id: 'carton_labels',
    en: 'Carton Shipping Labels',
    ar: 'ملصقات الكراتين للشحن',
    category: 'internal_warehouse',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: true,
    entityType: 'order',
  },
  {
    id: 'delivery_permission',
    en: 'Delivery Permission',
    ar: 'إذن تسليم وخروج بضاعة',
    category: 'logistics_delivery',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: true,
    entityType: 'order',
  },
  {
    id: 'bill_of_lading',
    en: 'Shipping Document / BOL',
    ar: 'مستند وبوليصة الشحن',
    category: 'logistics_delivery',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: true,
    financeOnly: false,
    hideFinancials: true,
    entityType: 'order',
  },
  {
    id: 'pod',
    en: 'Proof of Delivery (POD)',
    ar: 'إثبات التسليم النهائي',
    category: 'logistics_delivery',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: true,
    financeOnly: false,
    hideFinancials: true,
    requiresDeliveryConfirmation: true,
    entityType: 'order',
  },
  {
    id: 'warehouse_receiving_report',
    en: 'Warehouse Receiving Report',
    ar: 'تقرير استلام المستودع',
    category: 'internal_warehouse',
    paperSize: 'A4',
    orientation: 'landscape',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: false,
    entityType: 'purchase_order',
  },
  {
    id: 'container_receiving_report',
    en: 'Container Receiving Report',
    ar: 'تقرير استلام الحاوية',
    category: 'internal_warehouse',
    paperSize: 'A4',
    orientation: 'landscape',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: false,
    entityType: 'purchase_order',
  },
  {
    id: 'container_receiving_inspection',
    en: 'Container Receiving Inspection',
    ar: 'فحص استلام الحاوية',
    category: 'internal_warehouse',
    paperSize: 'A4',
    orientation: 'landscape',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: true,
    entityType: 'purchase_order',
  },
  {
    id: 'stock_transfer',
    en: 'Warehouse Transfer Order',
    ar: 'أمر تحويل بين المستودعات',
    category: 'internal_warehouse',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: true,
    entityType: 'transfer',
  },
  {
    id: 'transfer_receipt',
    en: 'Warehouse Transfer Receipt',
    ar: 'إيصال استلام تحويل مستودعي',
    category: 'internal_warehouse',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: true,
    entityType: 'transfer',
  },
  {
    id: 'location_movement',
    en: 'Location Movement Voucher',
    ar: 'سند حركة موقع تخزيني',
    category: 'internal_warehouse',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: true,
    entityType: 'location_movement',
  },
  {
    id: 'inventory_adjustment',
    en: 'Inventory Adjustment Voucher',
    ar: 'سند تسوية مخزنية',
    category: 'internal_warehouse',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: false,
    entityType: 'adjustment',
  },
  {
    id: 'stock_transaction_report',
    en: 'Stock Transaction Report',
    ar: 'تقرير حركات المخزون والمواقع',
    category: 'internal_warehouse',
    paperSize: 'A4',
    orientation: 'landscape',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: true,
    entityType: 'stock_report',
  },
  {
    id: 'return_receipt',
    en: 'Return Receiving Document',
    ar: 'مستند استلام مرتجعات',
    category: 'logistics_delivery',
    paperSize: 'A4',
    orientation: 'portrait',
    isCustomerFacing: false,
    financeOnly: false,
    hideFinancials: false,
    entityType: 'return',
  },
];

export function normalizeDocumentType(raw: string): DocumentTemplateId {
  if (raw === 'delivery_note') return 'pod';
  const found = DOCUMENT_TEMPLATES.find((d) => d.id === raw);
  return found ? found.id : 'sales_order';
}

export function getDocumentTemplate(raw: string): DocumentTemplateDefinition {
  const id = normalizeDocumentType(raw);
  return DOCUMENT_TEMPLATES.find((d) => d.id === id) || DOCUMENT_TEMPLATES[0];
}
