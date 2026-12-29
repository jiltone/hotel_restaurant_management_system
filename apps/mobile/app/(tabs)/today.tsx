import { useCallback, useEffect, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ROLE_LABELS, type Settings } from '@tev/shared';
import { useSession } from '../../lib/session';
import { colors } from '../../lib/theme';

/** Owner dashboard. Live figures arrive in Phase 6; today it proves the connection. */
export default function Today() {
  const { user, client } = useSession();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setSettings(await client.get<Settings>('/settings'));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Cannot reach the server');
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!user) return null;
  const isOwnerApp = user.role === 'owner' || user.role === 'manager';

  return (
    <ScrollView
      style={{ backgroundColor: colors.mist }}
      contentContainerStyle={s.page}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
    >
      <Text style={s.hello}>Hello, {user.fullName ?? user.username}</Text>
      <Text style={s.muted}>
        {ROLE_LABELS[user.role]} · {settings?.property_name ?? '…'}
      </Text>
      {!isOwnerApp && <Text style={s.warn}>This app is meant for the owner and managers. Use the desktop app at the villa.</Text>}
      {error && <Text style={s.error}>{error}</Text>}

      <View style={s.grid}>
        <Card label="Revenue today" value="—" note="Phase 6" />
        <Card label="Occupancy" value="—" note="Phase 6" />
        <Card label="Arrivals / departures" value="—" note="Phase 2" />
        <Card label="Low stock alerts" value="—" note="Phase 4" />
        <Card label="Service charge" value={settings ? `${settings.service_charge_pct}%` : '—'} />
        <Card label="Check-in / out" value={settings ? `${settings.check_in_time} / ${settings.check_out_time}` : '—'} />
      </View>
    </ScrollView>
  );
}

function Card({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <View style={s.card}>
      <Text style={s.cardLabel}>{label}</Text>
      <Text style={[s.cardValue, note ? { color: colors.muted } : null]}>{value}</Text>
      {note && <Text style={s.note}>{note}</Text>}
    </View>
  );
}

const s = StyleSheet.create({
  page: { padding: 16, gap: 8 },
  hello: { fontSize: 24, fontWeight: '600', color: colors.ink },
  muted: { color: colors.muted },
  warn: { color: '#b7791f', marginTop: 8 },
  error: { color: colors.danger, marginTop: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 12 },
  card: { backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: colors.line, padding: 14, width: '47%' },
  cardLabel: { color: colors.muted, fontSize: 13 },
  cardValue: { fontSize: 20, fontWeight: '600', marginTop: 6, color: colors.ink },
  note: { fontSize: 11, color: colors.muted, marginTop: 4 },
});
