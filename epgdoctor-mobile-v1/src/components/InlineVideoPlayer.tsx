import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useEvent } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';

// Cédric, 2026-08-29: "il faut resoudre le sujet player video." Real
// HLS playback via expo-video (useVideoPlayer + VideoView, confirmed
// current API). Not muted by default — same choice already made on
// the web side (client/channels.js's own initAnalyseVideoPlayer:
// "there's no autoplay-policy reason to keep it muted either").
//
// LOADING_TIMEOUT_MS guards against a real, currently-open expo-video
// bug (github.com/expo/expo/issues/36673): for an invalid or
// not-yet-available HLS URL, `statusChange` can fire once with
// 'loading' and then NEVER progress to 'error' — no further updates
// at all. Relying only on status === 'error' would leave a spinner
// showing forever on a genuinely broken/offline channel feed. If
// still 'loading' after this timeout, the same friendly message is
// shown as a real error would produce — the person doesn't need to
// know WHY expo-video never confirmed the failure, only that
// something's wrong with this feed right now.
//
// No Picture-in-Picture for now — it requires the expo-video config
// plugin (app.json) to actually do anything at runtime, and that
// plugin has its own real, currently-open bug on Android (issue
// #39988: adds the FOREGROUND_SERVICE_MEDIA_PLAYBACK permission even
// with supportsBackgroundPlayback:false, a real Google Play rejection
// risk) — not worth pulling in for a feature this app doesn't need
// yet. Basic playback works fully without the plugin.
const LOADING_TIMEOUT_MS = 15000;

export default function InlineVideoPlayer({ playerUrl }: { playerUrl: string }) {
  const player = useVideoPlayer(playerUrl, (p) => {
    p.play();
  });
  const { status, error } = useEvent(player, 'statusChange', { status: player.status });
  const [timedOut, setTimedOut] = useState(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setTimedOut(false);
    if (status === 'loading') {
      timeoutRef.current = setTimeout(() => setTimedOut(true), LOADING_TIMEOUT_MS);
    } else if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, [status]);

  const hasFailed = status === 'error' || timedOut;

  return (
    <View style={styles.wrap}>
      <VideoView player={player} style={styles.video} nativeControls contentFit="contain" />
      {status === 'loading' && !timedOut ? (
        <View style={styles.overlay}>
          <ActivityIndicator color="#fff" />
        </View>
      ) : null}
      {hasFailed ? (
        <View style={styles.overlay}>
          <Text style={styles.errorText}>
            {error?.message ? `Lecture impossible : ${error.message}` : 'Lecture impossible — le flux est peut-être hors ligne.'}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'relative', width: '100%', aspectRatio: 16 / 9, borderRadius: 8, overflow: 'hidden', backgroundColor: '#000' },
  video: { width: '100%', height: '100%' },
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.55)', paddingHorizontal: 16 },
  errorText: { color: '#fff', fontSize: 12, textAlign: 'center' },
});
