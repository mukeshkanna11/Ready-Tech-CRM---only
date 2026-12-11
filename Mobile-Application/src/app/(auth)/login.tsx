import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text } from 'react-native';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { api } from '@/services/api';
import { useSession } from '@/services/session';
import { Button, Card, Field, Page, usePalette } from '@/components/ui';

export default function LoginScreen() {
  const palette = usePalette();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { signIn } = useSession();
  const router = useRouter();
  const submit = async () => {
    setError('');
    if (!email.trim() || !password) { setError('Enter your work email and password.'); return; }
    setBusy(true);
    try {
      const response = await api('/auth/mobile/login', { method: 'POST', body: { email: email.trim(), password, deviceName: Platform.OS === 'ios' ? 'iPhone or iPad' : Platform.OS === 'android' ? 'Android device' : 'Web' } });
      const data = response.data as any;
      if (!data?.accessToken || !data?.refreshToken || !data?.user) throw Error('The server returned an incomplete sign-in response.');
      await signIn(data);
      router.replace('/dashboard');
    } catch (e: any) { setError(e.message || 'Unable to sign in.'); }
    finally { setBusy(false); }
  };
  return <KeyboardAvoidingView style={{ flex: 1, backgroundColor: palette.canvas }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}><ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }} keyboardShouldPersistTaps="handled"><Page style={{ justifyContent: 'center', width: '100%', maxWidth: 520, alignSelf: 'center' }}><Image source={require('@/assets/images/readytech-logo.png')} contentFit="contain" style={{ width: 190, height: 110, alignSelf: 'center', backgroundColor: palette.navy, borderRadius: 16 }} /><Text style={{ color: palette.blue, fontSize: 12, fontWeight: '800', letterSpacing: 2 }}>READYTECH CRM</Text><Text style={{ fontSize: 32, fontWeight: '800', color: palette.ink }}>Welcome back</Text><Text style={{ fontSize: 15, color: palette.muted, lineHeight: 23 }}>Sign in with your workspace account.</Text><Card style={{ gap: 16, marginTop: 10 }}><Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" /><Field label="Password" value={password} onChangeText={setPassword} secureTextEntry /><Text accessibilityLiveRegion="polite" style={{ color: palette.red }}>{error}</Text><Button title={busy ? 'Signing in…' : 'Sign in securely'} onPress={() => void submit()} disabled={busy} /></Card><Text style={{ fontSize: 12, color: palette.muted, textAlign: 'center' }}>Your session is stored securely on this device.</Text></Page></ScrollView></KeyboardAvoidingView>;
}
