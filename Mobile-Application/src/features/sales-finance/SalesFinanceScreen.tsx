import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Platform, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { api, apiBlob, ApiResult } from '@/services/api';
import { useSession } from '@/services/session';
import { canAccess, moduleByKey } from '@/config/modules';
import { salesService } from '@/services/sales';
import { AppNavigation } from '@/components/navigation';
import { Button, Card, EmptyState, ErrorState, Field, FilterPanel, ListCard, LoadingState, LookupPicker, Page, PageHeader, Pagination, SearchBar, SectionCard, StatusBadge, Toast, usePalette } from '@/components/ui';

export type SalesFinanceKey = 'opportunities' | 'pipeline' | 'quotations' | 'sales-orders' | 'products' | 'invoices' | 'payments';
type Row = Record<string, any>;
type Choice = { label: string; value: string };
const PAGE_SIZE = 20;
type Line = { product?: string; description: string; quantity: string; unitPrice: string; taxRate: string; discountRate: string };
type ProductVariantDraft = { name: string; sku: string; barcode: string; attributes: string; purchasePrice: string; sellingPrice: string; stock: string; image: string; isActive: string };
function emptyLine(): Line { return { product: '', description: '', quantity: '1', unitPrice: '0', taxRate: '0', discountRate: '0' }; }
function emptyVariant(): ProductVariantDraft { return { name: '', sku: '', barcode: '', attributes: '', purchasePrice: '0', sellingPrice: '0', stock: '0', image: '', isActive: 'true' }; }
function parseLines(value?: string): Row[] { try { const rows = JSON.parse(value || '[]'); return Array.isArray(rows) ? rows.map((line: Line) => ({ product: line.product || undefined, description: line.description || '', quantity: Number(line.quantity || 0), unitPrice: Number(line.unitPrice || 0), taxRate: Number(line.taxRate || 0), discountRate: Number(line.discountRate || 0) })) : []; } catch { return []; } }
function parseVariants(value?: string): ProductVariantDraft[] { try { const rows = JSON.parse(value || '[]'); return Array.isArray(rows) ? rows.map((row: Row) => ({ name: String(row.name || ''), sku: String(row.sku || ''), barcode: String(row.barcode || ''), attributes: row.attributes && typeof row.attributes === 'object' ? Object.entries(row.attributes).map(([key, item]) => `${key}=${String(item)}`).join(', ') : '', purchasePrice: String(row.purchasePrice ?? 0), sellingPrice: String(row.sellingPrice ?? 0), stock: String(row.stock ?? 0), image: String(row.image || ''), isActive: String(row.isActive !== false) })) : []; } catch { return []; } }
function base64Of(bytes: Uint8Array): string { let binary = ''; const size = 0x8000; for (let offset = 0; offset < bytes.length; offset += size) binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + size, bytes.length))); return btoa(binary); }

function object(value: unknown): Row { return value && typeof value === 'object' ? value as Row : {}; }
function id(value: unknown): string { const row = object(value); return String(row._id || row.id || (typeof value === 'string' ? value : '')); }
function label(value: unknown): string { const row = object(value); return String(row.name || row.title || row.quotationNumber || row.salesOrderNumber || row.invoiceNumber || row.email || row._id || value || ''); }
function listFrom(value: unknown, depth = 0): Row[] {
  if (Array.isArray(value)) return value as Row[];
  if (!value || typeof value !== 'object' || depth > 3) return [];
  const row = value as Row;
  for (const key of ['data', 'opportunities', 'quotations', 'salesOrders', 'products', 'invoices', 'payments', 'notes', 'activities', 'tasks', 'results', 'items']) {
    if (row[key] !== undefined) { const found = listFrom(row[key], depth + 1); if (found.length || Array.isArray(row[key])) return found; }
  }
  return [];
}
function payloadOf(response: ApiResult): unknown { return response.data ?? response; }
function pagesOf(response: ApiResult, fallback: number): number {
  const root = object(response); const nested = object(root.data); const pagination = object(root.pagination || nested.pagination);
  return Math.max(1, Number(pagination.totalPages || pagination.pages || (pagination.total ? Math.ceil(Number(pagination.total) / PAGE_SIZE) : fallback)));
}
function money(value: unknown, currency = 'INR'): string {
  const amount = Number(value || 0);
  if (!Number.isFinite(amount)) return String(value || '—');
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount); }
  catch { return `${currency} ${amount.toLocaleString()}`; }
}
function detailValue(value: unknown, currency = 'INR'): string {
  if (Array.isArray(value)) return value.map((item) => {
    const row = object(item); const product = label(row.product) || row.description || 'Item';
    const qty = row.quantity === undefined ? '' : ` × ${row.quantity}`;
    const total = row.total ?? row.lineTotal;
    return `${product}${qty}${total === undefined ? '' : ` · ${money(total, currency)}`}`;
  }).join('\n');
  if (value && typeof value === 'object') return JSON.stringify(value);
  return String(value ?? '');
}

const actionTitles: Record<SalesFinanceKey, string> = {
  opportunities: 'Opportunities', pipeline: 'Sales pipeline', quotations: 'Quotations', 'sales-orders': 'Sales orders', products: 'Products', invoices: 'Invoices', payments: 'Payments',
};

const relationModules: Record<string, string> = {
  company: 'companies', contact: 'contacts', lead: 'leads', opportunity: 'opportunities', quotation: 'quotations',
  salesOrder: 'sales-orders', invoice: 'invoices', product: 'products', activity: 'activities', task: 'tasks',
};
function relatedRecords(record: Row): { field: string; moduleKey: string; recordId: string; title: string }[] {
  const references: { field: string; moduleKey: string; value: unknown }[] = [];
  Object.entries(relationModules).forEach(([field, moduleKey]) => { if (record[field]) references.push({ field, moduleKey, value: record[field] }); });
  for (const product of Array.isArray(record.products) ? record.products : []) references.push({ field: 'product', moduleKey: 'products', value: product });
  for (const line of Array.isArray(record.items) ? record.items : []) if (line?.product) references.push({ field: 'product', moduleKey: 'products', value: line.product });
  const seen = new Set<string>();
  return references.flatMap(({ field, moduleKey, value }) => {
    const recordId = id(value); const key = `${moduleKey}:${recordId}`;
    if (!recordId || seen.has(key)) return [];
    seen.add(key); return [{ field, moduleKey, recordId, title: label(value) || field }];
  });
}

export function SalesFinanceScreen({ moduleKey, initialRecordId }: { moduleKey: SalesFinanceKey; initialRecordId?: string }) {
  const palette = usePalette(); const router = useRouter(); const { session } = useSession(); const module = moduleByKey(moduleKey); const user = session?.user || {};
  const permitted = Boolean(module && canAccess(module.permission, user.role?.permissions || [], user.role?.name || ''));
  const canLoad = Boolean(permitted && module?.workspaceScopeVerified && user.workspace);
  const [rows, setRows] = useState<Row[]>([]); const [stages, setStages] = useState<Row[]>([]); const [selected, setSelected] = useState<Row | null>(null); const [lookups, setLookups] = useState<Record<string, Row[]>>({});
  const [relatedPayments, setRelatedPayments] = useState<Row[]>([]); const [relatedActivities, setRelatedActivities] = useState<Row[]>([]); const [relatedTasks, setRelatedTasks] = useState<Row[]>([]); const [relatedNotes, setRelatedNotes] = useState<Row[]>([]); const [noteText, setNoteText] = useState('');
  const [search, setSearch] = useState(''); const [status, setStatus] = useState(''); const [method, setMethod] = useState(''); const [stage, setStage] = useState(''); const [actionStatus, setActionStatus] = useState(''); const [sortBy, setSortBy] = useState('createdAt'); const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc'); const [page, setPage] = useState(1); const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true); const [refreshing, setRefreshing] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [detailLoading, setDetailLoading] = useState(false); const [form, setForm] = useState<Record<string, string> | null>(null); const [editingId, setEditingId] = useState(''); const [busy, setBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false); const [pdfError, setPdfError] = useState('');
  const [productLookupType, setProductLookupType] = useState<'sku' | 'barcode'>('sku'); const [productLookupValue, setProductLookupValue] = useState(''); const [productLookupBusy, setProductLookupBusy] = useState(false); const [stockFilter, setStockFilter] = useState('');

  const listPath = module?.endpoint || '';
  const load = useCallback(async (refresh = false) => {
    if (!canLoad) { setLoading(false); setRefreshing(false); return; }
    if (refresh) setRefreshing(true); else setLoading(true);
    setError('');
    try {
      const params: Record<string, string | number | boolean> = { page, limit: PAGE_SIZE, sortBy, sortOrder };
      if (search.trim()) params.search = search.trim();
      if (status && moduleKey === 'products') { params.isActive = status === 'active'; params.isArchived = status === 'archived'; }
      else if (status) params.status = status;
      if (moduleKey === 'products' && stockFilter === 'low') params.lowStock = true;
      if (moduleKey === 'products' && stockFilter === 'out') params.outOfStock = true;
      if (method && moduleKey === 'payments') params.paymentMethod = method;
      if ((moduleKey === 'opportunities' || moduleKey === 'pipeline') && stage) params.stage = stage;
      const response = await api(listPath, { params });
      setRows(listFrom(payloadOf(response)));
      setPages(pagesOf(response, page));
      if (moduleKey === 'pipeline') {
        const stageResponse = await api('/pipeline-stages', { params: { page: 1, limit: 100, sortBy: 'order', sortOrder: 'asc' } });
        setStages(listFrom(payloadOf(stageResponse)));
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : `Unable to load ${actionTitles[moduleKey].toLowerCase()}.`); }
    finally { setLoading(false); setRefreshing(false); }
  }, [canLoad, listPath, method, moduleKey, page, search, sortBy, sortOrder, stage, status, stockFilter]);

  useEffect(() => { const timer = setTimeout(() => { void load(); }, 250); return () => clearTimeout(timer); }, [load]);
  const lookup = useCallback(async (key: string, endpoint: string) => {
    try { const response = await api(endpoint, { params: { page: 1, limit: 100, sortBy: 'createdAt', sortOrder: 'desc' } }); setLookups((current) => ({ ...current, [key]: listFrom(payloadOf(response)) })); }
    catch { setLookups((current) => ({ ...current, [key]: [] })); }
  }, []);

  const open = useCallback(async (row: Row) => {
    const recordId = id(row); if (!recordId) return;
    setDetailLoading(true); setSelected(row); setActionStatus(String(row.status || ''));
    try {
      const response = moduleKey === 'products' ? await salesService.product(recordId) : await api(`${listPath}/${encodeURIComponent(recordId)}`); const data = payloadOf(response); const detail = object(data).data || data; setSelected(object(detail));
      if (moduleKey === 'invoices') { const history = await api(`/payments/invoice/${encodeURIComponent(recordId)}`); const historyData = object(payloadOf(history)); setRelatedPayments(listFrom(historyData.payments || historyData.data)); }
      if (moduleKey === 'opportunities') {
        const [activities, tasks, notes] = await Promise.all([api(`/activities/opportunity/${encodeURIComponent(recordId)}`), api(`/tasks/opportunity/${encodeURIComponent(recordId)}`), api('/notes', { params: { opportunity: recordId, page: 1, limit: 100 } })]);
        setRelatedActivities(listFrom(payloadOf(activities))); setRelatedTasks(listFrom(payloadOf(tasks))); setRelatedNotes(listFrom(payloadOf(notes)));
      }
    }
    catch (cause) { setNotice(cause instanceof Error ? cause.message : 'Could not load record details.'); }
    finally { setDetailLoading(false); }
  }, [listPath, moduleKey]);
  const openRef = useRef(open);
  useEffect(() => { openRef.current = open; }, [open]);
  useEffect(() => { if (canLoad && initialRecordId) void openRef.current({ _id: initialRecordId }); }, [canLoad, initialRecordId]);

  const openInvoicePdf = async (invoice: Row) => {
    const invoiceId = id(invoice);
    if (!invoiceId) { setPdfError('This invoice does not have a document identifier.'); return; }
    setPdfBusy(true); setPdfError('');
    try {
      const blob = await apiBlob(`/invoices/${encodeURIComponent(invoiceId)}/pdf`);
      const filename = `${String(invoice.invoiceNumber || 'invoice').replace(/[^a-zA-Z0-9._-]/g, '_')}.pdf`;
      if (Platform.OS === 'web') {
        const objectUrl = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = objectUrl; anchor.download = filename; anchor.style.display = 'none';
        document.body.appendChild(anchor); anchor.click(); anchor.remove();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
        return;
      }
      if (!FileSystem.cacheDirectory) throw new Error('Local document storage is unavailable on this device.');
      const uri = `${FileSystem.cacheDirectory}${filename}`;
      await FileSystem.writeAsStringAsync(uri, base64Of(new Uint8Array(await blob.arrayBuffer())), { encoding: FileSystem.EncodingType.Base64 });
      if (!(await Sharing.isAvailableAsync())) throw new Error('This device cannot open or share downloaded documents.');
      await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: 'Invoice PDF', UTI: 'com.adobe.pdf' });
    } catch (cause) { setPdfError(cause instanceof Error ? cause.message : 'Unable to open the invoice PDF.'); }
    finally { setPdfBusy(false); }
  };

  const findProductByIdentifier = async () => {
    const value = productLookupValue.trim();
    if (!value) { setNotice(`Enter a ${productLookupType === 'sku' ? 'SKU' : 'barcode'}.`); return; }
    setProductLookupBusy(true); setNotice('');
    try {
      const response = productLookupType === 'sku' ? await salesService.productBySku(value) : await salesService.productByBarcode(value);
      const result = object(payloadOf(response)); const product = object(result.data || result.product || result);
      if (!id(product)) throw new Error('The product lookup response did not include a product identifier.');
      setProductLookupValue(''); await open(product);
    } catch (cause) { setNotice(cause instanceof Error ? cause.message : 'Could not find a product with that identifier.'); }
    finally { setProductLookupBusy(false); }
  };

  const startCreate = async () => {
    const schema: Record<SalesFinanceKey, Record<string, string>> = {
      opportunities: { name: '', description: '', company: '', contact: '', owner: '', stage: '', value: '', currency: 'INR', probability: '', expectedCloseDate: '', priority: '', source: '', notes: '' },
      pipeline: {},
      quotations: { quotationNumber: '', company: '', contact: '', opportunity: '', issueDate: new Date().toISOString().slice(0, 10), validUntil: '', currency: 'INR', items: JSON.stringify([emptyLine()]) },
      'sales-orders': { salesOrderNumber: '', company: '', contact: '', quotation: '', opportunity: '', orderDate: new Date().toISOString().slice(0, 10), currency: 'INR', items: JSON.stringify([emptyLine()]) },
      products: { name: '', sku: '', description: '', shortDescription: '', barcode: '', barcodeType: 'CODE128', productType: 'product', category: '', subcategory: '', brand: '', tags: '', unit: 'unit', purchasePrice: '0', sellingPrice: '', mrp: '0', currency: 'INR', taxRate: '0', discountRate: '0', taxType: 'exclusive', hsnSacCode: '', gstRate: '0', currentStock: '0', openingStock: '0', reservedStock: '0', reorderLevel: '0', minimumStock: '0', maximumStock: '0', inventoryTracking: 'quantity', trackInventory: 'true', hasBatchTracking: 'false', hasSerialTracking: 'false', hasExpiryTracking: 'false', manufacturer: '', location: '', image: '', images: '', hasVariants: 'false', variants: '[]', isActive: 'true' },
      invoices: { company: '', contact: '', issueDate: new Date().toISOString().slice(0, 10), dueDate: '', currency: 'INR', items: JSON.stringify([emptyLine()]) },
      payments: { invoice: '', amount: '', paymentMethod: 'BANK_TRANSFER', paymentDate: new Date().toISOString().slice(0, 10), transactionReference: '', notes: '' },
    };
    const endpoints: Record<string, string> = { company: '/companies', contact: '/contacts', opportunity: '/opportunities', product: '/products', quotation: '/quotations', invoice: '/invoices', salesOrder: '/sales-orders', owner: '/users' };
    const fields = Object.keys(schema[moduleKey]);
    const lookupFields = new Set([...fields, ...(['quotations', 'sales-orders', 'invoices'].includes(moduleKey) ? ['product'] : []), ...(moduleKey === 'invoices' ? ['salesOrder'] : [])]);
    await Promise.all([...lookupFields].filter((field) => endpoints[field]).map((field) => lookup(field, endpoints[field])));
    if (moduleKey === 'products') await lookup('productTaxonomy', '/products');
    if (moduleKey === 'opportunities' || moduleKey === 'pipeline') {
      const response = await api('/pipeline-stages', { params: { page: 1, limit: 100, sortBy: 'order', sortOrder: 'asc' } });
      setStages(listFrom(payloadOf(response)));
    }
    setForm(schema[moduleKey]); setEditingId(''); setSelected(null);
  };
  const startEdit = async (item: Row) => {
    const record = item;
    const relationFields: Record<SalesFinanceKey, string[]> = {
      opportunities: ['company', 'contact', 'owner'], pipeline: [], quotations: ['company', 'contact', 'opportunity', 'product'],
      'sales-orders': ['company', 'contact', 'quotation', 'opportunity', 'product'], products: [], invoices: ['company', 'contact', 'salesOrder', 'product'], payments: [],
    };
    const endpoints: Record<string, string> = { company: '/companies', contact: '/contacts', opportunity: '/opportunities', quotation: '/quotations', product: '/products', salesOrder: '/sales-orders' };
    await Promise.all(relationFields[moduleKey].map((field) => lookup(field, endpoints[field])));
    if (moduleKey === 'products') await lookup('productTaxonomy', '/products');
    if (moduleKey === 'opportunities') await lookup('stage', '/pipeline-stages');
    const pairs = Object.entries(record).filter(([key]) => key !== 'items').map(([key, value]) => [key, value && typeof value === 'object' ? id(value) || String(value.name || '') : value == null ? '' : String(value)]);
    const values = Object.fromEntries(pairs) as Record<string, string>;
    if (Array.isArray(record.items)) values.items = JSON.stringify(record.items.map((line: Row) => ({ product: id(line.product), description: line.description || '', quantity: String(line.quantity ?? 1), unitPrice: String(line.unitPrice ?? 0), taxRate: String(line.taxRate ?? 0), discountRate: String(line.discountRate ?? 0) })));
    if (moduleKey === 'products') {
      values.tags = Array.isArray(record.tags) ? record.tags.join(', ') : '';
      values.images = Array.isArray(record.images) ? record.images.join('\n') : '';
      values.variants = JSON.stringify(Array.isArray(record.variants) ? record.variants : []);
      values.hasVariants = String(record.hasVariants === true || (Array.isArray(record.variants) && record.variants.length > 0));
      values.trackInventory = String(record.trackInventory !== false);
      values.hasBatchTracking = String(record.hasBatchTracking === true);
      values.hasSerialTracking = String(record.hasSerialTracking === true);
      values.hasExpiryTracking = String(record.hasExpiryTracking === true);
      values.isActive = String(record.isActive !== false);
    }
    setForm(values); setEditingId(id(item)); setSelected(null);
  };
  const startInvoiceFromOrder = async () => {
    await lookup('salesOrder', '/sales-orders');
    setSelected(null);
    setForm({ salesOrderConversion: 'true', salesOrder: '', issueDate: '', dueDate: '' });
  };

  const save = async () => {
    if (!form) return;
    const number = (field: string, fallback = 0) => Number(form[field] || fallback);
    const numberFrom = (value: string) => Number(value || 0);
    let endpoint = listPath; let body: Row = {};
    if (moduleKey === 'opportunities') {
      if (!form.name.trim()) { setNotice('Opportunity name is required.'); return; }
      body = { name: form.name.trim(), description: form.description.trim(), company: form.company || undefined, contact: form.contact || undefined, owner: form.owner || undefined, value: number('value'), currency: form.currency || 'INR', stage: form.stage || undefined, probability: number('probability'), expectedCloseDate: form.expectedCloseDate || undefined, priority: form.priority || undefined, source: form.source || undefined, notes: form.notes || undefined };
    } else if (moduleKey === 'products') {
      if (!form.name.trim() || !form.sku.trim() || form.sellingPrice === '') { setNotice('Product name, SKU and selling price are required.'); return; }
      const nonnegative = ['purchasePrice', 'sellingPrice', 'mrp', 'currentStock', 'openingStock', 'reservedStock', 'reorderLevel', 'minimumStock', 'maximumStock'];
      if (nonnegative.some((field) => !Number.isFinite(number(field)) || number(field) < 0)) { setNotice('Prices and stock quantities must be valid non-negative numbers.'); return; }
      const percentages = ['taxRate', 'discountRate', 'gstRate'];
      if (percentages.some((field) => !Number.isFinite(number(field)) || number(field) < 0 || number(field) > 100)) { setNotice('Tax, discount and GST rates must be between 0 and 100.'); return; }
      if (parseVariants(form.variants).some((variant) => ['purchasePrice', 'sellingPrice', 'stock'].some((field) => !Number.isFinite(numberFrom(variant[field as keyof ProductVariantDraft] as string)) || numberFrom(variant[field as keyof ProductVariantDraft] as string) < 0))) { setNotice('Variant prices and stock must be valid non-negative numbers.'); return; }
      const variants = (form.hasVariants === 'true' ? parseVariants(form.variants) : []).map((variant) => ({
        name: variant.name.trim(), sku: variant.sku.trim().toUpperCase(), barcode: variant.barcode.trim(),
        attributes: Object.fromEntries(variant.attributes.split(',').map((pair) => pair.trim()).filter(Boolean).map((pair) => {
          const separator = pair.indexOf('='); return separator < 0 ? [pair, ''] : [pair.slice(0, separator).trim(), pair.slice(separator + 1).trim()];
        }).filter(([key]) => key)),
        purchasePrice: numberFrom(variant.purchasePrice), sellingPrice: numberFrom(variant.sellingPrice), stock: numberFrom(variant.stock), image: variant.image.trim(), isActive: variant.isActive === 'true',
      }));
      body = {
        name: form.name.trim(), sku: form.sku.trim().toUpperCase(), description: form.description.trim(), shortDescription: form.shortDescription.trim(),
        barcode: form.barcode.trim() || undefined, barcodeType: form.barcodeType || 'CODE128', productType: form.productType || 'product',
        category: form.category.trim(), subcategory: form.subcategory.trim(), brand: form.brand.trim(), tags: form.tags.split(',').map((tag) => tag.trim()).filter(Boolean), unit: form.unit || 'unit',
        purchasePrice: number('purchasePrice'), sellingPrice: number('sellingPrice'), mrp: number('mrp'), currency: form.currency || 'INR',
        taxRate: number('taxRate'), discountRate: number('discountRate'), taxType: form.taxType || 'exclusive', hsnSacCode: form.hsnSacCode.trim(), gstRate: number('gstRate'),
        trackInventory: form.trackInventory === 'true', currentStock: number('currentStock'), openingStock: number('openingStock'), reservedStock: number('reservedStock'),
        reorderLevel: number('reorderLevel'), minimumStock: number('minimumStock'), maximumStock: number('maximumStock'), inventoryTracking: form.inventoryTracking || 'quantity',
        hasBatchTracking: form.hasBatchTracking === 'true', hasSerialTracking: form.hasSerialTracking === 'true', hasExpiryTracking: form.hasExpiryTracking === 'true',
        manufacturer: form.manufacturer.trim(), location: form.location.trim(), image: form.image.trim(), images: form.images.split(/\r?\n/).map((image) => image.trim()).filter(Boolean),
        hasVariants: form.hasVariants === 'true', variants, isActive: form.isActive === 'true',
      };
    } else if (moduleKey === 'quotations' || moduleKey === 'sales-orders') {
      const isOrder = moduleKey === 'sales-orders';
      const items = parseLines(form.items);
      if (items.length === 0 || items.some((line) => Number(line.quantity) <= 0 || (!line.product && !String(line.description || '').trim()))) { setNotice('Add at least one line with a product or description and a positive quantity.'); return; }
      body = isOrder ? { salesOrderNumber: form.salesOrderNumber.trim(), quotation: form.quotation || undefined, opportunity: form.opportunity || undefined, company: form.company, contact: form.contact, orderDate: form.orderDate || undefined, currency: form.currency || 'INR', items, status: form.status || 'DRAFT', paymentStatus: form.paymentStatus || 'UNPAID', paymentTerms: form.paymentTerms || 'NET_30' } : { quotationNumber: form.quotationNumber.trim(), company: form.company || undefined, contact: form.contact || undefined, opportunity: form.opportunity || undefined, issueDate: form.issueDate || undefined, validUntil: form.validUntil || undefined, currency: form.currency || 'INR', items, status: form.status || 'DRAFT', notes: form.notes || '', termsAndConditions: form.termsAndConditions || '', customerNotes: form.customerNotes || '', internalNotes: form.internalNotes || '', billingAddress: form.billingAddress || '', shippingAddress: form.shippingAddress || '', tags: [] };
      if ((isOrder && (!form.salesOrderNumber.trim() || !form.company || !form.contact)) || (!isOrder && !form.quotationNumber.trim())) { setNotice(isOrder ? 'Order number, customer company and contact are required.' : 'Quotation number is required.'); return; }
    } else if (moduleKey === 'invoices' && form.salesOrderConversion === 'true') {
      if (!form.salesOrder) { setNotice('Select a sales order.'); return; }
      endpoint = `/invoices/from-sales-order/${encodeURIComponent(form.salesOrder)}`;
      body = { issueDate: form.issueDate || undefined, dueDate: form.dueDate || undefined };
    } else if (moduleKey === 'invoices') {
      if (!form.company && !form.contact) { setNotice('Select a company or contact.'); return; }
      const items = parseLines(form.items);
      if (!items.length || items.some((line) => Number(line.quantity) <= 0 || (!line.product && !String(line.description || '').trim()))) { setNotice('Add at least one line with a product or description and a positive quantity.'); return; }
      body = { company: form.company || undefined, contact: form.contact || undefined, salesOrder: form.salesOrder || undefined, issueDate: form.issueDate || undefined, dueDate: form.dueDate || undefined, currency: form.currency || 'INR', items, status: form.status || 'DRAFT', amountPaid: Number(form.amountPaid || 0), notes: form.notes || '', termsAndConditions: form.termsAndConditions || '' };
    } else if (moduleKey === 'payments') {
      if (!form.invoice || number('amount') <= 0) { setNotice('Select an invoice and enter a positive payment amount.'); return; }
      body = { invoice: form.invoice, amount: number('amount'), paymentMethod: form.paymentMethod, paymentDate: form.paymentDate, transactionReference: form.transactionReference.trim() || undefined, notes: form.notes.trim() || undefined };
    } else return;
    Object.keys(body).forEach((key) => { if (body[key] === undefined) delete body[key]; });
    setBusy(true);
    try { await api(editingId ? `${listPath}/${encodeURIComponent(editingId)}` : endpoint, { method: editingId ? 'PUT' : 'POST', body }); setForm(null); setNotice(`${actionTitles[moduleKey].replace(/s$/, '')} ${editingId ? 'updated' : 'created'}.`); setEditingId(''); setSelected(null); setPage(1); await load(true); }
    catch (cause) { setNotice(cause instanceof Error ? cause.message : 'Could not save record.'); }
    finally { setBusy(false); }
  };

  const runAction = async (action: string, item = selected) => {
    if (!item || !id(item)) return;
    if (moduleKey === 'invoices' && action === 'payment' && form?.amountPaid === undefined) { setForm({ amountPaid: String(item.amountPaid || 0) }); return; }
    if (moduleKey === 'sales-orders' && action === 'cancel' && form?.cancellationReason === undefined) { setForm({ cancellationReason: '' }); return; }
    if (moduleKey === 'sales-orders' && action === 'cancel' && !form?.cancellationReason.trim()) { setNotice('A cancellation reason is required.'); return; }
    if (moduleKey === 'opportunities' && (action === 'close-won' || action === 'close-lost') && form?.closeReason === undefined) { setForm({ closeReason: '', closeResult: action === 'close-won' ? 'WON' : 'LOST' }); return; }
    if (moduleKey === 'opportunities' && action === 'close' && !form?.closeReason.trim()) { setNotice('A closing reason is required.'); return; }
    const target = `${listPath}/${encodeURIComponent(id(item))}`;
    let path = target; let method: 'POST' | 'PATCH' | 'DELETE' = 'POST'; let body: Row | undefined;
    if (moduleKey === 'opportunities' && action === 'stage') { path += '/stage'; method = 'PATCH'; body = { stage: stage || String(item.stage || '') }; }
    else if (moduleKey === 'opportunities' && action === 'close') { path += '/close'; body = { result: form?.closeResult, reason: form?.closeReason.trim(), actualCloseDate: new Date().toISOString() }; }
    else if (moduleKey === 'quotations') { if (action === 'status') { path += '/status'; method = 'PATCH'; body = { status: actionStatus }; } else path += `/${action}`; }
    else if (moduleKey === 'sales-orders') { path += `/${action}`; if (action === 'cancel') body = { cancellationReason: form?.cancellationReason.trim() }; }
    else if (moduleKey === 'products') { if (action === 'archive') { method = 'DELETE'; } else if (action === 'permanent-delete') { path += '/permanent'; method = 'DELETE'; } else if (action === 'restore') { path += '/restore'; method = 'PATCH'; } else { path += '/status'; method = 'PATCH'; body = { isActive: action === 'activate' }; } }
    else if (moduleKey === 'invoices') { if (action === 'payment') { path += '/payment'; method = 'PATCH'; body = { amountPaid: Number(form?.amountPaid || 0) }; } else if (action === 'status') { path += '/status'; method = 'PATCH'; body = { status: actionStatus }; } else { path += '/cancel'; method = 'PATCH'; body = {}; } }
    else if (moduleKey === 'payments') { path += '/cancel'; method = 'PATCH'; body = {}; }
    try { await api(path, { method, body }); setNotice('Action completed.'); setSelected(null); setForm(null); await load(true); }
    catch (cause) { setNotice(cause instanceof Error ? cause.message : 'Action could not be completed.'); }
  };

  const confirmAction = (action: string, title: string, message: string) => Alert.alert(title, message, [{ text: 'Keep', style: 'cancel' }, { text: 'Continue', style: 'destructive', onPress: () => { void runAction(action); } }]);
  const stageChoices: Choice[] = stages.map((item) => ({ label: String(item.name || item.label || item.key), value: String(item.key || item._id) }));
  const recordTitle = (row: Row) => label(row.name || row.quotationNumber || row.salesOrderNumber || row.invoiceNumber || row.subject || row.title || row.sku || row._id);
  const detailRows = useMemo(() => selected ? Object.entries(selected).filter(([key, value]) => !['_id', 'id', '__v', 'workspace', 'createdAt', 'updatedAt', 'password', 'customFields'].includes(key) && value !== undefined && value !== null && value !== '').slice(0, 80) : [], [selected]);

  if (!module) return <Page><EmptyState title="Module not found" /></Page>;
  if (!permitted) return <Page><PageHeader title={module.title} /><ErrorState title="Access restricted" detail={`Your role does not grant access to ${module.title}.`} /><AppNavigation /></Page>;
  if (!module.workspaceScopeVerified || !user.workspace) return <Page><PageHeader title={module.title} subtitle={module.description} /><ErrorState title={user.workspace ? 'Workspace data access is not verified' : 'No workspace assigned'} detail="Live requests are held until an authenticated workspace scope is available." /><AppNavigation /></Page>;

  const statusOptions = statusChoices(moduleKey);
  const pipelineGroups = moduleKey === 'pipeline' ? stageChoices.map((choice) => ({ choice, items: rows.filter((row) => row.stage === choice.value) })) : [];
  return <View style={{ flex: 1 }}><Page style={{ paddingBottom: 0 }}>
    <PageHeader title={actionTitles[moduleKey]} subtitle={module.description} right={moduleKey === 'pipeline' ? undefined : moduleKey === 'invoices' ? <View style={{ gap: 6 }}><Button title="+ New" secondary onPress={() => void startCreate()} /><Button title="From order" secondary onPress={() => void startInvoiceFromOrder()} /></View> : <Button title="+ New" secondary onPress={() => void startCreate()} />} />
    {notice ? <Toast message={notice} onDismiss={() => setNotice('')} /> : null}
    {selected ? <>
      <PageHeader title={recordTitle(selected)} subtitle={`${actionTitles[moduleKey]} details`} onBack={() => setSelected(null)} />
      {detailLoading ? <LoadingState label="Loading details…" /> : <ScrollView contentContainerStyle={{ gap: 12, paddingBottom: 24 }}>
        <SectionCard style={{ gap: 10 }}><View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={{ color: palette.ink, fontWeight: '800', fontSize: 18 }}>Record details</Text>{selected.status ? <StatusBadge label={String(selected.status)} /> : null}</View>
        {moduleKey === 'products' ? <ProductDetails product={selected} /> : detailRows.map(([key, value]) => <View key={key} style={{ flexDirection: 'row', gap: 10, borderBottomWidth: 1, borderColor: palette.line, paddingVertical: 8 }}><Text style={{ color: palette.muted, flex: 0.9, textTransform: 'capitalize' }}>{key.replaceAll(/([A-Z])/g, ' $1')}</Text><Text selectable style={{ color: palette.ink, flex: 1, fontWeight: '600' }}>{detailValue(value, String(selected.currency || 'INR'))}</Text></View>)}
        </SectionCard>
        {['opportunities', 'quotations', 'sales-orders', 'products', 'invoices'].includes(moduleKey) ? <Button title={`Edit ${actionTitles[moduleKey].replace(/s$/, '')}`} secondary onPress={() => void startEdit(selected)} /> : null}
        {relatedRecords(selected).length || (moduleKey === 'invoices' && relatedPayments.length) || (moduleKey === 'opportunities' && (relatedActivities.length || relatedTasks.length)) ? <SectionCard style={{ gap: 9 }}><Text style={{ color: palette.ink, fontWeight: '800', fontSize: 16 }}>Related records</Text>{relatedRecords(selected).map((reference) => <Button key={`${reference.moduleKey}:${reference.recordId}`} title={`Open ${reference.field}: ${reference.title}`} secondary onPress={() => router.push({ pathname: '/module/[key]', params: { key: reference.moduleKey, recordId: reference.recordId } })} />)}{moduleKey === 'invoices' ? relatedPayments.map((payment) => <Button key={`payment:${id(payment)}`} title={`Open payment: ${label(payment.paymentNumber || payment)}`} secondary onPress={() => router.push({ pathname: '/module/[key]', params: { key: 'payments', recordId: id(payment) } })} />) : null}{moduleKey === 'opportunities' ? [...relatedActivities.map((item) => ({ ...item, _relatedModule: 'activities' })), ...relatedTasks.map((item) => ({ ...item, _relatedModule: 'tasks' }))].map((item) => <Button key={`${item._relatedModule}:${id(item)}`} title={`Open ${item._relatedModule === 'tasks' ? 'task' : 'activity'}: ${label(item)}`} secondary onPress={() => router.push({ pathname: '/module/[key]', params: { key: item._relatedModule, recordId: id(item) } })} />) : null}</SectionCard> : null}
        {moduleKey === 'invoices' ? <SectionCard style={{ gap: 8 }}><Text style={{ color: palette.ink, fontWeight: '800', fontSize: 16 }}>Invoice document</Text><Text style={{ color: palette.muted }}>Download the authenticated PDF and open or share it with a compatible app.</Text><Button title={pdfBusy ? 'Preparing PDF…' : Platform.OS === 'web' ? 'Download PDF' : 'Open / share PDF'} disabled={pdfBusy || detailLoading} onPress={() => void openInvoicePdf(selected)} />{pdfError ? <Text accessibilityLiveRegion="polite" style={{ color: palette.red }}>{pdfError}</Text> : null}</SectionCard> : null}
        {moduleKey === 'quotations' ? <Text style={{ color: palette.muted, paddingHorizontal: 4 }}>Quotation-to-sales-order conversion is unavailable because the existing API has no conversion route.</Text> : null}
        {moduleKey === 'payments' ? <Text style={{ color: palette.muted, paddingHorizontal: 4 }}>Payment fields are read-only. The existing API supports payment creation, detail, invoice history, and cancellation, but no update route.</Text> : null}
        <ActionPanel moduleKey={moduleKey} item={selected} stages={stageChoices} stage={stage} setStage={setStage} actionStatus={actionStatus} setActionStatus={setActionStatus} form={form} setForm={setForm} runAction={runAction} confirmAction={confirmAction} />
        {moduleKey === 'sales-orders' && form?.cancellationReason !== undefined ? <SectionCard style={{ gap: 10 }}><Field label="Cancellation reason" value={form.cancellationReason} onChangeText={(cancellationReason) => setForm({ cancellationReason })} multiline /><Button title="Confirm cancellation" danger onPress={() => confirmAction('cancel', 'Cancel sales order', 'This will cancel the sales order.')} /></SectionCard> : null}
        {moduleKey === 'opportunities' && form?.closeReason !== undefined ? <SectionCard style={{ gap: 10 }}><Text style={{ color: palette.ink, fontWeight: '800' }}>Close as {form.closeResult}</Text><Field label="Closing reason" value={form.closeReason} onChangeText={(closeReason) => setForm({ ...form, closeReason })} multiline /><Button title="Confirm close" danger onPress={() => confirmAction('close', 'Close opportunity', `Mark this opportunity ${form.closeResult.toLowerCase()}?`)} /></SectionCard> : null}
        {moduleKey === 'opportunities' ? <SectionCard style={{ gap: 9 }}><Text style={{ color: palette.ink, fontWeight: '800', fontSize: 16 }}>Notes</Text>{relatedNotes.map((item) => <Card key={id(item)} style={{ padding: 11 }}><Text style={{ color: palette.ink }}>{item.content || ''}</Text><Text style={{ color: palette.muted, fontSize: 11, marginTop: 5 }}>{item.createdAt ? new Date(item.createdAt).toLocaleString() : ''}</Text></Card>)}<Field label="Add a note" value={noteText} onChangeText={setNoteText} multiline /><Button title="Save note" disabled={!noteText.trim()} onPress={() => { void (async () => { try { await api('/notes', { method: 'POST', body: { opportunity: id(selected), content: noteText.trim() } }); setNoteText(''); await open(selected); } catch (cause) { setNotice(cause instanceof Error ? cause.message : 'Could not save note.'); } })(); }} /></SectionCard> : null}
        {moduleKey === 'opportunities' ? <SectionCard style={{ gap: 9 }}><Text style={{ color: palette.ink, fontWeight: '800', fontSize: 16 }}>Activity history</Text>{relatedActivities.map((item) => <Text key={id(item)} style={{ color: palette.muted }}>{item.type || 'Activity'} · {item.subject || item.title || '—'} · {item.status || ''}</Text>)}{relatedTasks.map((item) => <Text key={id(item)} style={{ color: palette.muted }}>Task · {item.title || '—'} · {item.status || ''}</Text>)}{!relatedActivities.length && !relatedTasks.length ? <Text style={{ color: palette.muted }}>No linked activities or tasks.</Text> : null}</SectionCard> : null}
        {moduleKey === 'invoices' ? <SectionCard><Text style={{ color: palette.ink, fontWeight: '800', fontSize: 16 }}>Payment balance</Text><Text style={{ color: palette.muted, marginTop: 7 }}>Paid {money(selected.amountPaid, selected.currency)} · Due {money(selected.balanceDue, selected.currency)}</Text></SectionCard> : null}
        {moduleKey === 'invoices' ? <SectionCard style={{ gap: 8 }}><Text style={{ color: palette.ink, fontWeight: '800', fontSize: 16 }}>Payment history</Text>{relatedPayments.map((payment) => <Text key={id(payment)} style={{ color: palette.muted }}>{money(payment.amount, selected.currency)} · {payment.paymentMethod || ''} · {payment.paymentDate ? new Date(payment.paymentDate).toLocaleDateString() : ''} · {payment.status || ''}</Text>)}{relatedPayments.length === 0 ? <Text style={{ color: palette.muted }}>No recorded payments.</Text> : null}</SectionCard> : null}
        <Button title="Refresh details" secondary onPress={() => void open(selected)} />
      </ScrollView>}
    </> : form ? <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 12, paddingBottom: 24 }}>
      <PageHeader title={`${editingId ? 'Edit' : 'New'} ${actionTitles[moduleKey].replace(/s$/, '')}`} subtitle="Enter the fields supported by the CRM API." onBack={() => { setForm(null); setEditingId(''); }} />
      <FormFields moduleKey={moduleKey} form={form} setForm={setForm} lookups={lookups} stages={stageChoices} />
      <View style={{ flexDirection: 'row', gap: 8 }}><View style={{ flex: 1 }}><Button title={busy ? 'Saving…' : editingId ? 'Save changes' : 'Save'} disabled={busy} onPress={() => void save()} /></View><View style={{ flex: 1 }}><Button title="Cancel" secondary onPress={() => { setForm(null); setEditingId(''); }} /></View></View>
    </ScrollView> : <>
      {moduleKey === 'products' ? <SectionCard style={{ gap: 10 }}><Text style={{ color: palette.ink, fontWeight: '800' }}>Find product by identifier</Text><LookupPicker label="Identifier type" value={productLookupType} options={[{ label: 'SKU', value: 'sku' }, { label: 'Barcode', value: 'barcode' }]} onChange={(value) => setProductLookupType(value as 'sku' | 'barcode')} /><Field label={productLookupType === 'sku' ? 'SKU' : 'Barcode'} value={productLookupValue} onChangeText={setProductLookupValue} /><Button title={productLookupBusy ? 'Looking up…' : 'Find product'} disabled={productLookupBusy} onPress={() => void findProductByIdentifier()} /></SectionCard> : null}
      <SearchBar value={search} onChangeText={(value) => { setSearch(value); setPage(1); }} placeholder={`Search ${actionTitles[moduleKey].toLowerCase()}`} />
      <FilterPanel title="Filter and sort">
        {statusOptions.length ? <LookupPicker label="Status" value={status} options={[{ label: 'All statuses', value: '' }, ...statusOptions]} onChange={(value) => { setStatus(value); setPage(1); }} /> : null}
        {moduleKey === 'products' ? <LookupPicker label="Stock level" value={stockFilter} options={[{ label: 'All stock levels', value: '' }, { label: 'Low stock', value: 'low' }, { label: 'Out of stock', value: 'out' }]} onChange={(value) => { setStockFilter(value); setPage(1); }} /> : null}
        {(moduleKey === 'opportunities' || moduleKey === 'pipeline') && stageChoices.length ? <LookupPicker label="Stage" value={stage} options={[{ label: 'All stages', value: '' }, ...stageChoices]} onChange={(value) => { setStage(value); setPage(1); }} /> : null}
        {moduleKey === 'payments' ? <LookupPicker label="Payment method" value={method} options={[{ label: 'All methods', value: '' }, ...['CASH', 'BANK_TRANSFER', 'UPI', 'CARD', 'CHEQUE', 'OTHER'].map((value) => ({ label: value.replaceAll('_', ' '), value }))]} onChange={setMethod} /> : null}
        <LookupPicker label="Sort field" value={sortBy} options={sortFields(moduleKey).map((value) => ({ label: value.replaceAll(/([A-Z])/g, ' $1'), value }))} onChange={(value) => { setSortBy(value); setPage(1); }} />
        <View style={{ flexDirection: 'row', gap: 8 }}><Button title={sortOrder === 'desc' ? 'Descending' : 'Ascending'} secondary onPress={() => setSortOrder((value) => value === 'desc' ? 'asc' : 'desc')} /><Button title="Clear filters" secondary onPress={() => { setSearch(''); setStatus(''); setMethod(''); setStage(''); setStockFilter(''); setPage(1); }} /></View>
      </FilterPanel>
      {error ? <ErrorState title={`Unable to load ${actionTitles[moduleKey].toLowerCase()}`} detail={error} onRetry={() => void load(true)} /> : loading ? <LoadingState label={`Loading ${actionTitles[moduleKey].toLowerCase()}…`} /> : rows.length === 0 ? <EmptyState title={`No ${actionTitles[moduleKey].toLowerCase()} found`} detail={search || status || stage ? 'Adjust search or filters.' : `No ${actionTitles[moduleKey].toLowerCase()} are available yet.`} /> : moduleKey === 'pipeline' ? <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />} contentContainerStyle={{ gap: 12, paddingBottom: 20 }}>{pipelineGroups.map(({ choice, items }) => <SectionCard key={choice.value} style={{ gap: 8 }}><Text style={{ color: palette.ink, fontWeight: '800', fontSize: 17 }}>{choice.label} · {items.length}</Text>{items.map((row) => <ListCard key={id(row)} title={recordTitle(row)} subtitle={`${label(row.company) || 'No company'} · ${money(row.value, row.currency)}`} onPress={() => void open(row)} />)}</SectionCard>)}</ScrollView> : <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />} contentContainerStyle={{ gap: 9, paddingBottom: 20 }}>{rows.map((row) => <ListCard key={id(row)} title={recordTitle(row)} subtitle={subtitle(moduleKey, row)} trailing={row.status ? <StatusBadge label={String(row.status)} /> : undefined} onPress={() => void open(row)} />)}</ScrollView>}
      {rows.length > 0 ? <Pagination page={page} pages={pages} onChange={setPage} /> : null}
    </>}
  </Page><AppNavigation /></View>;
}

function statusChoices(key: SalesFinanceKey): Choice[] {
  const values: Partial<Record<SalesFinanceKey, string[]>> = { opportunities: ['OPEN', 'WON', 'LOST'], quotations: ['DRAFT', 'SENT', 'VIEWED', 'ACCEPTED', 'REJECTED', 'EXPIRED'], 'sales-orders': ['DRAFT', 'CONFIRMED', 'PROCESSING', 'COMPLETED', 'CANCELLED'], products: ['active', 'inactive', 'archived'], invoices: ['DRAFT', 'SENT', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'CANCELLED'], payments: ['PENDING', 'COMPLETED', 'FAILED', 'CANCELLED', 'REFUNDED'] };
  return (values[key] || []).map((value) => ({ label: value.replaceAll('_', ' '), value }));
}
function sortFields(key: SalesFinanceKey): string[] {
  const values: Record<SalesFinanceKey, string[]> = { opportunities: ['createdAt', 'name', 'value', 'expectedCloseDate', 'stage'], pipeline: ['createdAt', 'name', 'value', 'expectedCloseDate', 'stage'], quotations: ['createdAt', 'quotationNumber', 'issueDate', 'validUntil', 'grandTotal'], 'sales-orders': ['createdAt', 'salesOrderNumber', 'orderDate', 'grandTotal'], products: ['createdAt', 'name', 'sku', 'sellingPrice', 'currentStock'], invoices: ['createdAt', 'invoiceNumber', 'issueDate', 'dueDate', 'grandTotal'], payments: ['createdAt', 'paymentDate', 'amount', 'paymentMethod'] };
  return values[key];
}
function subtitle(key: SalesFinanceKey, row: Row): string {
  if (key === 'opportunities') return `${label(row.company) || 'No company'} · ${row.stage || 'No stage'} · ${money(row.value, row.currency)}`;
  if (key === 'quotations') return `${label(row.company || row.contact) || 'No customer'} · ${money(row.grandTotal, row.currency)}`;
  if (key === 'sales-orders') return `${label(row.company) || 'No company'} · ${money(row.grandTotal, row.currency)} · ${row.paymentStatus || ''}`;
  if (key === 'products') return `${row.sku || 'No SKU'} · ${money(row.sellingPrice, row.currency)} · Stock ${row.currentStock ?? '—'}`;
  if (key === 'invoices') return `${label(row.company || row.contact || row.billTo) || 'No customer'} · Due ${money(row.balanceDue, row.currency)}`;
  return `${label(row.invoice) || 'Invoice'} · ${money(row.amount, row.currency)} · ${row.paymentMethod || ''}`;
}

function ProductDetails({ product }: { product: Row }) {
  const palette = usePalette();
  const currency = String(product.currency || 'INR');
  const yesNo = (value: unknown) => value === undefined || value === null ? '—' : value ? 'Yes' : 'No';
  const currentStock = Number(product.currentStock || 0); const reorderLevel = Number(product.reorderLevel || 0);
  const stockStatus = product.stockSummary?.stockStatus || (currentStock <= 0 ? 'out_of_stock' : currentStock <= reorderLevel ? 'low_stock' : 'in_stock');
  const variants = Array.isArray(product.variants) ? product.variants.map((variant: Row) => `${variant.name || 'Variant'}${variant.sku ? ` · SKU ${variant.sku}` : ''}${variant.barcode ? ` · Barcode ${variant.barcode}` : ''} · Stock ${variant.stock ?? 0}${variant.attributes && typeof variant.attributes === 'object' ? ` · ${Object.entries(variant.attributes).map(([key, value]) => `${key}: ${String(value)}`).join(', ')}` : ''}${variant.isActive === false ? ' · Inactive' : ''}`).join('\n') : product.variants;
  const groups: { title: string; rows: [string, unknown][] }[] = [
    { title: 'Classification', rows: [['Product type', product.productType], ['Category', product.category], ['Subcategory', product.subcategory], ['Brand', product.brand], ['Unit', product.unit], ['Manufacturer', product.manufacturer], ['Short description', product.shortDescription], ['Description', product.description], ['Tags', product.tags]] },
    { title: 'Identifiers', rows: [['SKU', product.sku], ['Barcode', product.barcode], ['Barcode type', product.barcodeType], ['HSN / SAC code', product.hsnSacCode]] },
    { title: 'Pricing and tax', rows: [['Purchase price', money(product.purchasePrice, currency)], ['Selling price', money(product.sellingPrice, currency)], ['MRP', money(product.mrp, currency)], ['Tax rate', `${product.taxRate ?? 0}%`], ['Discount rate', `${product.discountRate ?? 0}%`], ['Tax type', product.taxType], ['GST rate', `${product.gstRate ?? 0}%`], ['Currency', currency]] },
    { title: 'Inventory and storage', rows: [['Tracking enabled', yesNo(product.trackInventory)], ['Current stock', product.currentStock], ['Opening stock', product.openingStock], ['Reserved stock', product.reservedStock], ['Available stock', product.stockSummary?.availableStock ?? Math.max(0, currentStock - Number(product.reservedStock || 0))], ['Reorder level', product.reorderLevel], ['Minimum stock', product.minimumStock], ['Maximum stock', product.maximumStock], ['Inventory tracking', product.inventoryTracking], ['Stock status', stockStatus], ['Batch tracking', yesNo(product.hasBatchTracking)], ['Serial tracking', yesNo(product.hasSerialTracking)], ['Expiry tracking', yesNo(product.hasExpiryTracking)], ['Storage location', product.location], ['Vendor reference', product.vendor], ['Warehouse reference', product.warehouse]] },
    { title: 'Images and variants', rows: [['Primary image URL', product.image], ['Additional image URLs', product.images], ['Has variants', yesNo(product.hasVariants)], ['Variants', variants], ['Product status', product.status || (product.isArchived ? 'archived' : product.isActive === false ? 'inactive' : 'active')]] },
  ];
  const render = (value: unknown) => {
    if (value === undefined || value === null || value === '') return '—';
    if (Array.isArray(value)) return value.map((item) => typeof item === 'object' ? JSON.stringify(item) : String(item)).join('\n');
    if (typeof value === 'object') return label(value) || JSON.stringify(value);
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    return String(value);
  };
  return <View style={{ gap: 12 }}>{groups.map((group) => <SectionCard key={group.title} style={{ gap: 3 }}><Text style={{ color: palette.ink, fontSize: 15, fontWeight: '800', marginBottom: 4 }}>{group.title}</Text>{group.rows.map(([title, value]) => <View key={title} style={{ flexDirection: 'row', gap: 10, borderBottomWidth: 1, borderColor: palette.line, paddingVertical: 7 }}><Text style={{ color: palette.muted, flex: 0.9 }}>{title}</Text><Text selectable style={{ color: palette.ink, flex: 1, fontWeight: '600' }}>{render(value)}</Text></View>)}</SectionCard>)}</View>;
}

function FormFields({ moduleKey, form, setForm, lookups, stages }: { moduleKey: SalesFinanceKey; form: Record<string, string>; setForm: (form: Record<string, string>) => void; lookups: Record<string, Row[]>; stages: Choice[] }) {
  const palette = usePalette();
  const put = (key: string, value: string) => setForm({ ...form, [key]: value });
  const choices = (key: string): Choice[] => (lookups[key] || []).map((row) => ({ label: label(row), value: id(row) })).filter((choice) => choice.value);
  const taxonomyOptions = (key: 'category' | 'brand'): Choice[] => [...new Set((lookups.productTaxonomy || []).map((row) => String(row[key] || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)).map((value) => ({ label: value, value }));
  const textField = (key: string, title?: string, numeric = false, multiline = false) => <Field key={key} label={title || key.replaceAll(/([A-Z])/g, ' $1')} value={form[key] || ''} onChangeText={(value) => put(key, value)} keyboardType={numeric ? 'decimal-pad' : 'default'} multiline={multiline} />;
  const picker = (key: string, title: string) => <LookupPicker key={key} label={title} value={form[key]} options={choices(key)} onChange={(value) => put(key, value)} placeholder={`No ${title.toLowerCase()} records were returned`} />;
  const productVariants = parseVariants(form.variants);
  const updateProductVariants = (next: ProductVariantDraft[]) => put('variants', JSON.stringify(next));
  const lines: Line[] = (() => { try { const parsed = JSON.parse(form.items || '[]'); return Array.isArray(parsed) && parsed.length ? parsed : [emptyLine()]; } catch { return [emptyLine()]; } })();
  const updateLines = (next: Line[]) => put('items', JSON.stringify(next));
  const totals = lines.reduce((sum, line) => { const subtotal = Number(line.quantity || 0) * Number(line.unitPrice || 0); const discount = subtotal * Number(line.discountRate || 0) / 100; const taxable = moduleKey === 'invoices' ? Math.max(0, subtotal - discount) : subtotal - discount; const tax = taxable * Number(line.taxRate || 0) / 100; return { subtotal: sum.subtotal + subtotal, discount: sum.discount + discount, tax: sum.tax + tax }; }, { subtotal: 0, discount: 0, tax: 0 });
  const roundMoney = (value: number) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
  const subtotalPreview = moduleKey === 'invoices' ? roundMoney(totals.subtotal) : totals.subtotal;
  const discountPreview = moduleKey === 'invoices' ? roundMoney(totals.discount) : totals.discount;
  const taxPreview = moduleKey === 'invoices' ? roundMoney(totals.tax) : totals.tax;
  const grandTotal = moduleKey === 'invoices' ? roundMoney(subtotalPreview - discountPreview + taxPreview) : subtotalPreview - discountPreview + taxPreview;
  return <Card style={{ gap: 13 }}>
    {moduleKey === 'opportunities' ? <>{textField('name', 'Opportunity name')}{textField('description', 'Description', false, true)}{picker('company', 'Company')}{picker('contact', 'Contact')}{picker('owner', 'Owner')}{stages.length ? <LookupPicker label="Stage" value={form.stage} options={stages} onChange={(value) => put('stage', value)} /> : null}{textField('value', 'Value', true)}{textField('probability', 'Probability (%)', true)}{textField('expectedCloseDate', 'Expected close date (YYYY-MM-DD)')}{textField('priority', 'Priority')}{textField('source', 'Source')}{textField('notes', 'Notes', false, true)}{textField('currency', 'Currency')}</> : null}
    {moduleKey === 'products' ? <>
      {textField('name', 'Product name')}{textField('sku', 'SKU')}
      <LookupPicker label="Product type" value={form.productType} options={['product', 'service', 'digital', 'subscription'].map((value) => ({ label: value, value }))} onChange={(value) => put('productType', value)} />
      {textField('category', 'Category')}{taxonomyOptions('category').length ? <LookupPicker label="Existing categories" value={form.category} options={taxonomyOptions('category')} onChange={(value) => put('category', value)} /> : null}
      {textField('subcategory', 'Subcategory')}{textField('brand', 'Brand')}{taxonomyOptions('brand').length ? <LookupPicker label="Existing brands" value={form.brand} options={taxonomyOptions('brand')} onChange={(value) => put('brand', value)} /> : null}
      {textField('shortDescription', 'Short description', false, true)}{textField('description', 'Description', false, true)}{textField('tags', 'Tags (comma separated)')}{textField('unit', 'Unit')}
      {textField('barcode', 'Barcode')}
      <LookupPicker label="Barcode type" value={form.barcodeType} options={['EAN13', 'EAN8', 'UPC', 'CODE128', 'CODE39', 'ITF14', 'QR', 'CUSTOM'].map((value) => ({ label: value, value }))} onChange={(value) => put('barcodeType', value)} />
      <SectionCard style={{ gap: 10 }}><Text style={{ color: palette.ink, fontWeight: '800' }}>Pricing and tax</Text>{textField('purchasePrice', 'Purchase price', true)}{textField('sellingPrice', 'Selling price', true)}{textField('mrp', 'MRP', true)}{textField('currency', 'Currency')}{textField('taxRate', 'Tax rate (%)', true)}{textField('discountRate', 'Discount rate (%)', true)}{textField('gstRate', 'GST rate (%)', true)}{textField('hsnSacCode', 'HSN / SAC code')}<LookupPicker label="Tax type" value={form.taxType} options={['exclusive', 'inclusive'].map((value) => ({ label: value, value }))} onChange={(value) => put('taxType', value)} /></SectionCard>
      <SectionCard style={{ gap: 10 }}><Text style={{ color: palette.ink, fontWeight: '800' }}>Inventory</Text>{textField('currentStock', 'Current stock', true)}{textField('openingStock', 'Opening stock', true)}{textField('reservedStock', 'Reserved stock', true)}{textField('reorderLevel', 'Reorder level', true)}{textField('minimumStock', 'Minimum stock', true)}{textField('maximumStock', 'Maximum stock', true)}<LookupPicker label="Inventory tracking" value={form.inventoryTracking} options={['none', 'quantity', 'batch', 'serial', 'expiry'].map((value) => ({ label: value, value }))} onChange={(value) => put('inventoryTracking', value)} />{[['trackInventory', 'Track inventory'], ['hasBatchTracking', 'Batch tracking'], ['hasSerialTracking', 'Serial tracking'], ['hasExpiryTracking', 'Expiry tracking'], ['isActive', 'Active']].map(([key, title]) => <LookupPicker key={key} label={title} value={form[key]} options={[{ label: 'Yes', value: 'true' }, { label: 'No', value: 'false' }]} onChange={(value) => put(key, value)} />)}</SectionCard>
      <SectionCard style={{ gap: 10 }}><Text style={{ color: palette.ink, fontWeight: '800' }}>Manufacturer, storage, and images</Text>{textField('manufacturer', 'Manufacturer')}{textField('location', 'Storage location')}{textField('image', 'Primary image URL')}{textField('images', 'Additional image URLs (one per line)', false, true)}<Text style={{ color: palette.muted, fontSize: 12 }}>The product API stores image URLs; it does not provide an image upload endpoint.</Text></SectionCard>
      <LookupPicker label="Has variants" value={form.hasVariants} options={[{ label: 'Yes', value: 'true' }, { label: 'No', value: 'false' }]} onChange={(value) => put('hasVariants', value)} />
      {form.hasVariants === 'true' ? <SectionCard style={{ gap: 10 }}><Text style={{ color: palette.ink, fontWeight: '800' }}>Variants</Text>{productVariants.map((variant, index) => <Card key={index} style={{ gap: 9, padding: 12 }}><Text style={{ color: palette.ink, fontWeight: '700' }}>Variant {index + 1}</Text>{(['name', 'sku', 'barcode', 'attributes', 'purchasePrice', 'sellingPrice', 'stock', 'image'] as const).map((key) => <Field key={key} label={key === 'attributes' ? 'Attributes (key=value, comma separated)' : key.replaceAll(/([A-Z])/g, ' $1')} value={variant[key]} onChangeText={(value) => updateProductVariants(productVariants.map((entry, i) => i === index ? { ...entry, [key]: value } : entry))} keyboardType={['purchasePrice', 'sellingPrice', 'stock'].includes(key) ? 'decimal-pad' : 'default'} multiline={key === 'attributes'} />)}<LookupPicker label="Active variant" value={variant.isActive} options={[{ label: 'Yes', value: 'true' }, { label: 'No', value: 'false' }]} onChange={(value) => updateProductVariants(productVariants.map((entry, i) => i === index ? { ...entry, isActive: value } : entry))} />{productVariants.length > 1 ? <Button title="Remove variant" danger onPress={() => updateProductVariants(productVariants.filter((_, i) => i !== index))} /> : null}</Card>)}<Button title="Add variant" secondary onPress={() => updateProductVariants([...productVariants, emptyVariant()])} /></SectionCard> : null}
    </> : null}
    {moduleKey === 'quotations' ? <>{textField('quotationNumber', 'Quotation number')}{picker('company', 'Company')}{picker('contact', 'Contact')}{picker('opportunity', 'Opportunity')}{textField('issueDate', 'Issue date (YYYY-MM-DD)')}{textField('validUntil', 'Valid until (YYYY-MM-DD)')}{textField('currency', 'Currency')}{textField('notes', 'Notes', false, true)}{textField('termsAndConditions', 'Terms and conditions', false, true)}</> : null}
    {moduleKey === 'sales-orders' ? <>{textField('salesOrderNumber', 'Sales order number')}{picker('company', 'Company')}{picker('contact', 'Contact')}{picker('quotation', 'Quotation')}{picker('opportunity', 'Opportunity')}{textField('orderDate', 'Order date (YYYY-MM-DD)')}{textField('currency', 'Currency')}{textField('paymentTerms', 'Payment terms')}</> : null}
    {moduleKey === 'invoices' ? form.salesOrderConversion === 'true' ? <>{picker('salesOrder', 'Sales order')}{textField('issueDate', 'Issue date (YYYY-MM-DD)')}{textField('dueDate', 'Due date (YYYY-MM-DD)')}</> : <>{picker('company', 'Company')}{picker('contact', 'Contact')}{picker('salesOrder', 'Sales order')}{textField('issueDate', 'Issue date (YYYY-MM-DD)')}{textField('dueDate', 'Due date (YYYY-MM-DD)')}{textField('currency', 'Currency')}{textField('amountPaid', 'Cumulative amount paid', true)}</> : null}
    {moduleKey === 'payments' ? <>{picker('invoice', 'Invoice')}{textField('amount', 'Amount', true)}<LookupPicker label="Payment method" value={form.paymentMethod} options={['CASH', 'BANK_TRANSFER', 'UPI', 'CARD', 'CHEQUE', 'OTHER'].map((value) => ({ value, label: value.replaceAll('_', ' ') }))} onChange={(value) => put('paymentMethod', value)} />{textField('paymentDate', 'Payment date (YYYY-MM-DD)')}{textField('transactionReference', 'Transaction reference')}{textField('notes', 'Notes', false, true)}</> : null}
    {['quotations', 'sales-orders', 'invoices'].includes(moduleKey) && form.salesOrderConversion !== 'true' ? <SectionCard style={{ gap: 11 }}><Text style={{ color: palette.ink, fontWeight: '800' }}>Line items</Text>{lines.map((line, index) => <Card key={index} style={{ gap: 10, padding: 12 }}><Text style={{ color: palette.ink, fontWeight: '700' }}>Item {index + 1}</Text><LookupPicker label="Product" value={line.product} options={choices('product')} onChange={(value) => updateLines(lines.map((entry, i) => i === index ? { ...entry, product: value } : entry))} placeholder="No products available" /><Field label="Description" value={line.description} onChangeText={(value) => updateLines(lines.map((entry, i) => i === index ? { ...entry, description: value } : entry))} multiline /><Field label="Quantity" value={line.quantity} onChangeText={(value) => updateLines(lines.map((entry, i) => i === index ? { ...entry, quantity: value } : entry))} keyboardType="decimal-pad" /><Field label="Unit price" value={line.unitPrice} onChangeText={(value) => updateLines(lines.map((entry, i) => i === index ? { ...entry, unitPrice: value } : entry))} keyboardType="decimal-pad" /><Field label="Discount rate (%)" value={line.discountRate} onChangeText={(value) => updateLines(lines.map((entry, i) => i === index ? { ...entry, discountRate: value } : entry))} keyboardType="decimal-pad" /><Field label="Tax rate (%)" value={line.taxRate} onChangeText={(value) => updateLines(lines.map((entry, i) => i === index ? { ...entry, taxRate: value } : entry))} keyboardType="decimal-pad" />{lines.length > 1 ? <Button title="Remove item" danger onPress={() => updateLines(lines.filter((_, i) => i !== index))} /> : null}</Card>)}<Button title="Add line item" secondary onPress={() => updateLines([...lines, emptyLine()])} /><Text style={{ color: palette.muted }}>Subtotal {money(subtotalPreview, form.currency || 'INR')}</Text><Text style={{ color: palette.muted }}>Discount {money(discountPreview, form.currency || 'INR')}</Text><Text style={{ color: palette.muted }}>Tax {money(taxPreview, form.currency || 'INR')}</Text><Text style={{ color: palette.ink, fontWeight: '800' }}>Total {money(grandTotal, form.currency || 'INR')}</Text><Text style={{ color: palette.muted, fontSize: 12 }}>Preview only. The API calculates saved totals.</Text></SectionCard> : null}
  </Card>;
}

function ActionPanel({ moduleKey, item, stages, stage, setStage, actionStatus, setActionStatus, form, setForm, runAction, confirmAction }: { moduleKey: SalesFinanceKey; item: Row; stages: Choice[]; stage: string; setStage: (value: string) => void; actionStatus: string; setActionStatus: (value: string) => void; form: Record<string, string> | null; setForm: (form: Record<string, string> | null) => void; runAction: (action: string) => Promise<void>; confirmAction: (action: string, title: string, message: string) => void }) {
  const openActions: { title: string; action: string; confirm?: string }[] = [];
  if (moduleKey === 'opportunities') openActions.push({ title: 'Move to selected stage', action: 'stage', confirm: 'Confirm opportunity stage change?' }, ...(item.status === 'OPEN' ? [{ title: 'Mark won', action: 'close-won' }, { title: 'Mark lost', action: 'close-lost' }] : []));
  if (moduleKey === 'quotations') {
    if (item.status === 'DRAFT') openActions.push({ title: 'Mark sent', action: 'send' });
    if (['SENT', 'VIEWED'].includes(item.status)) openActions.push({ title: 'Accept quotation', action: 'accept', confirm: 'Accept this quotation?' }, { title: 'Reject quotation', action: 'reject', confirm: 'Reject this quotation?' });
  }
  if (moduleKey === 'sales-orders') {
    if (item.status === 'DRAFT') openActions.push({ title: 'Confirm order', action: 'confirm', confirm: 'Confirm this sales order?' });
    if (item.status === 'CONFIRMED') openActions.push({ title: 'Process order', action: 'process' });
    if (item.status === 'PROCESSING') openActions.push({ title: 'Complete order', action: 'complete', confirm: 'Complete this sales order?' });
    if (!['COMPLETED', 'CANCELLED'].includes(item.status)) openActions.push({ title: 'Cancel order', action: 'cancel', confirm: 'Cancel this sales order?' });
  }
  if (moduleKey === 'products') openActions.push({ title: item.isArchived ? 'Restore product' : item.isActive ? 'Deactivate product' : 'Activate product', action: item.isArchived ? 'restore' : item.isActive ? 'deactivate' : 'activate' }, ...(!item.isArchived ? [{ title: 'Archive product', action: 'archive', confirm: 'Archive this product?' }] : [{ title: 'Permanently delete product', action: 'permanent-delete', confirm: 'Permanently delete this archived product? This cannot be undone.' }]));
  if (moduleKey === 'invoices') openActions.push(...(item.status !== 'CANCELLED' && Number(item.balanceDue || 0) > 0 ? [{ title: form?.amountPaid !== undefined ? 'Save invoice payment' : 'Record invoice payment', action: 'payment' }] : []), ...(item.status !== 'CANCELLED' ? [{ title: 'Cancel invoice', action: 'cancel', confirm: 'Cancel this invoice?' }] : []));
  if (moduleKey === 'payments' && item.status !== 'CANCELLED') openActions.push({ title: 'Cancel payment', action: 'cancel', confirm: 'Cancel this payment?' });
  return <SectionCard style={{ gap: 10 }}><Text style={{ color: '#405CEB', fontWeight: '800', fontSize: 16 }}>Available actions</Text>
    {moduleKey === 'opportunities' && stages.length ? <LookupPicker label="Move to stage" value={stage || String(item.stage || '')} options={stages} onChange={setStage} /> : null}
    {moduleKey === 'quotations' ? <><LookupPicker label="New status" value={actionStatus || String(item.status || '')} options={statusChoices(moduleKey)} onChange={setActionStatus} /><Button title="Update quotation status" secondary onPress={() => void runAction('status')} /></> : null}
    {moduleKey === 'invoices' ? <><LookupPicker label="Invoice status" value={actionStatus || String(item.status || '')} options={statusChoices(moduleKey)} onChange={setActionStatus} /><Button title="Update invoice status" secondary onPress={() => void runAction('status')} /></> : null}
    {moduleKey === 'invoices' && form?.amountPaid !== undefined ? <Field label="Cumulative amount paid" keyboardType="decimal-pad" value={form.amountPaid} onChangeText={(amountPaid) => setForm({ ...form, amountPaid })} /> : null}
    {openActions.map((entry) => <Button key={entry.action} title={entry.action === 'payment' && form?.amountPaid !== undefined ? 'Save invoice payment' : entry.title} secondary={entry.action !== 'cancel' && entry.action !== 'archive' && entry.action !== 'permanent-delete'} danger={entry.action === 'cancel' || entry.action === 'archive' || entry.action === 'permanent-delete'} onPress={() => entry.confirm ? confirmAction(entry.action, entry.title, entry.confirm) : void runAction(entry.action)} />)}
  </SectionCard>;
}

