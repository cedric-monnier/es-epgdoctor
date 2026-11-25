import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/RootNavigator';
import ChannelCartouche from '../components/ChannelCartouche';
import FriseView from './views/FriseView';
import SemaineView from './views/SemaineView';
import HeatmapView from './views/HeatmapView';
import DnaView from './views/DnaView';
import ProgrammesView from './views/ProgrammesView';

type Props = NativeStackScreenProps<RootStackParamList, 'ChannelDetail'>;

type Tab = 'frise' | 'semaine' | 'heatmap' | 'dna' | 'programmes';

const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'frise', label: 'Frise' },
  { key: 'semaine', label: 'Semaine' },
  { key: 'heatmap', label: 'Heatmap' },
  { key: 'dna', label: 'ADN' },
  // Same relative order as the web (Check, Analyse, Programmes, Ads,
  // Users, API & MCP) — Programmes comes right after the Analyse
  // sub-views (2026-08-30).
  { key: 'programmes', label: 'Programmes' },
];

// Cédric, 2026-08-29: "etudie bine la page d'anlyse de notre system
// [...] propose le portage des differents modules." The nav's own
// system header is hidden for this screen (RootNavigator) — the
// cartouche below now owns both the back button and the channel
// identity, matching the validated mockup rather than duplicating the
// name in two places (a native title bar AND the cartouche).
export default function ChannelDetailScreen({ route }: Props) {
  const { source } = route.params;
  const channelId = source.channelId!;
  // Frise selected by default — same real reasoning as the web app's
  // own toggle (Cédric's explicit request there): a full week or a
  // dense heatmap shouldn't be the first thing shown, a simple linear
  // view around "now" should.
  const [tab, setTab] = useState<Tab>('frise');

  return (
    <View style={styles.root}>
      <SafeAreaView edges={['top']} style={styles.cartoucheSafeArea}>
        <ChannelCartouche source={source} />
      </SafeAreaView>

      <View style={styles.tabBar}>
        {TABS.map((t) => (
          <TouchableOpacity key={t.key} style={[styles.tabButton, tab === t.key && styles.tabButtonActive]} onPress={() => setTab(t.key)}>
            <Text style={[styles.tabButtonText, tab === t.key && styles.tabButtonTextActive]}>{t.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Each sub-view keeps its own real state (window/week, loading,
          errors) — mounting only the active one, rather than all 4
          simultaneously, so switching tabs doesn't run 4 real network
          requests at once for views that aren't even visible. */}
      {tab === 'frise' && <FriseView channelId={channelId} />}
      {tab === 'semaine' && <SemaineView channelId={channelId} />}
      {tab === 'heatmap' && <HeatmapView channelId={channelId} />}
      {tab === 'dna' && <DnaView channelId={channelId} />}
      {tab === 'programmes' && <ProgrammesView channelId={channelId} />}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f6f7fb' },
  cartoucheSafeArea: { backgroundColor: '#00114A' },
  tabBar: { flexDirection: 'row', backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#e7e9f2' },
  tabButton: { flex: 1, paddingVertical: 12, alignItems: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabButtonActive: { borderBottomColor: '#FFCC00' },
  tabButtonText: { fontSize: 11, fontWeight: '600', color: '#8b93a8' },
  tabButtonTextActive: { color: '#00114A' },
});
