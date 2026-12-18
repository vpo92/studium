import { describe, expect, it } from 'vitest';
import { resolveAppUrl } from '../../web/src/api-client.ts';

describe('résolution des URLs derrière un reverse proxy', () => {
  it('fonctionne à la racine', () => {
    expect(resolveAppUrl('/', '/api/v1/metamodels')).toBe('/api/v1/metamodels');
    expect(resolveAppUrl('/index.html', '/api/v1/metamodels')).toBe('/api/v1/metamodels');
  });

  it('conserve le préfixe public du reverse proxy', () => {
    expect(resolveAppUrl('/proxy/3009/', '/api/v1/metamodels')).toBe(
      '/proxy/3009/api/v1/metamodels'
    );
    expect(resolveAppUrl('/proxy/3009', 'api/v1/metamodels')).toBe(
      '/proxy/3009/api/v1/metamodels'
    );
  });

  it('laisse passer les URLs absolues', () => {
    expect(resolveAppUrl('/proxy/3009/', 'https://example.org/api')).toBe(
      'https://example.org/api'
    );
  });
});
