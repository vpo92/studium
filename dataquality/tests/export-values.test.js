import test from 'node:test';
import assert from 'node:assert/strict';
import { typeValuesCsv, fieldValuesCsv } from '../src/server.js';

const HEADER = 'valeur_cible;occurrences_valeur_cible;nb_variantes;variante_brute;occurrences_variante;champs';

test('typeValuesCsv — une ligne par variante brute, compteurs du groupe portés', () => {
  const payload = {
    type: 'lieu',
    label: 'Lieu',
    groups: [
      {
        canonical: 'Paris; Nord',
        total: 10,
        variantCount: 2,
        variants: [
          { value: 'Paris; Nord', count: 7, fields: ['origin.birthPlace[].value', 'death.place[].value'] },
          { value: 'il "vend"', count: 3, fields: ['origin.diocese[].value'] },
        ],
      },
      { canonical: 'Rome', total: 1, variantCount: 1, variants: [{ value: 'Rome', count: 1, fields: [] }] },
    ],
  };
  const csv = typeValuesCsv(payload);
  assert.ok(csv.startsWith('\uFEFF'), 'BOM UTF-8 pour Excel');
  assert.ok(csv.endsWith('\r\n'), 'saut de ligne final');
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines[0], HEADER);
  assert.equal(
    lines[1],
    '"Paris; Nord";10;2;"Paris; Nord";7;origin.birthPlace[].value|death.place[].value',
    'les « ; » sont entre guillemets, les champs joints par |'
  );
  assert.equal(lines[2], '"Paris; Nord";10;2;"il ""vend""";3;origin.diocese[].value', 'les guillemets sont doublés');
  assert.equal(lines[3], 'Rome;1;1;Rome;1;', 'sans point-virgule, pas de guillemets');
});

test('typeValuesCsv — variantes vides ou multilignes conservées, échappées', () => {
  const payload = {
    groups: [
      {
        canonical: '',
        total: 2,
        variantCount: 2,
        variants: [
          { value: '', count: 1, fields: ['a[].value'] },
          { value: 'ligne1\nligne2', count: 1, fields: ['a[].value'] },
        ],
      },
    ],
  };
  const csv = typeValuesCsv(payload);
  assert.ok(csv.includes('"ligne1\nligne2"'), 'le saut de ligne reste dans sa cellule guillemetée');
  assert.equal(csv.slice(1).split('\r\n')[1], ';2;2;;1;a[].value', 'la valeur vide reste une cellule vide');
});

test('typeValuesCsv — type sans valeur = en-tête seul', () => {
  assert.equal(typeValuesCsv({ groups: [] }), `\uFEFF${HEADER}\r\n`);
});

const FIELD_HEADER = 'valeur;occurrences;part_%';

test('fieldValuesCsv — une ligne par valeur distincte, part calculée', () => {
  const csv = fieldValuesCsv({
    path: 'origin.birthPlace[].value',
    occurrences: 10,
    values: [
      ['Paris', 7],
      ['Rome', 2],
      ['Lyon', 1],
    ],
  });
  assert.ok(csv.startsWith('\uFEFF'), 'BOM UTF-8 pour Excel');
  assert.ok(csv.endsWith('\r\n'));
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines[0], FIELD_HEADER);
  assert.deepEqual(lines.slice(1, 4), ['Paris;7;70,00', 'Rome;2;20,00', 'Lyon;1;10,00']);
  assert.equal(lines.length, 5, 'ordre du fichier conservé, aucune ligne ajoutée');
});

test('fieldValuesCsv — valeurs brutes échappées, non nettoyées', () => {
  const csv = fieldValuesCsv({
    occurrences: 3,
    values: [
      ['Rome; Nord', 1],
      ['  ",  ', 1],
      ['', 1],
    ],
  });
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines[1], '"Rome; Nord";1;33,33', 'les « ; » sont guillemetés');
  assert.equal(lines[2], '"  "",  ";1;33,33', 'la valeur telle qu’en base, guillemets doublés');
  assert.equal(lines[3], ';1;33,33', 'la valeur vide reste une cellule vide');
});

test('fieldValuesCsv — table vide ou sans occurrences = part vide', () => {
  assert.equal(fieldValuesCsv({ values: [] }), `\uFEFF${FIELD_HEADER}\r\n`);
  assert.equal(fieldValuesCsv({ occurrences: 0, values: [['?', 0]] }), `\uFEFF${FIELD_HEADER}\r\n?;0;\r\n`);
});
