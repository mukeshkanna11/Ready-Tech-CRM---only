import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSession } from '@/services/session';
import { canAccess, categories, modules } from '@/config/modules';
import { AppNavigation, ModuleSection } from '@/components/navigation';
import { EmptyState, PageHeader, SearchBar, usePalette } from '@/components/ui';

export default function ModuleDirectoryScreen() {
  const { session } = useSession(); const c = usePalette(); const [search, setSearch] = useState('');
  const user = session?.user || {}; const role = user.role?.name || ''; const permissions = user.role?.permissions;
  const visible = useMemo(() => modules.filter((module) => canAccess(module.permission, permissions || [], role) && `${module.title} ${module.description} ${module.category}`.toLowerCase().includes(search.trim().toLowerCase())), [permissions, role, search]);
  return <View style={{ flex: 1, backgroundColor: c.canvas }}><ScrollView contentContainerStyle={{ width: '100%', maxWidth: 980, alignSelf: 'center', padding: 18, paddingTop: 24, gap: 20 }}>
    <PageHeader eyebrow="Workspace menu" title="All modules" subtitle="Your available CRM tools, organized by workflow." />
    <SearchBar value={search} onChangeText={setSearch} placeholder="Search modules" />
    {categories.filter((item) => item.key !== 'Dashboard').map((category) => <ModuleSection key={category.key} category={category.key as Exclude<typeof category.key, 'Dashboard'>} items={visible.filter((module) => module.category === category.key)} />)}
    {!visible.length ? <EmptyState title="No matching modules" detail="Try another search, or ask your administrator about your role permissions." /> : null}
  </ScrollView><AppNavigation /></View>;
}
