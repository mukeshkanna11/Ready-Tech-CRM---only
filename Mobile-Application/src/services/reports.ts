import { api, apiFileBlob, QueryParams } from './api';

export const reportsEndpoints = { leads: '/reports/leads', sales: '/reports/sales', pipeline: '/reports/pipeline', activities: '/reports/activities', revenue: '/reports/revenue', salesOrders: '/reports/sales-orders', performance: '/reports/performance', custom: '/reports/custom', customSources: '/reports/custom/sources', customPreview: '/reports/custom/preview' } as const;
export const reportsService = {
  leads: (params?: QueryParams) => api<unknown>(reportsEndpoints.leads, { params }),
  sales: (params?: QueryParams) => api<unknown>(reportsEndpoints.sales, { params }),
  pipeline: (params?: QueryParams) => api<unknown>(reportsEndpoints.pipeline, { params }),
  activities: (params?: QueryParams) => api<unknown>(reportsEndpoints.activities, { params }),
  revenue: (params?: QueryParams) => api<unknown>(reportsEndpoints.revenue, { params }),
  salesOrders: (params?: QueryParams) => api<unknown>(reportsEndpoints.salesOrders, { params }),
  performance: (params?: QueryParams) => api<unknown>(reportsEndpoints.performance, { params }),
  custom: (params?: QueryParams) => api<unknown>(reportsEndpoints.custom, { params }),
  customSources: () => api<unknown>(reportsEndpoints.customSources),
  customPreview: (body: unknown) => api<unknown>(reportsEndpoints.customPreview, { method: 'POST', body }),
  createCustom: (body: unknown) => api<unknown>(reportsEndpoints.custom, { method: 'POST', body }),
  updateCustom: (id: string, body: unknown) => api<unknown>(`${reportsEndpoints.custom}/${encodeURIComponent(id)}`, { method: 'PUT', body }),
  deleteCustom: (id: string) => api<unknown>(`${reportsEndpoints.custom}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  runCustom: (id: string) => api<unknown>(`${reportsEndpoints.custom}/${encodeURIComponent(id)}/run`),
  exportCustomCsv: (id: string) => apiFileBlob(`${reportsEndpoints.custom}/${encodeURIComponent(id)}/export`, {}, 'text/csv'),
};
