import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ApiError, getChannelHeatmap } from '../../api/client';
import type { Heatmap } from '../../api/types';

type Metric = 'density' | 'freshness' | 'quality';

const METRIC_LABELS: Record<Metric, string> = {
  density: 'Densité',
  freshness: 'Fraîcheur',
  quality: 'Qualité',
};

function mondayOf(d: Date): Date {
  const day = d.getUTCDay();
  const daysSinceMonday = day === 0 ? 6 : day - 1;
  const monday = new Date(d);
  monday.setUTCHours(0, 0, 0, 0);
  monday.setUTCDate(monday.getUTCDate() - daysSinceMonday);
  return monday;
}

function cellColor(value: number | null): string {
  if (value == null) return '#e7e9f2';
  const t = Math.max(0, Math.min(100, value)) / 100;
  const r = Math.round(230 + (0 - 230) * t);
  const g = Math.round(233 + (17 - 233) * t);
  const b = Math.round(242 + (74 - 242) * t);
  return `rgb(${r},${g},${b})`;
}

// heatmap.days arrives as an already-formatted full label from the
// backend (e.g. "Lun 24 août", lib/heatmap.js's own fmtDayLabel) —
// too long for a narrow 7-column header, so only the day abbreviation
// and the date number are kept here, the month dropped (redundant
// once the week nav above already states the range).
function parseDayLabel(label: string): { dow: string; dom: string } {
  const parts = label.split(' ');
  return { dow: parts[0] ?? '', dom: parts[1] ?? '' };
}

// Cédric, 2026-08-29, real device screenshot: the previous layout put
// 24 hours across as columns — on a narrow phone screen this either
// forced tiny, hard-to-read cells or ran off the right edge with no
// visible hint that more existed off-screen ("heatmap est incomplet
// et affichage inutilisable"). Rotated: days across (only 7 — fits
// the full screen width with real touch-sized cells, no horizontal
// scroll needed at all) and hours down the vertical axis (24 — a
// plain, familiar vertical scroll, the one gesture mobile users
// already expect over a long list). Same real data, same 3 metrics,
// genuinely re-thought for a narrow vertical screen rather than the
// web's wide layout ported as-is.
export default function HeatmapView({ channelId }: { channelId: string }) {
  const [weekStart, setWeekStart] = useState(() => mondayOf(new Date()));
  const [metric, setMetric] = useState<Metric>('density');
  const [heatmap, setHeatmap] = useState<Heatmap | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { heatmap: fetched } = await getChannelHeatmap({ channelId, weekStart: weekStart.toISOString() });
      setHeatmap(fetched);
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
        <TouchableOpacity style={styles.navButton} onPress={() => setWeekStart((d) => new Date(d.getTime() + 7 * 24 * 60 * 60 * 1000))}>
          <Text style={styles.navButtonText}>Semaine {'\u2192'}</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.metricRow}>
        {(Object.keys(METRIC_LABELS) as Metric[]).map((m) => (
          <TouchableOpacity key={m} style={[styles.metricButton, metric === m && styles.metricButtonActive]} onPress={() => setMetric(m)}>
            <Text style={[styles.metricButtonText, metric === m && styles.metricButtonTextActive]}>{METRIC_LABELS[m]}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator color="#00114A" />
        </View>
      ) : error ? (
        <View style={styles.centered}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : heatmap ? (
        <>
          {/* Cédric, 2026-08-29, real device screenshot: the 7 day
              columns rendered stacked vertically instead of side by
              side — stickyHeaderIndices on the ScrollView is the
              likely real cause (its own internal wrapper can break a
              sticky child's own flexDirection on some RN versions).
              Rather than keep debugging that blind, moved the header
              row entirely OUTSIDE the ScrollView instead — a real
              fixed element above it, same pattern already used for
              the tab bar in ChannelDetailScreen. Simpler, and no
              longer depends on stickyHeaderIndices' own behavior at
              all; only the 24 hour rows scroll underneath now. */}
          <View style={styles.headerRow}>
            <View style={styles.hourLabelSpacer} />
            {heatmap.days.map((label) => {
              const { dow, dom } = parseDayLabel(label);
              return (
                <View key={label} style={styles.dayHeaderCell}>
                  <Text style={styles.dayHeaderDow}>{dow}</Text>
                  <Text style={styles.dayHeaderDom}>{dom}</Text>
                </View>
              );
            })}
          </View>
          <ScrollView style={styles.grid}>
            {Array.from({ length: 24 }, (_, h) => (
              <View key={h} style={styles.gridRow}>
                <Text style={styles.hourLabel}>{String(h).padStart(2, '0')}</Text>
                {heatmap.days.map((_, d) => (
                  <View key={d} style={[styles.cell, { backgroundColor: cellColor(heatmap[metric][d][h]) }]} />
                ))}
              </View>
            ))}
          </ScrollView>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  navRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#e7e9f2', backgroundColor: '#fff' },
  navButton: { paddingVertical: 6, paddingHorizontal: 10, borderRadius: 6, borderWidth: 1, borderColor: '#e7e9f2' },
  navButtonText: { fontSize: 12.5, fontWeight: '600', color: '#00114A' },
  metricRow: { flexDirection: 'row', paddingHorizontal: 12, paddingVertical: 8, gap: 8, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#e7e9f2' },
  metricButton: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 20, backgroundColor: '#f6f7fb' },
  metricButtonActive: { backgroundColor: '#00114A' },
  metricButtonText: { fontSize: 12.5, fontWeight: '600', color: '#5b6270' },
  metricButtonTextActive: { color: '#fff' },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingTop: 40 },
  errorText: { color: '#c0392b', fontSize: 13 },
  grid: { flex: 1 },
  headerRow: { flexDirection: 'row', backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#e7e9f2', paddingVertical: 6 },
  hourLabelSpacer: { width: 32 },
  dayHeaderCell: { flex: 1, alignItems: 'center' },
  dayHeaderDow: { fontSize: 11, fontWeight: '700', color: '#00114A' },
  dayHeaderDom: { fontSize: 10, color: '#8b93a8' },
  gridRow: { flexDirection: 'row', alignItems: 'center', height: 28 },
  hourLabel: { width: 32, fontSize: 10.5, color: '#8b93a8', textAlign: 'center' },
  cell: { flex: 1, height: 24, marginHorizontal: 1, borderRadius: 3 },
});
