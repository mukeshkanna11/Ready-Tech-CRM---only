import { Stack, useRouter, useSegments } from 'expo-router';
import { useEffect } from 'react';
import { SessionProvider, useSession } from '@/services/session';
import { configureApi } from '@/services/api';
import { usePalette } from '@/components/ui';


function RouteGuard() {
  const { session, ready, signOut, updateTokens } = useSession();
  const palette = usePalette();
  const router = useRouter();
  const segments = useSegments();
  useEffect(() => {
    configureApi(session?.accessToken || null, session?.refreshToken || null, () => { void signOut(); }, (accessToken, refreshToken) => { void updateTokens({ accessToken, refreshToken }); });
  }, [session, signOut, updateTokens]);
  useEffect(() => {
    if (!ready) return;
    const inAuth = segments[0] === '(auth)';
    if (!session && !inAuth) router.replace('/login');
    else if (session && inAuth) router.replace('/dashboard');
  }, [ready, session, segments, router]);
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: palette.canvas }, animation: 'fade' }} />;
}
export default function RootLayout() { return <SessionProvider><RouteGuard /></SessionProvider>; }







