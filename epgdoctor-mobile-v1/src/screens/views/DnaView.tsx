import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ApiError, getChannelDna } from '../../api/client';
import type { Dna } from '../../api/types';
import AccordionSection from '../../components/AccordionSection';

type Range = 'week' | '90d';

function mondayOf(d: Date): Date {
  const day = d.getUTCDay();
  const daysSinceMonday = day === 0 ? 6 : day - 1;
  const monday = new Date(d);
  monday.setUTCHours(0, 0, 0, 0);
  monday.setUTCDate(monday.getUTCDate() - daysSinceMonday);
  return monday;
}

function fmtHours(h: number | null): string | null {
  if (h == null) return null;
  const whole = Math.floor(h);
  const mins = Math.round((h - whole) * 60);
  return `${whole}h ${String(mins).padStart(2, '0')}`;
}

// Faithful port of the web's own synthesizeDnaKpiSentence
// (client/dna-view.js) — same thresholds, same wording logic, so the
// one-line summary reads identically on mobile and web rather than
// inventing a second, subtly different version of the same sentence.
function synthesizeDnaKpiSentence(dna: Dna): string {
  if (!dna.unique_title_count) {
    return 'Pas assez de programmes sur cette période pour synthétiser un profil.';
  }
  const parts: string[] = [];
  const m = dna.median_duration_minutes;
  const formatLabel = m == null ? null : m < 15 ? 'format très court' : m < 45 ? 'format standard' : m < 90 ? 'format long' : 'format très long';
  parts.push(formatLabel ? `Grille en ${formatLabel}` : 'Grille');

  const c = dna.top5_airtime_pct;
  const concLabel = c > 60 ? 'concentrée sur quelques titres' : c > 30 ? 'catalogue modérément large' : 'large catalogue';
  parts.push(`${concLabel} (${dna.unique_title_count} titre${dna.unique_title_count > 1 ? 's' : ''})`);

  let sentence = parts.join(', ');
  if (dna.is_short_sample) {
    sentence += ' — rediffusion difficile à évaluer sur un échantillon aussi court';
  } else if (dna.repeat_airtime_pct != null) {
    const r = dna.repeat_airtime_pct;
    const repLabel = r < 20 ? 'contenu majoritairement inédit' : r < 50 ? 'rediffusion modérée' : 'forte rediffusion';
    sentence += `, ${repLabel}`;
  }
  return `${sentence}.`;
}

interface Insight { title: string; body: string }

// Faithful port of buildProgrammingInsights (client/dna-view.js) —
// same 3 axes, same thresholds, same deterministic phrasing (never an
// automatic value judgment, always OBSERVATION -> IMPLICATION ->
// OPTION). Kept in sync by hand with the web version for now.
function buildProgrammingInsights(dna: Dna): Insight[] {
  const insights: Insight[] = [];

  if (!dna.is_short_sample && dna.repeat_airtime_pct != null) {
    const r = dna.repeat_airtime_pct;
    if (r > 60) {
      const intervalClause = dna.median_reair_interval_hours != null ? `, avec un intervalle médian de rediffusion de ${fmtHours(dna.median_reair_interval_hours)}` : '';
      insights.push({
        title: 'Pression de rediffusion élevée',
        body: `${r}% du temps d\u2019antenne provient de titres déjà diffusés dans la période analysée${intervalClause}. À envisager : élargir le nombre de titres disponibles, ou allonger l\u2019intervalle minimal avant rediffusion — si ce n\u2019est pas déjà le résultat recherché.`,
      });
    } else if (r < 20) {
      insights.push({
        title: 'Faible pression de rediffusion',
        body: `Seulement ${r}% de l\u2019antenne provient de titres déjà diffusés récemment. Le catalogue pourrait probablement absorber une exposition programmée supplémentaire des titres à forte valeur sans créer de sur-répétition.`,
      });
    }
  }

  if (dna.top5_airtime_pct != null && dna.unique_title_count > 5) {
    const c = dna.top5_airtime_pct;
    if (c > 60) {
      insights.push({
        title: 'Forte concentration du catalogue',
        body: `5 titres seulement portent ${c}% du temps d\u2019antenne total. Selon que ce soit voulu ou non : cela peut traduire une identité de chaîne forte autour de titres phares, ou un risque de sous-exploitation du reste du catalogue.`,
      });
    } else if (c < 25) {
      insights.push({
        title: 'Large exposition du catalogue',
        body: `Le catalogue est peu concentré (${c}% pour les 5 titres principaux, ${dna.unique_title_count} titres distincts diffusés).`,
      });
    }
  }

  if (dna.daypart_dna) {
    const withData = dna.daypart_dna.filter((d) => d.program_count > 0 && d.top_category);
    if (withData.length >= 2) {
      const distinctTopCategories = new Set(withData.map((d) => d.top_category!.name));
      if (distinctTopCategories.size === 1) {
        const catName = [...distinctTopCategories][0];
        insights.push({
          title: 'Différenciation horaire limitée',
          body: `"${catName}" domine l\u2019ensemble des tranches disposant de données.`,
        });
      } else {
        const detail = withData.map((d) => `${d.label.split(' ')[0]} : ${d.top_category!.name}`).join(', ');
        insights.push({
          title: 'Bonne différenciation horaire',
          body: `La programmation change nettement de nature selon la tranche (${detail}).`,
        });
      }
    }
  }

  return insights.slice(0, 5);
}

function BarRow({ label, pct, valueText }: { label: string; pct: number; valueText?: string }) {
  return (
    <View style={styles.barRow}>
      <Text style={styles.barLabel} numberOfLines={1}>{label}</Text>
      <View style={styles.barTrack}><View style={[styles.barFill, { width: `${Math.min(100, pct)}%` }]} /></View>
      <Text style={styles.barValue}>{valueText ?? `${pct}%`}</Text>
    </View>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.miniStatRow}>
      <Text style={styles.miniStatLabel}>{label}</Text>
      <Text style={styles.miniStatValue}>{value}</Text>
    </View>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.kpiCard}>
      <Text style={styles.kpiValue}>{value}</Text>
      <Text style={styles.kpiLabel}>{label}</Text>
    </View>
  );
}

// Cédric, 2026-08-29: "etudie bine la page d'anlyse [...] propose le
// portage des differents modules." The web's own ADN has 15 real
// sub-modules (renderDnaBody, client/dna-view.js) — the previous
// mobile version only surfaced 3 (top KPIs, top categories,
// most-repeated). Grouped here into 4 accordions per the validated
// mockup (apercu-portage-mobile-analyse.html) rather than one long
// scroll of 15 stacked cards — Format & rythme is open by default
// (the rest collapsed), same "don't overload the first read" reasoning
// already applied to the Frise/Semaine toggle default. IAB mapping
// deliberately NOT ported — a real editing tool, out of scope for a
// read-only consultation app (Cédric's own confirmation).
export default function DnaView({ channelId }: { channelId: string }) {
  const [range, setRange] = useState<Range>('week');
  const [dna, setDna] = useState<Dna | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [empty, setEmpty] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setEmpty(false);
    try {
      const weekStart = range === 'week' ? mondayOf(new Date()).toISOString() : undefined;
      const { dna: fetched } = await getChannelDna({ channelId, range, weekStart });
      if (!fetched) {
        setEmpty(true);
        setDna(null);
      } else {
        setDna(fetched);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Erreur de chargement.');
    } finally {
      setLoading(false);
    }
  }, [channelId, range]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <View style={styles.container}>
      <View style={styles.rangeRow}>
        <TouchableOpacity style={[styles.rangeButton, range === 'week' && styles.rangeButtonActive]} onPress={() => setRange('week')}>
          <Text style={[styles.rangeButtonText, range === 'week' && styles.rangeButtonTextActive]}>Cette semaine</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.rangeButton, range === '90d' && styles.rangeButtonActive]} onPress={() => setRange('90d')}>
          <Text style={[styles.rangeButtonText, range === '90d' && styles.rangeButtonTextActive]}>90 jours</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.centered}><ActivityIndicator color="#00114A" /></View>
      ) : error ? (
        <View style={styles.centered}><Text style={styles.errorText}>{error}</Text></View>
      ) : empty || !dna ? (
        <View style={styles.centered}><Text style={styles.emptyText}>Pas assez de données sur cette période.</Text></View>
      ) : (
        <ScrollView>
          <View style={styles.summaryCard}>
            <Text style={styles.summaryText}>{synthesizeDnaKpiSentence(dna)}</Text>
          </View>

          <View style={styles.kpiGrid}>
            <Kpi label="Format typique" value={dna.median_duration_minutes != null ? `${dna.median_duration_minutes} min` : '—'} />
            <Kpi label="Taux de rediffusion" value={`${dna.repetition_rate_pct}%`} />
            <Kpi label="Concentration (top 5)" value={`${dna.top5_airtime_pct}%`} />
            <Kpi label="Titres uniques" value={String(dna.unique_title_count)} />
          </View>

          <View style={styles.accordionWrap}>

            <AccordionSection title="Format & rythme" subtitle="Durées, rotation, architecture de grille" defaultOpen>
              {(dna.duration_histogram?.length ? dna.duration_histogram : dna.duration_profile).map((d, i) => (
                <BarRow key={`${d.label}-${i}`} label={`${d.label} min`} pct={d.pct} valueText={`${d.count}`} />
              ))}
              <View style={{ height: 10 }} />
              <MiniStat label="Programmes" value={String(dna.program_count)} />
              <MiniStat label="Titres uniques" value={String(dna.unique_title_count)} />
              <MiniStat label="Intervalle médian de rediffusion" value={fmtHours(dna.median_reair_interval_hours) ?? '—'} />
              <MiniStat label="Réairs sous 24h" value={dna.reairs_within_24h_pct != null ? `${dna.reairs_within_24h_pct}%` : '—'} />
              {dna.schedule_architecture ? (
                <>
                  <MiniStat label="Blocs homogènes (même catégorie)" value={String(dna.schedule_architecture.block_count)} />
                  <MiniStat label="Longueur moyenne d\u2019un bloc" value={`${dna.schedule_architecture.avg_block_length_programs} programme(s)`} />
                  {dna.schedule_architecture.alternation_pct != null ? (
                    <MiniStat label="Taux d\u2019alternance court/long" value={`${dna.schedule_architecture.alternation_pct}%`} />
                  ) : null}
                </>
              ) : null}
              {dna.is_short_sample ? (
                <Text style={styles.shortSampleNote}>
                  Échantillon court ({fmtHours(dna.sample_span_hours) ?? '?'} couvertes) — la rediffusion ne peut se mesurer que sur une période suffisante.
                </Text>
              ) : null}
            </AccordionSection>

            {dna.daypart_dna?.some((d) => d.program_count > 0) ? (
              <AccordionSection title="Daypart DNA" subtitle="Ce qui distingue réellement chaque tranche horaire">
                {/* Cédric, 2026-08-29: "section daypart DNA, le design
                    n'est pas lisible reprendre celui du web." Web uses a
                    real 6-column table (Tranche/Antenne/Durée
                    médiane/Titres uniques/Concentration/Catégorie
                    dominante) — a literal table wouldn't fit a narrow
                    phone screen (same problem the Heatmap had before its
                    own redesign). Ported as one compact card per
                    daypart instead — same 5 real metrics, clearly
                    labeled, just stacked rather than columned. */}
                {dna.daypart_dna.map((d, i) => (
                  <View key={`${d.label}-${i}`} style={styles.daypartCard}>
                    <Text style={styles.daypartCardTitle}>{d.label}</Text>
                    {d.program_count > 0 ? (
                      <>
                        <View style={styles.daypartStatRow}>
                          <Text style={styles.daypartStatLabel}>Antenne</Text>
                          <Text style={styles.daypartStatValue}>{d.pct_of_total}%</Text>
                        </View>
                        <View style={styles.daypartStatRow}>
                          <Text style={styles.daypartStatLabel}>Durée médiane</Text>
                          <Text style={styles.daypartStatValue}>{d.median_duration_minutes != null ? `${d.median_duration_minutes} min` : '\u2014'}</Text>
                        </View>
                        <View style={styles.daypartStatRow}>
                          <Text style={styles.daypartStatLabel}>Titres uniques</Text>
                          <Text style={styles.daypartStatValue}>{d.unique_title_count ?? '\u2014'}</Text>
                        </View>
                        <View style={styles.daypartStatRow}>
                          <Text style={styles.daypartStatLabel}>Concentration</Text>
                          <Text style={styles.daypartStatValue}>{d.top5_airtime_pct != null ? `${d.top5_airtime_pct}%` : '\u2014'}</Text>
                        </View>
                        <View style={styles.daypartStatRow}>
                          <Text style={styles.daypartStatLabel}>Catégorie dominante</Text>
                          <Text style={styles.daypartStatValue}>{d.top_category ? `${d.top_category.name} (${d.top_category.pct}%)` : '\u2014'}</Text>
                        </View>
                      </>
                    ) : (
                      <Text style={styles.daypartEmpty}>Aucune donnée</Text>
                    )}
                  </View>
                ))}
              </AccordionSection>
            ) : null}

            <AccordionSection title="Catalogue" subtitle="Ampleur, franchises">
              <BarRow label="Top 5 titres" pct={dna.top5_airtime_pct} />
              <BarRow label="Top 10 titres" pct={dna.top10_airtime_pct} />
              {dna.unique_title_count > 10 ? <BarRow label="Top 20 titres" pct={dna.top20_airtime_pct} /> : null}
              {dna.franchise_groups?.length ? (
                <>
                  <Text style={styles.subsectionTitle}>Franchises / séries</Text>
                  {dna.franchise_groups.map((f, i) => (
                    <BarRow key={`${f.name}-${i}`} label={f.name} pct={f.pct} valueText={`${f.distinct_episode_count} ép.`} />
                  ))}
                </>
              ) : null}
            </AccordionSection>

            {dna.most_repeated?.length ? (
              <AccordionSection title="Programmes les plus rediffusés" subtitle={`${dna.most_repeated.length} titre${dna.most_repeated.length > 1 ? 's' : ''}`}>
                {dna.most_repeated.slice(0, 10).map((m, i) => (
                  <View key={`${m.title}-${i}`} style={styles.repeatedRow}>
                    <View style={styles.repeatedThumbWrap}>
                      {m.image_url ? <Image source={{ uri: m.image_url }} style={styles.repeatedThumb} /> : <View style={styles.repeatedThumbEmpty} />}
                    </View>
                    <Text style={styles.listRowLabel} numberOfLines={1}>{m.title}</Text>
                    <Text style={styles.listRowValue}>{'\u00d7'}{m.count}</Text>
                  </View>
                ))}
              </AccordionSection>
            ) : null}

            <AccordionSection title="Contenu" subtitle="Catégories, langues, mots-clés">
              {dna.top_categories?.length ? (
                <>
                  <Text style={styles.subsectionTitle}>Répartition thématique</Text>
                  {dna.top_categories.slice(0, 8).map((c, i) => <BarRow key={`${c.name}-${i}`} label={c.name} pct={c.pct} />)}
                </>
              ) : null}
              {dna.rating_mix?.length ? (
                <>
                  <Text style={styles.subsectionTitle}>Classification{dna.rating_system ? ` (${dna.rating_system})` : ''}</Text>
                  {dna.rating_mix.map((r, i) => <BarRow key={`${r.value}-${i}`} label={r.value} pct={r.pct} />)}
                </>
              ) : null}
              {dna.languages?.length ? (
                <>
                  <Text style={styles.subsectionTitle}>Langue(s)</Text>
                  {dna.languages.map((l, i) => <BarRow key={`${l.name}-${i}`} label={l.name} pct={l.pct} />)}
                </>
              ) : null}
              {dna.top_keywords?.length ? (
                <>
                  <Text style={styles.subsectionTitle}>Mots-clés dominants</Text>
                  <View style={styles.tagRow}>
                    {dna.top_keywords.map((k, i) => <View key={`${k.word}-${i}`} style={styles.tag}><Text style={styles.tagText}>{k.word}</Text></View>)}
                  </View>
                </>
              ) : null}
            </AccordionSection>

            {(() => {
              const insights = buildProgrammingInsights(dna);
              return insights.length ? (
                <AccordionSection title="Pistes de programmation" subtitle={`${insights.length} observation${insights.length > 1 ? 's' : ''}`}>
                  {insights.map((ins, i) => (
                    <View key={ins.title} style={[styles.insightItem, i === 0 && styles.insightItemFirst]}>
                      <Text style={styles.insightTitle}>{ins.title}</Text>
                      <Text style={styles.insightBody}>{ins.body}</Text>
                    </View>
                  ))}
                </AccordionSection>
              ) : null;
            })()}

          </View>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  rangeRow: { flexDirection: 'row', paddingHorizontal: 12, paddingVertical: 10, gap: 8, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#e7e9f2' },
  rangeButton: { paddingVertical: 6, paddingHorizontal: 14, borderRadius: 20, backgroundColor: '#f6f7fb' },
  rangeButtonActive: { backgroundColor: '#00114A' },
  rangeButtonText: { fontSize: 12.5, fontWeight: '600', color: '#5b6270' },
  rangeButtonTextActive: { color: '#fff' },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingTop: 40 },
  errorText: { color: '#c0392b', fontSize: 13 },
  emptyText: { color: '#5b6270', fontSize: 13 },
  summaryCard: { backgroundColor: '#fff', marginHorizontal: 12, marginTop: 10, borderRadius: 10, padding: 12, borderWidth: 1, borderColor: '#e7e9f2' },
  summaryText: { fontSize: 12, color: '#5b6270', lineHeight: 18 },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 12, paddingTop: 10, gap: 8 },
  kpiCard: { flexBasis: '47%', backgroundColor: '#fff', borderRadius: 10, borderWidth: 1, borderColor: '#e7e9f2', padding: 12 },
  kpiValue: { fontSize: 19, fontWeight: '700', color: '#00114A' },
  kpiLabel: { fontSize: 10.5, color: '#5b6270', marginTop: 2 },
  accordionWrap: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 20 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  barLabel: { width: 90, fontSize: 11, color: '#5b6270', flexShrink: 0 },
  barTrack: { flex: 1, height: 7, backgroundColor: '#e7e9f2', borderRadius: 4, overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: '#00114A' },
  barValue: { width: 40, textAlign: 'right', fontSize: 11, fontWeight: '600', color: '#00114A' },
  miniStatRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 5, borderBottomWidth: 1, borderBottomColor: '#f5f6fa' },
  miniStatLabel: { fontSize: 11.5, color: '#5b6270', flex: 1, marginRight: 8 },
  miniStatValue: { fontSize: 11.5, fontWeight: '600', color: '#00114A' },
  shortSampleNote: { fontSize: 10.5, color: '#c9820a', marginTop: 10, lineHeight: 15 },
  subsectionTitle: { fontSize: 11.5, fontWeight: '700', color: '#00114A', marginTop: 14, marginBottom: 2 },
  listRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: '#f5f6fa' },
  listRowLabel: { flex: 1, fontSize: 12, color: '#00114A', marginRight: 8 },
  listRowValue: { fontSize: 12, fontWeight: '600', color: '#5b6270' },
  // Cédric, 2026-08-29: "programmes les plus rediffusés [...] avec
  // leur vignette avant le nom" — same 36x36 size already established
  // in FriseView/SemaineView, kept consistent rather than picking a
  // different size for this third real occurrence.
  repeatedRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: '#f5f6fa' },
  repeatedThumbWrap: { width: 36, height: 36, borderRadius: 6, overflow: 'hidden', marginRight: 10, backgroundColor: '#e7e9f2' },
  repeatedThumb: { width: '100%', height: '100%' },
  repeatedThumbEmpty: { width: '100%', height: '100%', backgroundColor: '#e7e9f2' },
  // Cédric, 2026-08-29: "section daypart DNA, le design n'est pas
  // lisible reprendre celui du web" — one card per daypart, the same
  // 5 real metrics the web's own 6-column table shows (Tranche is the
  // card's own title, not a metric), each clearly labeled rather than
  // crammed into an illegible 2-line summary like the previous version.
  daypartCard: { backgroundColor: '#f6f7fb', borderRadius: 8, padding: 10, marginTop: 8 },
  daypartCardTitle: { fontSize: 12.5, fontWeight: '700', color: '#00114A', marginBottom: 6 },
  daypartStatRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 },
  daypartStatLabel: { fontSize: 11, color: '#5b6270' },
  daypartStatValue: { fontSize: 11, fontWeight: '600', color: '#00114A' },
  daypartEmpty: { fontSize: 11, color: '#8b93a8', fontStyle: 'italic' },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  tag: { backgroundColor: '#f6f7fb', borderRadius: 12, paddingHorizontal: 9, paddingVertical: 4 },
  tagText: { fontSize: 10.5, color: '#00114A' },
  insightItem: { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#f5f6fa' },
  insightItemFirst: { marginTop: 0, paddingTop: 0, borderTopWidth: 0 },
  insightTitle: { fontSize: 12, fontWeight: '700', color: '#00114A' },
  insightBody: { fontSize: 11, color: '#5b6270', lineHeight: 16, marginTop: 2 },
});
