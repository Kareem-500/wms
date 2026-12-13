export type DocumentTemplateId =
  | 'sales_order'
  | 'proforma_invoice'
  | 'customer_invoice'
  | 'picking_list'
  | 'packing_list'
  | 'carton_labels'
  | 'delivery_permission'
  | 'bill_of_lading'
  | 'pod'
  | 'container_receiving_report'
  | 'stock_transfer'
  | 'return_receipt';

export interface DocumentTemplateDefinition {
  id: DocumentTemplateId;
  en: string;
  ar: string;
  category: 'internal_warehouse' | 'customer_financial' | 'logistics_delivery';
  financeOnly: boolean;
  hideFinancials: boolean;
  requiresDeliveryConfirmation?: boolean;
  entityType: 'order' | 'transfer' | 'purchase_order' | 'return';
}

export const DOCUMENT_TEMPLATES: DocumentTemplateDefinition[] = [
  {
    id: 'customer_invoice',
    en: 'Customer Tax Invoice',
    ar: 'فاتورة العميل الضريبية',
    category: 'customer_financial',
    financeOnly: true,
    hideFinancials: false,
    entityType: 'order',
  },
  {
    id: 'proforma_invoice',
    en: 'Pro Forma Invoice',
    ar: 'فاتورة مبدئية (Pro Forma)',
    category: 'customer_financial',
    financeOnly: true,
    hideFinancials: false,
    entityType: 'order',
  },
  {
    id: 'sales_order',
    en: 'Sales Order Confirmation',
    ar: 'تأكيد أمر البيع',
    category: 'customer_financial',
    financeOnly: false,
    hideFinancials: false,
    entityType: 'order',
  },
  {
    id: 'picking_list',
    en: 'Warehouse Picking List',
    ar: 'إذن تجهيز المستودع',
    category: 'internal_warehouse',
    financeOnly: false,
    hideFinancials: true,
    entityType: 'order',
  },
  {
    id: 'packing_list',
    en: 'Packing List & Cartons',
    ar: 'بيان التعبئة والطرود',
    category: 'internal_warehouse',
    financeOnly: false,
    hideFinancials: true,
    entityType: 'order',
  },
  {
    id: 'delivery_permission',
    en: 'Delivery Permission',
    ar: 'إذن تسليم وخروج بضاعة',
    category: 'logistics_delivery',
    financeOnly: false,
    hideFinancials: true,
    entityType: 'order',
  },
  {
    id: 'bill_of_lading',
    en: 'Shipping Document / BOL',
    ar: 'مستند الشحن / بوليصة الشحن',
    category: 'logistics_delivery',
    financeOnly: false,
    hideFinancials: true,
    entityType: 'order',
  },
  {
    id: 'pod',
    en: 'Proof of Delivery (POD)',
    ar: 'إثبات التسليم النهائي (POD)',
    category: 'logistics_delivery',
    financeOnly: false,
    hideFinancials: true,
    requiresDeliveryConfirmation: true,
    entityType: 'order',
  },
  {
    id: 'carton_labels',
    en: 'Carton Shipping Labels',
    ar: 'ملصقات الطرود',
    category: 'internal_warehouse',
    financeOnly: false,
    hideFinancials: true,
    entityType: 'order',
  },
  {
    id: 'container_receiving_report',
    en: 'Container Receiving Report',
    ar: 'تقرير استلام الحاوية / البضائع',
    category: 'internal_warehouse',
    financeOnly: false,
    hideFinancials: false,
    entityType: 'purchase_order',
  },
  {
    id: 'stock_transfer',
    en: 'Warehouse Transfer Document',
    ar: 'مستند تحويل بين المستودعات',
    category: 'internal_warehouse',
    financeOnly: false,
    hideFinancials: true,
    entityType: 'transfer',
  },
  {
    id: 'return_receipt',
    en: 'Return Receipt (RMA)',
    ar: 'إيصال استلام مرتجع (RMA)',
    category: 'logistics_delivery',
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
