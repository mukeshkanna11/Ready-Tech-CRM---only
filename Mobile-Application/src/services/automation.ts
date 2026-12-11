import { api, QueryParams } from './api';
import { ListQuery } from './types';

export const automationEndpoints = { automations: '/automations', workflow: '/ai/workflow', assistant: '/ai/assistant', notifications: '/notifications' } as const;
export const automationService = {
  automations: (params?: ListQuery) => api<unknown>(automationEndpoints.automations, { params: params as QueryParams }),
  workflowSuggestion: (body: unknown) => api<unknown>(automationEndpoints.workflow, { method: 'POST', body }),
  assistant: (body: unknown) => api<unknown>(automationEndpoints.assistant, { method: 'POST', body }),
  notifications: (params?: QueryParams) => api<unknown>(automationEndpoints.notifications, { params }),
};
