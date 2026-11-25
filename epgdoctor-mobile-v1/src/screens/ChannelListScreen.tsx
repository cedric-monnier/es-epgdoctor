import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Image, RefreshControl, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { ApiError, listSources } from '../api/client';
import type { Source } from '../api/types';
import { useAuth } from '../auth/AuthContext';

type Props = NativeStackScreenProps<RootStackParamList, 'ChannelList'>;

// Same "il y a Nh/Nj" relative-time convention as the web app's own
// fmtRelativeSince (client/channels.js) — kept consistent rather than
// inventing a different phrasing for the same data on mobile.
function relativeSince(iso: string | null): string {
  if (!iso) return 'jamais vérifiée';
  const ms = Date.now() - Date.parse(iso);
  if (Number.isNaN(ms)) return 'jamais vérifiée';
  const mins = Math.round(ms / 60000);
  if (mins < 1) return 'à l\u2019instant';
  if (mins < 60) return `il y a ${mins} min`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `il y a ${hours}h`;
  const days = Math.round(hours / 24);
  return `il y a ${days}j`;
}

// Same real 24h threshold as the web app's own isChannelStale
// (client/channels.js), for the same real reason: flag a channel
// that hasn't genuinely refreshed recently.
function isStale(iso: string | null): boolean {
  if (!iso) return true;
  const ms = Date.now() - Date.parse(iso);
  return Number.isNaN(ms) || ms > 24 * 60 * 60 * 1000;
}

export default function ChannelListScreen({ navigation }: Props) {
  const { logout } = useAuth();
  const [sources, setSources] = useState<Source[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    isRefresh ? setRefreshing(true) : setLoading(true);
    setError(null);
    try {
      const { sources: fetched } = await listSources();
      // Same real filter as the web app's own channel picker — a
      // source without a channelId yet (never successfully checked)
      // has nothing for the Analyse screens to query against.
      setSources(fetched.filter((s) => s.channelId));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Erreur de chargement.');
    } finally {
      isRefresh ? setRefreshing(false) : setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color="#00114A" />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {error ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}
      <FlatList
        data={sources}
        keyExtractor={(item) => item.id}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} />}
        showsVerticalScrollIndicator
        indicatorStyle="black"
        ListEmptyComponent={
          <View style={styles.centered}>
            <Text style={styles.emptyText}>Aucune chaîne mémorisée.</Text>
          </View>
        }
        renderItem={({ item }) => (
          <TouchableOpacity
            style={[styles.row, isStale(item.lastCheckedAt) && styles.rowStale]}
            onPress={() => navigation.navigate('ChannelDetail', { source: item })}
          >
            <View style={styles.logoWrap}>
              {item.logoUrl ? <Image source={{ uri: item.logoUrl }} style={styles.logo} /> : <View style={styles.logoPlaceholder} />}
            </View>
            <View style={styles.rowBody}>
              <Text style={styles.rowName} numberOfLines={1}>{item.name}</Text>
              <Text style={styles.rowMeta}>{relativeSince(item.lastCheckedAt)}</Text>
            </View>
            {item.hasErrors ? <View style={styles.errorDot} /> : null}
          </TouchableOpacity>
        )}
      />
      <TouchableOpacity style={styles.logoutButton} onPress={logout}>
        <Text style={styles.logoutText}>Déconnexion</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f6f7fb' },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  errorBanner: { backgroundColor: '#fbeaea', padding: 12 },
  errorText: { color: '#c0392b', fontSize: 13 },
  emptyText: { color: '#5b6270', fontSize: 14, marginTop: 40 },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#e7e9f2' },
  // Same real 24h threshold as isStale() above — applied to the whole
  // row (border-left spanning its full height), same as the web's
  // own .channel-row.stale (styles.js). Cédric, 2026-08-29: "sur le
  // web on a un indicateur ornge [...] il n'est pas affiché sur
  // mobile" — it WAS in the code, but on the small 40px logo circle
  // instead (border-radius clips a left border into something nearly
  // invisible) — moved to the real row itself, matching the web.
  rowStale: { borderLeftWidth: 3, borderLeftColor: '#c9820a', paddingLeft: 13 },
  logoWrap: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#e7e9f2', overflow: 'hidden', marginRight: 12 },
  logo: { width: '100%', height: '100%' },
  logoPlaceholder: { width: '100%', height: '100%', backgroundColor: '#e7e9f2' },
  rowBody: { flex: 1 },
  rowName: { fontSize: 15, fontWeight: '600', color: '#00114A' },
  rowMeta: { fontSize: 12.5, color: '#5b6270', marginTop: 2 },
  errorDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#c0392b', marginLeft: 8 },
  logoutButton: { padding: 16, alignItems: 'center' },
  logoutText: { color: '#5b6270', fontSize: 13 },
});
