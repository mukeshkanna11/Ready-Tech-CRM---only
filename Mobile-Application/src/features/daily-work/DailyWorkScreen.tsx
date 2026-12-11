import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { activitiesService } from '@/services/activities';
import { crmService } from '@/services/crm';
import { useSession } from '@/services/session';
import { canAccess, moduleByKey } from '@/config/modules';
import { ActionMenu, Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, FilterPanel, ListCard, LoadingState, LookupPicker, Page, PageHeader, Pagination, SearchBar, SectionCard, StatusBadge, Toast, usePalette } from '@/components/ui';
import { AppNavigation } from '@/components/navigation';
import { DailyModule, RecordEditor, Choice, dailyModuleTitle } from './RecordEditor';

type RecordValue = Record<string, any>;
type Payload = { data?: unknown; pagination?: Record<string, any>; [key: string]: unknown };
const PAGE_SIZE = 20;
const statuses: Record<DailyModule, string[]> = {
  leads: ['NEW', 'CONTACTED', 'QUALIFIED', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST'],
  contacts: ['ACTIVE', 'INACTIVE'], companies: ['PROSPECT', 'CUSTOMER', 'ACTIVE', 'INACTIVE', 'LEAD', 'CHURNED'],
  activities: ['PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'], tasks: ['PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'],
};
const priorities = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];
const activityTypes = ['CALL', 'EMAIL', 'MEETING', 'DEMO', 'FOLLOW_UP', 'WHATSAPP', 'SMS', 'TASK', 'NOTE', 'OTHER'];
const titleOf = (record: RecordValue) => record.name || record.title || record.subject || record.invoiceNumber || [record.firstName, record.lastName].filter(Boolean).join(' ') || 'CRM record';
const refLabel = (value: any) => typeof value === 'object' && value ? value.name || [value.firstName, value.lastName].filter(Boolean).join(' ') || value.email || String(value._id || '') : String(value || '');
const dateLabel = (value: unknown) => { if (!value) return '—'; const date = new Date(String(value)); return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString(); };
const listFrom = (payload: unknown, key?: string): RecordValue[] => {
  if (Array.isArray(payload)) return payload as RecordValue[];
  if (!payload || typeof payload !== 'object') return [];
  const object = payload as Record<string, unknown>;
  if (key && Array.isArray(object[key])) return object[key] as RecordValue[];
  return [];
};
const resultData = (response: Payload) => response?.data;
const pagFrom = (response: Payload, data: unknown, page: number) => {
  const nested = data && typeof data === 'object' ? (data as Record<string, any>).pagination : undefined;
  const value = response.pagination || nested || {};
  return { page: Number(value.page || page), total: Number(value.total || 0), pages: Number(value.totalPages || value.pages || (value.total ? Math.ceil(value.total / PAGE_SIZE) : 1)) };
};
const chooseValue = (value: any) => typeof value === 'object' && value ? String(value._id || value.id || '') : String(value || '');
const recordDisplayFields = (record: RecordValue) => Object.entries(record).filter(([key, value]) => !['_id', 'id', '__v', 'workspace', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'password', 'attachments', 'customFields', 'billingAddress', 'shippingAddress'].includes(key) && value !== undefined && value !== null && value !== '').slice(0, 32);

type LookupData = { users: RecordValue[]; companies: RecordValue[]; contacts: RecordValue[]; leads: RecordValue[]; opportunities: RecordValue[]; sources: RecordValue[] };
const emptyLookups: LookupData = { users: [], companies: [], contacts: [], leads: [], opportunities: [], sources: [] };

export function DailyWorkScreen({ moduleKey, initialRecordId }: { moduleKey: DailyModule; initialRecordId?: string }) {
  const { session } = useSession(); const router = useRouter(); const definition = moduleByKey(moduleKey);
  const user = session?.user || {}; const role = user.role?.name || ''; const permissions: string[] | undefined = user.role?.permissions;
  const allowed = Boolean(definition && canAccess(definition.permission, permissions, role));
  const enabled = Boolean(definition?.workspaceScopeVerified && user.workspace && allowed);
  const [records, setRecords] = useState<RecordValue[]>([]); const [selected, setSelected] = useState<RecordValue | null>(null); const [detail, setDetail] = useState<RecordValue | null>(null);
  const [lookups, setLookups] = useState<LookupData>(emptyLookups); const [related, setRelated] = useState<{ activities: RecordValue[]; tasks: RecordValue[]; notes: RecordValue[]; contacts: RecordValue[] }>({ activities: [], tasks: [], notes: [], contacts: [] });
  const [query, setQuery] = useState(''); const [filters, setFilters] = useState<Record<string, string>>({}); const [sortBy, setSortBy] = useState(moduleKey === 'contacts' ? 'firstName' : moduleKey === 'activities' ? 'scheduledAt' : moduleKey === 'tasks' ? 'dueAt' : 'createdAt'); const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1); const [pages, setPages] = useState(1); const [taskView, setTaskView] = useState<'all' | 'my' | 'upcoming' | 'overdue'>('all');
  const [loading, setLoading] = useState(true); const [refreshing, setRefreshing] = useState(false); const [detailLoading, setDetailLoading] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [editor, setEditor] = useState<'create' | 'edit' | null>(null); const [noteText, setNoteText] = useState(''); const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<{ title: string; message: string; run: () => Promise<void>; danger?: boolean } | null>(null);
  const [actionMode, setActionMode] = useState<'lead-status' | 'lead-follow-up' | 'assign' | 'activity-complete' | null>(null); const [actionValue, setActionValue] = useState(''); const [lostReason, setLostReason] = useState(''); const [actionNotes, setActionNotes] = useState(''); const [actionDuration, setActionDuration] = useState('');
  const requestId = useRef(0);

  const loadLookups = useCallback(async () => {
    if (!enabled) return;
    const calls: Promise<unknown>[] = [];
    const keys: (keyof LookupData)[] = [];
    const add = (key: keyof LookupData, request: Promise<unknown>) => { keys.push(key); calls.push(request); };
    if (permissions?.includes('*') || canAccess('USERS', permissions || [], role)) add('users', crmService.users({ limit: 100, isActive: true }));
    if (moduleKey === 'leads' || moduleKey === 'contacts' || moduleKey === 'activities' || moduleKey === 'tasks') add('companies', crmService.companies({ page: 1, limit: 100 }));
    if (moduleKey === 'leads' || moduleKey === 'activities' || moduleKey === 'tasks') add('leads', crmService.leads({ page: 1, limit: 100 }));
    if (moduleKey === 'contacts' || moduleKey === 'activities' || moduleKey === 'tasks') add('contacts', crmService.contacts({ page: 1, limit: 100 }));
    if (moduleKey === 'activities' || moduleKey === 'tasks') add('opportunities', import('@/services/sales').then(({ salesService }) => salesService.opportunities({ page: 1, limit: 100 })));
    if (moduleKey === 'leads') add('sources', crmService.leadSources());
    const results = await Promise.allSettled(calls); const next = { ...emptyLookups };
    results.forEach((result, index) => { if (result.status !== 'fulfilled') return; const key = keys[index]; const response = result.value as Payload; next[key] = listFrom(resultData(response)); });
    setLookups(next);
  }, [enabled, moduleKey, permissions, role]);

  const load = useCallback(async (showRefresh = false) => {
    if (!enabled) { setLoading(false); setRefreshing(false); return; }
      const token = ++requestId.current; setError(''); if (showRefresh) setRefreshing(true); else setLoading(true);
    const params: Record<string, string | number> = { page, limit: PAGE_SIZE };
    if (query.trim()) params.search = query.trim();
    Object.entries(filters).forEach(([key, value]) => { if (value) params[key] = value; });
    try {
      let response: Payload;
      if (moduleKey === 'leads') response = await crmService.leads(params);
      else if (moduleKey === 'contacts') response = await crmService.contacts(params);
      else if (moduleKey === 'companies') response = await crmService.companies({ ...params, ...(sortBy ? { sortBy, sortOrder } : {}) });
      else if (moduleKey === 'activities') response = await activitiesService.activities({ ...params, sortBy, sortOrder });
      else if (taskView === 'my') response = await activitiesService.myTasks(params);
      else if (taskView === 'upcoming') response = await activitiesService.upcomingTasks(params);
      else if (taskView === 'overdue') response = await activitiesService.overdueTasks(params);
      else response = await activitiesService.tasks({ ...params, sortBy, sortOrder });
      if (token !== requestId.current) return;
      const data = resultData(response); const rows = listFrom(data, moduleKey === 'activities' ? 'activities' : moduleKey === 'tasks' ? 'tasks' : undefined);
      setRecords(rows); const pagination = pagFrom(response, data, page); setPage(pagination.page); setPages(Math.max(1, pagination.pages));
    } catch (cause) { if (token === requestId.current) setError(cause instanceof Error ? cause.message : 'Unable to load records.'); }
    finally { if (token === requestId.current) { setLoading(false); setRefreshing(false); } }
  }, [enabled, filters, moduleKey, page, query, sortBy, sortOrder, taskView]);

  useEffect(() => { const timeout = setTimeout(() => { void load(); }, query ? 250 : 0); return () => clearTimeout(timeout); }, [load, query]);
  useEffect(() => { const timeout = setTimeout(() => { void loadLookups(); }, 0); return () => clearTimeout(timeout); }, [loadLookups]);

  const openRecord = useCallback(async (record: RecordValue) => {
    setSelected(record); setDetail(record); setDetailLoading(true); setRelated({ activities: [], tasks: [], notes: [], contacts: [] });
    const id = String(record._id || '');
    try {
      let response: Payload;
      if (moduleKey === 'leads') response = await crmService.lead(id);
      else if (moduleKey === 'contacts') response = await crmService.contact(id);
      else if (moduleKey === 'companies') response = await crmService.company(id);
      else if (moduleKey === 'activities') response = await activitiesService.activity(id);
      else response = await activitiesService.task(id);
      const fetched = resultData(response); if (fetched && typeof fetched === 'object') setDetail(fetched as RecordValue);
    } catch (cause) { setNotice(cause instanceof Error ? cause.message : 'Could not refresh this record.'); }
    if (['leads', 'contacts', 'companies'].includes(moduleKey)) {
      const type = moduleKey === 'leads' ? 'lead' : moduleKey === 'contacts' ? 'contact' : 'company';
      const associations = await Promise.allSettled([crmService.activitiesFor(type, id), crmService.tasksFor(type, id), crmService.notesFor(type, id), ...(moduleKey === 'companies' ? [crmService.contacts({ page: 1, limit: 50, company: id })] : [])]);
      const unwrap = (index: number) => associations[index].status === 'fulfilled' ? resultData(associations[index].value as Payload) : null;
      const activityData = unwrap(0); const taskData = unwrap(1); const noteData = unwrap(2); const contactData = moduleKey === 'companies' ? unwrap(3) : null;
      setRelated({ activities: listFrom(activityData, 'activities'), tasks: listFrom(taskData, 'tasks'), notes: listFrom(noteData), contacts: listFrom(contactData) });
    }
    setDetailLoading(false);
  }, [moduleKey]);
  const openRecordRef = useRef(openRecord);
  useEffect(() => { openRecordRef.current = openRecord; }, [openRecord]);
  useEffect(() => { if (enabled && initialRecordId) void openRecordRef.current({ _id: initialRecordId }); }, [enabled, initialRecordId]);

  const saveRecord = async (payload: Record<string, unknown>) => {
    const id = detail?._id || selected?._id;
    if (moduleKey === 'leads') { if (id) await crmService.updateLead(String(id), payload); else await crmService.createLead(payload); }
    else if (moduleKey === 'contacts') { if (id) await crmService.updateContact(String(id), payload); else await crmService.createContact(payload); }
    else if (moduleKey === 'companies') { if (id) await crmService.updateCompany(String(id), payload); else await crmService.createCompany(payload); }
    else if (moduleKey === 'activities') { if (id) await activitiesService.updateActivity(String(id), payload); else await activitiesService.createActivity(payload); }
    else if (id) await activitiesService.updateTask(String(id), payload); else await activitiesService.createTask(payload);
    setEditor(null); setSelected(null); setDetail(null); setNotice(`${dailyModuleTitle(moduleKey)} saved.`); await load(true);
  };

  const runTaskAction = async (record: RecordValue, action: 'start' | 'complete' | 'cancel' | 'restore' | 'assign') => {
    if (action === 'assign') { setSelected(record); setActionMode('assign'); setActionValue(chooseValue(record.assignedTo)); return; }
    const label = action === 'start' ? 'Start' : action === 'complete' ? 'Complete' : action === 'cancel' ? 'Cancel' : 'Restore';
    setConfirm({ title: `${label} ${dailyModuleTitle(moduleKey).toLowerCase()}?`, message: `Confirm ${action} for “${titleOf(record)}”.`, danger: action === 'cancel', run: async () => {
      if (moduleKey === 'tasks') await activitiesService.taskAction(String(record._id), action);
      else await activitiesService.activityAction(String(record._id), action);
      setConfirm(null); setSelected(null); setDetail(null); setNotice(`${dailyModuleTitle(moduleKey)} ${action === 'start' ? 'started' : action === 'complete' ? 'completed' : action === 'cancel' ? 'cancelled' : 'restored'}.`); await load(true);
    } });
  };

  const remove = (record: RecordValue) => setConfirm({ title: `Delete ${dailyModuleTitle(moduleKey).toLowerCase()}?`, message: `Delete “${titleOf(record)}”?`, danger: true, run: async () => {
    if (moduleKey === 'leads') await crmService.deleteLead(String(record._id));
    else if (moduleKey === 'contacts') await crmService.deleteContact(String(record._id));
    else if (moduleKey === 'companies') await crmService.deleteCompany(String(record._id));
    else if (moduleKey === 'activities') await activitiesService.deleteActivity(String(record._id));
    else await activitiesService.deleteTask(String(record._id));
    setConfirm(null); setSelected(null); setDetail(null); setNotice(`${dailyModuleTitle(moduleKey)} deleted.`); await load(true);
  } });

  const sortedRecords = useMemo(() => [...records].sort((a, b) => {
    const first = a?.[sortBy], second = b?.[sortBy]; const left = first instanceof Object ? refLabel(first) : first || ''; const right = second instanceof Object ? refLabel(second) : second || '';
    const comparison = String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: 'base' }); return sortOrder === 'asc' ? comparison : -comparison;
  }), [records, sortBy, sortOrder]);

  if (!allowed) return <Page><PageHeader title={definition?.title || 'CRM'} subtitle="Access is controlled by your workspace role." /><ErrorState title="Access restricted" detail="Your account does not have permission to view this module." /><AppNavigation /></Page>;
  if (!definition?.workspaceScopeVerified || !user.workspace) return <Page><PageHeader title={definition?.title || 'CRM'} subtitle="Workspace data is protected." /><ErrorState title={user.workspace ? 'Workspace data access is not verified' : 'No workspace is assigned'} detail={user.workspace ? 'This module stays disconnected until its API workspace scope has been verified.' : 'Ask your administrator to assign this user to a workspace.'} /><AppNavigation /></Page>;
  if (editor) return <RecordEditor module={moduleKey} record={editor === 'edit' ? detail : undefined} lookups={lookups} onCancel={() => setEditor(null)} onSave={saveRecord} />;

  if (detail && selected) return <><DetailScreen module={moduleKey} record={detail} lookups={lookups} related={related} loading={detailLoading} noteText={noteText} setNoteText={setNoteText} notice={notice} setNotice={setNotice} onNavigateRelated={(targetModule, recordId) => router.push({ pathname: '/module/[key]', params: { key: targetModule, recordId } })} onBack={() => { setSelected(null); setDetail(null); }} onEdit={() => setEditor('edit')} onDelete={() => remove(detail)} onRefresh={() => void openRecord(selected)} onAction={(action) => {
    if (action === 'lead-status') { setActionValue(detail.status || 'NEW'); setLostReason(detail.lostReason || ''); setActionMode('lead-status'); }
    else if (action === 'lead-follow-up') { setActionValue(detail.nextFollowUpAt ? new Date(detail.nextFollowUpAt).toISOString().slice(0, 16) : ''); setActionMode('lead-follow-up'); }
    else if (action === 'convert') setConfirm({ title: 'Convert lead?', message: 'The lead must be qualified before conversion. The existing conversion endpoint creates its linked opportunity.', run: async () => { await crmService.convertLead(String(detail._id)); setConfirm(null); setSelected(null); setDetail(null); setNotice('Lead converted.'); await load(true); } });
    else if (action === 'activity-complete') { setActionValue(''); setActionNotes(''); setActionDuration(''); setActionMode('activity-complete'); }
    else if (action === 'assign') { setActionValue(chooseValue(detail.assignedTo || detail.owner)); setActionMode('assign'); }
    else if (moduleKey === 'activities' || moduleKey === 'tasks') void runTaskAction(detail, action as 'start' | 'complete' | 'cancel');
  }} onSaveNote={async () => { if (!noteText.trim()) return; try { const recordType = moduleKey === 'leads' ? 'lead' : moduleKey === 'contacts' ? 'contact' : 'company'; await crmService.createNote(recordType, String(detail._id), noteText.trim()); setNoteText(''); setNotice('Note added.'); await openRecord(detail); } catch (cause) { setNotice(cause instanceof Error ? cause.message : 'Unable to add note.'); } }} /><WorkflowPrompt mode={actionMode} module={moduleKey} value={actionValue} onValue={setActionValue} lostReason={lostReason} onLostReason={setLostReason} notes={actionNotes} onNotes={setActionNotes} duration={actionDuration} onDuration={setActionDuration} users={lookups.users} saving={busy} onCancel={() => setActionMode(null)} onSubmit={() => void submitAction()} /><ConfirmDialog visible={Boolean(confirm)} title={confirm?.title || ''} message={confirm?.message || ''} destructive={confirm?.danger} onCancel={() => setConfirm(null)} onConfirm={() => void runConfirm()} /></>;

  return <><View style={{ flex: 1 }}><Page style={{ paddingBottom: 0 }}><PageHeader title={moduleKey === 'tasks' ? 'Tasks' : moduleKey === 'activities' ? 'Activities' : definition.title} subtitle={moduleKey === 'tasks' ? 'Keep assigned work and follow-ups moving.' : definition.description} right={<Button title={`+ New ${dailyModuleTitle(moduleKey)}`} onPress={() => { setDetail(null); setEditor('create'); }} />} />
    {notice ? <Toast message={notice} onDismiss={() => setNotice('')} /> : null}
    {moduleKey === 'tasks' ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>{(['all', 'my', 'upcoming', 'overdue'] as const).map((item) => <Button key={item} title={item === 'my' ? 'My Tasks' : item[0].toUpperCase() + item.slice(1)} secondary={taskView !== item} onPress={() => { setTaskView(item); setPage(1); }} />)}</View> : null}
    <SearchBar value={query} onChangeText={(value) => { setQuery(value); setPage(1); }} placeholder={`Search ${moduleKey}`} />
    <FilterPanel title="Filters and sorting">
      {moduleKey === 'leads' || moduleKey === 'contacts' || moduleKey === 'companies' || moduleKey === 'activities' || moduleKey === 'tasks' ? <LookupPicker label="Status" value={filters.status || ''} options={[{ label: 'All statuses', value: '' }, ...statuses[moduleKey].map((value) => ({ label: value.replaceAll('_', ' '), value }))]} onChange={(value) => { setFilters((current) => ({ ...current, status: value })); setPage(1); }} /> : null}
      {moduleKey === 'leads' ? <LookupPicker label="Lead source" value={filters.source || ''} options={[{ label: 'All sources', value: '' }, ...['WEBSITE', 'REFERRAL', 'SOCIAL_MEDIA', 'ADVERTISEMENT', 'EMAIL', 'PHONE', 'WALK_IN', 'IMPORT', 'OTHER'].map((value) => ({ label: value.replaceAll('_', ' '), value })), ...lookups.sources.map((source) => ({ label: source.name, value: source.key }))]} onChange={(value) => { setFilters((current) => ({ ...current, source: value })); setPage(1); }} /> : null}
      {moduleKey === 'companies' ? <LookupPicker label="Company type" value={filters.companyType || ''} options={[{ label: 'All types', value: '' }, ...['PROSPECT', 'CUSTOMER', 'PARTNER', 'VENDOR', 'COMPETITOR', 'OTHER'].map((value) => ({ label: value, value }))]} onChange={(value) => { setFilters((current) => ({ ...current, companyType: value })); setPage(1); }} /> : null}
      {moduleKey === 'activities' ? <><LookupPicker label="Type" value={filters.type || ''} options={[{ label: 'All types', value: '' }, ...activityTypes.map((value) => ({ label: value.replaceAll('_', ' '), value }))]} onChange={(value) => { setFilters((current) => ({ ...current, type: value })); setPage(1); }} /><LookupPicker label="Priority" value={filters.priority || ''} options={[{ label: 'All priorities', value: '' }, ...priorities.map((value) => ({ label: value, value }))]} onChange={(value) => { setFilters((current) => ({ ...current, priority: value })); setPage(1); }} /></> : null}
      {moduleKey === 'tasks' ? <><LookupPicker label="Priority" value={filters.priority || ''} options={[{ label: 'All priorities', value: '' }, ...priorities.map((value) => ({ label: value, value }))]} onChange={(value) => { setFilters((current) => ({ ...current, priority: value })); setPage(1); }} /><Field label="From date" value={filters.from || ''} onChangeText={(value) => setFilters((current) => ({ ...current, from: value }))} placeholder="YYYY-MM-DD" /><Field label="To date" value={filters.to || ''} onChangeText={(value) => setFilters((current) => ({ ...current, to: value }))} placeholder="YYYY-MM-DD" /></> : null}
      <LookupPicker label="Sort by" value={sortBy} options={sortOptions(moduleKey)} onChange={setSortBy} />
      <View style={{ flexDirection: 'row', gap: 8 }}><Button title={sortOrder === 'asc' ? 'Ascending' : 'Descending'} secondary onPress={() => setSortOrder((current) => current === 'asc' ? 'desc' : 'asc')} /><Button title="Clear filters" secondary onPress={() => { setFilters({}); setQuery(''); setPage(1); }} /></View>
    </FilterPanel>
    {error ? <ErrorState detail={error} onRetry={() => void load(true)} /> : loading ? <LoadingState label={`Loading ${moduleKey}…`} /> : sortedRecords.length === 0 ? <EmptyState title={`No ${moduleKey} found`} detail={query || Object.values(filters).some(Boolean) ? 'Try adjusting your search or filters.' : `Create a ${dailyModuleTitle(moduleKey).toLowerCase()} to get started.`} action={!query && !Object.values(filters).some(Boolean) ? <Button title={`Create ${dailyModuleTitle(moduleKey)}`} onPress={() => setEditor('create')} /> : undefined} /> : <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />} contentContainerStyle={{ gap: 10, paddingBottom: 22 }}>{sortedRecords.map((record) => <RecordRow key={record._id} module={moduleKey} record={record} onPress={() => void openRecord(record)} />)}</ScrollView>}
    {records.length ? <Pagination page={page} pages={pages} onChange={(nextPage) => setPage(nextPage)} /> : null}
  </Page><AppNavigation /></View><WorkflowPrompt mode={actionMode} module={moduleKey} value={actionValue} onValue={setActionValue} lostReason={lostReason} onLostReason={setLostReason} notes={actionNotes} onNotes={setActionNotes} duration={actionDuration} onDuration={setActionDuration} users={lookups.users} saving={busy} onCancel={() => setActionMode(null)} onSubmit={() => void submitAction()} /><ConfirmDialog visible={Boolean(confirm)} title={confirm?.title || ''} message={confirm?.message || ''} destructive={confirm?.danger} onCancel={() => setConfirm(null)} onConfirm={() => void runConfirm()} /></>;

  async function submitAction() {
    if (!selected) return;
    if (actionMode === 'lead-status' && actionValue === 'LOST' && !lostReason.trim()) { setNotice('A lost reason is required.'); return; }
    if (actionMode === 'lead-follow-up' && actionValue && Number.isNaN(new Date(actionValue).getTime())) { setNotice('Enter a valid follow-up date and time.'); return; }
    setBusy(true);
    try {
      if (actionMode === 'lead-status') await crmService.updateLeadStatus(String(selected._id), { status: actionValue, ...(actionValue === 'LOST' ? { lostReason } : {}) });
      if (actionMode === 'lead-follow-up') await crmService.updateLeadFollowUp(String(selected._id), { nextFollowUpAt: actionValue ? new Date(actionValue).toISOString() : null, lastContactAt: new Date().toISOString() });
      if (actionMode === 'assign') {
        if (moduleKey === 'leads') await crmService.assignLead(String(selected._id), actionValue);
        else if (moduleKey === 'activities') await activitiesService.activityAction(String(selected._id), 'assign', { assignedTo: actionValue });
        else if (moduleKey === 'tasks') await activitiesService.taskAction(String(selected._id), 'assign', { assignedTo: actionValue });
      }
      if (actionMode === 'activity-complete') await activitiesService.activityAction(String(selected._id), 'complete', { ...(actionValue ? { outcome: actionValue } : {}), ...(actionNotes.trim() ? { outcomeNotes: actionNotes.trim() } : {}), ...(actionDuration ? { durationMinutes: Number(actionDuration) } : {}) });
      const mode = actionMode; setActionMode(null); setNotice(mode === 'lead-status' ? 'Lead status updated.' : mode === 'lead-follow-up' ? 'Follow-up saved.' : mode === 'activity-complete' ? 'Activity completed.' : 'Assignment saved.');
      await openRecord(selected); await load(true);
    } catch (cause) { setNotice(cause instanceof Error ? cause.message : 'Action could not be completed.'); }
    finally { setBusy(false); }
  }

  async function runConfirm() {
    if (!confirm) return;
    try { await confirm.run(); }
    catch (cause) { setNotice(cause instanceof Error ? cause.message : 'The action could not be completed.'); setConfirm(null); }
  }
}

function WorkflowPrompt({ mode, module, value, onValue, lostReason, onLostReason, notes, onNotes, duration, onDuration, users, saving, onCancel, onSubmit }: { mode: 'lead-status' | 'lead-follow-up' | 'assign' | 'activity-complete' | null; module: DailyModule; value: string; onValue: (value: string) => void; lostReason: string; onLostReason: (value: string) => void; notes: string; onNotes: (value: string) => void; duration: string; onDuration: (value: string) => void; users: RecordValue[]; saving: boolean; onCancel: () => void; onSubmit: () => void }) {
  const palette = usePalette(); if (!mode) return null;
  const choices: Choice[] = mode === 'lead-status' ? statuses.leads.map((status) => ({ label: status.replaceAll('_', ' '), value: status })) : mode === 'assign' ? users.map((user) => ({ label: user.name || user.email || 'User', value: String(user._id) })) : mode === 'activity-complete' ? ['', 'NO_RESPONSE', 'CONNECTED', 'INTERESTED', 'NOT_INTERESTED', 'FOLLOW_UP_REQUIRED', 'MEETING_SCHEDULED', 'DEMO_SCHEDULED', 'PROPOSAL_REQUESTED', 'CONVERTED', 'LOST', 'OTHER'].map((outcome) => ({ label: outcome ? outcome.replaceAll('_', ' ') : 'No outcome', value: outcome })) : [];
  const title = mode === 'lead-status' ? 'Update lead status' : mode === 'lead-follow-up' ? 'Schedule follow-up' : mode === 'assign' ? `Assign ${module.slice(0, -1)}` : 'Complete activity';
  return <Modal transparent visible animationType="fade" onRequestClose={onCancel}><View style={{ flex: 1, backgroundColor: '#0009', justifyContent: 'center', padding: 18 }}><Card style={{ gap: 14, maxHeight: '90%' }}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 13 }}><Text style={{ color: palette.ink, fontSize: 20, fontWeight: '800' }}>{title}</Text>
    {mode === 'lead-status' ? <><LookupPicker label="Status" value={value} options={choices} onChange={onValue} />{value === 'LOST' ? <Field label="Lost reason" value={lostReason} onChangeText={onLostReason} /> : null}</> : null}
    {mode === 'lead-follow-up' ? <><Field label="Next follow-up" value={value} onChangeText={onValue} placeholder="YYYY-MM-DDTHH:mm; empty clears the date" /><Text style={{ color: palette.muted }}>Saving also marks the lead as contacted now, matching the website follow-up action.</Text></> : null}
    {mode === 'assign' ? <LookupPicker label="Assign to" value={value} options={choices} onChange={onValue} placeholder="No users are available with your role" /> : null}
    {mode === 'activity-complete' ? <><LookupPicker label="Outcome" value={value} options={choices} onChange={onValue} /><Field label="Outcome notes" value={notes} onChangeText={onNotes} multiline /><Field label="Duration (minutes)" value={duration} onChangeText={onDuration} keyboardType="number-pad" /></> : null}
    <View style={{ flexDirection: 'row', gap: 9 }}><View style={{ flex: 1 }}><Button title={saving ? 'Saving…' : 'Save'} disabled={saving || (mode === 'assign' && !value)} onPress={onSubmit} /></View><View style={{ flex: 1 }}><Button title="Cancel" secondary onPress={onCancel} /></View></View></ScrollView></Card></View></Modal>;
}

function sortOptions(module: DailyModule): Choice[] {
  const keys: Record<DailyModule, string[]> = { leads: ['createdAt', 'name', 'status', 'value', 'nextFollowUpAt'], contacts: ['createdAt', 'firstName', 'lastName', 'email', 'status'], companies: ['createdAt', 'name', 'industry', 'status', 'companyType'], activities: ['createdAt', 'scheduledAt', 'dueAt', 'subject', 'status', 'priority'], tasks: ['createdAt', 'dueAt', 'title', 'status', 'priority'] };
  return keys[module].map((value) => ({ label: value.replaceAll(/([A-Z])/g, ' $1'), value }));
}

function RecordRow({ module, record, onPress }: { module: DailyModule; record: RecordValue; onPress: () => void }) {
  const subtitle = module === 'leads' ? `${record.companyName || 'Prospect'} · ${record.source || 'OTHER'}` : module === 'contacts' ? `${refLabel(record.company) || 'No company'} · ${record.email || record.phone || ''}` : module === 'companies' ? `${record.industry || 'Company'} · ${record.companyType || record.status || ''}` : module === 'activities' ? `${record.type || 'Activity'} · ${dateLabel(record.scheduledAt || record.dueAt)}` : `${record.priority || 'MEDIUM'} priority · ${dateLabel(record.dueAt)}`;
  return <ListCard title={titleOf(record)} subtitle={subtitle} onPress={onPress} trailing={record.status ? <StatusBadge label={record.status} tone={['WON', 'ACTIVE', 'COMPLETED'].includes(record.status) ? 'success' : ['LOST', 'CANCELLED'].includes(record.status) ? 'danger' : 'info'} /> : undefined} />;
}

function DetailScreen({ module, record, lookups, related, loading, noteText, setNoteText, notice, setNotice, onNavigateRelated, onBack, onEdit, onDelete, onRefresh, onAction, onSaveNote }: { module: DailyModule; record: RecordValue; lookups: LookupData; related: { activities: RecordValue[]; tasks: RecordValue[]; notes: RecordValue[]; contacts: RecordValue[] }; loading: boolean; noteText: string; setNoteText: (value: string) => void; notice: string; setNotice: (value: string) => void; onNavigateRelated: (moduleKey: string, recordId: string) => void; onBack: () => void; onEdit: () => void; onDelete: () => void; onRefresh: () => void; onAction: (action: string) => void; onSaveNote: () => Promise<void> }) {
  const palette = usePalette(); const [savingNote, setSavingNote] = useState(false); const { session } = useSession(); const user = session?.user || {}; const canAssign = canAccess('USERS', user.role?.permissions || [], user.role?.name || '') && lookups.users.length > 0;
  const actions: { label: string; onPress: () => void; danger?: boolean }[] = [];
  if (module === 'leads') {
    actions.push({ label: 'Change status', onPress: () => onAction('lead-status') }, { label: 'Follow-up', onPress: () => onAction('lead-follow-up') });
    if (canAssign) actions.push({ label: 'Assign', onPress: () => onAction('assign') });
    if (!record.convertedAt && !record.convertedOpportunity && ['QUALIFIED', 'PROPOSAL', 'NEGOTIATION', 'WON'].includes(record.status)) actions.push({ label: 'Convert', onPress: () => onAction('convert') });
  } else if (module === 'activities') {
    if (record.status !== 'IN_PROGRESS' && !['COMPLETED', 'CANCELLED'].includes(record.status)) actions.push({ label: 'Start', onPress: () => onAction('start') });
    if (!['COMPLETED', 'CANCELLED'].includes(record.status)) actions.push({ label: 'Complete', onPress: () => onAction('activity-complete') }, { label: 'Cancel', onPress: () => onAction('cancel'), danger: true });
    if (canAssign) actions.push({ label: 'Assign', onPress: () => onAction('assign') });
  } else if (module === 'tasks') {
    if (!['IN_PROGRESS', 'COMPLETED', 'CANCELLED'].includes(record.status)) actions.push({ label: 'Start', onPress: () => onAction('start') });
    if (!['COMPLETED', 'CANCELLED'].includes(record.status)) actions.push({ label: 'Complete', onPress: () => onAction('complete') }, { label: 'Cancel', onPress: () => onAction('cancel'), danger: true });
    if (canAssign) actions.push({ label: 'Assign', onPress: () => onAction('assign') });
  }
  const canHaveNotes = ['leads', 'contacts', 'companies'].includes(module);
  const relationships: { field: string; moduleKey: string }[] = [
    { field: 'company', moduleKey: 'companies' }, { field: 'contact', moduleKey: 'contacts' }, { field: 'lead', moduleKey: 'leads' },
    { field: 'opportunity', moduleKey: 'opportunities' }, { field: 'convertedOpportunity', moduleKey: 'opportunities' },
  ];
  const relatedLinks = relationships.flatMap(({ field, moduleKey }) => {
    const value = record[field]; const recordId = chooseValue(value);
    return recordId ? [{ field, moduleKey, recordId, title: refLabel(value) || field }] : [];
  });
  return <View style={{ flex: 1 }}><Page style={{ paddingBottom: 0 }}><PageHeader title={titleOf(record)} subtitle={`${dailyModuleTitle(module)} details`} onBack={onBack} right={<Button title="Edit" secondary onPress={onEdit} />} />
    {notice ? <Toast message={notice} onDismiss={() => setNotice('')} /> : null}
    <ScrollView contentContainerStyle={{ gap: 12, paddingBottom: 25 }}>
      <SectionCard style={{ gap: 11 }}><View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Text style={{ color: palette.ink, fontSize: 18, fontWeight: '800' }}>Record information</Text>{record.status ? <StatusBadge label={record.status} /> : null}</View>
        {recordDisplayFields(record).map(([field, value]) => <View key={field} style={{ flexDirection: 'row', gap: 8, borderBottomWidth: 1, borderColor: palette.line, paddingVertical: 7 }}><Text style={{ color: palette.muted, flex: 0.8, textTransform: 'capitalize' }}>{field.replaceAll(/([A-Z])/g, ' $1')}</Text><Text selectable style={{ color: palette.ink, flex: 1, fontWeight: '600' }}>{Array.isArray(value) ? value.join(', ') : value instanceof Object ? refLabel(value) : String(value)}</Text></View>)}
        {module === 'leads' && record.convertedAt ? <Text style={{ color: palette.green, fontWeight: '700' }}>Converted {dateLabel(record.convertedAt)}</Text> : null}
        {loading ? <LoadingState label="Refreshing details…" /> : null}
      </SectionCard>
      {relatedLinks.length || related.contacts.length || related.activities.length || related.tasks.length ? <SectionCard style={{ gap: 8 }}><Text style={{ color: palette.ink, fontSize: 16, fontWeight: '800' }}>Related records</Text>{relatedLinks.map((item) => <Button key={`${item.moduleKey}:${item.recordId}`} title={`Open ${item.field}: ${item.title}`} secondary onPress={() => onNavigateRelated(item.moduleKey, item.recordId)} />)}{related.contacts.map((contact) => <Button key={`contact:${contact._id}`} title={`Open contact: ${titleOf(contact)}`} secondary onPress={() => onNavigateRelated('contacts', String(contact._id || ''))} />)}{related.activities.map((activity) => <Button key={`activity:${activity._id}`} title={`Open activity: ${titleOf(activity)}`} secondary onPress={() => onNavigateRelated('activities', String(activity._id || ''))} />)}{related.tasks.map((task) => <Button key={`task:${task._id}`} title={`Open task: ${titleOf(task)}`} secondary onPress={() => onNavigateRelated('tasks', String(task._id || ''))} />)}</SectionCard> : null}
      {actions.length ? <SectionCard><Text style={{ color: palette.ink, fontSize: 16, fontWeight: '800', marginBottom: 8 }}>Workflow actions</Text><ActionMenu actions={actions} /></SectionCard> : null}
      {canHaveNotes ? <SectionCard style={{ gap: 10 }}><Text style={{ color: palette.ink, fontSize: 16, fontWeight: '800' }}>Notes</Text>{related.notes.map((note) => <Card key={note._id} style={{ padding: 12 }}><Text style={{ color: palette.ink }}>{note.content}</Text><Text style={{ color: palette.muted, fontSize: 11, marginTop: 4 }}>{dateLabel(note.createdAt)}</Text></Card>)}<Field label="Add a note" value={noteText} onChangeText={setNoteText} multiline placeholder="Write a note linked to this record" /><Button title={savingNote ? 'Saving…' : 'Add note'} disabled={!noteText.trim() || savingNote} onPress={async () => { setSavingNote(true); try { await onSaveNote(); } finally { setSavingNote(false); } }} /></SectionCard> : null}
      {canHaveNotes ? <SectionCard style={{ gap: 9 }}><Text style={{ color: palette.ink, fontSize: 16, fontWeight: '800' }}>Activity and communication history</Text>{related.activities.length ? related.activities.map((item) => <Card key={item._id} style={{ padding: 12 }}><Text style={{ color: palette.ink, fontWeight: '700' }}>{item.type} · {item.subject}</Text><Text style={{ color: palette.muted, marginTop: 4 }}>{dateLabel(item.scheduledAt || item.createdAt)} · {item.status}</Text>{item.description ? <Text style={{ color: palette.muted, marginTop: 4 }}>{item.description}</Text> : null}</Card>) : <Text style={{ color: palette.muted }}>No activities are linked to this record yet.</Text>}{related.tasks.map((item) => <Text key={item._id} style={{ color: palette.muted }}>Task · {item.title} · {item.status}</Text>)}</SectionCard> : null}
      <Button title="Refresh record" secondary onPress={onRefresh} /><Button title={`Delete ${dailyModuleTitle(module).toLowerCase()}`} danger onPress={onDelete} />
    </ScrollView>
  </Page><AppNavigation /></View>;
}
