import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ApiError, getChannelAdLoadBreaks, getChannelHistory } from '../../api/client';
import type { AdLoadBreak, Program } from '../../api/types';

const WINDOW_HOURS = 6; // one screen's worth — matches roughly what the web app's own Frise shows before scrolling

function fmtTime(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

function fmtDay(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' });
}

// Cédric, 2026-08-29: "dans frise il faut mettre une survisualisation
// sur le programme en cours (correspondant à l'heure actuelle)."
// Real, not just "the first row" — only true when the visible window
// genuinely contains this exact moment, which isn't always the case
// once someone has navigated away via Précédent/Suivant.
function isCurrentlyAiring(program: Program): boolean {
  const now = Date.now();
  const startMs = Date.parse(program.start);
  const endMs = Date.parse(program.end);
  return now >= startMs && now < endMs;
}

// Badge overlap rule: a break with a real duration overlapping
// [p.start, p.end); an unknown-duration break just needs its own
// start point inside that range. Deliberately more permissive than
// the detail panel's own match below (start-time only) — this is a
// quick per-row signal ("something to know about here"), the detail
// panel underneath is where the exact real list lives.
function breaksForProgram(program: Program, breaks: AdLoadBreak[]): { count: number; totalKnownSeconds: number; hasUnknownDuration: boolean } {
  const startMs = Date.parse(program.start);
  const endMs = Date.parse(program.end);
  let count = 0;
  let totalKnownSeconds = 0;
  let hasUnknownDuration = false;
  for (const b of breaks) {
    const bStart = Date.parse(b.break_start);
    if (Number.isNaN(bStart)) continue;
    const durationMs = (b.break_duration_s || 0) * 1000;
    if (durationMs > 0) {
      const bEnd = bStart + durationMs;
      if (bEnd > startMs && bStart < endMs) {
        count++;
        totalKnownSeconds += b.break_duration_s!;
      }
    } else if (bStart >= startMs && bStart < endMs) {
      count++;
      hasUnknownDuration = true;
    }
  }
  return { count, totalKnownSeconds, hasUnknownDuration };
}

function fmtDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.round(totalSeconds % 60);
  return secs > 0 ? `${mins}min${String(secs).padStart(2, '0')}` : `${mins}min`;
}

// Cédric, 2026-08-29: "sur frise, sur le we, je clic un element un
// cartouche staillé s'affiche en dessous." Faithful port of the web's
// own tlShowDetails (client/timeline.js) — same real fields (image,
// title, subtitle, start–end UTC · duration · genre · language,
// description) and the same ad-break list underneath, matched the
// exact same way the web does it here (a break's own START time
// falling within [p.start, p.end) — not full overlap, Cédric's own
// explicit choice there: "posé sur le contenu" means the marker's
// start point sitting over the block, not a duration-based overlap
// like the row badge above uses). Inline/expandable under the tapped
// row rather than a separate fixed bottom panel like the web — "en
// dessous" (below) plus the existing accordion pattern already used
// elsewhere in this app (ADN) both point the same direction on a
// narrow mobile list.
function ProgramDetail({ program, adBreaks }: { program: Program; adBreaks: AdLoadBreak[] }) {
  const startMs = Date.parse(program.start);
  const endMs = Date.parse(program.end);
  const minutes = Math.round((endMs - startMs) / 60000);
  const catText = program.category?.length ? program.category.join(', ') : '\u2014';

  const breaksHere = adBreaks
    .filter((b) => {
      const bStart = Date.parse(b.break_start);
      return !Number.isNaN(bStart) && bStart >= startMs && bStart < endMs;
    })
    .sort((a, b) => Date.parse(a.break_start) - Date.parse(b.break_start));

  return (
    <View style={styles.detail}>
      {program.image_url ? <Image source={{ uri: program.image_url }} style={styles.detailImage} /> : null}
      <Text style={styles.detailTitle}>{program.title || '(sans titre)'}</Text>
      {program.subtitle ? <Text style={styles.detailSubtitle}>{program.subtitle}</Text> : null}
      <Text style={styles.detailMeta}>
        {fmtTime(program.start)}{'\u2013'}{fmtTime(program.end)} UTC {'\u00b7'} {minutes} min {'\u00b7'} Genre : {catText}
        {program.language ? ` \u00b7 ${program.language}` : ''}
      </Text>
      {program.description ? <Text style={styles.detailDesc}>{program.description}</Text> : null}
      {breaksHere.length ? (
        <View style={styles.adBreaksSection}>
          <Text style={styles.adBreaksTitle}>Coupures publicitaires ({breaksHere.length})</Text>
          {breaksHere.map((b, i) => {
            const durationS = b.break_duration_s || 0;
            const durationLabel = durationS > 0 ? `${Math.round(durationS)}s` : 'durée inconnue';
            const availsLabel = b.avails_number ? ` \u00b7 ${b.avails_number} avail${b.avails_number > 1 ? 's' : ''}` : '';
            return (
              <Text key={i} style={styles.adBreakLine}>
                {'\u2022'} {fmtTime(b.break_start)} {'\u2014'} {durationLabel}{availsLabel}
              </Text>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

export default function FriseView({ channelId }: { channelId: string }) {
  // windowStart anchors the visible window — starts 1h before "now" so
  // the currently-airing program is visible without an initial scroll.
  const [windowStart, setWindowStart] = useState(() => new Date(Date.now() - 60 * 60 * 1000));
  const [programs, setPrograms] = useState<Program[]>([]);
  const [adBreaks, setAdBreaks] = useState<AdLoadBreak[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setExpandedKey(null);
    try {
      const since = windowStart.toISOString();
      const until = new Date(windowStart.getTime() + WINDOW_HOURS * 60 * 60 * 1000).toISOString();
      const { programs: fetched } = await getChannelHistory({ channelId, since, until });
      setPrograms(fetched.sort((a, b) => Date.parse(a.start) - Date.parse(b.start)));
      // Ad breaks are decorative, exactly like on the web (Cédric's own
      // best-effort comment on tlFetchAndRenderAdBreaks) — fetched in
      // parallel, never blocking the programme list itself.
      getChannelAdLoadBreaks({ channelId, since, until })
        .then((res) => setAdBreaks(res.breaks))
        .catch(() => setAdBreaks([]));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Erreur de chargement.');
    } finally {
      setLoading(false);
    }
  }, [channelId, windowStart]);

  useEffect(() => {
    load();
  }, [load]);

  const shiftWindow = (hours: number) => setWindowStart((d) => new Date(d.getTime() + hours * 60 * 60 * 1000));

  return (
    <View style={styles.container}>
      <View style={styles.navRow}>
        <TouchableOpacity style={styles.navButton} onPress={() => shiftWindow(-WINDOW_HOURS)}>
          <Text style={styles.navButtonText}>{'\u2190'} Précédent</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.navButton} onPress={() => setWindowStart(new Date(Date.now() - 60 * 60 * 1000))}>
          <Text style={styles.navButtonText}>Maintenant</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.navButton} onPress={() => shiftWindow(WINDOW_HOURS)}>
          <Text style={styles.navButtonText}>Suivant {'\u2192'}</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator color="#00114A" />
        </View>
      ) : error ? (
        <View style={styles.centered}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : (
        <FlatList
          data={programs}
          keyExtractor={(item, idx) => `${item.start}-${idx}`}
          ListEmptyComponent={<View style={styles.centered}><Text style={styles.emptyText}>Aucun programme sur cette fenêtre.</Text></View>}
          renderItem={({ item, index }) => {
            const rowKey = `${item.start}-${index}`;
            const showDayHeader = index === 0 || fmtDay(item.start) !== fmtDay(programs[index - 1].start);
            const breakInfo = adBreaks.length ? breaksForProgram(item, adBreaks) : null;
            const isExpanded = expandedKey === rowKey;
            const isLive = isCurrentlyAiring(item);
            return (
              <View>
                {showDayHeader ? <Text style={styles.dayHeader}>{fmtDay(item.start)}</Text> : null}
                <TouchableOpacity
                  style={[styles.row, item.has_error && styles.rowError, isExpanded && styles.rowActive, isLive && styles.rowLive]}
                  onPress={() => setExpandedKey(isExpanded ? null : rowKey)}
                >
                  <View style={styles.thumbWrap}>
                    {item.image_url ? <Image source={{ uri: item.image_url }} style={styles.thumb} /> : <View style={styles.thumbEmpty} />}
                  </View>
                  <Text style={styles.rowTime}>{fmtTime(item.start)}</Text>
                  <View style={styles.rowBody}>
                    <View style={styles.rowTitleRow}>
                      <Text style={styles.rowTitle} numberOfLines={1}>{item.title}</Text>
                      {isLive ? (
                        <View style={styles.liveBadge}>
                          <View style={styles.liveDot} />
                          <Text style={styles.liveBadgeText}>En direct</Text>
                        </View>
                      ) : null}
                    </View>
                    {item.subtitle ? <Text style={styles.rowSubtitle} numberOfLines={1}>{item.subtitle}</Text> : null}
                    {breakInfo && breakInfo.count > 0 ? (
                      <View style={styles.adBreakBadge}>
                        <View style={styles.adBreakDot} />
                        <Text style={styles.adBreakText}>
                          {breakInfo.count} coupure{breakInfo.count > 1 ? 's' : ''}
                          {breakInfo.totalKnownSeconds > 0 ? ` · ${fmtDuration(breakInfo.totalKnownSeconds)}` : breakInfo.hasUnknownDuration ? ' · durée inconnue' : ''}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                </TouchableOpacity>
                {isExpanded ? <ProgramDetail program={item} adBreaks={adBreaks} /> : null}
              </View>
            );
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  navRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#e7e9f2', backgroundColor: '#fff' },
  navButton: { paddingVertical: 6, paddingHorizontal: 10, borderRadius: 6, borderWidth: 1, borderColor: '#e7e9f2' },
  navButtonText: { fontSize: 12.5, fontWeight: '600', color: '#00114A' },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingTop: 40 },
  errorText: { color: '#c0392b', fontSize: 13 },
  emptyText: { color: '#5b6270', fontSize: 13 },
  dayHeader: { fontSize: 11, fontWeight: '700', color: '#5b6270', textTransform: 'uppercase', letterSpacing: 0.5, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4, backgroundColor: '#f6f7fb' },
  row: { flexDirection: 'row', paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#f0f1f5', backgroundColor: '#fff', alignItems: 'flex-start' },
  rowError: { backgroundColor: '#fdf3f3' },
  rowActive: { backgroundColor: '#f0f3fb' },
  // Gold border, same "current/active" visual language already used
  // elsewhere in this app (the active-tab underline, the web's own
  // active-channel row marker) — not reused for hasErrors (red) or
  // isExpanded (light blue), a genuinely distinct visual meaning.
  rowLive: { borderLeftWidth: 3, borderLeftColor: '#FFCC00', paddingLeft: 13 },
  // Cédric, 2026-08-29: "il faut mettre une vignette de l'imlage du
  // programme dans frise, avant l'heure." Same 36x36 size as the
  // web's own .repeated-thumb (styles.js) — kept consistent rather
  // than picking an arbitrary size for this new mobile-only row.
  thumbWrap: { width: 36, height: 36, borderRadius: 6, overflow: 'hidden', marginRight: 10, backgroundColor: '#e7e9f2' },
  thumb: { width: '100%', height: '100%' },
  thumbEmpty: { width: '100%', height: '100%', backgroundColor: '#e7e9f2' },
  rowTime: { width: 50, fontSize: 13, fontWeight: '600', color: '#00114A' },
  rowBody: { flex: 1 },
  rowTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  rowTitle: { fontSize: 14, color: '#00114A' },
  liveBadge: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: 'rgba(255,204,0,0.16)', borderRadius: 10, paddingHorizontal: 6, paddingVertical: 1 },
  liveDot: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: '#c9820a' },
  liveBadgeText: { fontSize: 9, fontWeight: '700', color: '#c9820a' },
  rowSubtitle: { fontSize: 12, color: '#5b6270', marginTop: 1 },
  adBreakBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4, alignSelf: 'flex-start', backgroundColor: 'rgba(59,111,214,0.1)', borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2 },
  adBreakDot: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: '#3b6fd6' },
  adBreakText: { fontSize: 9.5, fontWeight: '600', color: '#3b6fd6' },
  detail: { backgroundColor: '#fff', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#e7e9f2' },
  detailImage: { width: '100%', aspectRatio: 16 / 9, borderRadius: 8, marginBottom: 10, backgroundColor: '#e7e9f2' },
  detailTitle: { fontSize: 15, fontWeight: '700', color: '#00114A' },
  detailSubtitle: { fontSize: 12.5, color: '#5b6270', marginTop: 2 },
  detailMeta: { fontSize: 11.5, color: '#5b6270', marginTop: 6 },
  detailDesc: { fontSize: 12.5, color: '#00114A', lineHeight: 18, marginTop: 8 },
  adBreaksSection: { marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#f0f1f5' },
  adBreaksTitle: { fontSize: 11.5, fontWeight: '700', color: '#00114A', marginBottom: 4 },
  adBreakLine: { fontSize: 11.5, color: '#5b6270', marginTop: 2 },
});
