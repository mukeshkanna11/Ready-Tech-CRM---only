import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { activitiesService } from '@/services/activities';
import { crmService } from '@/services/crm';
import { salesService } from '@/services/sales';
import { useSession } from '@/services/session';
import { canAccess, moduleByKey } from '@/config/modules';
import { AppNavigation } from '@/components/navigation';
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, LoadingState, Page, PageHeader, SectionCard, StatusBadge, Toast, usePalette } from '@/components/ui';
import { RecordEditor, seedRecord } from './RecordEditor';
import type { DailyModule } from './RecordEditor';

const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dayKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const listOf = (payload: any) => Array.isArray(payload?.activities) ? payload.activities : [];
const getData = (response: any) => response?.data;
const eventTitle = (event: any) => event.subject || event.type || 'Activity';
const localDayInput = (date: Date) => `${dayKey(date)}T10:00`;

export function CalendarScreen() {
  const palette = usePalette(); const { session } = useSession(); const user = session?.user || {}; const role = user.role?.name || ''; const permissions: string[] | undefined = user.role?.permissions;
  const definition = moduleByKey('calendar'); const enabled = Boolean(definition?.workspaceScopeVerified && user.workspace && canAccess('ACTIVITIES', permissions, role));
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1)); const [selectedDate, setSelectedDate] = useState(() => new Date());
  const [events, setEvents] = useState<any[]>([]); const [lookups, setLookups] = useState<any>({ users: [], leads: [], contacts: [], companies: [], opportunities: [] });
  const [selected, setSelected] = useState<any>(null); const [editor, setEditor] = useState<'create' | 'edit' | null>(null); const [loading, setLoading] = useState(true); const [saving, setSaving] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [confirm, setConfirm] = useState(false);
  const monthDays = useMemo(() => { const start = new Date(month.getFullYear(), month.getMonth(), 1); start.setDate(1 - start.getDay()); return Array.from({ length: 42 }, (_, index) => { const date = new Date(start); date.setDate(start.getDate() + index); return date; }); }, [month]);
  const from = dayKey(monthDays[0]); const to = dayKey(monthDays[41]);
  const load = useCallback(async () => {
    if (!enabled) { setLoading(false); return; }
    setLoading(true); setError('');
    try { const response = await activitiesService.calendar({ from, to }); setEvents(listOf(getData(response))); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load calendar events.'); }
    finally { setLoading(false); }
  }, [enabled, from, to]);
  useEffect(() => { const timeout = setTimeout(() => { void load(); }, 0); return () => clearTimeout(timeout); }, [load]);
  useEffect(() => {
    if (!enabled) return;
    const requests: Promise<unknown>[] = [crmService.leads({ page: 1, limit: 100 }), crmService.contacts({ page: 1, limit: 100 }), crmService.companies({ page: 1, limit: 100 })];
    if (canAccess('USERS', permissions || [], role)) requests.push(crmService.users({ limit: 100, isActive: true })); else requests.push(Promise.resolve(null));
    if (canAccess('OPPORTUNITIES', permissions || [], role)) requests.push(salesService.opportunities({ page: 1, limit: 100 })); else requests.push(Promise.resolve(null));
    Promise.allSettled(requests).then((results) => {
      const list = (index: number, key?: string) => { const result = results[index]; if (result.status !== 'fulfilled') return []; const data = getData(result.value); if (Array.isArray(data)) return data; return key && Array.isArray(data?.[key]) ? data[key] : []; };
      setLookups({ leads: list(0), contacts: list(1), companies: list(2), users: list(3), opportunities: list(4) });
    });
  }, [enabled, permissions, role]);

  const byDay = useMemo(() => { const grouped: Record<string, any[]> = {}; events.forEach((event) => { if (!event.scheduledAt) return; const key = dayKey(new Date(event.scheduledAt)); (grouped[key] ||= []).push(event); }); return grouped; }, [events]);
  const dateEvents = byDay[dayKey(selectedDate)] || [];
  const moveMonth = (delta: number) => { const next = new Date(month.getFullYear(), month.getMonth() + delta, 1); setMonth(next); setSelectedDate(next); };
  const createOnSelectedDay = () => { setSelected(null); setEditor('create'); };
  const saveEvent = async (payload: Record<string, unknown>) => { setSaving(true); try { if (selected?._id && editor === 'edit') await activitiesService.updateActivity(String(selected._id), payload); else await activitiesService.createActivity(payload); setEditor(null); setSelected(null); setNotice('Calendar activity saved.'); await load(); } finally { setSaving(false); } };
  const deleteEvent = async () => { if (!selected?._id) return; setSaving(true); try { await activitiesService.deleteActivity(String(selected._id)); setConfirm(false); setSelected(null); setNotice('Activity deleted.'); await load(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to delete activity.'); } finally { setSaving(false); } };

  if (!canAccess('ACTIVITIES', permissions || [], role)) return <Page><PageHeader title="Calendar" subtitle="Workspace calendar" /><ErrorState title="Access restricted" detail="Your role does not allow access to activities." /><AppNavigation /></Page>;
  if (!definition?.workspaceScopeVerified || !user.workspace) return <Page><PageHeader title="Calendar" subtitle="Workspace calendar" /><ErrorState title={user.workspace ? 'Workspace data access is not verified' : 'No workspace is assigned'} detail={user.workspace ? 'Calendar data remains blocked until activity API scoping is verified.' : 'Ask your administrator to assign this user to a workspace.'} /><AppNavigation /></Page>;
  if (editor) {
    const defaults = editor === 'create' ? seedRecord('activities', undefined) : undefined;
    const initialValues = defaults ? { ...defaults, type: 'MEETING', scheduledAt: localDayInput(selectedDate), assignedTo: user._id || '' } : undefined;
    return <RecordEditor module={'activities' as DailyModule} record={editor === 'edit' ? selected : undefined} initialValues={initialValues} lookups={lookups} onCancel={() => setEditor(null)} onSave={saveEvent} />;
  }

  return <View style={{ flex: 1 }}><Page style={{ paddingBottom: 0 }}>
    <PageHeader title="Calendar" subtitle="Schedule calls, meetings and follow-ups." right={<Button title="+ Event" onPress={createOnSelectedDay} />} />
    {notice ? <Toast message={notice} onDismiss={() => setNotice('')} /> : null}
    <SectionCard style={{ gap: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}><Button title="‹" secondary onPress={() => moveMonth(-1)} /><View style={{ flex: 1, alignItems: 'center' }}><Text style={{ color: palette.ink, fontWeight: '800', fontSize: 18 }}>{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</Text><Text style={{ color: palette.muted, fontSize: 12 }}>{selectedDate.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}</Text></View><Button title="Today" secondary onPress={() => { const now = new Date(); setMonth(new Date(now.getFullYear(), now.getMonth(), 1)); setSelectedDate(now); }} /><Button title="›" secondary onPress={() => moveMonth(1)} /></View>
      <View style={{ flexDirection: 'row' }}>{weekdays.map((day) => <Text key={day} style={{ color: palette.muted, flex: 1, textAlign: 'center', fontSize: 11, fontWeight: '700', paddingVertical: 5 }}>{day}</Text>)}</View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>{monthDays.map((day) => { const key = dayKey(day); const isSelected = key === dayKey(selectedDate); const isCurrent = day.getMonth() === month.getMonth(); const count = byDay[key]?.length || 0; return <Pressable key={key} onPress={() => { setSelectedDate(day); setSelected(null); }} accessibilityRole="button" accessibilityLabel={`${day.toDateString()}${count ? `, ${count} events` : ''}`} style={{ width: `${100 / 7}%`, minHeight: 49, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: isSelected ? palette.navy : 'transparent', borderWidth: isSelected ? 0 : 1, borderColor: isSelected ? palette.navy : 'transparent' }}><Text style={{ color: isSelected ? '#FFFFFF' : isCurrent ? palette.ink : palette.muted, fontWeight: isSelected ? '800' : '500' }}>{day.getDate()}</Text>{count > 0 ? <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: isSelected ? '#A5B4FC' : palette.blue, marginTop: 3 }} /> : null}</Pressable>; })}</View>
    </SectionCard>
    {error ? <ErrorState detail={error} onRetry={() => void load()} /> : loading ? <LoadingState label="Loading calendar…" /> : dateEvents.length ? <ScrollView contentContainerStyle={{ gap: 9, paddingBottom: 22 }}>{dateEvents.map((event) => <Pressable key={event._id} onPress={() => setSelected(event)}><Card style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><View style={{ flex: 1, gap: 5 }}><Text style={{ color: palette.ink, fontWeight: '800' }}>{eventTitle(event)}</Text><Text style={{ color: palette.muted }}>{new Date(event.scheduledAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · {event.type}</Text></View><StatusBadge label={event.status || 'PENDING'} /></Card></Pressable>)}</ScrollView> : <EmptyState title="No activities this day" detail="Select another date or add an activity to this day." action={<Button title="Add activity" onPress={createOnSelectedDay} />} />}
    {selected && !editor ? <SectionCard style={{ gap: 10 }}><View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={{ color: palette.ink, fontWeight: '800', fontSize: 17 }}>{eventTitle(selected)}</Text><StatusBadge label={selected.status || 'PENDING'} /></View><Text style={{ color: palette.muted }}>{selected.type} · {selected.priority} · {selected.scheduledAt ? new Date(selected.scheduledAt).toLocaleString() : 'No date'}</Text>{selected.description ? <Text style={{ color: palette.ink }}>{selected.description}</Text> : null}<View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}><Button title="Edit" secondary onPress={() => setEditor('edit')} /><Button title="Delete" danger onPress={() => setConfirm(true)} /></View></SectionCard> : null}
  </Page><AppNavigation /><ConfirmDialog visible={confirm} title="Delete activity?" message={`Delete “${eventTitle(selected || {})}”?`} confirmLabel={saving ? 'Deleting…' : 'Delete'} destructive onCancel={() => setConfirm(false)} onConfirm={() => void deleteEvent()} /></View>;
}
