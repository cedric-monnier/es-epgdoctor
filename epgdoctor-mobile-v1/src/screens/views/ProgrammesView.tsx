import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Image, Modal, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { ApiError, getChannelContent, getChannelContentTitles } from '../../api/client';
import type { ContentIntelligence, ContentTitleEntry } from '../../api/types';
import AccordionSection from '../../components/AccordionSection';

type Range = 'day' | 'week' | '90d';

function mondayOf(d: Date): Date {
  const day = d.getUTCDay();
  const daysSinceMonday = day === 0 ? 6 : day - 1;
  const monday = new Date(d);
  monday.setUTCHours(0, 0, 0, 0);
  monday.setUTCDate(monday.getUTCDate() - daysSinceMonday);
  return monday;
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function fmtHours(h: number | null): string {
  if (h == null) return '\u2014';
  const whole = Math.floor(h);
  const mins = Math.round((h - whole) * 60);
  return `${whole}h${String(mins).padStart(2, '0')}`;
}

function fmtMinutesLabel(mins: number | null): string {
  if (mins == null) return '\u2014';
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return h > 0 ? `${h}h${String(m).padStart(2, '0')}` : `${m} min`;
}

function fmtDayTime(iso: string): string {
  const d = new Date(iso);
  const day = d.toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' });
  const time = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  return `${day} ${time}`;
}

interface Insight { title: string; body: string }

// Faithful port of buildContentInsights (client/content-view.js) —
// same 5 axes, same thresholds, same OBSERVATION -> IMPLICATION ->
// OPTION phrasing. Kept in sync by hand with the web version.
function buildContentInsights(content: ContentIntelligence): Insight[] {
  const insights: Insight[] = [];

  if (content.rotation && content.channel_baseline.median_reair_interval_hours != null && content.channel_baseline.median_reair_interval_hours > 0) {
    const titleHours = content.rotation.median_reair_hours;
    const channelHours = content.channel_baseline.median_reair_interval_hours;
    const ratio = titleHours / channelHours;
    if (ratio < 0.5) {
      insights.push({
        title: 'Rotation nettement plus rapide que la moyenne de la cha\u00eene',
        body: `Ce titre revient \u00e0 l\u2019antenne toutes les ${fmtHours(titleHours)} en m\u00e9diane, contre ${fmtHours(channelHours)} pour l\u2019ensemble de la cha\u00eene sur la m\u00eame p\u00e9riode. Selon le contexte : cela peut refl\u00e9ter un statut de titre phare assum\u00e9, ou un risque de sur-exposition si ce n\u2019est pas intentionnel.`,
      });
    } else if (ratio > 2) {
      insights.push({
        title: 'Rotation nettement plus lente que la moyenne de la cha\u00eene',
        body: `Ce titre revient \u00e0 l\u2019antenne toutes les ${fmtHours(titleHours)} en m\u00e9diane, contre ${fmtHours(channelHours)} pour l\u2019ensemble de la cha\u00eene sur la m\u00eame p\u00e9riode. \u00c0 envisager : ce contenu pourrait probablement absorber une exposition plus fr\u00e9quente.`,
      });
    }
  }

  if (content.exposure.channel_airtime_share_pct != null && content.exposure.channel_airtime_share_pct > 15) {
    insights.push({
      title: 'Part importante du temps d\u2019antenne total',
      body: `Ce contenu repr\u00e9sente ${content.exposure.channel_airtime_share_pct}% du temps d\u2019antenne total de la cha\u00eene sur la p\u00e9riode analys\u00e9e.`,
    });
  }

  if (content.dayparts?.length) {
    let biggestGap: { d: (typeof content.dayparts)[number]; gap: number } | null = null;
    for (const d of content.dayparts) {
      if (d.channel_pct == null || d.pct <= 0) continue;
      const gap = d.pct - d.channel_pct;
      if (!biggestGap || gap > biggestGap.gap) biggestGap = { d, gap };
    }
    if (biggestGap && biggestGap.gap > 25) {
      insights.push({
        title: 'Programmation concentr\u00e9e sur une tranche horaire',
        body: `Ce contenu occupe ${biggestGap.d.pct}% de son temps d\u2019antenne en ${biggestGap.d.label.toLowerCase()}, contre ${biggestGap.d.channel_pct}% pour l\u2019ensemble de la cha\u00eene sur cette m\u00eame tranche.`,
      });
    }
  }

  if (content.scheduling) {
    const b2b = content.scheduling.back_to_back_pct;
    if (b2b > 50) {
      insights.push({
        title: 'Diffusion fr\u00e9quemment encha\u00een\u00e9e (bloc/marathon)',
        body: `${b2b}% des diffusions de ce titre sont imm\u00e9diatement pr\u00e9c\u00e9d\u00e9es ou suivies d\u2019une autre diffusion du m\u00eame titre.`,
      });
    } else if (b2b === 0 && content.exposure.airings >= 4) {
      insights.push({
        title: 'Diffusion syst\u00e9matiquement isol\u00e9e',
        body: `Aucune des ${content.exposure.airings} diffusions de ce titre sur la p\u00e9riode n\u2019est encha\u00een\u00e9e avec une autre diffusion du m\u00eame titre.`,
      });
    }
  }

  if (content.metadata_quality.sample_size >= 3) {
    let worst: (typeof content.metadata_quality.fields)[number] | null = null;
    for (const f of content.metadata_quality.fields) {
      if (!worst || f.pct < worst.pct) worst = f;
    }
    if (worst && worst.pct < 50) {
      insights.push({
        title: 'M\u00e9tadonn\u00e9es incompl\u00e8tes',
        body: `Seulement ${worst.pct}% des diffusions de ce titre sur la p\u00e9riode avaient un champ \u00ab\u00a0${worst.label.toLowerCase()}\u00a0\u00bb renseign\u00e9.`,
      });
    }
  }

  return insights.slice(0, 5);
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <View style={styles.kpiCard}>
      <Text style={styles.kpiValue}>{value}</Text>
      <Text style={styles.kpiLabel}>{label}</Text>
      {hint ? <Text style={styles.kpiHint}>{hint}</Text> : null}
    </View>
  );
}

function BarRow({ label, pct, valueText }: { label: string; pct: number; valueText?: string }) {
  return (
    <View style={styles.barRow}>
      <Text style={styles.barLabel} numberOfLines={1}>{label}</Text>
      <View style={styles.barTrack}><View style={[styles.barFill, { width: `${Math.min(100, Math.max(0, pct))}%` }]} /></View>
      <Text style={styles.barValue}>{valueText ?? `${pct}%`}</Text>
    </View>
  );
}

// Cédric, 2026-08-30: "il faut ajouter maintenant la section
// programme. selecteur de programme au debut, qui va remplir les
// differents widgets." Faithful port of the web's own Programmes tab
// (markup/tab-content.js, client/content-view.js) — period selector
// BEFORE the title selector (Cédric's own explicit ordering there:
// the period genuinely determines which titles even show up).
//
// The title picker itself deliberately deviates from the mockup's own
// "roue native" suggestion: up to 200 titles (MAX_CONTENT_TITLES,
// lib/content-intelligence.js) makes a literal wheel picker
// impractical to scroll through. A searchable modal list is the more
// practical real choice for this real data size — same real ranking
// (most-aired first) as the web's own dropdown, just filterable.
//
// IAB tags deliberately not ported — master-only on the web
// (renderContentIabTagsBlock's own IS_MASTER gate), a real editing
// tool, out of scope for this read-only consultation app (same
// decision already made for the DNA's IAB mapping). The two opt-in
// comparisons (period-over-period, second title) are also out of
// scope for this first pass — real complexity, not yet justified.
export default function ProgrammesView({ channelId }: { channelId: string }) {
  const [range, setRange] = useState<Range>('week');
  const [anchor, setAnchor] = useState(() => new Date());
  const [titles, setTitles] = useState<ContentTitleEntry[]>([]);
  const [titlesLoading, setTitlesLoading] = useState(true);
  const [titlesError, setTitlesError] = useState<string | null>(null);
  const [selectedTitle, setSelectedTitle] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');

  const [content, setContent] = useState<ContentIntelligence | null>(null);
  const [contentLoading, setContentLoading] = useState(false);
  const [contentError, setContentError] = useState<string | null>(null);
  const [contentEmpty, setContentEmpty] = useState(false);

  const periodParams = useMemo(() => {
    if (range === 'day') return { channelId, range, date: isoDate(anchor) } as const;
    if (range === 'week') return { channelId, range, weekStart: isoDate(mondayOf(anchor)) } as const;
    return { channelId, range } as const;
  }, [channelId, range, anchor]);

  // Loads the real title list for the current period — captures and
  // restores whatever title was already selected (same real fix
  // Cédric asked for on the web: changing the period must never
  // silently drop the selected title), re-adding it defensively if
  // the new period's own list doesn't happen to include it.
  const loadTitles = useCallback(async () => {
    setTitlesLoading(true);
    setTitlesError(null);
    try {
      const { titles: fetched } = await getChannelContentTitles(periodParams);
      setTitles(fetched);
      setSelectedTitle((prev) => {
        if (prev && !fetched.some((t) => t.title === prev)) {
          return prev; // keep it selected even though this period's list doesn't include it — same real defensive behavior as the web
        }
        return prev ?? (fetched[0]?.title ?? null);
      });
    } catch (e) {
      setTitlesError(e instanceof ApiError ? e.message : 'Erreur de chargement.');
    } finally {
      setTitlesLoading(false);
    }
  }, [periodParams]);

  useEffect(() => {
    loadTitles();
  }, [loadTitles]);

  const loadContent = useCallback(async () => {
    if (!selectedTitle) {
      setContent(null);
      return;
    }
    setContentLoading(true);
    setContentError(null);
    setContentEmpty(false);
    try {
      const { content: fetched } = await getChannelContent({ ...periodParams, title: selectedTitle });
      if (!fetched) {
        setContentEmpty(true);
        setContent(null);
      } else {
        setContent(fetched);
      }
    } catch (e) {
      setContentError(e instanceof ApiError ? e.message : 'Erreur de chargement.');
    } finally {
      setContentLoading(false);
    }
  }, [periodParams, selectedTitle]);

  useEffect(() => {
    loadContent();
  }, [loadContent]);

  const shiftPeriod = (dir: 1 | -1) => {
    const days = range === 'day' ? 1 : range === 'week' ? 7 : 0;
    if (days === 0) return; // 90d is a fixed trailing window, nothing to navigate
    setAnchor((d) => new Date(d.getTime() + dir * days * 24 * 60 * 60 * 1000));
  };

  const filteredTitles = pickerQuery.trim()
    ? titles.filter((t) => t.title.toLowerCase().includes(pickerQuery.trim().toLowerCase()))
    : titles;

  const insights = content ? buildContentInsights(content) : [];

  return (
    <View style={styles.container}>
      <View style={styles.selector}>
        <View style={styles.selRow}>
          <Text style={styles.selLabel}>Période</Text>
          <View style={styles.rangeButtons}>
            {(['day', 'week', '90d'] as Range[]).map((r) => (
              <TouchableOpacity key={r} style={[styles.rangeButton, range === r && styles.rangeButtonActive]} onPress={() => setRange(r)}>
                <Text style={[styles.rangeButtonText, range === r && styles.rangeButtonTextActive]}>
                  {r === 'day' ? 'Jour' : r === 'week' ? 'Semaine' : '90j'}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
        {range !== '90d' ? (
          <View style={styles.navRow}>
            <TouchableOpacity style={styles.navButton} onPress={() => shiftPeriod(-1)}>
              <Text style={styles.navButtonText}>{'\u2190'} Précédent</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.navButton} onPress={() => setAnchor(new Date())}>
              <Text style={styles.navButtonText}>Aujourd'hui</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.navButton} onPress={() => shiftPeriod(1)}>
              <Text style={styles.navButtonText}>Suivant {'\u2192'}</Text>
            </TouchableOpacity>
          </View>
        ) : null}
        <View style={styles.selRow}>
          <Text style={styles.selLabel}>Titre</Text>
          <TouchableOpacity style={styles.titleBox} onPress={() => setPickerOpen(true)} disabled={titlesLoading || !titles.length}>
            <Text style={styles.titleBoxText} numberOfLines={1}>
              {titlesLoading ? 'Chargement…' : selectedTitle ?? (titles.length ? 'Choisir un titre' : 'Aucun titre sur cette période')}
            </Text>
          </TouchableOpacity>
        </View>
        {titlesError ? <Text style={styles.errorTextSmall}>{titlesError}</Text> : null}
      </View>

      <Modal visible={pickerOpen} animationType="slide" onRequestClose={() => setPickerOpen(false)}>
        <View style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Choisir un titre</Text>
            <TouchableOpacity onPress={() => setPickerOpen(false)}><Text style={styles.modalClose}>Fermer</Text></TouchableOpacity>
          </View>
          <TextInput style={styles.modalSearch} placeholder="Rechercher…" placeholderTextColor="#8b93a8" value={pickerQuery} onChangeText={setPickerQuery} autoCapitalize="none" />
          <FlatList
            data={filteredTitles}
            keyExtractor={(t) => t.title}
            renderItem={({ item }) => (
              <TouchableOpacity style={styles.modalRow} onPress={() => { setSelectedTitle(item.title); setPickerOpen(false); setPickerQuery(''); }}>
                <Text style={styles.modalRowTitle} numberOfLines={1}>{item.title}</Text>
                <Text style={styles.modalRowCount}>{item.count}</Text>
              </TouchableOpacity>
            )}
            ListEmptyComponent={<View style={styles.centered}><Text style={styles.emptyText}>Aucun titre ne correspond.</Text></View>}
          />
        </View>
      </Modal>

      {contentLoading ? (
        <View style={styles.centered}><ActivityIndicator color="#00114A" /></View>
      ) : contentError ? (
        <View style={styles.centered}><Text style={styles.errorText}>{contentError}</Text></View>
      ) : contentEmpty || !content ? (
        <View style={styles.centered}><Text style={styles.emptyText}>{selectedTitle ? 'Aucune diffusion de ce titre sur la période sélectionnée.' : 'Choisis un titre ci-dessus.'}</Text></View>
      ) : (
        <ScrollView>
          <View style={styles.detailCard}>
            <View style={styles.detailThumbWrap}>
              {content.details.image_url ? <Image source={{ uri: content.details.image_url }} style={styles.detailThumb} /> : <View style={styles.detailThumbEmpty} />}
            </View>
            <View style={styles.detailBody}>
              <Text style={styles.detailTitle}>{content.title}</Text>
              {content.details.subtitle ? <Text style={styles.detailSubtitle}>{content.details.subtitle}</Text> : null}
              <Text style={styles.detailMeta}>
                {content.details.duration_minutes != null ? `${content.details.duration_minutes} min (durée observée) \u00b7 ` : ''}
                Genre : {content.details.category?.length ? content.details.category.join(', ') : '\u2014'}
                {content.details.language ? ` \u00b7 ${content.details.language}` : ''}
              </Text>
              {content.details.description ? <Text style={styles.detailDesc} numberOfLines={4}>{content.details.description}</Text> : null}
              {content.details.airings.length ? (
                <Text style={styles.detailAirings}>
                  {content.details.airings.length} diffusion{content.details.airings.length > 1 ? 's' : ''} (UTC) : {content.details.airings.slice(0, 3).map((a) => fmtDayTime(a.start)).join(', ')}
                  {content.details.airings.length > 3 ? ` +${content.details.airings.length - 3} de plus` : ''}
                </Text>
              ) : null}
            </View>
          </View>

          <View style={styles.accordionWrap}>

            <AccordionSection title="Exposition & Rotation" subtitle="Diffusions, temps d'antenne, intervalle" defaultOpen>
              <View style={styles.kpiGrid}>
                <Kpi label="Diffusions" value={String(content.exposure.airings)} />
                <Kpi label="Temps d'antenne" value={fmtMinutesLabel(content.exposure.total_minutes)} />
                <Kpi label="Part de la chaîne" value={content.exposure.channel_airtime_share_pct != null ? `${content.exposure.channel_airtime_share_pct}%` : '\u2014'} />
                <Kpi label="Jours actifs" value={`${content.exposure.active_days} / ${content.exposure.total_days}`} />
              </View>
              {content.rotation ? (
                <>
                  <Text style={styles.subsectionTitle}>Rotation</Text>
                  <View style={styles.kpiGrid}>
                    <Kpi
                      label="Intervalle médian"
                      value={fmtHours(content.rotation.median_reair_hours)}
                      hint={content.channel_baseline.median_reair_interval_hours != null ? `chaîne : ${fmtHours(content.channel_baseline.median_reair_interval_hours)}` : undefined}
                    />
                    <Kpi label="Rediffusion < 24h" value={`${content.rotation.reair_under_24h_pct}%`} hint={`${content.rotation.reair_under_6h_pct}% < 6h`} />
                  </View>
                </>
              ) : (
                <Text style={styles.shortSampleNote}>Une seule diffusion sur la période — pas assez pour calculer un intervalle de rotation.</Text>
              )}
              <Text style={styles.subsectionTitle}>Qualité des métadonnées</Text>
              {content.metadata_quality.fields.map((f) => <BarRow key={f.key} label={f.label} pct={f.pct} />)}
            </AccordionSection>

            <AccordionSection title="Calendrier & Rythme" subtitle="Densité, tranches horaires, séquencement">
              {content.calendar.length === 1 ? (
                // Same real special-case as the web (renderContentCalendarBlock):
                // a single day carries nothing a grid would usefully show —
                // a plain line with the real count (and exact times, from
                // `timeline`) says everything a 1-cell grid could.
                (() => {
                  const day = content.calendar[0];
                  const times = content.timeline.find((t) => t.date === day.date)?.starts ?? [];
                  const timesText = times.map((iso) => {
                    const d = new Date(iso);
                    return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
                  }).join(', ');
                  return (
                    <>
                      <Text style={styles.subsectionTitle}>Calendrier</Text>
                      <Text style={styles.calSingleDayText}>
                        {day.count > 0
                          ? `${day.date} : ${day.count} diffusion${day.count > 1 ? 's' : ''}${timesText ? ` \u2014 ${timesText}` : ''}`
                          : `${day.date} : aucune diffusion ce jour-l\u00e0.`}
                      </Text>
                    </>
                  );
                })()
              ) : content.calendar.length ? (
                <>
                  <Text style={styles.subsectionTitle}>Calendrier</Text>
                  <Text style={styles.calLegend}>Nombre de diffusions par jour, regroupé par semaine \u2014 plus fonc\u00e9 = plus de diffusions.</Text>
                  {(() => {
                    // Faithful port of groupCalendarIntoWeeks
                    // (client/content-view.js) — Monday-first rows,
                    // null-padded so the grid genuinely lines up under
                    // the L M M J V S D header even when the real
                    // period doesn't start on a Monday.
                    const weeks: Array<Array<{ date: string; count: number } | null>> = [];
                    let currentRow: Array<{ date: string; count: number } | null> | null = null;
                    for (const day of content.calendar) {
                      const d = new Date(`${day.date}T00:00:00.000Z`);
                      const dow = d.getUTCDay();
                      const mondayIndex = dow === 0 ? 6 : dow - 1;
                      if (!currentRow || mondayIndex === 0) {
                        if (currentRow) weeks.push(currentRow);
                        currentRow = new Array(7).fill(null);
                      }
                      currentRow[mondayIndex] = day;
                    }
                    if (currentRow) weeks.push(currentRow);
                    const maxCount = Math.max(1, ...content.calendar.map((d) => d.count));
                    const dayLabels = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
                    return (
                      <View style={styles.calTable}>
                        <View style={styles.calHeaderRow}>
                          <View style={styles.calWeekLabelSpacer} />
                          {dayLabels.map((l, i) => <Text key={i} style={styles.calDayLabel}>{l}</Text>)}
                        </View>
                        {weeks.map((week, wi) => (
                          <View key={wi} style={styles.calWeekRow}>
                            <Text style={styles.calWeekLabel}>S{wi + 1}</Text>
                            {week.map((day, di) => {
                              if (!day) return <View key={di} style={styles.calCellEmpty} />;
                              const intensity = day.count > 0 ? 0.25 + (day.count / maxCount) * 0.75 : 0.08;
                              // A conditional text color, not always
                              // white: at low intensity the cell's own
                              // background is nearly transparent
                              // (close to the page's own light
                              // background), where white text would be
                              // unreadable — dark navy text stays
                              // legible across the whole real range.
                              const textColor = intensity >= 0.5 ? '#fff' : '#00114A';
                              return (
                                <View key={di} style={[styles.calCell, { opacity: intensity }]}>
                                  <Text style={[styles.calCellText, { color: textColor }]}>{day.date.slice(8, 10)}</Text>
                                </View>
                              );
                            })}
                          </View>
                        ))}
                      </View>
                    );
                  })()}
                </>
              ) : null}
              {content.dayparts?.length ? (
                <>
                  <Text style={styles.subsectionTitle}>Tranches horaires</Text>
                  {content.dayparts.map((d, i) => (
                    <View key={`${d.label}-${i}`} style={styles.daypartCard}>
                      <Text style={styles.daypartCardTitle}>{d.label}</Text>
                      <View style={styles.daypartStatRow}>
                        <Text style={styles.daypartStatLabel}>Ce contenu</Text>
                        <Text style={styles.daypartStatValue}>{d.pct}%</Text>
                      </View>
                      <View style={styles.daypartStatRow}>
                        <Text style={styles.daypartStatLabel}>Chaîne</Text>
                        <Text style={styles.daypartStatValue}>{d.channel_pct != null ? `${d.channel_pct}%` : '\u2014'}</Text>
                      </View>
                    </View>
                  ))}
                </>
              ) : null}
              {content.scheduling ? (
                <>
                  <Text style={styles.subsectionTitle}>Séquencement</Text>
                  <View style={styles.kpiGrid}>
                    <Kpi label="Diffusions isolées" value={`${content.scheduling.standalone_pct}%`} />
                    <Kpi label="Enchaînées" value={`${content.scheduling.back_to_back_pct}%`} />
                  </View>
                  {content.scheduling.duration ? (
                    <MiniStatRow label="Durée type" value={`${content.scheduling.duration.avg_minutes} min \u00b1 ${content.scheduling.duration.stdev_minutes} min`} />
                  ) : null}
                </>
              ) : null}
            </AccordionSection>

            {content.context ? (
              <AccordionSection title="Contexte" subtitle="Voisins habituels dans la grille">
                {content.context.top_lead_in.length ? (
                  <>
                    <Text style={styles.subsectionTitle}>Avant</Text>
                    {content.context.top_lead_in.map((t, i) => <BarRow key={`${t.name}-${i}`} label={t.name} pct={t.pct} />)}
                  </>
                ) : null}
                {content.context.top_lead_out.length ? (
                  <>
                    <Text style={styles.subsectionTitle}>Après</Text>
                    {content.context.top_lead_out.map((t, i) => <BarRow key={`${t.name}-${i}`} label={t.name} pct={t.pct} />)}
                  </>
                ) : null}
                {content.context.lead_in_categories.length ? (
                  <>
                    <Text style={styles.subsectionTitle}>Environnement avant</Text>
                    {content.context.lead_in_categories.map((c, i) => <BarRow key={`${c.name}-${i}`} label={c.name} pct={c.pct} />)}
                  </>
                ) : null}
                {content.context.lead_out_categories.length ? (
                  <>
                    <Text style={styles.subsectionTitle}>Environnement après</Text>
                    {content.context.lead_out_categories.map((c, i) => <BarRow key={`${c.name}-${i}`} label={c.name} pct={c.pct} />)}
                  </>
                ) : null}
              </AccordionSection>
            ) : null}

            {content.ad_exposure || content.ad_environment ? (
              <AccordionSection title="Publicité" subtitle="Coupures pendant ce contenu">
                {content.ad_exposure ? (
                  <View style={styles.kpiGrid}>
                    <Kpi label="Coupures pendant ce contenu" value={String(content.ad_exposure.breaks_count)} hint={content.ad_exposure.avails_count ? `${content.ad_exposure.avails_count} spots` : undefined} />
                    <Kpi label="Pub / minute" value={`${content.ad_exposure.ad_seconds_per_minute}s`} hint={`chaîne : ${content.ad_exposure.channel_ad_seconds_per_minute}s`} />
                  </View>
                ) : content.ad_environment ? (
                  <View style={styles.kpiGrid}>
                    <Kpi label="Coupures / heure" value={String(content.ad_environment.avg_avails)} hint={`chaîne : ${content.ad_environment.channel_avg_avails}`} />
                    <Kpi label="Durée pub / heure" value={fmtMinutesLabel(content.ad_environment.avg_avails_duration_s / 60)} hint={`chaîne : ${fmtMinutesLabel(content.ad_environment.channel_avg_avails_duration_s / 60)}`} />
                  </View>
                ) : null}
              </AccordionSection>
            ) : null}

            {insights.length ? (
              <AccordionSection title="Pistes" subtitle={`${insights.length} observation${insights.length > 1 ? 's' : ''}`}>
                {insights.map((ins, i) => (
                  <View key={ins.title} style={[styles.insightItem, i === 0 && styles.insightItemFirst]}>
                    <Text style={styles.insightTitle}>{ins.title}</Text>
                    <Text style={styles.insightBody}>{ins.body}</Text>
                  </View>
                ))}
              </AccordionSection>
            ) : null}

          </View>
        </ScrollView>
      )}
    </View>
  );
}

function MiniStatRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.miniStatRow}>
      <Text style={styles.miniStatLabel}>{label}</Text>
      <Text style={styles.miniStatValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  selector: { backgroundColor: '#fff', paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#e7e9f2' },
  selRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  selLabel: { fontSize: 11, fontWeight: '600', color: '#5b6270', width: 50 },
  rangeButtons: { flexDirection: 'row', flex: 1, gap: 6 },
  rangeButton: { flex: 1, paddingVertical: 6, borderRadius: 6, backgroundColor: '#f6f7fb', alignItems: 'center' },
  rangeButtonActive: { backgroundColor: '#00114A' },
  rangeButtonText: { fontSize: 11.5, fontWeight: '600', color: '#5b6270' },
  rangeButtonTextActive: { color: '#fff' },
  navRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
  navButton: { paddingVertical: 6, paddingHorizontal: 10, borderRadius: 6, borderWidth: 1, borderColor: '#e7e9f2' },
  navButtonText: { fontSize: 11.5, fontWeight: '600', color: '#00114A' },
  titleBox: { flex: 1, borderWidth: 1, borderColor: '#e7e9f2', borderRadius: 6, paddingHorizontal: 10, paddingVertical: 8, backgroundColor: '#f6f7fb' },
  titleBoxText: { fontSize: 12.5, color: '#00114A' },
  errorTextSmall: { fontSize: 11, color: '#c0392b', marginTop: 4 },
  modalContainer: { flex: 1, backgroundColor: '#fff', paddingTop: 50 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 12 },
  modalTitle: { fontSize: 16, fontWeight: '700', color: '#00114A' },
  modalClose: { fontSize: 14, color: '#3b6fd6', fontWeight: '600' },
  modalSearch: { marginHorizontal: 16, marginBottom: 8, borderWidth: 1, borderColor: '#e7e9f2', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, fontSize: 14 },
  modalRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#f0f1f5' },
  modalRowTitle: { flex: 1, fontSize: 14, color: '#00114A', marginRight: 10 },
  modalRowCount: { fontSize: 12, color: '#8b93a8' },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingTop: 40, paddingHorizontal: 20 },
  errorText: { color: '#c0392b', fontSize: 13, textAlign: 'center' },
  emptyText: { color: '#5b6270', fontSize: 13, textAlign: 'center' },
  detailCard: { flexDirection: 'row', backgroundColor: '#fff', margin: 12, borderRadius: 10, borderWidth: 1, borderColor: '#e7e9f2', padding: 14, gap: 12 },
  detailThumbWrap: { width: 56, height: 56, borderRadius: 8, overflow: 'hidden', backgroundColor: '#e7e9f2', flexShrink: 0 },
  detailThumb: { width: '100%', height: '100%' },
  detailThumbEmpty: { width: '100%', height: '100%', backgroundColor: '#e7e9f2' },
  detailBody: { flex: 1 },
  detailTitle: { fontSize: 15, fontWeight: '700', color: '#00114A' },
  detailSubtitle: { fontSize: 12, color: '#5b6270', marginTop: 1 },
  detailMeta: { fontSize: 11, color: '#5b6270', marginTop: 4 },
  detailDesc: { fontSize: 11.5, color: '#00114A', marginTop: 6, lineHeight: 16 },
  detailAirings: { fontSize: 10.5, color: '#8b93a8', marginTop: 6 },
  accordionWrap: { paddingHorizontal: 12, paddingBottom: 20 },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  kpiCard: { flexBasis: '47%', backgroundColor: '#f6f7fb', borderRadius: 8, padding: 10 },
  kpiValue: { fontSize: 16, fontWeight: '700', color: '#00114A' },
  kpiLabel: { fontSize: 10, color: '#5b6270', marginTop: 1 },
  kpiHint: { fontSize: 9.5, color: '#8b93a8', marginTop: 2 },
  subsectionTitle: { fontSize: 11.5, fontWeight: '700', color: '#00114A', marginTop: 12, marginBottom: 4 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 },
  barLabel: { width: 90, fontSize: 11, color: '#5b6270', flexShrink: 0 },
  barTrack: { flex: 1, height: 7, backgroundColor: '#e7e9f2', borderRadius: 4, overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: '#00114A' },
  barValue: { width: 40, textAlign: 'right', fontSize: 11, fontWeight: '600', color: '#00114A' },
  miniStatRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4, marginTop: 4 },
  miniStatLabel: { fontSize: 11, color: '#5b6270' },
  miniStatValue: { fontSize: 11, fontWeight: '600', color: '#00114A' },
  shortSampleNote: { fontSize: 10.5, color: '#c9820a', marginTop: 6, lineHeight: 15 },
  calSingleDayText: { fontSize: 12, color: '#00114A', marginTop: 2 },
  calLegend: { fontSize: 10.5, color: '#8b93a8', marginTop: 2, marginBottom: 6 },
  calTable: { marginTop: 4 },
  calHeaderRow: { flexDirection: 'row', marginBottom: 4 },
  calWeekLabelSpacer: { width: 26 },
  calDayLabel: { flex: 1, textAlign: 'center', fontSize: 10, fontWeight: '700', color: '#5b6270' },
  calWeekRow: { flexDirection: 'row', alignItems: 'center', marginTop: 3 },
  calWeekLabel: { width: 26, fontSize: 9.5, color: '#8b93a8' },
  calCell: { flex: 1, aspectRatio: 1, marginHorizontal: 1.5, borderRadius: 4, backgroundColor: '#00114A', alignItems: 'center', justifyContent: 'center' },
  calCellEmpty: { flex: 1, aspectRatio: 1, marginHorizontal: 1.5 },
  calCellText: { fontSize: 9, fontWeight: '700' },
  daypartCard: { backgroundColor: '#f6f7fb', borderRadius: 8, padding: 10, marginTop: 8 },
  daypartCardTitle: { fontSize: 12, fontWeight: '700', color: '#00114A', marginBottom: 4 },
  daypartStatRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 2 },
  daypartStatLabel: { fontSize: 11, color: '#5b6270' },
  daypartStatValue: { fontSize: 11, fontWeight: '600', color: '#00114A' },
  insightItem: { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#f5f6fa' },
  insightItemFirst: { marginTop: 0, paddingTop: 0, borderTopWidth: 0 },
  insightTitle: { fontSize: 12, fontWeight: '700', color: '#00114A' },
  insightBody: { fontSize: 11, color: '#5b6270', lineHeight: 16, marginTop: 2 },
});
