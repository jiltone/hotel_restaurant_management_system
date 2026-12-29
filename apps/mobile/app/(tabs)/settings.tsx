import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ROLE_LABELS } from '@tev/shared';
import { useSession } from '../../lib/session';
import { colors } from '../../lib/theme';

export default function SettingsTab() {
  const { user, apiUrl, deviceId, logout } = useSession();
  return (
    <View style={s.page}>
      <View style={s.card}>
        <Row label="Signed in as" value={user ? `${user.username} (${ROLE_LABELS[user.role]})` : '—'} />
        <Row label="Server" value={apiUrl} />
        <Row label="Device ID" value={deviceId} />
      </View>
      <Pressable style={s.button} onPress={logout}>
        <Text style={s.buttonText}>Sign out</Text>
      </Pressable>
    </View>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={s.row}>
      <Text style={s.label}>{label}</Text>
      <Text style={s.value} selectable>{value}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.mist, padding: 16, gap: 16 },
  card: { backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: colors.line },
  row: { padding: 14, borderBottomWidth: 1, borderBottomColor: colors.line },
  label: { color: colors.muted, fontSize: 13 },
  value: { color: colors.ink, fontSize: 15, marginTop: 2 },
  button: { backgroundColor: '#fff', borderRadius: 8, borderWidth: 1, borderColor: colors.danger, padding: 14, alignItems: 'center' },
  buttonText: { color: colors.danger, fontWeight: '600' },
});
