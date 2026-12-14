import { normKey, slug } from './normalize.js';
import { getTaxonomyData } from './taxonomyStore.js';

/**
 * Taxonomies matérialisables sous forme de nœuds dans le graphe.
 * Les groupes et les termes sont deux niveaux, reliés par SUBCLASS_OF.
 */
const TAXONOMY_TYPES = {
  roles: { prefix: 'role', leaf: 'Role', group: 'RoleGroup' },
  ranks: { prefix: 'rank', leaf: 'Rank', group: 'RankGroup' },
  factoidTypes: { prefix: 'factoid_type', leaf: 'FactoidType', group: 'FactoidTypeGroup' },
  documentTypes: { prefix: 'document_type', leaf: 'DocumentType', group: 'DocumentTypeGroup' },
};

export const TAXONOMY_GRAPH_KEYS = Object.keys(TAXONOMY_TYPES);

function leafKey(prefix, label) {
  return prefix === 'factoid_type' || prefix === 'document_type'
    ? slug(label)
    : normKey(label);
}

function groupKey(node) {
  return node.id.replace(/^group:/, '');
}

function graphNodeId(prefix, node) {
  return node.level === 'group'
    ? `${prefix}_group:${groupKey(node)}`
    : `${prefix}:${leafKey(prefix, node.label)}`;
}

function taxonomyType(key) {
  return TAXONOMY_TYPES[key] || null;
}

function nodePayload(key, node, type) {
  const id = graphNodeId(type.prefix, node);
  const isGroup = node.level === 'group';
  return {
    id,
    type: isGroup ? type.group : type.leaf,
    labels: [isGroup ? type.group : type.leaf, 'TaxonomyNode'],
    label: node.label,
    properties: {
      taxonomy_key: key,
      taxonomy_level: node.level,
      taxonomy_id: node.id,
      code: node.id.replace(/^(group|term):/, ''),
      description: node.description || undefined,
      parent_taxonomy_id: node.parent || undefined,
    },
  };
}

/**
 * Construit le graphe d'une taxonomie à partir des nœuds de `taxonomies.json`.
 * Le résultat suit le même format que `/api/convert` pour être consommé par
 * Cytoscape. `nodesOverride` permet de prévisualiser un brouillon non enregistré.
 */
export function buildTaxonomyGraph(key, nodesOverride = null) {
  const type = taxonomyType(key);
  if (!type) {
    return null;
  }

  const source = nodesOverride ?? getTaxonomyData()?.[key]?.nodes;
  const taxonomyNodes = Array.isArray(source) ? source : [];
  const nodes = [];
  const edges = [];
  const byId = new Map();

  taxonomyNodes.forEach(node => {
    const payload = nodePayload(key, node, type);
    byId.set(node.id, payload.id);
    nodes.push({ data: payload });
  });

  taxonomyNodes
    .filter(node => node.level === 'term' && node.parent)
    .forEach(node => {
      const sourceId = byId.get(node.id);
      const targetId = byId.get(node.parent);
      if (!sourceId || !targetId) {
        return;
      }
      edges.push({
        data: {
          id: `SUBCLASS_OF:${sourceId}->${targetId}`,
          source: sourceId,
          target: targetId,
          type: 'SUBCLASS_OF',
          label: 'sous-classe de',
        },
      });
    });

  return {
    key,
    nodes,
    edges,
    summary: {
      nodes: nodes.length,
      edges: edges.length,
      groups: taxonomyNodes.filter(node => node.level === 'group').length,
      terms: taxonomyNodes.filter(node => node.level === 'term').length,
    },
  };
}

function termNode(key, label) {
  const nodes = getTaxonomyData()?.[key]?.nodes;
  if (!Array.isArray(nodes)) {
    return null;
  }
  const wanted = normKey(label);
  return nodes.find(node => node.level === 'term' && normKey(node.label) === wanted) || null;
}

/**
 * Ajoute au graphe de conversion le groupe parent d'un terme déjà créé.
 * Retourne l'identifiant du nœud groupe, ou null si la taxonomie n'a pas de
 * hiérarchie pour ce terme.
 */
export function addTaxonomyAncestors(builder, key, label) {
  const type = taxonomyType(key);
  if (!type) {
    return null;
  }
  const term = termNode(key, label);
  if (!term || !term.parent) {
    return null;
  }

  const nodes = getTaxonomyData()?.[key]?.nodes || [];
  const group = nodes.find(node => node.id === term.parent);
  if (!group) {
    return null;
  }

  const groupPayload = nodePayload(key, group, type);
  const termPayload = nodePayload(key, term, type);
  builder.addNode(groupPayload);
  builder.addEdge({
    type: 'SUBCLASS_OF',
    source: termPayload.id,
    target: groupPayload.id,
    label: 'sous-classe de',
  });
  return groupPayload.id;
}
