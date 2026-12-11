export type EntityId = string;
export type Identified = { _id?: EntityId; id?: EntityId };
export type ListQuery = { page?: number; limit?: number; search?: string; sortBy?: string; sortOrder?: 'asc' | 'desc'; [filter: string]: string | number | boolean | undefined };
export type ApiRecord<T extends object = Record<string, unknown>> = T & Identified;
