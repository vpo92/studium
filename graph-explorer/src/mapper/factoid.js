import { asArray } from './normalize.js';
import { instantId, intervalId, participateId } from './ids.js';
import { addTaxonomyAncestors } from './taxonomyGraph.js';

export function addFactoidType(builder, slug, label) {
  const id = `factoid_type:${slug}`;
  builder.addNode({
    id,
    type: 'FactoidType',
    labels: ['FactoidType'],
    label,
    properties: {
      description: label,
    },
  });
  addTaxonomyAncestors(builder, 'factoidTypes', label);
  return id;
}

export function addInstant(builder, year, granularity = 'year') {
  if (year === null || year === undefined) {
    return null;
  }
  const id = instantId(year);
  builder.addNode({
    id,
    type: 'Instant',
    labels: ['Time', 'Instant'],
    label: String(year),
    properties: {
      date: year,
      instant_id: id,
      granularity,
    },
  });
  return id;
}

function timeIntervalLabel(begin, finish) {
  if (begin === null && finish === null) {
    return 'Intervalle';
  }
  if (begin === null) {
    return `… → ${finish}`;
  }
  if (finish === null) {
    return `${begin} → …`;
  }
  return `${begin} → ${finish}`;
}

export function addTimeInterval(builder, { begin, finish, granularity = 'year' }) {
  if (begin === null && finish === null) {
    return null;
  }
  const id = intervalId(begin, finish);
  builder.addNode({
    id,
    type: 'TimeInterval',
    labels: ['Time', 'TimeInterval'],
    label: timeIntervalLabel(begin, finish),
    properties: {
      begin,
      finish,
      interval_id: id,
      granularity,
      open_start: begin === null ? true : undefined,
      open_end: finish === null ? true : undefined,
    },
  });
  return id;
}

function occuredAtLabel(spec) {
  if (spec.kind === 'interval') {
    return `date · ${timeIntervalLabel(spec.begin, spec.finish)}`;
  }
  return spec.exact ? 'date' : `date · ${spec.datingType}`;
}

function intervalDiscriminator(spec) {
  if (spec.exact) {
    return undefined;
  }
  const begin = spec.beginDatingType || 'open';
  const finish = spec.finishDatingType || 'open';
  return `${begin}:${finish}`;
}

export function addTime(builder, factoidId, spec, certainty) {
  if (!spec) {
    return null;
  }

  if (spec.kind === 'interval') {
    const target = addTimeInterval(builder, spec);
    if (!target) {
      return null;
    }
    return builder.addEdge({
      type: 'OccuredAt',
      source: factoidId,
      target,
      label: occuredAtLabel(spec),
      properties: {
        certainty,
        beginDatingType: spec.beginDatingType,
        finishDatingType: spec.finishDatingType,
        precision: spec.precision,
      },
      discriminator: intervalDiscriminator(spec),
    });
  }

  const target = addInstant(builder, spec.date, spec.granularity);
  if (!target) {
    return null;
  }
  return builder.addEdge({
    type: 'OccuredAt',
    source: factoidId,
    target,
    label: occuredAtLabel(spec),
    properties: {
      certainty,
      datingType: spec.datingType,
      precision: spec.precision,
    },
    discriminator: spec.exact ? undefined : spec.datingType,
  });
}

export function addParticipation(builder, {
  ppId,
  factoidNodeId,
  certainty,
  role,
  roleNode,
  gradeNode,
}) {
  const participateNodeId = participateId(factoidNodeId);
  builder.addNode({
    id: participateNodeId,
    type: 'Participate',
    labels: ['Participate'],
    label: 'Participation',
    properties: {
      certainty,
      role,
      participate_id: participateNodeId,
    },
  });

  builder.addEdge({
    type: 'HAS_PARTICIPATION',
    source: ppId,
    target: participateNodeId,
    label: 'participe',
    properties: { certainty, role },
  });

  builder.addEdge({
    type: 'PARTICIPATES_IN',
    source: participateNodeId,
    target: factoidNodeId,
    label: 'fait',
    properties: {},
  });

  if (roleNode) {
    builder.addNode({
      id: roleNode.id,
      type: 'Role',
      labels: ['Role'],
      label: roleNode.label,
      properties: {
        role_description: roleNode.label,
        role_id: roleNode.id,
      },
    });
    builder.addEdge({
      type: 'WITH_ROLE',
      source: factoidNodeId,
      target: roleNode.id,
      label: 'rôle',
      properties: {},
    });
    addTaxonomyAncestors(builder, 'roles', roleNode.label);
  }

  if (gradeNode) {
    builder.addNode({
      id: gradeNode.id,
      type: 'Role',
      labels: ['Role'],
      label: gradeNode.label,
      properties: {
        role_description: gradeNode.label,
        role_id: gradeNode.id,
      },
    });
    builder.addEdge({
      type: 'WITH_RANK',
      source: roleNode?.id || factoidNodeId,
      target: gradeNode.id,
      label: 'grade',
      properties: {},
    });
    addTaxonomyAncestors(builder, 'roles', gradeNode.label);
  }

  return participateNodeId;
}

const CERTAINTY_RANK = { certain: 0, probable: 1, uncertain: 2 };

/** Retient la certitude la plus prudente (D23). */
export function mostCautiousCertainty(...values) {
  let result = null;
  values.forEach(value => {
    if (typeof value !== 'string' || !value) {
      return;
    }
    if (result === null || (CERTAINTY_RANK[value] ?? 2) > (CERTAINTY_RANK[result] ?? 2)) {
      result = value;
    }
  });
  return result;
}

function mergeTexts(first, second, separator) {
  const parts = [first, second]
    .filter(value => typeof value === 'string' && value.trim())
    .map(value => value.trim());
  const unique = parts.filter((value, index) => parts.indexOf(value) === index);
  return unique.length ? unique.join(separator) : undefined;
}

export function addFactoid(builder, {
  id,
  label,
  description,
  originalText,
  certainty,
  notes,
  problem,
  quantityText,
  factoidTypeSlug,
  factoidTypeLabel,
  ppId,
  role,
  roleNode,
  gradeNode,
  timeSpecs,
}) {
  const typeId = factoidTypeSlug && factoidTypeLabel
    ? addFactoidType(builder, factoidTypeSlug, factoidTypeLabel)
    : null;

  const existing = builder.getNode(id);
  const current = existing?.data?.properties || {};
  const mergedCertainty = existing
    ? mostCautiousCertainty(current.certainty, certainty)
    : certainty;
  const properties = existing
    ? {
      description: mergeTexts(current.description, description, ' — '),
      original_text: mergeTexts(current.original_text, originalText, ' ; '),
      certainty: mergedCertainty,
      notes: mergeTexts(current.notes, notes, ' '),
      problem: mergeTexts(current.problem, problem, ' '),
      quantity_text: current.quantity_text || quantityText,
    }
    : {
      description,
      original_text: originalText,
      certainty: mergedCertainty,
      notes,
      problem,
      quantity_text: quantityText,
    };

  builder.addNode({
    id,
    type: 'Factoid',
    labels: ['Factoid'],
    label: label || description,
    properties,
  });

  if (typeId) {
    builder.addEdge({
      type: 'HasType',
      source: id,
      target: typeId,
      label: 'type',
      properties: { certainty: mergedCertainty },
    });
  }

  addParticipation(builder, {
    ppId,
    factoidNodeId: id,
    certainty: mergedCertainty,
    role,
    roleNode,
    gradeNode,
  });

  asArray(timeSpecs).forEach(spec => {
    addTime(builder, id, spec, certainty);
  });

  return id;
}
