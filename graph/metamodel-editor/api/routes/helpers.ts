import type { FastifyReply } from 'fastify';

export function setEtag(reply: FastifyReply, revision: number): void {
  reply.header('ETag', `"${revision}"`);
}

export function parseIfMatch(header: string | string[] | undefined): number | undefined {
  if (header === undefined) return undefined;
  const raw = Array.isArray(header) ? header[0] : header;
  if (raw === undefined) return undefined;
  const match = /^(?:W\/)?"?(\d+)"?$/.exec(raw.trim());
  if (!match) return Number.NaN;
  return Number(match[1]);
}

export function locationForMetamodel(id: string): string {
  return `/api/v1/metamodels/${id}`;
}
