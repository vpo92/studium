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

export interface ReferenceListDefinition {
  id: string;
  label: string;
  nodeTypeId: string;
  hierarchical: boolean;
}

export interface ReferenceListSummary extends ReferenceListDefinition {
  revision: number;
  updatedAt: string;
  itemCount: number;
  activeCount: number;
}

export interface ReferenceItem {
  id: string;
  label: string;
  description: string;
  aliases: string[];
  parentId: string | null;
  active: boolean;
  externalIds: Record<string, string>;
  validFrom: string | null;
  validTo: string | null;
  metadata: Record<string, unknown>;
}

export interface ReferenceItemInput {
  id: string;
  label: string;
  description?: string;
  aliases?: string[];
  parentId?: string | null;
  active?: boolean;
  externalIds?: Record<string, string>;
  validFrom?: string | null;
  validTo?: string | null;
  metadata?: Record<string, unknown>;
}

export type ReferenceItemPatch = Partial<Omit<ReferenceItem, 'id'>>;

export interface ReferenceListDocument {
  schemaVersion: 1;
  id: string;
  metamodelId: string;
  nodeTypeId: string;
  revision: number;
  updatedAt: string;
  items: ReferenceItem[];
}

export interface MetamodelDocument {
  schemaVersion: 2;
  id: string;
  name: string;
  description: string;
  revision: number;
  updatedAt: string;
  referenceLists: ReferenceListDefinition[];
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
