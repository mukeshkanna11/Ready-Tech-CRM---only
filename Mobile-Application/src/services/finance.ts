import { api, QueryParams } from './api';
import { ListQuery } from './types';

export const financeEndpoints = { invoices: '/invoices', payments: '/payments', products: '/products' } as const;
export const financeService = {
  invoices: (params?: ListQuery) => api<unknown>(financeEndpoints.invoices, { params: params as QueryParams }),
  payments: (params?: ListQuery) => api<unknown>(financeEndpoints.payments, { params: params as QueryParams }),
  invoiceFromSalesOrder: (id: string) => api<unknown>(`/invoices/from-sales-order/${encodeURIComponent(id)}`, { method: 'POST' }),
};
