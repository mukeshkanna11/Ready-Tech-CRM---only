import { api, QueryParams } from './api';
import { ListQuery } from './types';

export const activityEndpoints = { activities: '/activities', calendar: '/activities/calendar', tasks: '/tasks', taskStats: '/tasks/stats', myTasks: '/tasks/my', upcomingTasks: '/tasks/upcoming', overdueTasks: '/tasks/overdue' } as const;
export const activitiesService = {
  activities: (params?: ListQuery) => api<unknown>(activityEndpoints.activities, { params: params as QueryParams }),
  activity: (id: string) => api<unknown>(`${activityEndpoints.activities}/${encodeURIComponent(id)}`),
  createActivity: (body: unknown) => api<unknown>(activityEndpoints.activities, { method: 'POST', body }),
  updateActivity: (id: string, body: unknown) => api<unknown>(`${activityEndpoints.activities}/${encodeURIComponent(id)}`, { method: 'PUT', body }),
  deleteActivity: (id: string) => api<unknown>(`${activityEndpoints.activities}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  activityAction: (id: string, action: 'start' | 'complete' | 'cancel' | 'assign' | 'restore', body?: unknown) => api<unknown>(`${activityEndpoints.activities}/${encodeURIComponent(id)}/${action}`, { method: 'PATCH', body }),
  calendar: (params: QueryParams) => api<unknown>(activityEndpoints.calendar, { params }),
  tasks: (params?: ListQuery) => api<unknown>(activityEndpoints.tasks, { params: params as QueryParams }),
  task: (id: string) => api<unknown>(`${activityEndpoints.tasks}/${encodeURIComponent(id)}`),
  createTask: (body: unknown) => api<unknown>(activityEndpoints.tasks, { method: 'POST', body }),
  updateTask: (id: string, body: unknown) => api<unknown>(`${activityEndpoints.tasks}/${encodeURIComponent(id)}`, { method: 'PUT', body }),
  deleteTask: (id: string) => api<unknown>(`${activityEndpoints.tasks}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  taskAction: (id: string, action: 'start' | 'complete' | 'cancel' | 'assign' | 'restore', body?: unknown) => api<unknown>(`${activityEndpoints.tasks}/${encodeURIComponent(id)}/${action}`, { method: 'PATCH', body }),
  taskStats: (params?: QueryParams) => api<unknown>(activityEndpoints.taskStats, { params }),
  myTasks: (params?: QueryParams) => api<unknown>(activityEndpoints.myTasks, { params }),
  upcomingTasks: (params?: QueryParams) => api<unknown>(activityEndpoints.upcomingTasks, { params }),
  overdueTasks: (params?: QueryParams) => api<unknown>(activityEndpoints.overdueTasks, { params }),
};
