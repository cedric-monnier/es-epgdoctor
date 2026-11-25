import React, { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { ApiError, useAuth } from '../auth/AuthContext';
import { getBaseUrl, getToken } from '../api/client';

export default function LoginScreen() {
  const { login } = useAuth();
  const [baseUrl, setBaseUrlInput] = useState('');
  const [token, setTokenInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Pre-fill from whatever was previously saved (even a credential
  // that just failed verification on launch, see AuthContext) — so a
  // stale token doesn't force retyping the whole server URL again,
  // just the one field that actually needs fixing.
  React.useEffect(() => {
    (async () => {
      const [savedUrl, savedToken] = await Promise.all([getBaseUrl(), getToken()]);
      if (savedUrl) setBaseUrlInput(savedUrl);
      if (savedToken) setTokenInput(savedToken);
    })();
  }, []);

  const handleSubmit = async () => {
    setError(null);
    if (!baseUrl.trim() || !token.trim()) {
      setError('Adresse du serveur et clé requises.');
      return;
    }
    setSubmitting(true);
    try {
      await login(baseUrl.trim(), token.trim());
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Connexion impossible — vérifie l\u2019adresse et la clé.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.card}>
        <Text style={styles.title}>EPG Doctor</Text>
        <Text style={styles.subtitle}>Connexion</Text>

        <Text style={styles.label}>Adresse du serveur</Text>
        <TextInput
          style={styles.input}
          placeholder="https://es-epgdoctor.cedric-monnier.workers.dev"
          placeholderTextColor="#8b93a8"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          value={baseUrl}
          onChangeText={setBaseUrlInput}
        />

        <Text style={styles.label}>Clé (maîtresse ou compte)</Text>
        <TextInput
          style={styles.input}
          placeholder="Clé d'accès"
          placeholderTextColor="#8b93a8"
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          value={token}
          onChangeText={setTokenInput}
        />

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <TouchableOpacity style={[styles.button, submitting && styles.buttonDisabled]} onPress={handleSubmit} disabled={submitting}>
          {submitting ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Se connecter</Text>}
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f6f7fb', justifyContent: 'center', padding: 20 },
  card: { backgroundColor: '#fff', borderRadius: 12, padding: 24, borderWidth: 1, borderColor: '#e7e9f2' },
  title: { fontSize: 22, fontWeight: '700', color: '#00114A', textAlign: 'center' },
  subtitle: { fontSize: 14, color: '#5b6270', textAlign: 'center', marginBottom: 24 },
  label: { fontSize: 12.5, fontWeight: '600', color: '#5b6270', marginBottom: 6, marginTop: 12 },
  input: { borderWidth: 1, borderColor: '#e7e9f2', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, color: '#00114A' },
  error: { color: '#c0392b', fontSize: 13, marginTop: 12 },
  button: { backgroundColor: '#00114A', borderRadius: 8, paddingVertical: 14, alignItems: 'center', marginTop: 20 },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: '#fff', fontSize: 15, fontWeight: '600' },
});
