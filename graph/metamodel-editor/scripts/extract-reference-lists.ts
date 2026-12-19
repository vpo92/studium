#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoClient } from 'mongodb';
import type { ReferenceItem, ReferenceListDocument } from '../shared/types.ts';
import {
  LIST_FOR_KIND,
  type ExtractedCandidate,
  type ExtractionResult,
  type MergeStats,
  type ReferenceKind,
  type RejectedCandidate,
  createAccumulator,
  extractFromDocument,
  finalizeExtraction,
  findConflicts,
  mergeCandidatesIntoItems,
  organizeMoralEntityItems,
} from './lib/reference-extraction.ts';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(appRoot, '..', '..');
const DEFAULT_DB = 'studium';
/**
 * URLs MongoDB utilisées par la stack Studium existante :
 * - racine docker-compose.yml : mongodb://studium_mongo:27017/studium
 * - api/docker-compose.yml    : mongodb://mongodb:27017/studium
 * - api/.env.example / batch  : mongodb://localhost:27017/studium
 */
const DEFAULT_MONGO_CANDIDATES = [
  'mongodb://studium_mongo:27017/studium',
  'mongodb://mongodb:27017/studium',
  'mongodb://localhost:27017/studium',
];

interface CliOptions {
  apply: boolean;
  metamodelId: string;
  kinds: ReferenceKind[];
  collection: string;
  limit?: number;
  mongoUri?: string;
  dbName?: string;
  apiUrl: string;
  reportDir: string;
  help: boolean;
}

interface ResolvedCliOptions extends CliOptions {
  mongoUri: string;
  dbName: string;
}

interface ListReport {
  listId: string;
  kind: ReferenceKind;
  candidateCount: number;
  occurrences: number;
  itemCountBefore: number;
  itemCountAfter: number;
  applied: boolean;
  stats: MergeStats;
  candidates: ExtractedCandidate[];
  candidatesTruncated: boolean;
}

interface ExtractionReport {
  generatedAt: string;
  dryRun: boolean;
  source: {
    uri: string;
    db: string;
    collection: string;
    documentsScanned: number;
    occurrences: number;
  };
  apiUrl: string;
  metamodelId: string;
  lists: Record<string, ListReport>;
  conflicts: string[];
  rejected: RejectedCandidate[];
  rejectedCount: number;
}

const HELP = `Usage : npm run refs:extract -- [options]

Extrait les lieux (places), personnes morales (moral-entities) et documents
(documents) depuis les fiches prosopographiques MongoDB et les fusionne dans
les référentiels DAPHNE via l'API HTTP.

Options :
  --apply                  Écrit réellement dans les référentiels via l'API
                           (sans cette option : dry-run, aucun PUT)
  --metamodel <id>         Méta-modèle cible (défaut : daphne)
  --lists <a,b>            places,moral-entities,documents (défaut : les trois)
  --collection <nom>       Collection MongoDB (défaut : prosopography)
  --limit <n>              Limite le nombre de fiches parcourues
  --mongo-uri <uri>        URI MongoDB. Sinon MONGODB_CONNECTION_STRING / MONGO_URL /
                           MONGODB_URI (lus aussi dans api/.env ou .env à la racine),
                           sinon détection automatique parmi les URLs de la stack
                           (studium_mongo, mongodb, localhost)/studium
  --db <nom>               Base MongoDB (défaut : base de l'URI ou studium)
  --api-url <url>          URL de l'API (défaut : DAPHNE_API_URL ou
                           http://127.0.0.1:${process.env.PORT ?? 3009})
  --report-dir <dir>       Répertoire des rapports (défaut : data/reports)
  --help                    Affiche cette aide
`;

function databaseFromUri(uri: string): string | undefined {
  const match = /^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/.exec(uri);
  if (!match) return undefined;
  const name = decodeURIComponent(match[1]).trim();
  return name || undefined;
}

function redactMongoUri(uri: string): string {
  return uri.replace(/^(mongodb(?:\+srv)?:\/\/)([^@/]+)@/, '$1***@');
}

/**
 * Charge un fichier .env sans écraser les variables déjà présentes,
 * comme api/src/utils/env.js (api/.env, .env racine, .env du cwd).
 */
function loadEnvFile(file: string): boolean {
  if (!existsSync(file)) return false;
  const content = readFileSync(file, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(trimmed);
    if (!match) continue;
    const key = match[1];
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
  return true;
}

function loadProjectEnv(): void {
  const candidates = [
    path.join(repoRoot, 'api', '.env'),
    path.join(repoRoot, '.env'),
    path.resolve(process.cwd(), '.env'),
  ];
  for (const file of candidates) {
    if (loadEnvFile(file)) break;
  }
}

function canConnect(host: string, port: number, timeoutMs = 800): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

async function resolveMongoUri(uri: string | undefined): Promise<string> {
  if (uri) return uri;
  for (const candidate of DEFAULT_MONGO_CANDIDATES) {
    try {
      const parsed = new URL(candidate);
      const host = parsed.hostname || 'localhost';
      const port = Number(parsed.port || 27017);
      if (await canConnect(host, port)) return candidate;
    } catch {
      // candidat invalide, on essaie le suivant
    }
  }
  return DEFAULT_MONGO_CANDIDATES[DEFAULT_MONGO_CANDIDATES.length - 1];
}

function parseLimit(value: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`--limit doit être un entier positif (reçu : ${value})`);
  }
  return parsed;
}

function parseLists(value: string): ReferenceKind[] {
  const names = value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  const kinds: ReferenceKind[] = [];
  for (const name of names) {
    if (name === 'places' || name === 'place') {
      if (!kinds.includes('place')) kinds.push('place');
    } else if (name === 'moral-entities' || name === 'moral-entity') {
      if (!kinds.includes('moral-entity')) kinds.push('moral-entity');
    } else if (name === 'documents' || name === 'document') {
      if (!kinds.includes('document')) kinds.push('document');
    } else if (name === 'all') {
      return ['place', 'moral-entity', 'document'];
    } else {
      throw new Error(`Référentiel inconnu : ${name} (attendu : places, moral-entities, documents)`);
    }
  }
  if (kinds.length === 0) {
    throw new Error('Aucun référentiel sélectionné avec --lists');
  }
  return kinds;
}

function parseArgs(argv: string[]): CliOptions {
  let apply = false;
  let metamodelId = process.env.METAMODEL_ID ?? 'daphne';
  let kinds: ReferenceKind[] = ['place', 'moral-entity', 'document'];
  let collection = process.env.PROSOPOGRAPHY_COLLECTION ?? 'prosopography';
  let limit: number | undefined;
  let mongoUri: string | undefined =
    process.env.MONGODB_CONNECTION_STRING ??
    process.env.MONGO_URL ??
    process.env.MONGODB_URI;
  let dbName: string | undefined =
    process.env.MONGODB_DB ?? process.env.MONGODB_DATABASE ?? process.env.MONGO_DB;
  let apiUrl =
    process.env.DAPHNE_API_URL ?? `http://127.0.0.1:${process.env.PORT ?? 3009}`;
  let reportDir = process.env.REFERENCE_REPORT_DIR ?? path.join(appRoot, 'data', 'reports');
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const requireValue = (): string => {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`Valeur manquante pour ${arg}`);
      }
      i += 1;
      return value;
    };
    switch (arg) {
      case '--apply':
        apply = true;
        break;
      case '--help':
      case '-h':
        help = true;
        break;
      case '--metamodel':
        metamodelId = requireValue();
        break;
      case '--lists':
        kinds = parseLists(requireValue());
        break;
      case '--collection':
        collection = requireValue();
        break;
      case '--limit':
        limit = parseLimit(requireValue());
        break;
      case '--mongo-uri':
        mongoUri = requireValue();
        break;
      case '--db':
        dbName = requireValue();
        break;
      case '--api-url':
        apiUrl = requireValue();
        break;
      case '--report-dir':
        reportDir = requireValue();
        break;
      default:
        throw new Error(`Option inconnue : ${arg}`);
    }
  }

  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(metamodelId)) {
    throw new Error(`Identifiant de méta-modèle invalide : ${metamodelId}`);
  }

  return {
    apply,
    metamodelId,
    kinds,
    collection,
    limit,
    mongoUri: mongoUri || undefined,
    dbName: dbName || undefined,
    apiUrl: apiUrl.replace(/\/+$/, ''),
    reportDir: path.isAbsolute(reportDir) ? reportDir : path.resolve(process.cwd(), reportDir),
    help,
  };
}

async function apiError(response: Response): Promise<string> {
  const text = await response.text();
  try {
    const parsed = JSON.parse(text) as { detail?: string; title?: string; errors?: unknown };
    if (parsed.detail || parsed.title) {
      return [parsed.title, parsed.detail].filter(Boolean).join(' — ');
    }
  } catch {
    // corps non JSON
  }
  return text || `HTTP ${response.status}`;
}

async function fetchReferenceList(
  apiUrl: string,
  metamodelId: string,
  listId: string
): Promise<{ doc: ReferenceListDocument; etag: string }> {
  const url = `${apiUrl}/api/v1/metamodels/${encodeURIComponent(metamodelId)}/reference-lists/${encodeURIComponent(listId)}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`GET ${url} : ${response.status} ${await apiError(response)}`);
  }
  const etag = response.headers.get('etag');
  if (!etag) throw new Error(`GET ${url} : en-tête ETag absent`);
  const doc = (await response.json()) as ReferenceListDocument;
  return { doc, etag };
}

type ReplaceResult =
  | { conflict: true }
  | { conflict: false; doc: ReferenceListDocument; etag: string };

async function replaceReferenceList(
  apiUrl: string,
  metamodelId: string,
  listId: string,
  items: ReferenceItem[],
  etag: string
): Promise<ReplaceResult> {
  const url = `${apiUrl}/api/v1/metamodels/${encodeURIComponent(metamodelId)}/reference-lists/${encodeURIComponent(listId)}`;
  const response = await fetch(url, {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      'if-match': etag,
    },
    body: JSON.stringify({ items }),
  });
  if (response.status === 412) return { conflict: true };
  if (!response.ok) {
    throw new Error(`PUT ${url} : ${response.status} ${await apiError(response)}`);
  }
  const newEtag = response.headers.get('etag') ?? etag;
  const doc = (await response.json()) as ReferenceListDocument;
  return { conflict: false, doc, etag: newEtag };
}

async function scanMongo(
  options: ResolvedCliOptions
): Promise<ExtractionResult> {
  const accumulator = createAccumulator();
  const client = new MongoClient(options.mongoUri);
  try {
    await client.connect();
    const collection = client.db(options.dbName).collection(options.collection);
    const cursor = collection.find({}, { projection: { raw: 0 }, batchSize: 500 });
    if (options.limit !== undefined) cursor.limit(options.limit);
    for await (const doc of cursor) {
      extractFromDocument(accumulator, doc);
    }
  } finally {
    await client.close();
  }
  return finalizeExtraction(accumulator);
}

function renderMarkdown(report: ExtractionReport): string {
  const lines: string[] = [];
  lines.push(`# Extraction des référentiels — ${report.generatedAt}`);
  lines.push('');
  lines.push(`- Mode : ${report.dryRun ? '**dry-run** (aucune écriture)' : '**apply**'}`);
  lines.push(
    `- Source : \`${report.source.uri}\` / base \`${report.source.db}\` / collection \`${report.source.collection}\``
  );
  lines.push(`- Fiches parcourues : ${report.source.documentsScanned}`);
  lines.push(`- Occurrences brutes : ${report.source.occurrences}`);
  lines.push(`- API : ${report.apiUrl}`);
  lines.push(`- Méta-modèle : \`${report.metamodelId}\``);
  lines.push('');

  for (const list of Object.values(report.lists)) {
    lines.push(`## ${list.listId} (${list.kind})`);
    lines.push('');
    lines.push(`- Candidats distincts : ${list.candidateCount} (${list.occurrences} occurrences)`);
    lines.push(
      `- Items : ${list.itemCountBefore} → ${list.itemCountAfter} (ajoutés ${list.stats.added}, mis à jour ${list.stats.updated}, inchangés ${list.stats.unchanged}, conservés ${list.stats.preserved})`
    );
    lines.push(`- Écriture API : ${list.applied ? 'oui' : 'non'}`);
    lines.push('');
    const top = [...list.candidates]
      .sort((a, b) => b.occurrences - a.occurrences)
      .slice(0, 20);
    if (top.length > 0) {
      lines.push('| Libellé | Occurrences | Références |');
      lines.push('|---|---:|---:|');
      for (const candidate of top) {
        lines.push(
          `| ${candidate.label.replace(/\|/g, '\\|')} | ${candidate.occurrences} | ${candidate.referenceCount} |`
        );
      }
      lines.push('');
    }
  }

  lines.push('## Conflits lieux / personnes morales');
  lines.push('');
  if (report.conflicts.length === 0) {
    lines.push('Aucun libellé normalisé présent dans les deux référentiels.');
  } else {
    lines.push(
      `${report.conflicts.length} libellé(s) présent(s) dans les deux référentiels (à arbitrer dans l’IHM) :`
    );
    lines.push('');
    for (const conflict of report.conflicts.slice(0, 50)) lines.push(`- ${conflict}`);
    if (report.conflicts.length > 50) {
      lines.push(`- … et ${report.conflicts.length - 50} autre(s)`);
    }
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}

async function main(): Promise<void> {
  let options: CliOptions;
  try {
    loadProjectEnv();
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error((error as Error).message);
    console.error('Utilisez --help pour l’aide.');
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log(HELP);
    return;
  }

  const mongoUri = await resolveMongoUri(options.mongoUri);
  const resolved: ResolvedCliOptions = {
    ...options,
    mongoUri,
    dbName: options.dbName ?? databaseFromUri(mongoUri) ?? DEFAULT_DB,
  };
  console.log(`MongoDB : ${redactMongoUri(resolved.mongoUri)} (base ${resolved.dbName}, collection ${resolved.collection})`);

  const extraction = await scanMongo(resolved);
  const extractedAt = new Date().toISOString();
  const sourceLabel = `mongodb:${resolved.dbName}.${resolved.collection}`;
  const report: ExtractionReport = {
    generatedAt: extractedAt,
    dryRun: !resolved.apply,
    source: {
      uri: redactMongoUri(resolved.mongoUri),
      db: resolved.dbName,
      collection: resolved.collection,
      documentsScanned: extraction.documentsScanned,
      occurrences: extraction.occurrences,
    },
    apiUrl: resolved.apiUrl,
    metamodelId: resolved.metamodelId,
    lists: {},
    conflicts: findConflicts(
      extraction.candidates.place,
      extraction.candidates['moral-entity']
    ),
    rejected: extraction.rejected,
    rejectedCount: extraction.rejectedCount,
  };

  console.log(
    `${extraction.documentsScanned} fiche(s) parcourue(s), ${extraction.occurrences} occurrence(s), ${extraction.rejectedCount} candidat(s) rejeté(s).`
  );

  for (const kind of resolved.kinds) {
    const listId = LIST_FOR_KIND[kind];
    const candidates = extraction.candidates[kind];
    const initial = await fetchReferenceList(resolved.apiUrl, resolved.metamodelId, listId);
    let currentDoc = initial.doc;
    let currentEtag = initial.etag;
    let merge = mergeCandidatesIntoItems(currentDoc.items, candidates, {
      sourceLabel,
      extractedAt,
      compact: kind === 'document',
    });
    let mergedItems = kind === 'moral-entity' ? organizeMoralEntityItems(merge.items) : merge.items;
    let applied = false;
    const needsWrite = (): boolean =>
      merge.stats.added + merge.stats.updated > 0 ||
      JSON.stringify(currentDoc.items) !== JSON.stringify(mergedItems);

    if (resolved.apply && needsWrite()) {
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const result = await replaceReferenceList(
          resolved.apiUrl,
          resolved.metamodelId,
          listId,
          mergedItems,
          currentEtag
        );
        if (result.conflict) {
          console.warn(
            `${listId} : révision modifiée pendant l’extraction, relecture et nouvelle tentative (${attempt}/3)…`
          );
          const refreshed = await fetchReferenceList(
            resolved.apiUrl,
            resolved.metamodelId,
            listId
          );
          currentDoc = refreshed.doc;
          currentEtag = refreshed.etag;
          merge = mergeCandidatesIntoItems(currentDoc.items, candidates, {
            sourceLabel,
            extractedAt,
            compact: kind === 'document',
          });
          mergedItems =
            kind === 'moral-entity' ? organizeMoralEntityItems(merge.items) : merge.items;
          if (!needsWrite()) break;
          continue;
        }
        applied = true;
        currentDoc = result.doc;
        currentEtag = result.etag;
        break;
      }
      if (!applied && needsWrite()) {
        throw new Error(`${listId} : échec après 3 tentatives (conflit de révision persistant)`);
      }
    }

    report.lists[listId] = {
      listId,
      kind,
      candidateCount: candidates.length,
      occurrences: candidates.reduce((sum, candidate) => sum + candidate.occurrences, 0),
      itemCountBefore: initial.doc.items.length,
      itemCountAfter: applied ? currentDoc.items.length : mergedItems.length,
      applied,
      stats: merge.stats,
      candidates: kind === 'document' ? candidates.slice(0, 500) : candidates,
      candidatesTruncated: kind === 'document' && candidates.length > 500,
    };

    console.log(
      `${listId} : ${candidates.length} candidat(s), ${merge.stats.added} ajout(s), ${merge.stats.updated} mise(s) à jour, ${merge.stats.unchanged} inchangé(s), ${merge.stats.preserved} conservé(s)${applied ? ' — écrit via API' : resolved.apply ? ' — aucun changement' : ' — dry-run'}.`
    );
  }

  if (report.conflicts.length > 0) {
    console.log(
      `${report.conflicts.length} libellé(s) présent(s) à la fois dans places et moral-entities (voir rapport).`
    );
  }

  await mkdir(resolved.reportDir, { recursive: true });
  const stamp = extractedAt.replace(/[:.]/g, '-');
  const baseName = `reference-extraction-${stamp}`;
  const jsonPath = path.join(resolved.reportDir, `${baseName}.json`);
  const markdownPath = path.join(resolved.reportDir, `${baseName}.md`);
  await writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  await writeFile(markdownPath, renderMarkdown(report), 'utf8');
  console.log(`Rapports écrits : ${path.relative(process.cwd(), jsonPath)} et ${path.relative(process.cwd(), markdownPath)}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
