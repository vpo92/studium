import type { MigrationResponse } from '../../shared/migration.ts';
import type {
  MetamodelCreate,
  MetamodelDocument,
  MetamodelPatch,
  MetamodelSummary,
  NodeTypeInput,
  NodeTypePatch,
  ReferenceItemInput,
  ReferenceItemPatch,
  ReferenceListDocument,
  ReferenceListSummary,
  RelationTypeInput,
  RelationTypePatch,
} from '../../shared/types.ts';

export interface ApiIssue {
  path: string;
  code: string;
  message: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly detail: string;
  readonly issues: ApiIssue[];

  constructor(
    status: number,
    code: string,
    title: string,
    detail: string,
    issues: ApiIssue[] = []
  ) {
    super(detail);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.title = title;
    this.detail = detail;
    this.issues = issues;
  }
}

/**
 * Résout une URL d'API par rapport au préfixe public de l'IHM.
 * Permet de fonctionner à la racine (« / ») comme derrière un reverse proxy
 * (« /proxy/3009/ ») sans chemin absolu codé en dur.
 */
export function resolveAppUrl(pathname: string, url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  let base = pathname || '/';
  if (!base.endsWith('/')) {
    const lastSegment = base.slice(base.lastIndexOf('/') + 1);
    base = lastSegment.includes('.')
      ? base.slice(0, base.lastIndexOf('/') + 1)
      : `${base}/`;
  }
  return `${base}${url.replace(/^\/+/, '')}`;
}

function resolveUrl(url: string): string {
  return resolveAppUrl(window.location.pathname, url);
}

async function request<T>(
  url: string,
  options: RequestInit = {}
): Promise<{ data: T; etag: string | null }> {
  let response: Response;
  try {
    response = await fetch(resolveUrl(url), options);
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Serveur injoignable', 'Impossible de contacter l’API.');
  }
  const etag = response.headers.get('ETag');
  if (response.status === 204) {
    return { data: undefined as T, etag };
  }
  const contentType = response.headers.get('content-type') ?? '';
  const payload = contentType.includes('json')
    ? ((await response.json()) as Record<string, unknown>)
    : await response.text();
  if (!response.ok) {
    const problem = (typeof payload === 'object' && payload !== null ? payload : {}) as Record<
      string,
      unknown
    >;
    throw new ApiError(
      response.status,
      typeof problem.code === 'string' ? problem.code : 'ERROR',
      typeof problem.title === 'string' ? problem.title : 'Erreur',
      typeof problem.detail === 'string' ? problem.detail : `Erreur HTTP ${response.status}`,
      Array.isArray(problem.errors) ? (problem.errors as ApiIssue[]) : []
    );
  }
  return { data: payload as T, etag };
}

function jsonBody(body: unknown): RequestInit {
  return {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

function mutationHeaders(revision: number): Record<string, string> {
  return { 'If-Match': `"${revision}"` };
}

export const api = {
  async getMigration(reference: string, metamodelId = 'daphne'): Promise<MigrationResponse> {
    const { data } = await request<MigrationResponse>(
      `/api/v1/migration/fiches/${encodeURIComponent(reference)}?metamodelId=${encodeURIComponent(metamodelId)}`
    );
    return data;
  },

  async listMetamodels(): Promise<MetamodelSummary[]> {
    const { data } = await request<{ metamodels: MetamodelSummary[] }>('/api/v1/metamodels');
    return data.metamodels;
  },

  async getMetamodel(id: string): Promise<MetamodelDocument> {
    const { data } = await request<MetamodelDocument>(
      `/api/v1/metamodels/${encodeURIComponent(id)}`
    );
    return data;
  },

  async createMetamodel(input: MetamodelCreate): Promise<MetamodelDocument> {
    const { data } = await request<MetamodelDocument>('/api/v1/metamodels', {
      method: 'POST',
      ...jsonBody(input),
    });
    return data;
  },

  async patchMetamodel(
    id: string,
    patch: MetamodelPatch,
    revision: number
  ): Promise<MetamodelDocument> {
    const { data } = await request<MetamodelDocument>(
      `/api/v1/metamodels/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...mutationHeaders(revision) },
        body: JSON.stringify(patch),
      }
    );
    return data;
  },

  async deleteMetamodel(id: string, revision: number): Promise<void> {
    await request<void>(`/api/v1/metamodels/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: mutationHeaders(revision),
    });
  },

  async validateDocument(doc: unknown): Promise<{ valid: true }> {
    const { data } = await request<{ valid: true }>('/api/v1/metamodels/validate', {
      method: 'POST',
      ...jsonBody(doc),
    });
    return data;
  },

  async importMetamodel(doc: unknown): Promise<MetamodelDocument> {
    const { data } = await request<MetamodelDocument>('/api/v1/metamodels/import', {
      method: 'POST',
      ...jsonBody(doc),
    });
    return data;
  },

  exportUrl(id: string): string {
    return resolveUrl(`/api/v1/metamodels/${encodeURIComponent(id)}/export`);
  },

  base(id: string): string {
    return resolveUrl(`/api/v1/metamodels/${encodeURIComponent(id)}`);
  },

  async createNodeType(
    metamodelId: string,
    input: NodeTypeInput,
    revision: number
  ): Promise<MetamodelDocument> {
    const { data } = await request<MetamodelDocument>(
      `/api/v1/metamodels/${encodeURIComponent(metamodelId)}/node-types`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...mutationHeaders(revision) },
        body: JSON.stringify(input),
      }
    );
    return data;
  },

  async updateNodeType(
    metamodelId: string,
    typeId: string,
    patch: NodeTypePatch,
    revision: number
  ): Promise<MetamodelDocument> {
    const { data } = await request<MetamodelDocument>(
      `/api/v1/metamodels/${encodeURIComponent(metamodelId)}/node-types/${encodeURIComponent(typeId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...mutationHeaders(revision) },
        body: JSON.stringify(patch),
      }
    );
    return data;
  },

  async deleteNodeType(
    metamodelId: string,
    typeId: string,
    revision: number
  ): Promise<MetamodelDocument> {
    const { data } = await request<MetamodelDocument>(
      `/api/v1/metamodels/${encodeURIComponent(metamodelId)}/node-types/${encodeURIComponent(typeId)}`,
      {
        method: 'DELETE',
        headers: mutationHeaders(revision),
      }
    );
    return data;
  },

  async createRelationType(
    metamodelId: string,
    input: RelationTypeInput,
    revision: number
  ): Promise<MetamodelDocument> {
    const { data } = await request<MetamodelDocument>(
      `/api/v1/metamodels/${encodeURIComponent(metamodelId)}/relation-types`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...mutationHeaders(revision) },
        body: JSON.stringify(input),
      }
    );
    return data;
  },

  async updateRelationType(
    metamodelId: string,
    relationId: string,
    patch: RelationTypePatch,
    revision: number
  ): Promise<MetamodelDocument> {
    const { data } = await request<MetamodelDocument>(
      `/api/v1/metamodels/${encodeURIComponent(metamodelId)}/relation-types/${encodeURIComponent(relationId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...mutationHeaders(revision) },
        body: JSON.stringify(patch),
      }
    );
    return data;
  },

  async deleteRelationType(
    metamodelId: string,
    relationId: string,
    revision: number
  ): Promise<MetamodelDocument> {
    const { data } = await request<MetamodelDocument>(
      `/api/v1/metamodels/${encodeURIComponent(metamodelId)}/relation-types/${encodeURIComponent(relationId)}`,
      {
        method: 'DELETE',
        headers: mutationHeaders(revision),
      }
    );
    return data;
  },

  async listReferenceLists(metamodelId: string): Promise<ReferenceListSummary[]> {
    const { data } = await request<{ referenceLists: ReferenceListSummary[] }>(
      `/api/v1/metamodels/${encodeURIComponent(metamodelId)}/reference-lists`
    );
    return data.referenceLists;
  },

  async getReferenceList(
    metamodelId: string,
    listId: string
  ): Promise<ReferenceListDocument> {
    const { data } = await request<ReferenceListDocument>(
      `/api/v1/metamodels/${encodeURIComponent(metamodelId)}/reference-lists/${encodeURIComponent(listId)}`
    );
    return data;
  },

  async createReferenceItem(
    metamodelId: string,
    listId: string,
    input: ReferenceItemInput,
    revision: number
  ): Promise<ReferenceListDocument> {
    const { data } = await request<ReferenceListDocument>(
      `/api/v1/metamodels/${encodeURIComponent(metamodelId)}/reference-lists/${encodeURIComponent(listId)}/items`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...mutationHeaders(revision) },
        body: JSON.stringify(input),
      }
    );
    return data;
  },

  async updateReferenceItem(
    metamodelId: string,
    listId: string,
    itemId: string,
    patch: ReferenceItemPatch,
    revision: number
  ): Promise<ReferenceListDocument> {
    const { data } = await request<ReferenceListDocument>(
      `/api/v1/metamodels/${encodeURIComponent(metamodelId)}/reference-lists/${encodeURIComponent(listId)}/items/${encodeURIComponent(itemId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...mutationHeaders(revision) },
        body: JSON.stringify(patch),
      }
    );
    return data;
  },

  async deleteReferenceItem(
    metamodelId: string,
    listId: string,
    itemId: string,
    revision: number
  ): Promise<void> {
    await request<void>(
      `/api/v1/metamodels/${encodeURIComponent(metamodelId)}/reference-lists/${encodeURIComponent(listId)}/items/${encodeURIComponent(itemId)}`,
      {
        method: 'DELETE',
        headers: mutationHeaders(revision),
      }
    );
  }
};
