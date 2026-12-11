import { api, QueryParams } from './api';
import { ListQuery } from './types';

export const administrationEndpoints = { users: '/users', roles: '/roles', teams: '/teams', territories: '/territories', pipelineStages: '/pipeline-stages' } as const;
export const administrationService = {
  users: (params?: ListQuery) => api<unknown>(administrationEndpoints.users, { params: params as QueryParams }),
  roles: (params?: ListQuery) => api<unknown>(administrationEndpoints.roles, { params: params as QueryParams }),
  teams: (params?: ListQuery) => api<unknown>(administrationEndpoints.teams, { params: params as QueryParams }),
  territories: (params?: ListQuery) => api<unknown>(administrationEndpoints.territories, { params: params as QueryParams }),
  pipelineStages: (params?: ListQuery) => api<unknown>(administrationEndpoints.pipelineStages, { params: params as QueryParams }),
};
