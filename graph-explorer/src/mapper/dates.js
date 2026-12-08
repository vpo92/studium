import {
  asArray,
  entryValue,
  extractYears,
  inferRawDateType,
  parseDateMeta,
} from './normalize.js';
import {
  resolveDatingType,
  resolveGranularity,
  resolvePrecision,
} from './taxonomies.js';

const DEFAULT_PRECISION = 'year';
const DEFAULT_GRANULARITY = 'year';

function warn(builder, code, message, context) {
  if (builder) {
    builder.addWarning(code, message, context);
  }
}

function resolveTimeTerm(resolve, value, builder, context, code, label) {
  const term = resolve(value);
  if (!term) {
    warn(
      builder,
      code,
      `T10 : ${label} « ${value} » n'est résolu par aucun terme ni alias.`,
      context
    );
  }
  return term;
}

function refineRawType(rawType, value) {
  if (rawType && rawType !== 'SIMPLE') {
    return rawType;
  }
  const inferred = inferRawDateType(value);
  return inferred !== 'SIMPLE' ? inferred : (rawType || 'SIMPLE');
}

function resolveType(rawType, fallback, builder, context) {
  const candidate = rawType || fallback || 'SIMPLE';
  return resolveTimeTerm(
    resolveDatingType,
    candidate,
    builder,
    context,
    'taxonomy_reject',
    'type de datation'
  );
}

function isExactDating(datingType) {
  const exact = resolveDatingType('SIMPLE');
  return Boolean(exact) && datingType === exact;
}

function isExactInterval(beginDatingType, finishDatingType) {
  const exact = resolveDatingType('SIMPLE');
  return Boolean(exact)
    && beginDatingType === exact
    && finishDatingType === exact;
}

function resolvePrecisionTerm(builder, context) {
  return resolveTimeTerm(
    resolvePrecision,
    DEFAULT_PRECISION,
    builder,
    context,
    'taxonomy_reject',
    'précision'
  ) || DEFAULT_PRECISION;
}

function resolveGranularityTerm(builder, context) {
  return resolveTimeTerm(
    resolveGranularity,
    DEFAULT_GRANULARITY,
    builder,
    context,
    'taxonomy_reject',
    'granularité'
  ) || DEFAULT_GRANULARITY;
}

function baseSpec(builder, context) {
  return {
    precision: resolvePrecisionTerm(builder, context),
    granularity: resolveGranularityTerm(builder, context),
  };
}

function buildMetaSpecs(entry, context) {
  const { builder, ...warningContext } = context;
  const specs = [];
  const parsedDates = parseDateMeta(entry);

  parsedDates.forEach(date => {
    const common = baseSpec(builder, warningContext);

    if (date.kind === 'interval') {
      if (date.begin === null && date.finish === null) {
        warn(
          builder,
          'ambiguous_date',
          'Date d’intervalle sans borne exploitable.',
          warningContext
        );
        return;
      }

      const beginDatingType = date.begin === null
        ? null
        : resolveType(
          refineRawType(date.beginRawType, warningContext.value),
          'SIMPLE',
          builder,
          warningContext
        );
      const finishDatingType = date.finish === null
        ? null
        : resolveType(
          refineRawType(date.finishRawType, warningContext.value),
          'SIMPLE',
          builder,
          warningContext
        );

      if ((date.begin !== null && !beginDatingType)
        || (date.finish !== null && !finishDatingType)) {
        return;
      }

      specs.push({
        kind: 'interval',
        begin: date.begin,
        finish: date.finish,
        beginDatingType,
        finishDatingType,
        openStart: date.begin === null,
        openEnd: date.finish === null,
        exact: isExactInterval(beginDatingType, finishDatingType),
        ...common,
      });
      return;
    }

    const datingType = resolveType(
      refineRawType(date.rawType, warningContext.value),
      'SIMPLE',
      builder,
      warningContext
    );
    if (!datingType) {
      return;
    }

    specs.push({
      kind: 'instant',
      date: date.date,
      datingType,
      exact: isExactDating(datingType),
      ...common,
    });
  });

  return specs;
}

function buildTextSpecs(value, context) {
  const { builder, ...warningContext } = context;
  const text = String(value ?? '');
  const years = extractYears(text);
  if (!years.length) {
    return [];
  }

  const common = baseSpec(builder, warningContext);
  const datingType = resolveType(inferRawDateType(text), 'SIMPLE', builder, warningContext);
  if (!datingType) {
    return [];
  }

  if (years.length === 1 || years[0] === years[years.length - 1]) {
    return [{
      kind: 'instant',
      date: years[0],
      datingType,
      exact: isExactDating(datingType),
      derived: true,
      ...common,
    }];
  }

  return [{
    kind: 'interval',
    begin: years[0],
    finish: years[years.length - 1],
    beginDatingType: datingType,
    finishDatingType: datingType,
    openStart: false,
    openEnd: false,
    exact: isExactInterval(datingType, datingType),
    derived: true,
    ...common,
  }];
}

/**
 * Dates structurées d'une entrée de carrière : `meta.dates` d'abord, puis
 * repli sur la valeur lisible. Un intervalle sans borne produit un
 * avertissement `ambiguous_date`.
 */
export function buildEntryDateSpecs(entry, { builder, reference, section, field } = {}) {
  const value = entryValue(entry);
  const context = {
    builder,
    reference,
    section,
    field,
    value: String(value ?? ''),
  };

  const metaSpecs = buildMetaSpecs(entry, context);
  if (metaSpecs.length) {
    return metaSpecs;
  }

  const textSpecs = buildTextSpecs(value, context);
  if (textSpecs.length) {
    return textSpecs;
  }

  const hasMetaDates = asArray(entry?.meta?.dates).length > 0;
  const hasYearLikeText = /\b\d{3,4}\b/.test(String(value ?? ''));
  if (hasMetaDates || hasYearLikeText) {
    warn(
      builder,
      'ambiguous_date',
      `Date non interprétable pour ${section}.${field}.`,
      context
    );
  }

  return [];
}

/**
 * Dates de vie : deux faits distincts (naissance, décès). Chaque extrémité
 * conserve son qualificatif T10, sans créer de TimeInterval global (D5/R18).
 */
export function buildLifeDateSpecs(life, { builder, reference } = {}) {
  const context = {
    builder,
    reference,
    section: 'identity',
    field: 'datesOfLife',
    value: life.raw,
  };
  const fallbackType = inferRawDateType(life.raw);
  const common = baseSpec(builder, context);

  const birthType = life.birth === null
    ? null
    : resolveType(
      refineRawType(life.birthRawType, life.raw),
      fallbackType,
      builder,
      context
    );
  const deathType = life.death === null
    ? null
    : resolveType(
      refineRawType(life.deathRawType, life.raw),
      fallbackType,
      builder,
      context
    );

  return {
    birth: life.birth !== null && birthType
      ? {
        kind: 'instant',
        date: life.birth,
        datingType: birthType,
        exact: isExactDating(birthType),
        ...common,
      }
      : null,
    death: life.death !== null && deathType
      ? {
        kind: 'instant',
        date: life.death,
        datingType: deathType,
        exact: isExactDating(deathType),
        ...common,
      }
      : null,
  };
}
