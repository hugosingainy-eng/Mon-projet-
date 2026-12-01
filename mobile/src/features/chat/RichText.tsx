import React from 'react';
import { Text, View } from 'react-native';

import { fonts, space, type, useColors } from '@/theme';

// Rendu léger : paragraphes, listes, gras et italique. Suffisant pour une conversation.
function inline(text: string, key: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*)/g).filter(Boolean);
  return parts.map((p, i) => {
    if (p.startsWith('**')) return <Text key={`${key}-${i}`} style={{ fontFamily: fonts.sansBold }}>{p.slice(2, -2)}</Text>;
    if (p.startsWith('*')) return <Text key={`${key}-${i}`} style={{ fontStyle: 'italic' }}>{p.slice(1, -1)}</Text>;
    return p;
  });
}

const ITEM = /^\s*([-•*]|\d+[.)])\s+(.*)$/;

type Block = { kind: 'p'; text: string } | { kind: 'list'; items: { marker: string; text: string }[] };

/** Regroupe les lignes en paragraphes et en listes, même quand une liste suit directement une phrase. */
export function toBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  for (const chunk of text.trim().split(/\n{2,}/)) {
    let para: string[] = [];
    const flush = () => { if (para.length) { blocks.push({ kind: 'p', text: para.join('\n') }); para = []; } };
    for (const line of chunk.split('\n')) {
      const m = line.match(ITEM);
      if (m) {
        flush();
        const last = blocks.at(-1);
        const item = { marker: /\d/.test(m[1]) ? m[1].replace(')', '.') : '•', text: m[2] };
        if (last?.kind === 'list') last.items.push(item); else blocks.push({ kind: 'list', items: [item] });
      } else if (line.trim()) {
        para.push(line.replace(/^#+\s*/, ''));
      }
    }
    flush();
  }
  return blocks;
}

export function RichText({ text, color }: { text: string; color?: string }) {
  const c = useColors();
  const style = [type.body, { color: color ?? c.text }];
  return (
    <View style={{ gap: space.md }}>
      {toBlocks(text).map((block, b) =>
        block.kind === 'list' ? (
          <View key={b} style={{ gap: space.sm }}>
            {block.items.map((it, i) => (
              <View key={i} style={{ flexDirection: 'row', gap: space.sm }}>
                <Text style={[style, { color: c.sage, minWidth: 16 }]}>{it.marker}</Text>
                <Text style={[style, { flex: 1 }]}>{inline(it.text, `${b}-${i}`)}</Text>
              </View>
            ))}
          </View>
        ) : (
          <Text key={b} style={style}>{inline(block.text, String(b))}</Text>
        ),
      )}
    </View>
  );
}
