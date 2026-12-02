import { Figtree_400Regular } from '@expo-google-fonts/figtree/400Regular';
import { Figtree_500Medium } from '@expo-google-fonts/figtree/500Medium';
import { Figtree_600SemiBold } from '@expo-google-fonts/figtree/600SemiBold';
import { Fraunces_600SemiBold } from '@expo-google-fonts/fraunces/600SemiBold';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router/stack';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useHydrated } from '@/lib/hydration';
import { space, useColors, useIsDark } from '@/theme';
import { Button, Txt } from '@/ui';
import { ConfirmHost } from '@/ui/confirm';

SplashScreen.preventAutoHideAsync().catch(() => {});

// Finitions pour le web sur téléphone : pas de surbrillance grise au toucher, pas de zoom au double appui,
// pas d'effet élastique de la page, pas de sélection de texte accidentelle sur les boutons.
if (Platform.OS === 'web' && typeof document !== 'undefined' && !document.getElementById('confie-touch')) {
  const style = document.createElement('style');
  style.id = 'confie-touch';
  style.textContent = `
    * { -webkit-tap-highlight-color: transparent; }
    html, body { overscroll-behavior: none; -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
    [role="button"], [role="tab"], [role="radio"], [role="switch"], [role="link"], a, button { touch-action: manipulation; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
    @media (prefers-reduced-motion: reduce) { * { animation-duration: 0.01ms !important; transition-duration: 0.01ms !important; } }
  `;
  document.head.appendChild(style);
}

// Clavier du téléphone (web) : quand il s'ouvre, seule la zone visible rétrécit. On ajuste alors la hauteur
// de l'app à cette zone, pour que la barre de saisie reste juste au-dessus du clavier, et on ramène le champ
// actif à l'écran. Sans effet là où le clavier est invisible pour la page (app intégrée dans un cadre).
if (Platform.OS === 'web' && typeof window !== 'undefined' && window.visualViewport) {
  const vv = window.visualViewport;
  const fit = () => {
    const root = document.getElementById('root');
    const keyboard = window.innerHeight - vv.height > 80;
    if (root) root.style.height = keyboard ? `${Math.round(vv.height)}px` : '';
    if (!keyboard) return;
    if (window.scrollY || vv.offsetTop) window.scrollTo(0, 0); // Safari fait défiler la page : on annule
    const el = document.activeElement as HTMLElement | null;
    if (el && /^(INPUT|TEXTAREA)$/.test(el.tagName)) setTimeout(() => el.scrollIntoView({ block: 'nearest' }), 60);
  };
  vv.addEventListener('resize', fit);
  vv.addEventListener('scroll', fit);
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({ Fraunces_600SemiBold, Figtree_400Regular, Figtree_500Medium, Figtree_600SemiBold });
  const hydrated = useHydrated();
  const c = useColors();
  const dark = useIsDark();
  // Les polices ne doivent jamais bloquer l'ouverture : passé un court délai, on affiche l'app quand même.
  const [fontsLate, setFontsLate] = useState(false);
  useEffect(() => { const t = setTimeout(() => setFontsLate(true), 2000); return () => clearTimeout(t); }, []);
  const ready = (fontsLoaded || !!fontError || fontsLate) && hydrated;

  useEffect(() => { if (ready) SplashScreen.hideAsync().catch(() => {}); }, [ready]);
  if (!ready) return <View style={{ flex: 1, backgroundColor: c.bg }} />;

  return (
    <SafeAreaProvider>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg }, animation: 'fade', animationDuration: 260 }}>
        <Stack.Screen name="aide" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
        <Stack.Screen name="voix" options={{ presentation: 'fullScreenModal', animation: 'fade' }} />
        <Stack.Screen name="humeur" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
      </Stack>
      <ConfirmHost />
    </SafeAreaProvider>
  );
}

// Si un écran plante, on l'explique et on propose de repartir, au lieu de laisser une page vide.
export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  const c = useColors();
  return (
    <View testID="crash" style={{ flex: 1, backgroundColor: c.bg, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.lg }}>
      <Txt variant="title" center>Quelque chose s'est mal passé</Txt>
      <Txt color="textSoft" center>Cet écran n'a pas pu s'afficher. Tes données ne sont pas perdues.</Txt>
      <Button label="Réessayer" onPress={retry} />
      <Txt variant="caption" color="textMuted" center selectable>{String(error?.message ?? error).slice(0, 200)}</Txt>
    </View>
  );
}
