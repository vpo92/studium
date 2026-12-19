import { describe, expect, it } from 'vitest';
import { hashFor, migrationHash, parseHash } from '../../web/src/routing.ts';

describe('routing IHM', () => {
  it('route par défaut vers la liste des méta-modèles', () => {
    expect(parseHash('')).toEqual({ name: 'metamodels' });
    expect(parseHash('#/metamodels')).toEqual({ name: 'metamodels' });
  });

  it('route vers un méta-modèle et un onglet', () => {
    expect(parseHash('#/metamodels/daphne/relation-types')).toEqual({
      name: 'metamodel',
      id: 'daphne',
      tab: 'relation-types',
    });
    expect(parseHash('#/metamodels/daphne/inconnu')).toEqual({
      name: 'metamodel',
      id: 'daphne',
      tab: 'node-types',
    });
  });

  it('encode et décode les identifiants', () => {
    expect(hashFor('mon-modele', 'preview')).toBe('#/metamodels/mon-modele/preview');
    expect(parseHash(hashFor('mon-modele', 'preview')).name).toBe('metamodel');
  });

  it('route la vue Migration avec ou sans référence', () => {
    expect(parseHash('#/migration')).toEqual({ name: 'migration' });
    expect(parseHash('#/migration/23693')).toEqual({ name: 'migration', reference: '23693' });
    expect(migrationHash()).toBe('#/migration');
    expect(migrationHash('23693')).toBe('#/migration/23693');
  });

  it('route les référentiels et leur liste active', () => {
    expect(parseHash('#/metamodels/daphne/references')).toEqual({
      name: 'metamodel',
      id: 'daphne',
      tab: 'references',
    });
    const detail = parseHash('#/metamodels/daphne/references/places');
    expect(detail).toEqual({
      name: 'metamodel',
      id: 'daphne',
      tab: 'references',
      listId: 'places',
    });
    expect(hashFor('daphne', 'references', 'places')).toBe(
      '#/metamodels/daphne/references/places'
    );
  });
});
