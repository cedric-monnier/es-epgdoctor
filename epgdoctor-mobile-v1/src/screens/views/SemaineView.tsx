import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, SectionList, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ApiError, getChannelHistory } from '../../api/client';
import type { Program } from '../../api/types';

const WEEK_HISTORY_LIMIT = 5000; // same cap the backend's own week view uses (routes/programs.js, HEATMAP_QUERY_LIMIT)

// Monday 00:00 UTC of the week containing `d` — same convention as
// the backend's own snapToMondayMs (routes/programs.js), computed
// client-side here since this view picks its own week_start rather
// than the backend snapping an arbitrary date for it.
function mondayOf(d: Date): Date {
  const day = d.getUTCDay();
  const daysSinceMonday = day === 0 ? 6 : day - 1;
  const monday = new Date(d);
  monday.setUTCHours(0, 0, 0, 0);
  monday.setUTCDate(monday.getUTCDate() - daysSinceMonday);
  return monday;
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

function fmtDayHeader(d: Date): string {
  return d.toLocaleDateString('fr-FR', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'UTC' });
}

interface DaySection {
  title: string;
  data: Program[];
}

export default function SemaineView({ channelId }: { channelId: string }) {
  const [weekStart, setWeekStart] = useState(() => mondayOf(new Date()));
  const [sections, setSections] = useState<DaySection[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const since = weekStart.toISOString();
      const until = new Date(weekStart.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
      const { programs, truncated: wasTruncated } = await getChannelHistory({ channelId, since, until, limit: WEEK_HISTORY_LIMIT });
      setTruncated(wasTruncated);

      // Group into one section per real day (Monday..Sunday), even
      // days with zero programs — an empty day is still real,
      // informative content (nothing aired, or nothing recorded),
      // not something to silently collapse out of the list.
      const byDay = new Map<string, Program[]>();
      for (let i = 0; i < 7; i++) {
        const d = new Date(weekStart.getTime() + i * 24 * 60 * 60 * 1000);
        byDay.set(d.toISOString().slice(0, 10), []);
      }
      for (const p of programs) {
        const key = p.start.slice(0, 10);
        if (byDay.has(key)) byDay.get(key)!.push(p);
      }
      const built: DaySection[] = Array.from(byDay.entries()).map(([key, items]) => ({
        title: fmtDayHeader(new Date(`${key}T00:00:00.000Z`)),
        data: items.sort((a, b) => Date.parse(a.start) - Date.parse(b.start)),
      }));
      setSections(built);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Erreur de chargement.');
    } finally {
      setLoading(false);
    }
  }, [channelId, weekStart]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <View style={styles.container}>
      <View style={styles.navRow}>
        <TouchableOpacity style={styles.navButton} onPress={() => setWeekStart((d) => new Date(d.getTime() - 7 * 24 * 60 * 60 * 1000))}>
          <Text style={styles.navButtonText}>{'\u2190'} Semaine</Text>
        </TouchableOpacity>
        <Text style={styles.weekLabel}>{fmtDayHeader(weekStart)}</Text>
        <TouchableOpacity style={styles.navButton} onPress={() => setWeekStart((d) => new Date(d.getTime() + 7 * 24 * 60 * 60 * 1000))}>
          <Text style={styles.navButtonText}>Semaine {'\u2192'}</Text>
        </TouchableOpacity>
      </View>
      {truncated ? (
        <View style={styles.warnBanner}>
          <Text style={styles.warnText}>Volume important — certains programmes de cette semaine ne sont pas affichés.</Text>
        </View>
      ) : null}

      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator color="#00114A" />
        </View>
      ) : error ? (
        <View style={styles.centered}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(item, idx) => `${item.start}-${idx}`}
          renderSectionHeader={({ section }) => <Text style={styles.dayHeader}>{section.title}</Text>}
          renderItem={({ item }) => (
            <View style={[styles.row, item.has_error && styles.rowError]}>
              <View style={styles.thumbWrap}>
                {item.image_url ? <Image source={{ uri: item.image_url }} style={styles.thumb} /> : <View style={styles.thumbEmpty} />}
              </View>
              <Text style={styles.rowTime}>{fmtTime(item.start)}</Text>
              <Text style={styles.rowTitle} numberOfLines={1}>{item.title}</Text>
            </View>
          )}
          renderSectionFooter={({ section }) => (section.data.length === 0 ? <Text style={styles.emptyDay}>Aucun programme enregistré</Text> : null)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  navRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#e7e9f2', backgroundColor: '#fff' },
  navButton: { paddingVertical: 6, paddingHorizontal: 10, borderRadius: 6, borderWidth: 1, borderColor: '#e7e9f2' },
  navButtonText: { fontSize: 12.5, fontWeight: '600', color: '#00114A' },
  weekLabel: { fontSize: 12, color: '#5b6270' },
  warnBanner: { backgroundColor: '#fdf3e3', padding: 10 },
  warnText: { color: '#c9820a', fontSize: 12 },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingTop: 40 },
  errorText: { color: '#c0392b', fontSize: 13 },
  dayHeader: { fontSize: 12.5, fontWeight: '700', color: '#00114A', textTransform: 'capitalize', paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6, backgroundColor: '#f6f7fb' },
  emptyDay: { fontSize: 12.5, color: '#8b93a8', fontStyle: 'italic', paddingHorizontal: 16, paddingVertical: 8 },
  row: { flexDirection: 'row', paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#f0f1f5', backgroundColor: '#fff', alignItems: 'center' },
  rowError: { backgroundColor: '#fdf3f3' },
  // Cédric, 2026-08-29: "pareille sur la vue semaine" — same 36x36
  // thumbnail as FriseView, before the time, for real consistency
  // between the two program-list views.
  thumbWrap: { width: 36, height: 36, borderRadius: 6, overflow: 'hidden', marginRight: 10, backgroundColor: '#e7e9f2' },
  thumb: { width: '100%', height: '100%' },
  thumbEmpty: { width: '100%', height: '100%', backgroundColor: '#e7e9f2' },
  rowTime: { width: 50, fontSize: 12.5, fontWeight: '600', color: '#00114A' },
  rowTitle: { flex: 1, fontSize: 13.5, color: '#00114A' },
});
