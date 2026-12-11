import { api, QueryParams } from './api';
import { ListQuery } from './types';

export const salesEndpoints = { opportunities: '/opportunities', opportunityStats: '/opportunities/stats', opportunityPipeline: '/opportunities/pipeline', forecast: '/opportunities/forecast', pipelineStages: '/pipeline-stages', quotations: '/quotations', salesOrders: '/sales-orders', salesOrderStats: '/sales-orders/stats', products: '/products' } as const;
export const salesService = {
  opportunities: (params?: ListQuery) => api<unknown>(salesEndpoints.opportunities, { params: params as QueryParams }),
  opportunityStats: (params?: QueryParams) => api<unknown>(salesEndpoints.opportunityStats, { params }),
  opportunityPipeline: (params?: QueryParams) => api<unknown>(salesEndpoints.opportunityPipeline, { params }),
  forecast: (params?: QueryParams) => api<unknown>(salesEndpoints.forecast, { params }),
  pipelineStages: (params?: ListQuery) => api<unknown>(salesEndpoints.pipelineStages, { params: params as QueryParams }),
  quotations: (params?: ListQuery) => api<unknown>(salesEndpoints.quotations, { params: params as QueryParams }),
  salesOrders: (params?: ListQuery) => api<unknown>(salesEndpoints.salesOrders, { params: params as QueryParams }),
  salesOrderStats: (params?: QueryParams) => api<unknown>(salesEndpoints.salesOrderStats, { params }),
  products: (params?: ListQuery) => api<unknown>(salesEndpoints.products, { params: params as QueryParams }),
  product: (id: string) => api<unknown>(`${salesEndpoints.products}/${encodeURIComponent(id)}`),
  productBySku: (sku: string) => api<unknown>(`${salesEndpoints.products}/sku/${encodeURIComponent(sku)}`),
  productByBarcode: (barcode: string) => api<unknown>(`${salesEndpoints.products}/barcode/${encodeURIComponent(barcode)}`),
};
