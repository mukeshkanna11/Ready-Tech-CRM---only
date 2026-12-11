import { api, QueryParams } from './api';
import { ListQuery } from './types';

export const crmEndpoints = { leads: '/leads', leadSources: '/leads/sources', contacts: '/contacts', companies: '/companies', users: '/users' } as const;
export const crmService = {
  leads: (params?: ListQuery) => api<unknown>(crmEndpoints.leads, { params: params as QueryParams }),
  lead: (id: string) => api<unknown>(`${crmEndpoints.leads}/${encodeURIComponent(id)}`),
  createLead: (body: unknown) => api<unknown>(crmEndpoints.leads, { method: 'POST', body }),
  updateLead: (id: string, body: unknown) => api<unknown>(`${crmEndpoints.leads}/${encodeURIComponent(id)}`, { method: 'PUT', body }),
  deleteLead: (id: string) => api<unknown>(`${crmEndpoints.leads}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  assignLead: (id: string, userId: string) => api<unknown>(`${crmEndpoints.leads}/${encodeURIComponent(id)}/assign`, { method: 'PATCH', body: { userId } }),
  updateLeadStatus: (id: string, body: { status: string; lostReason?: string }) => api<unknown>(`${crmEndpoints.leads}/${encodeURIComponent(id)}/status`, { method: 'PATCH', body }),
  updateLeadFollowUp: (id: string, body: { nextFollowUpAt?: string | null; lastContactAt?: string | null }) => api<unknown>(`${crmEndpoints.leads}/${encodeURIComponent(id)}/follow-up`, { method: 'PATCH', body }),
  convertLead: (id: string) => api<unknown>(`${crmEndpoints.leads}/${encodeURIComponent(id)}/convert`, { method: 'PATCH' }),
  leadSources: () => api<unknown>(crmEndpoints.leadSources),
  contacts: (params?: ListQuery) => api<unknown>(crmEndpoints.contacts, { params: params as QueryParams }),
  contact: (id: string) => api<unknown>(`${crmEndpoints.contacts}/${encodeURIComponent(id)}`),
  createContact: (body: unknown) => api<unknown>(crmEndpoints.contacts, { method: 'POST', body }),
  updateContact: (id: string, body: unknown) => api<unknown>(`${crmEndpoints.contacts}/${encodeURIComponent(id)}`, { method: 'PUT', body }),
  deleteContact: (id: string) => api<unknown>(`${crmEndpoints.contacts}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  companies: (params?: ListQuery) => api<unknown>(crmEndpoints.companies, { params: params as QueryParams }),
  company: (id: string) => api<unknown>(`${crmEndpoints.companies}/${encodeURIComponent(id)}`),
  createCompany: (body: unknown) => api<unknown>(crmEndpoints.companies, { method: 'POST', body }),
  updateCompany: (id: string, body: unknown) => api<unknown>(`${crmEndpoints.companies}/${encodeURIComponent(id)}`, { method: 'PUT', body }),
  deleteCompany: (id: string) => api<unknown>(`${crmEndpoints.companies}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  restoreCompany: (id: string) => api<unknown>(`${crmEndpoints.companies}/${encodeURIComponent(id)}/restore`, { method: 'PATCH' }),
  users: (params?: ListQuery) => api<unknown>(crmEndpoints.users, { params: params as QueryParams }),
  activitiesFor: (recordType: 'lead' | 'contact' | 'company', id: string) => api<unknown>(`/activities/${recordType}/${encodeURIComponent(id)}`),
  tasksFor: (recordType: 'lead' | 'contact' | 'company', id: string) => api<unknown>(`/tasks/${recordType}/${encodeURIComponent(id)}`),
  notesFor: (recordType: 'lead' | 'contact' | 'company', id: string) => api<unknown>('/notes', { params: { [recordType]: id } }),
  createNote: (recordType: 'lead' | 'contact' | 'company', id: string, content: string) => api<unknown>('/notes', { method: 'POST', body: { [recordType]: id, content } }),
};
