import { PropsWithChildren } from 'react';
import { Link, usePathname } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { categories, ModuleCategory, ModuleDefinition } from '@/config/modules';
import { Card, usePalette } from '@/components/ui';

const marks: Record<string, string> = { CRM: '◎', Sales: '↗', Activities: '◷', Finance: '$', Analytics: '▥', Administration: '◉', Tools: '⌘' };

export function AppNavigation() {
  const path = usePathname(); const c = usePalette();
  const items = [{ href: '/dashboard', label: 'Home', mark: '⌂' }, { href: '/explore', label: 'Modules', mark: '▦' }];
  return <View style={{ borderTopWidth: 1, borderColor: c.line, backgroundColor: c.paper, paddingHorizontal: 14, paddingTop: 9, paddingBottom: 8 }}><View style={{ width: '100%', maxWidth: 980, alignSelf: 'center', flexDirection: 'row', justifyContent: 'center', gap: 10 }}>{items.map((item) => { const active = path === item.href; return <Link key={item.href} href={item.href as '/dashboard' | '/explore'} asChild><Pressable accessibilityRole="tab" accessibilityState={{ selected: active }} style={{ minWidth: 112, minHeight: 48, borderRadius: 13, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, backgroundColor: active ? c.pale : 'transparent' }}><Text style={{ color: active ? c.blue : c.muted, fontSize: 18 }}>{item.mark}</Text><Text style={{ color: active ? c.blue : c.muted, fontWeight: '700' }}>{item.label}</Text></Pressable></Link>; })}</View></View>;
}

export function ModuleTile({ module }: { module: ModuleDefinition }) {
  const c = usePalette();
  return <Link href={{ pathname: '/module/[key]', params: { key: module.key } }} asChild><Pressable accessibilityRole="button" style={({ pressed }) => ({ opacity: pressed ? 0.82 : 1 })}><Card style={{ minHeight: 112, flexDirection: 'row', alignItems: 'center', gap: 13 }}><View style={{ width: 43, height: 43, borderRadius: 14, backgroundColor: c.pale, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: c.blue, fontSize: 20, fontWeight: '800' }}>{marks[module.category] || '•'}</Text></View><View style={{ flex: 1, gap: 4 }}><Text style={{ color: c.ink, fontWeight: '700', fontSize: 15 }}>{module.title}</Text><Text numberOfLines={2} style={{ color: c.muted, lineHeight: 18, fontSize: 12 }}>{module.description}</Text></View><Text style={{ color: c.blue, fontSize: 22 }}>›</Text></Card></Pressable></Link>;
}

export function ModuleSection({ category, items, children }: PropsWithChildren<{ category: ModuleCategory; items: ModuleDefinition[] }>) {
  const c = usePalette(); const meta = categories.find((item) => item.key === category);
  if (!items.length && !children) return null;
  return <View style={{ gap: 11 }}><View style={{ gap: 3 }}><Text style={{ color: c.ink, fontSize: 19, fontWeight: '800' }}>{meta?.title || category}</Text><Text style={{ color: c.muted, fontSize: 12 }}>{meta?.description}</Text></View><View style={{ gap: 10 }}>{children}{items.map((module) => <ModuleTile key={module.key} module={module} />)}</View></View>;
}
