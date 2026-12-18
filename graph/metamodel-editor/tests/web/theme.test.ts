import { describe, expect, it } from 'vitest';
import {
  isThemePreference,
  readThemePreference,
  resolveTheme,
  THEME_STORAGE_KEY,
} from '../../web/src/theme.ts';

describe('thème clair / sombre / auto', () => {
  it('reconnaît les préférences valides', () => {
    expect(isThemePreference('auto')).toBe(true);
    expect(isThemePreference('light')).toBe(true);
    expect(isThemePreference('dark')).toBe(true);
    expect(isThemePreference('blue')).toBe(false);
    expect(isThemePreference(null)).toBe(false);
  });

  it('résout le thème effectif selon le réglage système', () => {
    expect(resolveTheme('auto', true)).toBe('dark');
    expect(resolveTheme('auto', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });

  it('lit la préférence stockée et retombe sur auto par défaut', () => {
    const storage = (value: string | null) => ({
      getItem: (key: string) => (key === THEME_STORAGE_KEY ? value : null),
    });
    expect(readThemePreference(storage('dark'))).toBe('dark');
    expect(readThemePreference(storage('light'))).toBe('light');
    expect(readThemePreference(storage('auto'))).toBe('auto');
    expect(readThemePreference(storage('inconnu'))).toBe('auto');
    expect(readThemePreference(storage(null))).toBe('auto');
    expect(readThemePreference(null)).toBe('auto');
  });

  it('gère un stockage inaccessible', () => {
    const broken = {
      getItem: () => {
        throw new Error('refusé');
      },
    };
    expect(readThemePreference(broken)).toBe('auto');
  });
});
