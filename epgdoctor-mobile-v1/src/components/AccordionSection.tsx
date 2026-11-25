import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

export default function AccordionSection({
  title,
  subtitle,
  defaultOpen,
  children,
}: {
  title: string;
  subtitle?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(Boolean(defaultOpen));
  return (
    <View style={styles.item}>
      <TouchableOpacity style={styles.head} onPress={() => setOpen((v) => !v)}>
        <View style={styles.headText}>
          <Text style={styles.title}>{title}</Text>
          {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
        </View>
        <Text style={styles.chevron}>{open ? '\u2303' : '\u2304'}</Text>
      </TouchableOpacity>
      {open ? <View style={styles.body}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  item: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#e7e9f2', borderRadius: 10, marginBottom: 8, overflow: 'hidden' },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 12 },
  headText: { flex: 1, marginRight: 8 },
  title: { fontSize: 13, fontWeight: '700', color: '#00114A' },
  subtitle: { fontSize: 10.5, color: '#5b6270', marginTop: 1 },
  chevron: { fontSize: 15, color: '#5b6270' },
  body: { paddingHorizontal: 14, paddingBottom: 14, borderTopWidth: 1, borderTopColor: '#e7e9f2', paddingTop: 10 },
});
