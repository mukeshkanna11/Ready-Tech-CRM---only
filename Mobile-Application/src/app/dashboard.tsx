import { useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { api } from '@/services/api';
import { useSession } from '@/services/session';
import { canAccess, categories, modules } from '@/config/modules';
import { AppNavigation, ModuleSection } from '@/components/navigation';
import { Button, Card, ConfirmDialog, EmptyState, PageHeader, usePalette } from '@/components/ui';
import DashboardDataPanel from '@/features/phase3/DashboardDataPanel';

export default function DashboardScreen() {
  const { session, signOut } = useSession(); const router = useRouter(); const c = usePalette();
  const [confirmLogout, setConfirmLogout] = useState(false); const [signingOut, setSigningOut] = useState(false);
  const user = session?.user || {}; const role = user.role?.name || ''; const permissions = user.role?.permissions;
  const accessible = useMemo(() => modules.filter((item) => canAccess(item.permission, permissions || [], role)), [permissions, role]);
  const dashboardAllowed = canAccess('DASHBOARD', permissions || [], role);
  const logout = async () => { setSigningOut(true); try { await api('/auth/mobile/logout', { method: 'POST', retry: false }); } catch { /* Clear the local session even if the server is unavailable. */ } await signOut(); setSigningOut(false); setConfirmLogout(false); router.replace('/login'); };
  return <View style={{ flex: 1, backgroundColor: c.canvas }}>
    <ScrollView contentContainerStyle={{ width: '100%', maxWidth: 980, alignSelf: 'center', padding: 18, paddingTop: 24, gap: 20 }}>
      <PageHeader eyebrow="ReadyTech CRM" title={`Good to see you, ${user.name?.split(' ')[0] || 'there'}`} subtitle={user.workspace?.name || 'Your workspace tools'} right={<Button title="Sign out" secondary onPress={() => setConfirmLogout(true)} />} />
      <Card style={{ backgroundColor: c.navy, borderColor: c.navy, padding: 20, gap: 8 }}><Text style={{ color: '#A5B4FC', fontSize: 11, fontWeight: '800', letterSpacing: 1.3 }}>WORKSPACE OVERVIEW</Text><Text style={{ color: '#FFFFFF', fontSize: 19, fontWeight: '800' }}>{dashboardAllowed ? 'Your CRM workspace is ready' : 'Workspace access is limited'}</Text><Text style={{ color: '#CBD5E1', lineHeight: 20 }}>{dashboardAllowed ? 'Workspace summaries are loaded from your authenticated CRM session.' : 'Your role can still open the modules listed below.'}</Text></Card>
      {dashboardAllowed ? <DashboardDataPanel /> : null}
      {categories.filter((item) => item.key !== 'Dashboard').map((category) => <ModuleSection key={category.key} category={category.key as Exclude<typeof category.key, 'Dashboard'>} items={accessible.filter((module) => module.category === category.key)} />)}
      {!accessible.length ? <EmptyState title="No modules available" detail="Your account does not currently have permissions for these modules. Contact your administrator." /> : null}
    </ScrollView>
    <AppNavigation />
    <ConfirmDialog visible={confirmLogout} title="Sign out?" message="You will need to sign in again to access this workspace." confirmLabel={signingOut ? 'Signing out…' : 'Sign out'} destructive onCancel={() => setConfirmLogout(false)} onConfirm={() => void logout()} />
  </View>;
}












