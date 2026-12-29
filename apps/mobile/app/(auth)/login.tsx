import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSession } from '../../lib/session';
import { colors } from '../../lib/theme';

export default function Login() {
  const { login, apiUrl, setApiUrl } = useSession();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [url, setUrl] = useState(apiUrl);
  const [showServer, setShowServer] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError(null);
    if (url !== apiUrl) await setApiUrl(url);
    const err = await login(username.trim(), password);
    setBusy(false);
    if (err) setError(err);
  }

  return (
    <KeyboardAvoidingView style={s.page} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={s.card}>
        <View style={s.mark}>
          <Text style={s.markText}>TE</Text>
        </View>
        <Text style={s.title}>Thattagala Ella</Text>
        <Text style={s.sub}>Owner app</Text>

        <TextInput style={s.input} placeholder="Username" autoCapitalize="none" autoCorrect={false} value={username} onChangeText={setUsername} />
        <TextInput style={s.input} placeholder="Password" secureTextEntry value={password} onChangeText={setPassword} onSubmitEditing={submit} />
        {showServer && (
          <TextInput style={s.input} placeholder="API address" autoCapitalize="none" autoCorrect={false} value={url} onChangeText={setUrl} />
        )}
        {error && <Text style={s.error}>{error}</Text>}
        <Pressable style={[s.button, (busy || !username || !password) && s.disabled]} disabled={busy || !username || !password} onPress={submit}>
          <Text style={s.buttonText}>{busy ? 'Signing in…' : 'Sign in'}</Text>
        </Pressable>
        <Pressable onPress={() => setShowServer(!showServer)}>
          <Text style={s.link}>{showServer ? 'Hide server address' : 'Server address'}</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.forest, justifyContent: 'center', padding: 24 },
  card: { backgroundColor: '#fff', borderRadius: 16, padding: 24, gap: 12 },
  mark: { width: 56, height: 56, borderRadius: 12, backgroundColor: colors.forest, alignSelf: 'center', alignItems: 'center', justifyContent: 'center' },
  markText: { color: '#fff', fontWeight: '700', fontSize: 22 },
  title: { fontSize: 24, fontWeight: '600', textAlign: 'center', color: colors.ink },
  sub: { textAlign: 'center', color: colors.muted, marginBottom: 8 },
  input: { borderWidth: 1, borderColor: colors.line, borderRadius: 8, padding: 12, fontSize: 16 },
  error: { color: colors.danger },
  button: { backgroundColor: colors.forest, borderRadius: 8, padding: 14, alignItems: 'center' },
  disabled: { opacity: 0.5 },
  buttonText: { color: '#fff', fontWeight: '600', fontSize: 16 },
  link: { color: colors.forest2, textAlign: 'center', marginTop: 4 },
});
