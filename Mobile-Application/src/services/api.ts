export type QueryValue = string | number | boolean | null | undefined;
export type QueryParams = Record<string, QueryValue>;
export type PaginationMeta = { page?: number; limit?: number; total?: number; pages?: number; [key: string]: unknown };
export type ApiResult<T = unknown> = { data?: T; pagination?: PaginationMeta; success?: boolean; [key: string]: unknown };
export type ApiRequestOptions = { method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; params?: QueryParams; body?: unknown | FormData; retry?: boolean };
export class ApiError extends Error {
  constructor(message: string, readonly status?: number, readonly payload?: unknown) { super(message); this.name = 'ApiError'; }
}

const API_URL = (process.env.EXPO_PUBLIC_API_URL || 'https://readytech-crm-api.onrender.com/api/v1').replace(/\/$/, '');
let accessToken: string | null = null;
let refreshToken: string | null = null;
let refreshFlight: Promise<string | null> | null = null;
let onUnauthorized: (() => void) | null = null;
let onTokens: ((access: string, refresh: string) => void) | null = null;

export function configureApi(access: string | null, refresh: string | null, unauthorized: () => void, saveTokens: (access: string, refresh: string) => void) {
  accessToken = access; refreshToken = refresh; onUnauthorized = unauthorized; onTokens = saveTokens;
}

async function rotate(): Promise<string | null> {
  if (!refreshToken) return null;
  if (!refreshFlight) {
    refreshFlight = fetch(`${API_URL}/auth/mobile/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken }) })
      .then(async (response) => {
        if (!response.ok) throw new ApiError('Session expired', response.status);
        const body: unknown = await response.json();
        const envelope = body as { data?: { accessToken?: string; refreshToken?: string }; accessToken?: string; refreshToken?: string };
        const data = envelope.data || envelope;
        if (!data.accessToken || !data.refreshToken) throw new ApiError('Session expired', response.status);
        accessToken = data.accessToken; refreshToken = data.refreshToken; onTokens?.(accessToken, refreshToken);
        return accessToken;
      })
      .catch(() => { accessToken = null; refreshToken = null; onUnauthorized?.(); return null; })
      .finally(() => { refreshFlight = null; });
  }
  return refreshFlight;
}

export async function api<T = unknown>(path: string, options: ApiRequestOptions = {}): Promise<ApiResult<T>> {
  const query = new URLSearchParams();
  Object.entries(options.params || {}).forEach(([key, value]) => { if (value !== undefined && value !== null && value !== '') query.set(key, String(value)); });
  const suffix = query.toString();
  const url = `${API_URL}${path}${suffix ? `?${suffix}` : ''}`;
  const headers: Record<string, string> = { Accept: 'application/json' };
  const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData;
  if (!isForm) headers['Content-Type'] = 'application/json';
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const response = await fetch(url, { method: options.method || 'GET', headers, body: options.body === undefined ? undefined : isForm ? options.body as FormData : JSON.stringify(options.body) });
  if (response.status === 401 && options.retry !== false && !path.includes('/auth/')) {
    if (await rotate()) return api<T>(path, { ...options, retry: false });
  }
  const payload: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = (payload as { message?: unknown })?.message;
    throw new ApiError(typeof message === 'string' ? message : `Request failed (${response.status})`, response.status, payload);
  }
  return payload as ApiResult<T>;
}

export async function apiBlob(path: string, params: QueryParams = {}): Promise<Blob> {
  return apiFileBlob(path, params, 'application/pdf');
}

export async function apiFileBlob(path: string, params: QueryParams = {}, accept = '*/*'): Promise<Blob> {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => { if (value !== undefined && value !== null && value !== '') query.set(key, String(value)); });
  const suffix = query.toString();
  const url = `${API_URL}${path}${suffix ? `?${suffix}` : ''}`;
  const request = () => fetch(url, { headers: { Accept: accept, ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) } });
  let response = await request();
  if (response.status === 401 && !path.includes('/auth/')) {
    if (await rotate()) response = await request();
  }
  const contentType = response.headers.get('content-type') || '';
  if (!response.ok) {
    const payload = contentType.includes('application/json') ? await response.json().catch(() => ({})) : null;
    const message = (payload as { message?: unknown } | null)?.message;
    throw new ApiError(typeof message === 'string' ? message : `Document request failed (${response.status})`, response.status, payload || undefined);
  }
  if (accept !== '*/*' && !contentType.toLowerCase().includes(accept.split(',')[0].trim())) {
    throw new ApiError(`The server did not return the expected ${accept.split(',')[0].trim()} document.`);
  }
  const blob = await response.blob();
  if (!blob.size) throw new ApiError('The PDF document is empty.');
  return blob;
}
