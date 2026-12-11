import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Platform, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { useLocalSearchParams } from 'expo-router';
import { api } from '@/services/api';
import { reportsService } from '@/services/reports';
import { salesService } from '@/services/sales';
import { useSession } from '@/services/session';
import { canAccess, moduleByKey } from '@/config/modules';
import { AppNavigation } from '@/components/navigation';
import { Button, Card, EmptyState, ErrorState, Field, LoadingState, LookupPicker, Page, PageHeader, Pagination, SearchBar, StatCard, usePalette } from '@/components/ui';

type Row = Record<string, any>;
type Filter = { from: string; to: string; owner: string; team: string; territory: string; source: string; status: string; stage: string; groupBy: string };
const EMPTY_FILTER: Filter = { from: '', to: '', owner: '', team: '', territory: '', source: '', status: '', stage: '', groupBy: 'month' };
const NO_PERMISSIONS: string[] = [];
const ROLE_RESOURCES = ['DASHBOARD', 'COMPANIES', 'CONTACTS', 'LEADS', 'OPPORTUNITIES', 'ACTIVITIES', 'TASKS', 'NOTES', 'PRODUCTS', 'QUOTATIONS', 'INVOICES', 'NOTIFICATIONS', 'REPORTS', 'USERS', 'ROLES', 'AUTOMATIONS'];
const ROLE_PERMISSIONS = [...ROLE_RESOURCES.flatMap((resource) => ['READ', 'CREATE', 'UPDATE', 'DELETE'].map((action) => `${resource}:${action}`)), 'LEADS:ASSIGN', 'LEADS:CONVERT', 'TASKS:ASSIGN', 'INVOICES:PAYMENT', 'REPORTS:EXPORT', 'AUDIT_LOGS:READ'];
const REPORT_SOURCE_RESOURCES: Record<string, string> = { leads: 'LEADS', opportunities: 'OPPORTUNITIES', contacts: 'CONTACTS', companies: 'COMPANIES', activities: 'ACTIVITIES', tasks: 'TASKS', quotations: 'QUOTATIONS', salesOrders: 'QUOTATIONS', invoices: 'INVOICES', payments: 'INVOICES' };
const allowsAction = (permissions: string[], role: string, resource: string, action: string) => ['ADMIN', 'SUPER_ADMIN'].includes(role.toUpperCase()) || permissions.some((grant) => { const value = String(grant).toUpperCase(); return value === '*' || value === `${resource}:${action}` || value === `${resource}:*` || value === `${resource}:${action}:*`; });
const asRows = (value: any): Row[] => Array.isArray(value) ? value : Array.isArray(value?.items) ? value.items : [];
const unwrap = (value: any) => value?.data ?? value;
const label = (value: any) => value == null || value === '' ? '—' : typeof value === 'object' ? value.name || value.title || value.email || value._id || JSON.stringify(value) : String(value);
const title = (key: string) => key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ').replace(/^./, (s) => s.toUpperCase());
const money = (n: unknown) => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(n) || 0);
const statsOf = (data: any) => data && typeof data === 'object' ? Object.entries(data).filter(([, value]) => typeof value === 'number' || typeof value === 'string').slice(0, 8) : [];
const summaryArrays = (data: any) => data && typeof data === 'object' ? Object.entries(data).filter(([, value]) => Array.isArray(value)) as [string, Row[]][] : [];

export default function Phase3Screen() {
  const c = usePalette(); const params = useLocalSearchParams<{ key: string }>(); const key = params.key || ''; const module = moduleByKey(key); const { session } = useSession();
  const [data, setData] = useState<any>(null); const [loading, setLoading] = useState(true); const [refreshing, setRefreshing] = useState(false); const [error, setError] = useState(''); const [search, setSearch] = useState(''); const [filter, setFilter] = useState<Filter>(EMPTY_FILTER); const [form, setForm] = useState<Row | null>(null); const [detail, setDetail] = useState<Row | null>(null); const [busy, setBusy] = useState(false); const reordering = useRef(false); const [aux, setAux] = useState<Record<string, any>>({}); const [reportResult, setReportResult] = useState<any>(null); const [page, setPage] = useState(1); const [pages, setPages] = useState(1); const [userStatus, setUserStatus] = useState(''); const [userRole, setUserRole] = useState('');
  const [aiResult, setAiResult] = useState<any>(null); const [aiBusy, setAiBusy] = useState(false);
  const roleName = session?.user?.role?.name || ''; const permissions = session?.user?.role?.permissions || NO_PERMISSIONS; const allowed = !!module && canAccess(module.permission, permissions, roleName);
  const fetchData = useCallback(async () => {
    if (!module || !session?.user?.workspace || !allowed) { setLoading(false); setRefreshing(false); return; }
    setLoading(true); setError('');
    try {
      if (key === 'reports') {
        const p = { ...(filter.from ? { from: filter.from } : {}), ...(filter.to ? { to: filter.to } : {}), ...(filter.owner ? { owner: filter.owner } : {}), ...(filter.team ? { team: filter.team } : {}), ...(filter.territory ? { territory: filter.territory } : {}) };
        const [leads, sales, pipeline, activities, revenue, salesOrders] = await Promise.all([reportsService.leads({ ...p, ...(filter.source ? { source: filter.source } : {}), ...(filter.status ? { status: filter.status } : {}) }), reportsService.sales({ ...p, groupBy: filter.groupBy || 'month' }), reportsService.pipeline({ ...p, ...(filter.stage ? { stage: filter.stage } : {}) }), reportsService.activities(p), reportsService.revenue(p), reportsService.salesOrders(p)]);
        setData({ leads: unwrap(leads), sales: unwrap(sales), pipeline: unwrap(pipeline), activities: unwrap(activities), revenue: unwrap(revenue), salesOrders: unwrap(salesOrders) });
      } else if (key === 'forecast' || key === 'sales-performance' || key === 'conversion') {
        const p: Record<string, any> = { ...(filter.from ? { from: filter.from } : {}), ...(filter.to ? { to: filter.to } : {}), ...(filter.owner ? { owner: filter.owner } : {}), ...(filter.team ? { team: filter.team } : {}), ...(filter.territory ? { territory: filter.territory } : {}) };
        if (key === 'conversion' && filter.source) p.source = filter.source;
        const result = key === 'forecast' ? await salesService.forecast(p) : key === 'sales-performance' ? await reportsService.performance(p) : await reportsService.leads(p);
        setData(unwrap(result));
      } else if (key === 'custom-reports') {
        const [saved, sources] = await Promise.all([reportsService.custom(), reportsService.customSources()]); setData({ saved: asRows(unwrap(saved)), sources: asRows(unwrap(sources)) });
      } else {
        const params = { page, limit: 50, ...(search ? { search } : {}), ...(key === 'users' && userStatus ? { isActive: userStatus } : {}), ...(key === 'users' && userRole ? { role: userRole } : {}) };
        const response = await api(module.endpoint, { params }); const result = unwrap(response); setData(asRows(result)); setPages(Number(response.pagination?.pages) || 1);
        if (key === 'users' || key === 'teams' || key === 'territories') {
          const [users, teams, roles] = await Promise.all([api('/users', { params: { limit: 100 } }), api('/teams', { params: { limit: 100 } }), api('/roles', { params: { limit: 100 } }).catch(() => ({ data: [] }))]);
          setAux({ users: asRows(unwrap(users)), teams: asRows(unwrap(teams)), roles: asRows(unwrap(roles)) });
        }
      }
    } catch (e: any) { setError(e.message || 'Unable to load data'); }
    finally { setLoading(false); setRefreshing(false); }
  }, [module, key, allowed, session?.user?.workspace, search, filter, page, userStatus, userRole, setLoading, setRefreshing, setError, setData, setAux, setPages]);
  useEffect(() => { const timer = setTimeout(() => void fetchData(), 0); return () => clearTimeout(timer); }, [fetchData]);
  useEffect(() => {
    if (!['forecast', 'sales-performance', 'conversion', 'reports'].includes(key) || !session?.user?.workspace) return;
    let active = true;
    void Promise.all([api('/users', { params: { limit: 100 } }).then(unwrap).catch(() => []), api('/teams').then(unwrap).catch(() => []), api('/territories').then(unwrap).catch(() => []), key === 'conversion' && canAccess('LEADS', permissions, roleName) ? api('/leads/sources').then(unwrap).catch(() => []) : Promise.resolve([])]).then(([users, teams, territories, sources]) => { if (active) setAux((old) => ({ ...old, users: asRows(users), teams: asRows(teams), territories: asRows(territories), sources: asRows(sources) })); });
    return () => { active = false; };
  }, [key, session?.user?.workspace, permissions, roleName]);

  const save = async () => {
    if (!form || !module) return;
    setBusy(true);
    try {
      let body: Row = { ...form };
      delete body._id;
      delete body.workspace;
      if (key === 'roles') { const { permissionsText: _ignored, ...rest } = body; body = { ...rest, permissions: Array.isArray(form.permissions) ? form.permissions : [] }; }
      if (key === 'roles') delete body.isSystem;
      if (key === 'users') { body = { ...body, isActive: body.isActive === true || body.isActive === 'true' }; if (!body.password) delete body.password; }
      if (key === 'teams' || key === 'territories') { body.members = Array.isArray(body.members) ? body.members : []; if (key === 'teams') body.manager = body.manager || null; else body.teams = Array.isArray(body.teams) ? body.teams : []; }
      if (key === 'pipeline-stages' && !form._id) body = { name: body.name, isActive: body.isActive !== false, ...(body.order !== '' && body.order != null ? { order: Number(body.order) } : {}) };
      if (key === 'custom-reports') body.filters = (body.filters || []).filter((item: Row) => item.field);
      const endpoint = key === 'territories' ? '/territories' : module.endpoint;
      if (key === 'custom-reports') { if (form._id) await reportsService.updateCustom(String(form._id), body); else await reportsService.createCustom(body); }
      else await api(form._id ? `${endpoint}/${form._id}` : endpoint, { method: form._id ? 'PUT' : 'POST', body });
      setForm(null); await fetchData();
    } catch (e: any) { Alert.alert('Could not save', e.message || 'Request failed'); } finally { setBusy(false); }
  };
  const remove = (row: Row, endpoint = module?.endpoint || '') => Alert.alert('Confirm deletion', `Delete ${label(row.name || row.title || 'this record')}?`, [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: async () => { try { if (key === 'custom-reports') await reportsService.deleteCustom(String(row._id)); else await api(`${endpoint}/${row._id}`, { method: 'DELETE' }); await fetchData(); } catch (e: any) { Alert.alert('Could not delete', e.message); } } }]);
  const openDetails = async (row: Row) => { if (!module) return; setBusy(true); try { const endpoint = key === 'territories' ? '/territories' : module.endpoint; setDetail(unwrap(await api(`${endpoint}/${row._id}`)) as Row); } catch (e: any) { Alert.alert('Could not load details', e.message || 'Request failed'); } finally { setBusy(false); } };
  const toggleStatus = (row: Row) => Alert.alert(`${row.isActive ? 'Deactivate' : 'Activate'} ${key === 'pipeline-stages' ? 'stage' : 'user'}?`, `Confirm this status change for ${label(row.name || row.email || row.key)}.`, [{ text: 'Cancel', style: 'cancel' }, { text: row.isActive ? 'Deactivate' : 'Activate', style: row.isActive ? 'destructive' : 'default', onPress: async () => { try { const path = key === 'pipeline-stages' ? `/pipeline-stages/${row._id}` : `/users/${row._id}`; await api(path, { method: 'PUT', body: { isActive: !row.isActive } }); await fetchData(); } catch (e: any) { Alert.alert('Could not change status', e.message); } } }]);
  const startForm = (row?: Row) => {
    if (key === 'users') setForm(row ? { _id: row._id, name: row.name || '', phone: row.phone || '', role: row.role?._id || '', isActive: row.isActive !== false } : { name: '', email: '', password: '', phone: '', role: '' });
    else if (key === 'roles') setForm(row ? { _id: row._id, name: row.name, description: row.description || '', permissions: row.permissions || [], isSystem: row.isSystem } : { name: '', description: '', permissions: [] });
    else if (key === 'teams') setForm(row ? { _id: row._id, name: row.name, description: row.description || '', manager: row.manager?._id || '', members: (row.members || []).map((m: Row) => m._id) } : { name: '', description: '', manager: '', members: [] });
    else if (key === 'territories') setForm(row ? { _id: row._id, name: row.name, description: row.description || '', region: row.region || '', teams: (row.teams || []).map((t: Row) => t._id), members: (row.members || []).map((m: Row) => m._id) } : { name: '', description: '', region: '', teams: [], members: [] });
    else if (key === 'pipeline-stages') setForm(row ? { _id: row._id, name: row.name, isActive: row.isActive } : { name: '', isActive: true, order: '' });
    else if (key === 'custom-reports') setForm(row ? { _id: row._id, name: row.name, source: row.source, columns: row.columns || [], filters: row.filters || [], sort: row.sort || { field: 'createdAt', dir: 'desc' } } : {});
    else setForm(row ? { ...row } : {});
  };
  const beginSave = async () => save();
  const exportReport = async (id: string) => { try { const result = unwrap(await reportsService.runCustom(id)); setReportResult(result); } catch (e: any) { Alert.alert('Could not run report', e.message); } };
  const downloadCsv = async (name: string, text: string) => {
    const filename = `${name.replace(/[^a-z0-9_-]+/gi, '-').toLowerCase() || 'report'}.csv`;
    try {
      if (Platform.OS === 'web') {
        const browser = globalThis as any; const url = browser.URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
        const anchor = browser.document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click(); browser.URL.revokeObjectURL(url); return;
      }
      if (!FileSystem.cacheDirectory) throw new Error('Local file storage is unavailable.');
      const bytes = new TextEncoder().encode(text); let binary = ''; bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
      const uri = `${FileSystem.cacheDirectory}${filename}`;
      await FileSystem.writeAsStringAsync(uri, btoa(binary), { encoding: FileSystem.EncodingType.Base64 });
      if (!(await Sharing.isAvailableAsync())) throw new Error('This device cannot share downloaded files.');
      await Sharing.shareAsync(uri, { mimeType: 'text/csv', dialogTitle: 'Export CSV', UTI: 'public.comma-separated-values-text' });
    } catch (e: any) { Alert.alert('Could not export CSV', e.message || 'File export failed.'); }
  };
  const exportSavedReport = async (row: Row) => {
    try {
      const blob = await reportsService.exportCustomCsv(String(row._id));
      await downloadCsv(row.name || 'custom-report', await blob.text());
    } catch (e: any) { Alert.alert('Could not export report', e.message || 'CSV export failed.'); }
  };
  const exportForecast = () => {
    const rows: Row[] = key === 'forecast' ? asRows(data?.byMonth) : key === 'sales-performance' ? asRows(data?.rows) : asRows(data?.funnel);
    if (!rows.length) return;
    const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
    const quote = (value: any) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    void downloadCsv(key, [columns.map(quote).join(','), ...rows.map((row) => columns.map((column) => quote(row[column])).join(','))].join('\r\n'));
  };
  const exportReports = () => {
    const sections: Row[] = [];
    const append = (section: string, rows: Row[], itemKey = '_id') => rows.forEach((row) => sections.push({ section, item: row[itemKey] || title(row.status || 'Unknown'), count: row.count ?? row.total ?? '', value: row.value ?? row.wonValue ?? '' }));
    append('Leads by status', asRows(data?.leads?.rows));
    asRows(data?.leads?.bySource).forEach((row: Row) => sections.push({ section: 'Lead sources', item: title(row.source || 'Unknown'), count: row.total ?? 0, value: row.wonValue ?? 0 }));
    append('Pipeline by stage', asRows(data?.pipeline));
    append('Activities', asRows(data?.activities));
    append('Sales orders', asRows(data?.salesOrders?.rows));
    sections.push({ section: 'Revenue', item: 'Billed / Collected', count: '', value: `${data?.revenue?.billed || 0} / ${data?.revenue?.paid || 0}` });
    const columns = ['section', 'item', 'count', 'value']; const quote = (value: any) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    void downloadCsv('crm-report', [columns.map(quote).join(','), ...sections.map((row) => columns.map((column) => quote(row[column])).join(','))].join('\r\n'));
  };
  const explainForecast = async () => {
    setAiBusy(true); setAiResult(null);
    try { setAiResult(unwrap(await api('/ai/forecast', { method: 'POST', body: { ...(filter.from ? { from: filter.from } : {}), ...(filter.to ? { to: filter.to } : {}), ...(filter.owner ? { owner: filter.owner } : {}), ...(filter.team ? { team: filter.team } : {}), ...(filter.territory ? { territory: filter.territory } : {}) } }))); }
    catch (e: any) { Alert.alert('Forecast insights unavailable', e.message || 'The forecast could not be analyzed.'); }
    finally { setAiBusy(false); }
  };
  const reportAction = async (body?: any) => { try { const result = unwrap(await reportsService.customPreview(body)); return result; } catch (e: any) { Alert.alert('Custom report error', e.message); return null; } };
  const customCreate = () => setForm({ name: '', source: '', columns: [], filters: [], sort: { field: 'createdAt', dir: 'desc' } });

  if (!module) return <Page><EmptyState title="Module not found" /></Page>;
  if (!allowed) return <Page><PageHeader title={module.title} /><Card><Text style={{ color: c.red }}>Your role does not grant access to this module.</Text></Card><AppNavigation /></Page>;
  if (!session?.user?.workspace) return <Page><PageHeader title={module.title} /><Card><Text style={{ color: c.red }}>A workspace-bearing authenticated session is required.</Text></Card><AppNavigation /></Page>;
  const isAnalytics = ['reports', 'forecast', 'sales-performance', 'conversion'].includes(key);
  const readOnly = ['reports', 'forecast', 'sales-performance', 'conversion'].includes(key);
  const adminRole = roleName.toUpperCase() === 'SUPER_ADMIN';
  const canCreate = key === 'users' || key === 'teams' || key === 'territories' || key === 'pipeline-stages' ? allowsAction(permissions, roleName, key === 'pipeline-stages' ? 'OPPORTUNITIES' : 'USERS', 'CREATE') : key === 'roles' ? adminRole : false;
  const canUpdate = key === 'users' || key === 'teams' || key === 'territories' || key === 'pipeline-stages' ? allowsAction(permissions, roleName, key === 'pipeline-stages' ? 'OPPORTUNITIES' : 'USERS', 'UPDATE') : key === 'roles' ? adminRole : false;
  const canDelete = key === 'users' || key === 'teams' || key === 'territories' || key === 'pipeline-stages' ? allowsAction(permissions, roleName, key === 'pipeline-stages' ? 'OPPORTUNITIES' : 'USERS', 'DELETE') : key === 'roles' ? adminRole : false;
  const applyFilter = (name: keyof Filter, value: string) => setFilter((old) => ({ ...old, [name]: value }));
  const toggleRolePermission = (permission: string) => setForm((current) => {
    if (!current) return current;
    const currentPermissions: string[] = current.permissions || [];
    return { ...current, permissions: currentPermissions.includes(permission) ? currentPermissions.filter((value) => value !== permission) : [...currentPermissions, permission] };
  });

  return <Page style={{ padding: 0 }}><ScrollView keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void fetchData(); }} />} contentContainerStyle={{ width: '100%', maxWidth: 980, alignSelf: 'center', padding: 18, paddingTop: 22, paddingBottom: 28, gap: 14 }}>
    <PageHeader title={module.title} subtitle={module.description} />
    {form ? <Card style={{ gap: 13 }}>
      <Text style={{ color: c.ink, fontSize: 18, fontWeight: '800' }}>{form._id ? 'Edit' : 'Create'} {module.title.replace(/s$/, '')}</Text>
      {key === 'users' ? <>
        <Field label="Name" value={form.name || ''} onChangeText={(v) => setForm({ ...form, name: v })} />
        {!form._id ? <Field label="Email" value={form.email || ''} onChangeText={(v) => setForm({ ...form, email: v })} keyboardType="email-address" /> : null}
        {!form._id ? <Field label="Temporary password" value={form.password || ''} onChangeText={(v) => setForm({ ...form, password: v })} secureTextEntry /> : null}
        <Field label="Phone" value={form.phone || ''} onChangeText={(v) => setForm({ ...form, phone: v })} />
        <LookupPicker label="Role" value={form.role} options={(aux.roles || []).filter((r: Row) => (roleName.toUpperCase() === 'SUPER_ADMIN' || !['ADMIN', 'SUPER_ADMIN'].includes(String(r.name).toUpperCase())) && (roleName.toUpperCase() === 'SUPER_ADMIN' || !(r.permissions || []).some((permission: string) => permission.includes('*')))).map((r: Row) => ({ label: r.name, value: r._id }))} onChange={(v) => setForm({ ...form, role: v })} />
        {form._id ? <LookupPicker label="Active status" value={String(form.isActive)} options={[{ label: 'Active', value: 'true' }, { label: 'Inactive', value: 'false' }]} onChange={(v) => setForm({ ...form, isActive: v === 'true' })} /> : null}
      </> : null}
      {key === 'roles' ? <>
        <Field label="Role name" value={form.name || ''} onChangeText={(v) => setForm({ ...form, name: v })} />
        <Field label="Description" value={form.description || ''} onChangeText={(v) => setForm({ ...form, description: v })} multiline />
        <Text style={{ color: c.ink, fontWeight: '700' }}>Permission matrix</Text>
        {ROLE_PERMISSIONS.map((permission) => (
          <Pressable key={permission} accessibilityRole="checkbox" accessibilityState={{ checked: form.permissions.includes(permission) }} onPress={() => toggleRolePermission(permission)} style={{ paddingVertical: 5 }}>
            <Text style={{ color: form.permissions.includes(permission) ? c.blue : c.ink }}>{form.permissions.includes(permission) ? '☑' : '☐'} {permission}</Text>
          </Pressable>
        ))}
        <Text style={{ color: c.amber }}>Only SUPER_ADMIN can create or modify roles in the backend. System roles are protected there.</Text>
      </> : null}
      {key === 'teams' || key === 'territories' ? <>
        <Field label="Name" value={form.name || ''} onChangeText={(v) => setForm({ ...form, name: v })} />
        <Field label="Description" value={form.description || ''} onChangeText={(v) => setForm({ ...form, description: v })} multiline />
        {key === 'teams' ? <LookupPicker label="Manager" value={form.manager} options={[{ label: 'None', value: '' }, ...(aux.users || []).map((u: Row) => ({ label: u.name || u.email, value: u._id }))]} onChange={(v) => setForm({ ...form, manager: v })} /> : <><Field label="Region" value={form.region || ''} onChangeText={(v) => setForm({ ...form, region: v })} /><LookupPicker label="Assigned teams" value="" options={(aux.teams || []).map((t: Row) => ({ label: t.name, value: t._id }))} onChange={(v) => setForm({ ...form, teams: form.teams.includes(v) ? form.teams.filter((id: string) => id !== v) : [...form.teams, v] })} /></>}
        <LookupPicker label="Members" value="" options={(aux.users || []).map((u: Row) => ({ label: u.name || u.email, value: u._id }))} onChange={(v) => setForm({ ...form, members: form.members.includes(v) ? form.members.filter((id: string) => id !== v) : [...form.members, v] })} />
        <Text style={{ color: c.muted }}>Selections toggle on and off. The backend validates that assigned users and teams belong to the authenticated workspace.</Text>
      </> : null}
      {key === 'pipeline-stages' ? <><Field label="Stage name" value={form.name || ''} onChangeText={(v) => setForm({ ...form, name: v })} /><Field label="Order" value={String(form.order ?? '')} onChangeText={(v) => setForm({ ...form, order: v })} keyboardType="number-pad" /><LookupPicker label="Active" value={String(form.isActive)} options={[{ label: 'Active', value: 'true' }, { label: 'Inactive', value: 'false' }]} onChange={(v) => setForm({ ...form, isActive: v === 'true' })} /></> : null}
      {key === 'custom-reports' ? <>
        <Field label="Report name" value={form.name || ''} onChangeText={(v) => setForm({ ...form, name: v })} />
        <LookupPicker label="Data source" value={form.source} options={(data?.sources || []).filter((s: Row) => allowsAction(permissions, roleName, REPORT_SOURCE_RESOURCES[s.key] || '', 'READ')).map((s: Row) => ({ label: s.label, value: s.key }))} onChange={(v) => { const s = (data?.sources || []).find((x: Row) => x.key === v); setForm({ ...form, source: v, columns: [], filters: [], sort: { field: s?.fields?.[0]?.key || 'createdAt', dir: 'desc' } }); }} />
        {(data?.sources || []).find((s: Row) => s.key === form.source)?.fields?.map((f: Row) => <Pressable key={f.key} onPress={() => { if (!form.columns.includes(f.key) && form.columns.length >= 25) { Alert.alert('Column limit reached', 'Custom reports support up to 25 columns.'); return; } setForm({ ...form, columns: form.columns.includes(f.key) ? form.columns.filter((x: string) => x !== f.key) : [...form.columns, f.key] }); }} style={{ paddingVertical: 7 }}><Text style={{ color: form.columns.includes(f.key) ? c.blue : c.ink }}>{form.columns.includes(f.key) ? '☑' : '☐'} {title(f.key)} · {f.type}</Text></Pressable>)}
        {(data?.sources || []).find((s: Row) => s.key === form.source)?.fields?.length ? <View style={{ gap: 10 }}><Text style={{ color: c.ink, fontWeight: '700' }}>Conditions (up to 10)</Text>{form.filters.map((item: Row, index: number) => { const source = (data?.sources || []).find((s: Row) => s.key === form.source); const field = source?.fields?.find((f: Row) => f.key === item.field); return <Card key={`filter-${index}`} style={{ gap: 9 }}><LookupPicker label="Field" value={item.field} options={(source?.fields || []).map((f: Row) => ({ label: title(f.key), value: f.key }))} onChange={(v) => { const filters = [...form.filters]; filters[index] = { ...item, field: v, op: 'eq', value: '' }; setForm({ ...form, filters }); }} /><LookupPicker label="Operator" value={item.op} options={(field?.ops || []).map((op: string) => ({ label: title(op), value: op }))} onChange={(v) => { const filters = [...form.filters]; filters[index] = { ...item, op: v }; setForm({ ...form, filters }); }} /><Field label="Value" value={item.value || ''} onChangeText={(v) => { const filters = [...form.filters]; filters[index] = { ...item, value: v }; setForm({ ...form, filters }); }} /><Button title="Remove condition" danger onPress={() => setForm({ ...form, filters: form.filters.filter((_: any, i: number) => i !== index) })} /></Card>; })}{form.filters.length < 10 ? <Button title="Add condition" secondary onPress={() => setForm({ ...form, filters: [...form.filters, { field: '', op: 'eq', value: '' }] })} /> : null}</View> : null}
        <LookupPicker label="Sort field" value={form.sort?.field || 'createdAt'} options={[{ label: 'Created date', value: 'createdAt' }, ...((data?.sources || []).find((s: Row) => s.key === form.source)?.fields || []).map((f: Row) => ({ label: title(f.key), value: f.key }))]} onChange={(v) => setForm({ ...form, sort: { ...form.sort, field: v } })} />
        <LookupPicker label="Sort direction" value={form.sort?.dir || 'desc'} options={[{ label: 'Newest first', value: 'desc' }, { label: 'Oldest first', value: 'asc' }]} onChange={(v) => setForm({ ...form, sort: { ...form.sort, dir: v } })} />
        <Text style={{ color: c.muted }}>Choose fields, then preview or save. Backend field and operator whitelists remain authoritative.</Text>
      </> : null}
      <View style={{ flexDirection: 'row', gap: 8 }}><View style={{ flex: 1 }}><Button title={busy ? 'Saving…' : 'Save'} disabled={busy} onPress={() => void beginSave()} /></View><View style={{ flex: 1 }}><Button title="Cancel" secondary onPress={() => setForm(null)} /></View></View>
      {key === 'custom-reports' ? <Button title="Preview report" secondary onPress={async () => { const preview = await reportAction({ ...form, filters: (form.filters || []).filter((item: Row) => item.field) }); if (preview) { setReportResult(preview); setForm(null); } }} /> : null}
    </Card> : null}

    {isAnalytics ? <Card style={{ gap: 12 }}><Text style={{ color: c.ink, fontWeight: '800' }}>Report filters</Text><Field label="From (YYYY-MM-DD)" value={filter.from} onChangeText={(v) => applyFilter('from', v)} placeholder="2026-01-01" /><Field label="To (YYYY-MM-DD)" value={filter.to} onChangeText={(v) => applyFilter('to', v)} placeholder="2026-12-31" />{key !== 'conversion' ? <><LookupPicker label="Owner" value={filter.owner} options={[{ label: 'All owners', value: '' }, ...(aux.users || []).map((u: Row) => ({ label: u.name || u.email, value: u._id }))]} onChange={(v) => applyFilter('owner', v)} /><LookupPicker label="Team" value={filter.team} options={[{ label: 'All teams', value: '' }, ...(aux.teams || []).map((t: Row) => ({ label: t.name, value: t._id }))]} onChange={(v) => applyFilter('team', v)} /><LookupPicker label="Territory" value={filter.territory} options={[{ label: 'All territories', value: '' }, ...(aux.territories || []).map((t: Row) => ({ label: t.name, value: t._id }))]} onChange={(v) => applyFilter('territory', v)} />{key === 'reports' ? <Field label="Lead source (optional)" value={filter.source} onChangeText={(v) => applyFilter('source', v)} placeholder="Existing lead source key" /> : null}</> : <LookupPicker label="Lead source" value={filter.source} options={[{ label: 'All sources', value: '' }, ...(aux.sources || []).map((s: Row) => ({ label: s.name || title(s.key || s), value: s.key || s }))]} onChange={(v) => applyFilter('source', v)} />}<Button title="Apply filters" onPress={() => void fetchData()} /></Card> : null}
    {key === 'reports' ? <Card style={{ gap: 10 }}><Field label="Lead status (optional)" value={filter.status} onChangeText={(v) => applyFilter('status', v)} placeholder="Existing lead status key" /><Field label="Pipeline stage (optional)" value={filter.stage} onChangeText={(v) => applyFilter('stage', v)} placeholder="Existing stage key" /><LookupPicker label="Sales grouping" value={filter.groupBy} options={['day', 'week', 'month'].map((v) => ({ label: title(v), value: v }))} onChange={(v) => applyFilter('groupBy', v)} /></Card> : null}
    {key === 'conversion' ? <Card style={{ gap: 10 }}><LookupPicker label="Owner" value={filter.owner} options={[{ label: 'All owners', value: '' }, ...(aux.users || []).map((u: Row) => ({ label: u.name || u.email, value: u._id }))]} onChange={(v) => applyFilter('owner', v)} /><LookupPicker label="Team" value={filter.team} options={[{ label: 'All teams', value: '' }, ...(aux.teams || []).map((t: Row) => ({ label: t.name, value: t._id }))]} onChange={(v) => applyFilter('team', v)} /><LookupPicker label="Territory" value={filter.territory} options={[{ label: 'All territories', value: '' }, ...(aux.territories || []).map((t: Row) => ({ label: t.name, value: t._id }))]} onChange={(v) => applyFilter('territory', v)} /></Card> : null}
    {!isAnalytics && key !== 'custom-reports' && !readOnly ? <SearchBar value={search} onChangeText={(value) => { setSearch(value); setPage(1); }} placeholder={`Search ${module.title.toLowerCase()}`} /> : null}
    {key === 'users' ? <Card style={{ gap: 10 }}><LookupPicker label="Account status" value={userStatus} options={[{ label: 'All users', value: '' }, { label: 'Active', value: 'true' }, { label: 'Inactive', value: 'false' }]} onChange={(value) => { setUserStatus(value); setPage(1); }} /><LookupPicker label="Role filter" value={userRole} options={[{ label: 'All roles', value: '' }, ...(aux.roles || []).map((r: Row) => ({ label: r.name, value: r._id }))]} onChange={(value) => { setUserRole(value); setPage(1); }} /></Card> : null}
    {canCreate && !form && key !== 'pipeline-stages' && key !== 'custom-reports' ? <Button title={`+ New ${module.title.replace(/s$/, '')}`} onPress={() => startForm()} /> : null}
    {key === 'custom-reports' && !form ? <Button title="+ New custom report" onPress={customCreate} /> : null}
    {key === 'pipeline-stages' && !form ? <Button title="+ New stage" onPress={() => startForm()} /> : null}
    {loading ? <LoadingState /> : error ? <ErrorState title="Unable to load module" detail={error} onRetry={() => void fetchData()} /> : null}
    {!loading && !error && isAnalytics && data ? <><Button title="Export CSV" secondary onPress={key === 'reports' ? exportReports : exportForecast} />{key === 'forecast' ? <Button title={aiBusy ? 'Analyzing forecast…' : 'Explain forecast with AI'} secondary disabled={aiBusy} onPress={() => void explainForecast()} /> : null}{aiResult ? <Card><Text style={{ color: c.ink, fontWeight: '800' }}>{aiResult.headline || 'Forecast insights'}</Text>{['observations', 'risks', 'recommendations'].map((name) => <View key={name} style={{ gap: 4 }}><Text style={{ color: c.blue, fontWeight: '700' }}>{title(name)}</Text>{(aiResult[name] || []).map((item: string, i: number) => <Text key={i} style={{ color: c.muted }}>• {item}</Text>)}</View>)}</Card> : null}<AnalyticsData data={data} moduleKey={key} /></> : null}
    {!loading && !error && key === 'custom-reports' && !form ? <>
      {(data?.saved || []).map((row: Row) => { const reportOwner = row.createdBy?._id || row.createdBy; const canEditReport = adminRole || String(reportOwner || '') === String(session?.user?._id || ''); return <Card key={row._id}><Text style={{ color: c.ink, fontWeight: '800' }}>{row.name}</Text><Text style={{ color: c.muted }}>{row.source} · {row.columns?.length || 0} columns</Text><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}><Button title="Run" onPress={() => void exportReport(row._id)} /><Button title="Export CSV" secondary onPress={() => void exportSavedReport(row)} />{canEditReport ? <><Button title="Edit" secondary onPress={() => startForm(row)} /><Button title="Delete" danger onPress={() => remove(row, '/reports/custom')} /></> : null}</View></Card>; })}
      {reportResult ? <Card><Text style={{ color: c.ink, fontWeight: '800' }}>{reportResult.report?.name || 'Report preview'}</Text><Text style={{ color: c.muted }}>{reportResult.rows?.length || 0} of {reportResult.total || 0} rows</Text>{(reportResult.rows || []).map((r: Row, i: number) => <Text key={i} style={{ color: c.muted }}>{Object.values(r).map(label).join(' · ')}</Text>)}</Card> : null}
    </> : null}
    {!loading && !error && !isAnalytics && key !== 'custom-reports' && !form ? <>{detail ? <Card><Text style={{ color: c.ink, fontWeight: '800', fontSize: 18 }}>{label(detail.name || detail.email || detail.key || detail._id)}</Text>{Object.entries(detail).filter(([field, value]) => !['_id', 'id', '__v', 'createdAt', 'updatedAt', 'workspace', 'password', 'refreshTokenHash'].includes(field) && value !== undefined && value !== null).map(([field, value]) => <Text key={field} style={{ color: c.muted }}>{title(field)} · {Array.isArray(value) ? value.map(label).join(', ') : label(value)}</Text>)}<Button title="Close details" secondary onPress={() => setDetail(null)} /></Card> : null}<AdminData key={key} moduleKey={key} currentUserRole={roleName} rows={asRows(data)} currentUserId={session?.user?._id || ''} onDetails={key === 'pipeline-stages' ? undefined : openDetails} onEdit={canUpdate ? startForm : undefined} onDelete={canDelete ? (row) => remove(row, key === 'territories' ? '/territories' : module.endpoint) : undefined} onToggle={canUpdate && (key === 'users' || key === 'pipeline-stages') ? toggleStatus : undefined} onMove={canUpdate && key === 'pipeline-stages' ? async (index, direction) => { const rows = asRows(data); const target = index + direction; if (reordering.current || target < 0 || target >= rows.length) return; const ids = rows.map((r) => r._id); [ids[index], ids[target]] = [ids[target], ids[index]]; reordering.current = true; setBusy(true); try { await api('/pipeline-stages/reorder', { method: 'PUT', body: { ids } }); await fetchData(); } catch (e: any) { Alert.alert('Could not reorder stages', e.message || 'Request failed'); } finally { reordering.current = false; setBusy(false); } } : undefined} moveBusy={busy} />{key === 'users' ? <Pagination page={page} pages={pages} onChange={setPage} /> : null}</> : null}
  </ScrollView><AppNavigation /></Page>;
}

function AnalyticsData({ data, moduleKey }: { data: any; moduleKey: string }) {
  const c = usePalette();
  const entries = statsOf(moduleKey === 'forecast' ? data?.totals : moduleKey === 'sales-performance' ? data?.totals : moduleKey === 'conversion' ? data : data);
  const lists = summaryArrays(moduleKey === 'reports' ? data : data);
  const special = moduleKey === 'sales-performance' ? asRows(data?.rows) : moduleKey === 'conversion' ? asRows(data?.funnel) : moduleKey === 'forecast' ? [...asRows(data?.byStage), ...asRows(data?.byOwner)] : [];
  return <View style={{ gap: 12 }}>
    {entries.length ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>{entries.map(([key, value]) => <StatCard key={key} label={title(key)} value={typeof value === 'number' && /value|revenue|billed|paid|pipeline/i.test(key) ? money(value) : label(value)} />)}</View> : null}
    {lists.map(([name, rows]) => <Card key={name}><Text style={{ color: c.ink, fontWeight: '800', fontSize: 16 }}>{title(name)}</Text>{rows.slice(0, 25).map((row, i) => { const metric = Number(row.count ?? row.value ?? row.total ?? row.wonRevenue) || 0; const max = Math.max(...rows.map((item) => Number(item.count ?? item.value ?? item.total ?? item.wonRevenue) || 0), 1); return <View key={i} style={{ paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: c.line, gap: 4 }}><Text style={{ color: c.ink, fontWeight: '700' }}>{label(row.name || row._id || row.month || row.stage || row.status)}</Text><Text style={{ color: c.muted }}>{Object.entries(row).filter(([k]) => k !== '_id' && k !== 'name').slice(0, 4).map(([k, v]) => `${title(k)}: ${label(v)}`).join(' · ')}</Text><View style={{ height: 5, backgroundColor: c.line, borderRadius: 4 }}><View style={{ height: 5, width: `${Math.max(0, Math.min(100, metric / max * 100))}%`, backgroundColor: c.blue, borderRadius: 4 }} /></View></View>; })}</Card>)}
    {special.length ? <Card><Text style={{ color: c.ink, fontWeight: '800' }}>{title(moduleKey === 'conversion' ? 'Lead funnel' : moduleKey === 'forecast' ? 'Forecast breakdown' : 'Salesperson ranking')}</Text>{special.slice(0, 30).map((row, i) => { const metric = Number(row.count ?? row.wonRevenue ?? row.forecastValue ?? 0) || 0; const max = Math.max(...special.map((item) => Number(item.count ?? item.wonRevenue ?? item.forecastValue ?? 0) || 0), 1); return <View key={i} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: c.line, gap: 4 }}><Text style={{ color: c.ink, fontWeight: '700' }}>{label(row.name || row.stage || row.month || row.source || row.user)}</Text><Text style={{ color: c.muted }}>{Object.entries(row).filter(([k]) => !['_id', 'name'].includes(k)).slice(0, 6).map(([k, v]) => `${title(k)}: ${label(v)}`).join(' · ')}</Text><View style={{ height: 6, backgroundColor: c.line, borderRadius: 4 }}><View style={{ height: 6, width: `${Math.max(0, Math.min(100, metric / max * 100))}%`, backgroundColor: c.blue, borderRadius: 4 }} /></View></View>; })}</Card> : null}
    {!entries.length && !lists.length && !special.length ? <EmptyState title="No analytics results" detail="No data matched the selected filters." /> : null}
  </View>;
}

function AdminData({ moduleKey, rows, currentUserId, currentUserRole, onDetails, onEdit, onDelete, onToggle, onMove, moveBusy }: { moduleKey: string; moveBusy?: boolean; rows: Row[]; currentUserId: string; currentUserRole: string; onDetails?: (row: Row) => void; onEdit?: (row: Row) => void; onDelete?: (row: Row) => void; onToggle?: (row: Row) => void; onMove?: (index: number, direction: number) => void }) {
  const c = usePalette();
  if (!rows.length) return <EmptyState title="No records found" detail="Refresh the list or create a record if your role permits it." />;
  return <View style={{ gap: 10 }}>{rows.map((row, index) => {
    const heading = label(row.name || row.title || row.email || row.key || row._id);
    const details = moduleKey === 'users' ? [row.email, row.phone, label(row.role), row.isActive === false ? 'Inactive' : 'Active'] : moduleKey === 'roles' ? [row.description, `${row.permissions?.length || 0} permissions`, row.isSystem ? 'System role' : 'Custom role'] : moduleKey === 'teams' ? [`Manager: ${label(row.manager)}`, `${row.members?.length || 0} members`] : moduleKey === 'territories' ? [row.region, `${row.teams?.length || 0} teams`, `${row.members?.length || 0} members`] : [`${row.key || ''}`, `Order ${row.order ?? index + 1}`, `${row.opportunityCount || 0} opportunities`, row.isActive === false ? 'Inactive' : 'Active'];
    const canStageDelete = moduleKey === 'pipeline-stages' && !row.isSystem && !['CLOSED_WON', 'CLOSED_LOST'].includes(row.key) && !(row.opportunityCount > 0);
    const roleEditable = moduleKey !== 'roles' || !row.isSystem || currentUserRole.toUpperCase() === 'SUPER_ADMIN';
    return <Card key={row._id || index}><Text style={{ color: c.ink, fontSize: 16, fontWeight: '800' }}>{heading}</Text>{details.filter(Boolean).map((v, i) => <Text key={i} style={{ color: c.muted }}>{v}</Text>)}{moduleKey === 'roles' && row.permissions?.length ? <Text style={{ color: c.muted }} numberOfLines={4}>{row.permissions.join(' · ')}</Text> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{onDetails ? <Button title="Details" secondary onPress={() => onDetails(row)} /> : null}{onMove ? <><Button title="Move up" secondary disabled={moveBusy || index === 0} onPress={() => onMove(index, -1)} /><Button title="Move down" secondary disabled={moveBusy || index === rows.length - 1} onPress={() => onMove(index, 1)} /></> : null}{onToggle && !(moduleKey === 'users' && String(row._id) === String(currentUserId)) && !row.isSystem && !['CLOSED_WON', 'CLOSED_LOST'].includes(row.key) ? <Button title={row.isActive ? 'Deactivate' : 'Activate'} secondary onPress={() => onToggle(row)} /> : null}{onEdit && roleEditable ? <Button title="Edit" secondary onPress={() => onEdit(row)} /> : null}{onDelete && roleEditable && !(moduleKey === 'users' && String(row._id) === String(currentUserId)) && !(moduleKey === 'roles' && row.isSystem) && (moduleKey !== 'pipeline-stages' || canStageDelete) ? <Button title="Delete" danger onPress={() => onDelete(row)} /> : null}</View>
    </Card>;
  })}</View>;
}
