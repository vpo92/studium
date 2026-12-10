function compact(properties) {
  const result = {};
  Object.entries(properties || {}).forEach(([key, value]) => {
    if (value !== null && value !== undefined && value !== '') {
      result[key] = value;
    }
  });
  return result;
}

/**
 * Petit constructeur de graphe indépendant de Neo4j et de Cytoscape.
 * Il produit un payload { nodes, edges, warnings } directement consommable
 * par la page web.
 */
export class GraphBuilder {
  constructor(reference) {
    this.reference = String(reference || '');
    this.nodes = new Map();
    this.edges = new Map();
    this.warnings = [];
  }

  addNode({ id, type, labels, label, properties }) {
    if (!id) {
      throw new Error('Un nœud doit avoir un id.');
    }
    const normalizedLabels = labels && labels.length ? labels : [type];
    const existing = this.nodes.get(id);
    if (existing) {
      existing.data.labels = Array.from(new Set([...existing.data.labels, ...normalizedLabels]));
      existing.data.properties = {
        ...existing.data.properties,
        ...compact(properties),
      };
      if (label) {
        existing.data.label = label;
      }
      return existing;
    }

    const node = {
      data: {
        id,
        type,
        labels: normalizedLabels,
        label: label || id,
        properties: compact(properties),
      },
    };
    this.nodes.set(id, node);
    return node;
  }

  addEdge({ type, source, target, label, properties, discriminator }) {
    if (!this.nodes.has(source)) {
      this.addWarning('missing_source', `Relation ${type} : nœud source absent (${source}).`);
      return null;
    }
    if (!this.nodes.has(target)) {
      this.addWarning('missing_target', `Relation ${type} : nœud cible absent (${target}).`);
      return null;
    }

    const suffix = discriminator ? `#${discriminator}` : '';
    const id = `${type}:${source}->${target}${suffix}`;
    const existing = this.edges.get(id);
    if (existing) {
      existing.data.properties = {
        ...existing.data.properties,
        ...compact(properties),
      };
      return existing;
    }

    const edge = {
      data: {
        id,
        source,
        target,
        type,
        label: label || type,
        properties: compact(properties),
      },
    };
    this.edges.set(id, edge);
    return edge;
  }

  addWarning(code, message, context = {}) {
    this.warnings.push({ code, message, ...context });
  }

  getNode(id) {
    return this.nodes.get(id);
  }

  mergeNodeProperties(id, properties) {
    const node = this.nodes.get(id);
    if (!node) {
      return null;
    }
    node.data.properties = {
      ...node.data.properties,
      ...compact(properties),
    };
    return node;
  }

  toJSON(scope = ['reference', 'identity', 'curriculum', 'origin', 'professionalCareer']) {
    const nodes = Array.from(this.nodes.values())
      .sort((a, b) => a.data.id.localeCompare(b.data.id));
    const edges = Array.from(this.edges.values())
      .sort((a, b) => a.data.id.localeCompare(b.data.id));

    const byType = {};
    nodes.forEach(node => {
      byType[node.data.type] = (byType[node.data.type] || 0) + 1;
    });

    return {
      reference: this.reference,
      scope,
      nodes,
      edges,
      warnings: this.warnings,
      summary: {
        nodes: nodes.length,
        edges: edges.length,
        by_type: byType,
      },
    };
  }
}
