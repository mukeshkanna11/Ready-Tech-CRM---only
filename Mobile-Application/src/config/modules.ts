export type ModuleCategory = 'CRM' | 'Sales' | 'Activities' | 'Finance' | 'Analytics' | 'Administration' | 'Tools';
export type ModuleDefinition = { key: string; title: string; category: ModuleCategory; endpoint: string; permission: string; description: string; fields: string[]; readOnly?: boolean; workspaceScopeVerified?: boolean };

export const categories: { key: ModuleCategory | 'Dashboard'; title: string; description: string }[] = [
  { key: 'Dashboard', title: 'Dashboard', description: 'Workspace overview and shortcuts.' },
  { key: 'CRM', title: 'CRM', description: 'Leads, people and customer accounts.' },
  { key: 'Sales', title: 'Sales', description: 'Opportunities, pipeline and sales documents.' },
  { key: 'Activities', title: 'Activities', description: 'Tasks, appointments and follow-ups.' },
  { key: 'Finance', title: 'Finance', description: 'Invoices, payments and products.' },
  { key: 'Analytics', title: 'Analytics', description: 'Reports and sales insights.' },
  { key: 'Administration', title: 'Administration', description: 'Users, teams and workspace setup.' },
  { key: 'Tools', title: 'Tools', description: 'Automations, notifications and data tools.' },
];

// Live access is enabled only for modules with source-level evidence of
// authenticated workspace context and tenant model coverage. See
// PHASE2-IMPLEMENTATION-MATRIX.md for the Phase 2 source audit and limits.
export const modules: ModuleDefinition[] = [
  { key: 'leads', title: 'Leads', category: 'CRM', endpoint: '/leads', permission: 'LEADS', description: 'Capture and qualify prospective customers.', fields: ['name', 'email', 'phone', 'companyName', 'source', 'status', 'value', 'nextFollowUpAt'], workspaceScopeVerified: true },
  { key: 'contacts', title: 'Contacts', category: 'CRM', endpoint: '/contacts', permission: 'CONTACTS', description: 'People connected to your accounts.', fields: ['firstName', 'lastName', 'email', 'phone', 'designation', 'company', 'status'], workspaceScopeVerified: true },
  { key: 'companies', title: 'Companies', category: 'CRM', endpoint: '/companies', permission: 'COMPANIES', description: 'Manage customer and prospect accounts.', fields: ['name', 'email', 'phone', 'website', 'industry', 'city', 'state'], workspaceScopeVerified: true },
  { key: 'opportunities', title: 'Opportunities', category: 'Sales', endpoint: '/opportunities', permission: 'OPPORTUNITIES', description: 'Track deals through your sales process.', fields: ['name', 'company', 'contact', 'stage', 'value', 'probability', 'expectedCloseDate'], workspaceScopeVerified: true },
  { key: 'pipeline', title: 'Sales Pipeline', category: 'Sales', endpoint: '/opportunities', permission: 'OPPORTUNITIES', description: 'Review active opportunities by stage.', fields: [], readOnly: true, workspaceScopeVerified: true },
  { key: 'quotations', title: 'Quotations', category: 'Sales', endpoint: '/quotations', permission: 'QUOTATIONS', description: 'Prepare and track customer quotations.', fields: ['quotationNumber', 'company', 'contact', 'opportunity', 'validUntil', 'status'], workspaceScopeVerified: true },
  { key: 'sales-orders', title: 'Sales Orders', category: 'Sales', endpoint: '/sales-orders', permission: 'QUOTATIONS', description: 'Track orders created from approved deals.', fields: ['salesOrderNumber', 'company', 'contact', 'opportunity', 'status'], workspaceScopeVerified: true },
  { key: 'activities', title: 'Activities', category: 'Activities', endpoint: '/activities', permission: 'ACTIVITIES', description: 'Keep a record of calls, meetings, and updates.', fields: ['type', 'subject', 'description', 'dueAt', 'status'], workspaceScopeVerified: true },
  { key: 'tasks', title: 'Tasks', category: 'Activities', endpoint: '/tasks', permission: 'TASKS', description: 'Organize assigned work and follow-ups.', fields: ['title', 'description', 'priority', 'status', 'dueDate', 'assignedTo'], workspaceScopeVerified: true },
  { key: 'calendar', title: 'Calendar', category: 'Activities', endpoint: '/activities/calendar', permission: 'ACTIVITIES', description: 'See scheduled activities and appointments.', fields: [], workspaceScopeVerified: true },
  { key: 'products', title: 'Products', category: 'Finance', endpoint: '/products', permission: 'PRODUCTS', description: 'Maintain the product and service catalogue.', fields: ['name', 'sku', 'description', 'category', 'sellingPrice', 'currency', 'isActive'], workspaceScopeVerified: true },
  { key: 'invoices', title: 'Invoices', category: 'Finance', endpoint: '/invoices', permission: 'INVOICES', description: 'Review invoices and payment status.', fields: ['company', 'contact', 'dueDate', 'status'], workspaceScopeVerified: true },
  { key: 'payments', title: 'Payments', category: 'Finance', endpoint: '/payments', permission: 'INVOICES', description: 'Record and reconcile invoice payments.', fields: ['invoice', 'amount', 'paymentMethod', 'paymentDate', 'transactionReference'], workspaceScopeVerified: true },
  { key: 'reports', title: 'Reports', category: 'Analytics', endpoint: '/reports/sales', permission: 'REPORTS', description: 'Review sales and activity performance.', fields: [], readOnly: true, workspaceScopeVerified: true },
  { key: 'forecast', title: 'Forecast', category: 'Analytics', endpoint: '/opportunities/forecast', permission: 'OPPORTUNITIES', description: 'Review expected revenue and close dates.', fields: [], readOnly: true, workspaceScopeVerified: true },
  { key: 'sales-performance', title: 'Sales Performance', category: 'Analytics', endpoint: '/reports/performance', permission: 'REPORTS', description: 'Compare sales team performance.', fields: [], readOnly: true, workspaceScopeVerified: true },
  { key: 'conversion', title: 'Conversion', category: 'Analytics', endpoint: '/reports/leads', permission: 'REPORTS', description: 'Understand lead conversion.', fields: [], readOnly: true, workspaceScopeVerified: true },
  { key: 'custom-reports', title: 'Custom Reports', category: 'Analytics', endpoint: '/reports/custom', permission: 'REPORTS', description: 'Browse saved report definitions.', fields: [], readOnly: true, workspaceScopeVerified: true },
  { key: 'users', title: 'Users', category: 'Administration', endpoint: '/users', permission: 'USERS', description: 'Manage people with workspace access.', fields: ['name', 'email', 'phone', 'role', 'isActive'], workspaceScopeVerified: true },
  { key: 'teams', title: 'Teams', category: 'Administration', endpoint: '/teams', permission: 'USERS', description: 'Organize workspace members into teams.', fields: ['name', 'description', 'manager', 'members'], workspaceScopeVerified: true },
  { key: 'territories', title: 'Territories', category: 'Administration', endpoint: '/territories', permission: 'USERS', description: 'Group teams and members by sales region.', fields: ['name', 'description', 'region', 'teams', 'members'], workspaceScopeVerified: true },
  // Roles are global (no workspace field). Backend requires ROLES permission to
  // read and SUPER_ADMIN to create/update/delete; Phase3Screen mirrors that gate.
  { key: 'roles', title: 'Roles', category: 'Administration', endpoint: '/roles', permission: 'ROLES', description: 'Review roles; super administrators can manage them.', fields: ['name', 'description', 'permissions'] },
  { key: 'pipeline-stages', title: 'Pipeline Stages', category: 'Administration', endpoint: '/pipeline-stages', permission: 'OPPORTUNITIES', description: 'Configure the sales process stages.', fields: ['name', 'order', 'isActive'], workspaceScopeVerified: true },
  { key: 'automations', title: 'Automations', category: 'Tools', endpoint: '/automations', permission: 'AUTOMATIONS', description: 'Review CRM workflow automation.', fields: ['name', 'description', 'isActive'], readOnly: true },
  { key: 'notifications', title: 'Notifications', category: 'Tools', endpoint: '/notifications', permission: '', description: 'Review updates and assigned work.', fields: [], readOnly: true },
  { key: 'import-export', title: 'Import & Export', category: 'Tools', endpoint: '/data', permission: '', description: 'Use supported CSV import and export tools.', fields: [], readOnly: true },
];

export function canAccess(permission: string, permissions: string[] = [], role = '') {
  if (!permission || ['ADMIN', 'SUPER_ADMIN'].includes(role.toUpperCase())) return true;
  return permissions.some((grant) => grant === '*' || grant === permission || grant === `${permission}:*` || grant.startsWith(`${permission}:`));
}
export function moduleByKey(key: string) { return modules.find((module) => module.key === key); }
