export type ThemePreference = 'auto' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'daphne.theme';
export const SYSTEM_DARK_QUERY = '(prefers-color-scheme: dark)';

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'auto' || value === 'light' || value === 'dark';
}

/** Détermine le thème effectif à partir du choix utilisateur et du réglage système. */
export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean
): ResolvedTheme {
  if (preference === 'auto') return systemPrefersDark ? 'dark' : 'light';
  return preference;
}

export function readThemePreference(
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined'
    ? localStorage
    : null
): ThemePreference {
  if (!storage) return 'auto';
  try {
    const value = storage.getItem(THEME_STORAGE_KEY);
    return isThemePreference(value) ? value : 'auto';
  } catch {
    return 'auto';
  }
}

function systemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(SYSTEM_DARK_QUERY).matches;
}

function applyTheme(root: HTMLElement, preference: ThemePreference): ResolvedTheme {
  const resolved = resolveTheme(preference, systemPrefersDark());
  root.dataset.theme = resolved;
  root.dataset.themePreference = preference;
  root.style.colorScheme = resolved;
  return resolved;
}

/**
 * Initialise le thème : préférence stockée (« auto » par défaut, donc suivi du
 * réglage système) et écoute les changements de `prefers-color-scheme`.
 */
export function initTheme(root: HTMLElement = document.documentElement): () => void {
  let preference = readThemePreference();
  applyTheme(root, preference);

  const media =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(SYSTEM_DARK_QUERY)
      : null;
  const onSystemChange = () => {
    if (preference === 'auto') applyTheme(root, preference);
  };
  media?.addEventListener('change', onSystemChange);

  const onStorage = (event: StorageEvent) => {
    if (event.key !== THEME_STORAGE_KEY) return;
    preference = readThemePreference();
    applyTheme(root, preference);
  };
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);

  return () => {
    media?.removeEventListener('change', onSystemChange);
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

/** Enregistre et applique immédiatement un choix clair / sombre / auto. */
export function setThemePreference(
  preference: ThemePreference,
  root: HTMLElement = document.documentElement
): ResolvedTheme {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Stockage indisponible (navigation privée restrictive) : le thème s'applique quand même.
  }
  const resolved = applyTheme(root, preference);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('daphne:themechange', { detail: { preference, resolved } })
    );
  }
  return resolved;
}
