export interface NodeType {
  id: string;
  label: string;
  description: string;
  group: string;
  color: string;
  parentId: string | null;
}

export interface NodeTypeInput {
  id: string;
  label: string;
  description?: string;
  group?: string;
  color?: string;
  parentId?: string | null;
}

export type NodeTypePatch = Partial<Omit<NodeType, 'id'>>;

export interface RelationEndpoint {
  nodeTypeIds: string[];
}

export interface RelationType {
  id: string;
  label: string;
  description: string;
  directed: boolean;
  source: RelationEndpoint;
  target: RelationEndpoint;
}

export interface RelationTypeInput {
  id: string;
  label: string;
  description?: string;
  directed?: boolean;
  source: RelationEndpoint;
  target: RelationEndpoint;
}

export interface RelationTypePatch {
  label?: string;
  description?: string;
  directed?: boolean;
  source?: RelationEndpoint;
  target?: RelationEndpoint;
}

export interface MetamodelDocument {
  schemaVersion: 1;
  id: string;
  name: string;
  description: string;
  revision: number;
  updatedAt: string;
  nodeTypes: NodeType[];
  relationTypes: RelationType[];
}

export interface MetamodelCreate {
  id: string;
  name: string;
  description?: string;
}

export interface MetamodelPatch {
  name?: string;
  description?: string;
}

export interface MetamodelSummary {
  id: string;
  name: string;
  description: string;
  revision: number;
  updatedAt: string;
  nodeTypeCount: number;
  relationTypeCount: number;
  valid: boolean;
  error?: string;
}

export interface ValidationIssue {
  path: string;
  code: string;
  message: string;
}
