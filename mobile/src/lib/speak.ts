import * as Speech from 'expo-speech';
import { Platform } from 'react-native';

import { speakable } from '@/lib/tags';
import { useSettings } from '@/store/settings';

// Lecture à voix haute, uniquement à la demande de la personne.
// Ordre de préférence : 1) voix naturelle de la plateforme quand l'aperçu en offre une (jamais sur iPhone
// aujourd'hui) ; 2) la meilleure voix française installée sur l'appareil, féminine ou masculine.
// Ce sont toujours des voix de synthèse : l'app ne prétend jamais qu'un humain parle.

export type VoiceGender = 'femme' | 'homme';
export type DeviceVoice = { id: string; name: string; lang: string; quality?: string };

// Prénoms des voix françaises connues des téléphones et navigateurs (Apple, Microsoft, Google Chrome).
// Liste indicative : quand aucun nom n'est reconnu, on le dit au lieu de deviner.
const FEMME = ['amélie', 'amelie', 'audrey', 'aurélie', 'aurelie', 'marie', 'virginie', 'céline', 'celine', 'julie', 'denise', 'hortense', 'léa', 'lea', 'chantal', 'sylvie', 'eloise', 'éloïse', 'brigitte', 'vivienne', 'coralie', 'charline', 'ariane', 'flo', 'sandy', 'shelley', 'grandma', 'caroline', 'jacqueline', 'yvette', 'josephine', 'joséphine'];
const HOMME = ['thomas', 'daniel', 'nicolas', 'henri', 'paul', 'jacques', 'eddy', 'reed', 'rocko', 'grandpa', 'claude', 'guillaume', 'antoine', 'alain', 'rémy', 'remy', 'mathieu', 'jean', 'jerome', 'jérôme', 'maurice', 'yves', 'gerard', 'gérard', 'fabrice', 'lucien'];

const words = (name: string) => name.toLowerCase().split(/[^a-zàâäçéèêëîïôöùûüœ]+/).filter(Boolean);
export const genderOf = (name: string): VoiceGender | null => {
  const w = words(name);
  if (w.some((x) => FEMME.includes(x)) || /female|femme|féminin/i.test(name)) return 'femme';
  if (w.some((x) => HOMME.includes(x)) || /\bmale\b|homme|masculin/i.test(name)) return 'homme';
  return null;
};
const qualityScore = (v: DeviceVoice) =>
  (/premium/i.test(v.name + v.id + (v.quality ?? '')) ? 4 : 0) + (/natural|neural|online/i.test(v.name + v.id) ? 3 : 0) +
  (/enhanced|améliorée/i.test(v.name + v.id + (v.quality ?? '')) ? 2 : 0) - (/compact|eloquence|novelty/i.test(v.id) ? 1 : 0) -
  (/^(eddy|flo|reed|rocko|sandy|shelley|grandma|grandpa)\b/i.test(v.name) ? 2 : 0); // voix « Eloquence », très robotiques

/** La meilleure voix française de l'appareil pour ce genre. `sure` est faux quand aucun nom n'a été reconnu. */
export function pickFrenchVoice(voices: DeviceVoice[], gender: VoiceGender): { voice: DeviceVoice | null; sure: boolean } {
  const fr = voices.filter((v) => v.lang?.toLowerCase().replace('_', '-').startsWith('fr'));
  const region = (v: DeviceVoice) => (/^fr[-_]fr/i.test(v.lang) ? 1 : 0);
  const sort = (xs: DeviceVoice[]) => [...xs].sort((a, b) => qualityScore(b) - qualityScore(a) || region(b) - region(a) || a.name.localeCompare(b.name));
  const match = sort(fr.filter((v) => genderOf(v.name) === gender));
  if (match.length) return { voice: match[0], sure: true };
  const unknown = sort(fr.filter((v) => genderOf(v.name) === null));
  return { voice: unknown[0] ?? sort(fr)[0] ?? null, sure: false };
}

export async function deviceVoices(): Promise<DeviceVoice[]> {
  try {
    let all = await Speech.getAvailableVoicesAsync();
    if (all.length === 0) { await new Promise((r) => setTimeout(r, 500)); all = await Speech.getAvailableVoicesAsync(); }
    return all.map((v) => ({ id: v.identifier, name: v.name, lang: v.language, quality: String(v.quality ?? '') }));
  } catch { return []; }
}

// Pont de l'aperçu en ligne (voix naturelle de la plateforme), voir scripts/preview-voice.js.
type PlatformVoice = {
  available: () => Promise<{ tts: boolean; voices: string[] }>;
  speak: (lines: unknown, opts?: unknown) => Promise<unknown>;
  stop: () => Promise<boolean>;
};
const platform = (): PlatformVoice | null => (Platform.OS === 'web' ? ((globalThis as unknown as { confieVoice?: PlatformVoice }).confieVoice ?? null) : null);
// Le contrat de la plateforme ne décrit pas le timbre de ses voix : cette répartition est un choix à l'oreille, pas une garantie.
const PLATFORM_VOICE: Record<VoiceGender, string> = { femme: 'airy', homme: 'rounded' };

export type VoiceSource = 'naturelle' | 'appareil' | 'aucune';
let naturalReady: boolean | null = null;
export async function voiceSource(): Promise<VoiceSource> {
  const p = platform();
  if (p && naturalReady === null) naturalReady = await p.available().then((a) => !!a.tts, () => false);
  if (p && naturalReady) return 'naturelle';
  return (await deviceVoices()).some((v) => v.lang?.toLowerCase().startsWith('fr')) || Platform.OS !== 'web' ? 'appareil' : 'aucune';
}

let token = 0;
/** Dit un texte avec la voix choisie. Renvoie quand la lecture est finie ou arrêtée. Ne lève jamais d'erreur. */
export async function speakText(raw: string, onDone?: () => void): Promise<void> {
  const mine = ++token;
  const text = speakable(raw).slice(0, 4000);
  const { voiceGender, voiceRate } = useSettings.getState();
  const done = () => { if (mine === token) onDone?.(); };
  if (!text) return done();
  const p = platform();
  if (p && naturalReady !== false) {
    // Appel direct dans le toucher : la plateforme exige que la lecture parte d'un geste de la personne.
    const ok = await p.speak(text, { voice: PLATFORM_VOICE[voiceGender], rate: voiceRate, language: 'fr' }).then(() => true, () => false);
    if (ok) return done();
    if (mine !== token) return;
  }
  const { voice } = pickFrenchVoice(await deviceVoices(), voiceGender);
  await new Promise<void>((resolve) => {
    try {
      Speech.speak(text, { language: 'fr-FR', voice: voice?.id, rate: voiceRate, onDone: () => resolve(), onStopped: () => resolve(), onError: () => resolve() });
    } catch { resolve(); }
  });
  done();
}

export function stopSpeech() {
  token++;
  platform()?.stop().catch(() => {});
  try { Speech.stop(); } catch { /* rien à arrêter */ }
}
