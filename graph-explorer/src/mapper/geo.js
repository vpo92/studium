import fs from 'node:fs';
import { asArray, cleanText, normKey } from './normalize.js';

const GEO_FILE = new URL('./resources/geo-classification.json', import.meta.url);
const GEO = JSON.parse(fs.readFileSync(GEO_FILE, 'utf8'));
const ZONE_NAMES = new Set(GEO.zones || []);
const CITY_NAMES = new Set(GEO.cities || []);

export function isZoneName(name) {
  const key = normKey(name);
  if (!key) {
    return false;
  }
  return ZONE_NAMES.has(key) || key.startsWith('royaume ');
}

export function isKnownPlaceName(name) {
  const key = normKey(name);
  return Boolean(key) && CITY_NAMES.has(key);
}

export function geoClassification() {
  return {
    zones: new Set(ZONE_NAMES),
    cities: new Set(CITY_NAMES),
  };
}

export function placeId(name) {
  return `place:${normKey(name)}`;
}

export function zoneId(name) {
  return `zone:${normKey(name)}`;
}

export function moralEntityId(name) {
  return `moral_entity:${normKey(name)}`;
}

export function addPlace(builder, name) {
  const label = cleanText(name);
  const key = normKey(label);
  if (!key) {
    return null;
  }
  const id = placeId(label);
  builder.addNode({
    id,
    type: 'Place',
    labels: ['Place'],
    label,
    properties: {
      place_description: label,
      place_id: id,
    },
  });
  return { id, label, type: 'Place' };
}

export function addZone(builder, name) {
  const label = cleanText(name);
  const key = normKey(label);
  if (!key) {
    return null;
  }
  const id = zoneId(label);
  builder.addNode({
    id,
    type: 'Zone',
    labels: ['Zone'],
    label,
    properties: {
      zone_description: label,
      zone_id: id,
    },
  });
  return { id, label, type: 'Zone' };
}

export function addMoralEntity(builder, name) {
  const label = cleanText(name);
  const key = normKey(label);
  if (!key) {
    return null;
  }
  const id = moralEntityId(label);
  builder.addNode({
    id,
    type: 'MoralEntity',
    labels: ['MoralEntity'],
    label,
    properties: {
      name: label,
      domain_id: id,
    },
  });
  return { id, label };
}

/**
 * Crée les lieux/zones d'une EI, puis les relations du Factoid vers eux.
 * Un lieu et une zone présents dans la même EI sont reliés par isLocated.
 */
export function addEntryPlaces(builder, {
  factoidId,
  certainty,
  names,
  zones: forcedZones,
}) {
  const added = [];
  const places = [];
  const zones = [];

  const pushZone = name => {
    const node = addZone(builder, name);
    if (node) {
      zones.push(node);
      added.push(node);
      builder.addEdge({
        type: 'TookPlaceIn',
        source: factoidId,
        target: node.id,
        label: 'zone',
        properties: { certainty },
      });
    }
  };

  asArray(forcedZones)
    .map(name => cleanText(name))
    .filter(Boolean)
    .forEach(pushZone);

  asArray(names)
    .map(name => cleanText(name))
    .filter(Boolean)
    .forEach(name => {
      if (isZoneName(name)) {
        pushZone(name);
      } else {
        const node = addPlace(builder, name);
        if (node) {
          places.push(node);
          added.push(node);
          builder.addEdge({
            type: 'TookPlaceAt',
            source: factoidId,
            target: node.id,
            label: 'lieu',
            properties: { certainty },
          });
        }
      }
    });

  zones.forEach(zone => {
    places.forEach(place => {
      builder.addEdge({
        type: 'isLocated',
        source: place.id,
        target: zone.id,
        label: 'situé dans',
        properties: { certainty },
      });
    });
  });

  return { places, zones, all: added };
}

/**
 * Crée les institutions d'une EI. Certaines valeurs de `meta.institutions`
 * sont en réalité des villes (ex. « Lyon » dans « Concile de Lyon ») : elles
 * sont reclassées en Place/Zone au lieu de produire un MoralEntity.
 */
export function addEntryInstitutions(builder, {
  factoidId,
  certainty,
  names,
  placeNames,
  relationType = 'hasRoleIn',
}) {
  const institutions = [];
  const places = [];
  const zones = [];
  const placeKeys = new Set(
    asArray(placeNames).map(name => normKey(name)).filter(Boolean)
  );

  asArray(names)
    .map(name => cleanText(name))
    .filter(Boolean)
    .forEach(name => {
      const key = normKey(name);

      if (isZoneName(name)) {
        const zone = addZone(builder, name);
        if (zone) {
          zones.push(zone);
          builder.addEdge({
            type: 'TookPlaceIn',
            source: factoidId,
            target: zone.id,
            label: 'zone',
            properties: { certainty },
          });
        }
        return;
      }

      if (isKnownPlaceName(name) || placeKeys.has(key)) {
        const place = addPlace(builder, name);
        if (place) {
          places.push(place);
          builder.addEdge({
            type: 'TookPlaceAt',
            source: factoidId,
            target: place.id,
            label: 'lieu',
            properties: { certainty },
          });
          if (isKnownPlaceName(name) && !placeKeys.has(key)) {
            builder.addWarning(
              'institution_reclassified_as_place',
              `« ${name} » figurait dans meta.institutions mais est un lieu connu : classé en Place.`,
              { value: name }
            );
          }
        }
        return;
      }

      const node = addMoralEntity(builder, name);
      if (!node) {
        return;
      }
      institutions.push(node);
      builder.addEdge({
        type: relationType,
        source: factoidId,
        target: node.id,
        label: relationType === 'hasFunctionIn' ? 'fonction dans' : 'rôle dans',
        properties: { certainty },
      });
    });

  return { institutions, places, zones };
}
