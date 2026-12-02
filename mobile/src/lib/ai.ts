import { fetch as streamingFetch } from 'expo/fetch';
import { Platform } from 'react-native';

import type { ModeId, StyleId, TopicId } from '@/content/modes';
import { API_URL } from '@/lib/config';
import { getAccessToken } from '@/lib/supabase';

export type ChatTurn = { role: 'user' | 'assistant'; content: string };
export type ChatContext = {
  name: string;
  mode: ModeId;
  styles: StyleId[];
  frankness: number;
  topic: TopicId | null;
  voice: boolean;
  memory: { id: string; text: string }[] | null; // null = mémoire désactivée ou conversation temporaire
  journal?: string | null; // entrée de journal partagée volontairement
  localTime: string;
};

export class AiError extends Error {
  constructor(
    message: string,
    public kind: 'offline' | 'config' | 'limit' | 'server',
    public code: string = kind, // code technique court, affiché en petit pour le diagnostic
    public canRetry: boolean = true, // false = « Réessayer » ne peut pas marcher dans cette ouverture de page
  ) { super(message); }
}

const MESSAGES = {
  offline: 'Pas de connexion pour le moment. Ton message est gardé, réessaie quand le réseau revient.',
  server: 'Je n\'arrive pas à te répondre pour l\'instant. Réessaie dans un moment.',
};



// Une phrase simple par code d'erreur de la plateforme de l'aperçu (contrat sample.d.ts).
type Copy = { text: string; kind: AiError['kind']; retry: boolean };
const BRIDGE_COPY: Record<string, Copy> = {
  // Absence de la capacité (claude.use("sample") → null) : claude.d.ts:8-21
  indisponible:        { kind: 'config', retry: false, text: 'L\'IA ne fonctionne pas dans cette façon d\'ouvrir l\'aperçu. Ouvre-le depuis Claude (l\'application ou claude.ai), connecté à ton compte.' },
  // « Hide the feature for this view — permanent, never re-ask »
  not_granted:         { kind: 'config', retry: false, text: 'Claude n\'a pas reçu l\'autorisation de répondre ici. Recharge la page, puis accepte la demande d\'autorisation quand elle s\'affiche.' },
  sampling_disabled:   { kind: 'config', retry: false, text: 'L\'IA n\'est pas activée pour ton compte Claude, je ne peux donc pas te répondre dans cet aperçu.' },
  not_declared:        { kind: 'config', retry: false, text: 'L\'IA n\'est pas branchée sur cette version de l\'aperçu. Préviens la personne qui l\'a publié.' },
  capability_disabled: { kind: 'config', retry: false, text: 'L\'IA ne fonctionne pas dans cette application. Mets Claude à jour ou ouvre l\'aperçu dans un autre navigateur.' },
  capability_removed:  { kind: 'config', retry: false, text: 'L\'IA ne fonctionne pas dans cette application. Mets Claude à jour ou ouvre l\'aperçu dans un autre navigateur.' },
  // « A page bug — nothing was sent »
  invalid_request:     { kind: 'server', retry: false, text: 'Un souci technique empêche l\'envoi de ton message. Ce n\'est pas de ta faute, il va être corrigé.' },
  transform_error:     { kind: 'server', retry: false, text: 'Un souci technique empêche l\'envoi de ton message. Ce n\'est pas de ta faute, il va être corrigé.' },
  queue_overflow:      { kind: 'server', retry: false, text: 'Un souci technique empêche l\'envoi de ton message. Ce n\'est pas de ta faute, il va être corrigé.' },
  prompt_too_large:    { kind: 'limit',  retry: false, text: 'Cette conversation est devenue trop longue. Commence une nouvelle conversation pour continuer.' },
  // « Tell the viewer, keep the control »
  rate_limited:        { kind: 'limit',  retry: true,  text: 'Trop de messages d\'un coup. Attends une minute, puis réessaie.' },
  usage_limit:         { kind: 'limit',  retry: true,  text: 'Tu as atteint la limite d\'utilisation de ton compte Claude pour le moment. Réessaie plus tard.' },
  session_expired:     { kind: 'config', retry: false, text: 'Ta session Claude a expiré. Reconnecte-toi à Claude, puis rouvre l\'aperçu.' },
  refused:             { kind: 'server', retry: false, text: 'Je ne peux pas répondre à ce message tel quel. Essaie de le dire autrement ; si tu es en danger, ouvre le menu en haut à droite puis « Aide urgente ».' },
  empty_completion:    { kind: 'server', retry: false, text: 'Je n\'ai pas trouvé quoi te répondre cette fois. Reformule ton message ou envoie-le en plus court.' },
  upstream_error:      { kind: 'server', retry: true,  text: 'La liaison avec l\'IA a été coupée. Vérifie ta connexion, puis touche Réessayer.' },
};

// Pont optionnel : lorsqu'elle est ouverte dans un environnement qui fournit Claude directement
// (aperçu en ligne), l'app passe par lui au lieu du serveur.
type Bridge = (body: unknown, onText: (full: string) => void, signal?: AbortSignal) => Promise<string>;
const bridge = (): Bridge | null =>
  Platform.OS === 'web' ? ((globalThis as unknown as { confieBridge?: Bridge }).confieBridge ?? null) : null;

/** Envoie la conversation et diffuse la réponse au fil de l'eau. Renvoie le texte complet. */
export async function streamChat(messages: ChatTurn[], context: ChatContext, onText: (full: string) => void, signal?: AbortSignal): Promise<string> {
  const body = { messages: messages.slice(-40), context };
  const viaBridge = bridge();
  if (viaBridge) {
    try { return await viaBridge(body, onText, signal); } catch (e) {
      const err = (e ?? {}) as { name?: string; code?: string; reason?: string; message?: string };
      const code = typeof err.code === 'string' ? err.code : err.message === 'indisponible' ? 'indisponible' : 'upstream_error';
      // « cancelled — Not something to tell the viewer » (sample.d.ts:650-653)
      if (err.name === 'AbortError' || code === 'cancelled' || signal?.aborted) throw Object.assign(new Error('arrêté'), { name: 'AbortError' });
      const copy = BRIDGE_COPY[code === 'rate_limited' && err.reason === 'usage_limit' ? 'usage_limit' : code] ?? BRIDGE_COPY.upstream_error;
      throw new AiError(copy.text, copy.kind, code, copy.retry);
    }
  }

  let res: Response;
  try {
    const token = await getAccessToken();
    res = (await streamingFetch(`${API_URL}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      signal,
    })) as unknown as Response;
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new AiError(MESSAGES.offline, 'offline');
  }

  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    const kind = res.status === 429 ? 'limit' : res.status === 503 ? 'config' : 'server';
    throw new AiError(data.error || MESSAGES.server, kind);
  }

  let full = '';
  const reader = res.body?.getReader();
  if (!reader) {
    full = await res.text();
    onText(full);
  } else {
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      full += decoder.decode(value, { stream: true });
      onText(full);
    }
  }
  if (!full.trim()) throw new AiError(MESSAGES.server, 'server');
  return full;
}

export type Video = { id: string; title: string; channel: string; url: string; thumbnail: string | null };

/** Vidéos YouTube vérifiées par le serveur. `verified: false` = le serveur n'a pas de clé YouTube. */
export async function searchVideos(query: string): Promise<{ verified: boolean; videos: Video[]; searchUrl: string }> {
  const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
  if (bridge()) return { verified: false, videos: [], searchUrl };
  try {
    const res = await fetch(`${API_URL}/api/videos?q=${encodeURIComponent(query)}`);
    if (!res.ok) return { verified: false, videos: [], searchUrl };
    const data = (await res.json()) as { verified: boolean; videos: Video[] };
    return { ...data, searchUrl };
  } catch {
    return { verified: false, videos: [], searchUrl };
  }
}
