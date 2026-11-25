import React, { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { getLatestEpgDate } from '../api/client';
import type { Source } from '../api/types';
import InlineVideoPlayer from './InlineVideoPlayer';

function fmtDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
}

// Cédric, 2026-08-29: "etudie bine la page d'anlyse de notre system
// [...] propose le portage des differents modules." The channel
// cartouche (markup/shell.js's renderAnalyseChannelHeader on the web)
// had never been ported at all — this screen previously showed only
// the bare channel name as a native nav title. Compact by design
// (mockup validated first, apercu-portage-mobile-analyse.html): logo
// + name + provider on one line, EPG date below, video collapsed by
// default rather than always visible as on the web — real vertical
// space is precious on a narrow phone screen. Real HLS playback
// (2026-08-29, "il faut resoudre le sujet player video") via
// InlineVideoPlayer (expo-video) — no longer a placeholder.
export default function ChannelCartouche({ source }: { source: Source }) {
  const navigation = useNavigation();
  const [latestEpgDate, setLatestEpgDate] = useState<string | null>(null);
  const [videoExpanded, setVideoExpanded] = useState(false);

  useEffect(() => {
    if (!source.channelId) return;
    getLatestEpgDate(source.channelId)
      .then((res) => setLatestEpgDate(res.latest_epg_date))
      .catch(() => {
        // best-effort — the line simply stays absent, same posture as the web's own fetchAndPatchLatestEpgDate
      });
  }, [source.channelId]);

  const formattedDate = fmtDate(latestEpgDate);

  return (
    <View style={styles.container}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <Text style={styles.back}>{'\u2039'}</Text>
        </TouchableOpacity>
      </View>
      <View style={styles.mainRow}>
        <View style={styles.logoWrap}>{source.logoUrl ? <Image source={{ uri: source.logoUrl }} style={styles.logo} /> : null}</View>
        <View style={styles.nameCol}>
          <Text style={styles.name} numberOfLines={1}>{source.name}</Text>
          {source.provider ? <Text style={styles.provider}>{source.provider}</Text> : null}
        </View>
      </View>
      <View style={styles.metaRow}>
        <Text style={styles.epgDate}>{formattedDate ? `EPG disponible jusqu'au ${formattedDate}` : ''}</Text>
        {source.playerUrl ? (
          <TouchableOpacity style={styles.videoToggle} onPress={() => setVideoExpanded((v) => !v)}>
            <Text style={styles.videoToggleText}>{videoExpanded ? 'Masquer' : '\u25b6 Direct'}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
      {videoExpanded && source.playerUrl ? (
        <View style={styles.videoWrap}>
          <InlineVideoPlayer playerUrl={source.playerUrl} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { backgroundColor: '#00114A', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 14 },
  topBar: { marginBottom: 6 },
  back: { color: '#fff', fontSize: 26, fontWeight: '300' },
  mainRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  logoWrap: { width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(255,255,255,0.9)', overflow: 'hidden' },
  logo: { width: '100%', height: '100%' },
  nameCol: { flex: 1 },
  name: { color: '#fff', fontSize: 17, fontWeight: '700' },
  provider: { color: 'rgba(255,255,255,0.75)', fontSize: 11, marginTop: 1 },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 10 },
  epgDate: { color: 'rgba(255,255,255,0.7)', fontSize: 10.5, flex: 1 },
  videoToggle: { backgroundColor: 'rgba(255,255,255,0.12)', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 20 },
  videoToggleText: { color: '#fff', fontSize: 11, fontWeight: '600' },
  videoWrap: { marginTop: 10 },
});
