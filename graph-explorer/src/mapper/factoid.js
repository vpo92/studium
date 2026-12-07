import { asArray } from './normalize.js';
import { instantId, participateId } from './ids.js';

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
  return id;
}

export function addInstant(builder, year) {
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
    },
  });
  return id;
}

export function addParticipation(builder, {
  ppId,
  factoidNodeId,
  certainty,
  role,
  roleNode,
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
    if (roleNode.kind === 'rank') {
      builder.addNode({
        id: roleNode.id,
        type: 'Rank',
        labels: ['Rank'],
        label: roleNode.label,
        properties: {
          rankname: roleNode.label,
          rank_id: roleNode.id,
        },
      });
      builder.addEdge({
        type: 'WITH_RANK',
        source: participateNodeId,
        target: roleNode.id,
        label: 'grade',
        properties: {},
      });
    } else if (roleNode.kind === 'role') {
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
        source: participateNodeId,
        target: roleNode.id,
        label: 'rôle',
        properties: {},
      });
    }
  }

  return participateNodeId;
}

export function addFactoid(builder, {
  id,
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
  timeYears,
}) {
  const typeId = addFactoidType(builder, factoidTypeSlug, factoidTypeLabel);

  builder.addNode({
    id,
    type: 'Factoid',
    labels: ['Factoid'],
    label: description,
    properties: {
      description,
      original_text: originalText,
      certainty,
      notes,
      problem,
      quantity_text: quantityText,
    },
  });

  builder.addEdge({
    type: 'HasType',
    source: id,
    target: typeId,
    label: 'type',
    properties: { certainty },
  });

  addParticipation(builder, {
    ppId,
    factoidNodeId: id,
    certainty,
    role,
    roleNode,
  });

  asArray(timeYears).forEach(year => {
    const timeId = addInstant(builder, year);
    if (timeId) {
      builder.addEdge({
        type: 'OccuredAt',
        source: id,
        target: timeId,
        label: 'date',
        properties: { certainty },
      });
    }
  });

  return id;
}
