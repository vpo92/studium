export interface MigrationGraphNode {
  data: {
    id: string;
    type: string;
    labels: string[];
    label: string;
    properties: Record<string, unknown>;
    sourcePaths: string[];
  };
}

export interface MigrationGraphEdge {
  data: {
    id: string;
    type: string;
    source: string;
    target: string;
    label: string;
    properties: Record<string, unknown>;
    sourcePaths: string[];
  };
}

export interface MigrationDiagnostic {
  code: string;
  severity: 'warning' | 'error';
  message: string;
  section?: string;
  field?: string;
  sourcePath?: string;
  context?: Record<string, unknown>;
}

export interface MigrationUnmappedField {
  sourcePath: string;
  section?: string;
  reason: string;
}

export interface MigrationGraph {
  nodes: MigrationGraphNode[];
  edges: MigrationGraphEdge[];
  summary: {
    nodeCount: number;
    edgeCount: number;
    nodesByType: Record<string, number>;
    edgesByType: Record<string, number>;
  };
}

export interface MigrationResponse {
  meta: {
    specVersion: 1;
    metamodelId: string;
    metamodelRevision: number;
    referenceListRevisions: Record<string, number>;
    fetchedAt: string;
    convertedAt: string;
    durationMs: number;
    inputsHash: string;
  };
  source: {
    reference: string;
    mongoId: string | null;
    title: string;
    link: string | null;
    fiche: Record<string, unknown>;
  };
  metamodel: {
    id: string;
    name: string;
    revision: number;
    nodeTypes: string[];
    relationTypes: string[];
  };
  graph: MigrationGraph;
  diagnostics: {
    warnings: MigrationDiagnostic[];
    unmapped: MigrationUnmappedField[];
  };
}
