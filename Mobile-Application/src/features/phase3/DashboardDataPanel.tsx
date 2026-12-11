import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { api } from '@/services/api';
import { useSession } from '@/services/session';
import { canAccess } from '@/config/modules';
import { Button, Card, EmptyState, ErrorState, LoadingState, StatCard, usePalette } from '@/components/ui';

type Row = Record<string, any>;
const NO_PERMISSIONS: string[] = [];
const unwrap = (value: any) => value?.data ?? value;
const label = (value: any) => value == null || value === '' ? '—' : typeof value === 'object' ? value.name || value.title || value.email || value._id || JSON.stringify(value) : String(value);
const title = (key: string) => key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ').replace(/^./, (s) => s.toUpperCase());
const money = (n: unknown) => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(n) || 0);
const summaryArrays = (data: any) => data && typeof data === 'object' ? Object.entries(data).filter(([, value]) => Array.isArray(value)) as [string, Row[]][] : [];

export default function DashboardDataPanel() {
  const c = usePalette(); const { session } = useSession();
  const dashboardAllowed = canAccess('DASHBOARD', session?.user?.role?.permissions || [], session?.user?.role?.name || '');
  const [data, setData] = useState<Row | null>(null); const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const [recent, setRecent] = useState<Row>({});
  const permissions = session?.user?.role?.permissions || NO_PERMISSIONS; const roleName = session?.user?.role?.name || '';
  const load = useCallback(async () => { if (!dashboardAllowed || !session?.user?.workspace) { setLoading(false); return; } setLoading(true); setError(''); try { const result = unwrap(await api('/dashboard')) as Row; setData(result); const recentResults = await Promise.all([canAccess('LEADS', permissions, roleName) ? api('/leads', { params: { limit: 5 } }).then(unwrap).catch(() => []) : Promise.resolve([]), canAccess('OPPORTUNITIES', permissions, roleName) ? api('/opportunities', { params: { limit: 5 } }).then(unwrap).catch(() => []) : Promise.resolve([]), canAccess('ACTIVITIES', permissions, roleName) ? api('/activities', { params: { limit: 5 } }).then(unwrap).catch(() => []) : Promise.resolve([])]); setRecent({ leads: Array.isArray(recentResults[0]) ? recentResults[0] : [], opportunities: Array.isArray(recentResults[1]) ? recentResults[1] : [], activities: Array.isArray(recentResults[2]) ? recentResults[2] : [] }); } catch (e: any) { setError(e.message || 'Unable to load dashboard'); } finally { setLoading(false); } }, [dashboardAllowed, session?.user?.workspace, permissions, roleName]);
  useEffect(() => { const timer = setTimeout(() => void load(), 0); return () => clearTimeout(timer); }, [load]);
  if (!dashboardAllowed) return <Card><Text style={{ color: c.ink, fontWeight: '700' }}>Dashboard access is not granted to your role.</Text></Card>;
  if (loading) return <LoadingState label="Loading workspace dashboard…" />;
  if (error) return <ErrorState title="Dashboard unavailable" detail={error} onRetry={() => void load()} />;
  if (!data) return <EmptyState title="No dashboard data" detail="The dashboard endpoint returned no workspace summary." />;
  const counts = data.counts || {};
  const cards = [['Leads', counts.leads], ['Contacts', counts.contacts], ['Companies', counts.companies], ['Opportunities', counts.opportunities], ['Pending tasks', counts.pendingTasks], ['Quotation value', money(data.quotationValue)], ['Billed', money(data.invoiceValue?.billed)], ['Paid', money(data.invoiceValue?.paid)]];
  return <View style={{ gap: 12 }}><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>{cards.map(([name, value]) => <StatCard key={String(name)} label={String(name)} value={value ?? '—'} />)}</View>{summaryArrays(data).map(([name, rows]) => <Card key={name}><Text style={{ color: c.ink, fontWeight: '800', fontSize: 16 }}>{title(name)}</Text>{rows.map((row, index) => { const amount = Number(row.count ?? row.value) || 0; const max = Math.max(...rows.map((item) => Number(item.count ?? item.value) || 0), 1); return <View key={`${row._id || row.name || 'row'}-${index}`} style={{ paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: c.line, gap: 4 }}><View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={{ color: c.muted }}>{label(row.name || row._id || row.stage)}</Text><Text style={{ color: c.ink }}>{row.count ?? row.value ?? ''}</Text></View><View style={{ height: 6, borderRadius: 4, backgroundColor: c.line, overflow: 'hidden' }}><View style={{ height: 6, width: `${Math.max(0, Math.min(100, amount / max * 100))}%`, backgroundColor: c.blue }} /></View></View>; })}</Card>)}{Object.entries(recent).filter(([, rows]) => Array.isArray(rows) && rows.length).map(([name, rows]) => <Card key={name}><Text style={{ color: c.ink, fontWeight: '800', fontSize: 16 }}>Recent {title(name)}</Text>{(rows as Row[]).slice(0, 5).map((row, i) => <Text key={row._id || i} style={{ color: c.muted, paddingVertical: 5 }}>{label(row.name || row.title || row.subject || row.email || row._id)}</Text>)}</Card>)}<Button title="Refresh dashboard" secondary onPress={() => void load()} /></View>;
}
