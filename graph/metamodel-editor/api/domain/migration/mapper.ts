import type { ReferenceListDocument } from '../../../shared/types.ts';
import type {
  MigrationDiagnostic,
  MigrationGraph,
  MigrationGraphEdge,
  MigrationGraphNode,
  MigrationUnmappedField,
} from '../../../shared/migration.ts';
import { ReferenceResolver, type ResolvedItem } from './reference-resolver.ts';
import {
  asArray,
  certaintyFrom,
  cleanText,
  displayText,
  entryMeta,
  entryValue,
  extractYears,
  firstEntry,
  genderCode,
  inferRawDateType,
  isPlaceholder,
  joinNotes,
  normKey,
  parseActivityMediane,
  parseDatesOfLife,
  parseEntryTimeSpecs,
  parseMetaNames,
  parsePersonMentions,
  sha1Short,
  slug,
  type EntryTimeSpec,
  type PersonMention,
} from './normalize.ts';

export interface MapperResult {
  graph: MigrationGraph;
  warnings: MigrationDiagnostic[];
  unmapped: MigrationUnmappedField[];
}

type Props = Record<string, unknown>;

function compactProperties(properties: Props): Props {
  const result: Props = {};
  for (const [key, value] of Object.entries(properties)) {
    if (value === undefined || value === null || value === '') continue;
    result[key] = value;
  }
  return result;
}

export class GraphBuilder {
  private readonly nodes = new Map<string, MigrationGraphNode>();
  private readonly edges = new Map<string, MigrationGraphEdge>();
  private readonly warnings: MigrationDiagnostic[] = [];
  private readonly unmapped: MigrationUnmappedField[] = [];

  addNode(input: {
    id: string;
    type: string;
    label: string;
    properties?: Props;
    sourcePaths?: string[];
    labels?: string[];
  }): void {
    const existing = this.nodes.get(input.id);
    const sourcePaths = [...new Set([...(existing?.data.sourcePaths ?? []), ...(input.sourcePaths ?? [])])].sort();
    if (existing) {
      existing.data.properties = compactProperties({
        ...existing.data.properties,
        ...(input.properties ?? {}),
      });
      existing.data.sourcePaths = sourcePaths;
      if (input.label) existing.data.label = input.label;
      existing.data.labels = [...new Set([...existing.data.labels, ...(input.labels ?? [input.type])])];
      return;
    }
    this.nodes.set(input.id, {
      data: {
        id: input.id,
        type: input.type,
        labels: [...new Set(input.labels ?? [input.type])],
        label: input.label,
        properties: compactProperties(input.properties ?? {}),
        sourcePaths,
      },
    });
  }

  addEdge(input: {
    type: string;
    source: string;
    target: string;
    label?: string;
    properties?: Props;
    sourcePaths?: string[];
    discriminator?: string;
  }): void {
    if (!this.nodes.has(input.source) || !this.nodes.has(input.target)) {
      this.addWarning('missing_edge_endpoint', `Relation ${input.type} ignorée : nœud absent.`, {
        context: { source: input.source, target: input.target },
      });
      return;
    }
    const suffix = input.discriminator ? `:${input.discriminator}` : '';
    const id = `${input.type}:${input.source}->${input.target}${suffix}`;
    const existing = this.edges.get(id);
    const sourcePaths = [...new Set([...(existing?.data.sourcePaths ?? []), ...(input.sourcePaths ?? [])])].sort();
    if (existing) {
      existing.data.properties = compactProperties({
        ...existing.data.properties,
        ...(input.properties ?? {}),
      });
      existing.data.sourcePaths = sourcePaths;
      return;
    }
    this.edges.set(id, {
      data: {
        id,
        type: input.type,
        source: input.source,
        target: input.target,
        label: input.label ?? input.type,
        properties: compactProperties(input.properties ?? {}),
        sourcePaths,
      },
    });
  }

  addWarning(
    code: string,
    message: string,
    context: Omit<MigrationDiagnostic, 'code' | 'message' | 'severity'> = {}
  ): void {
    const key = `${code}|${context.sourcePath ?? ''}|${context.section ?? ''}|${context.field ?? ''}|${message}`;
    if (this.warnings.some((w) => `${w.code}|${w.sourcePath ?? ''}|${w.section ?? ''}|${w.field ?? ''}|${w.message}` === key)) {
      return;
    }
    this.warnings.push({ code, severity: 'warning', message, ...context });
  }

  addUnmapped(sourcePath: string, reason: string, section?: string): void {
    if (this.unmapped.some((item) => item.sourcePath === sourcePath && item.reason === reason)) return;
    this.unmapped.push({ sourcePath, reason, ...(section ? { section } : {}) });
  }

  toGraph(): MigrationGraph {
    const nodes = [...this.nodes.values()].sort((a, b) => a.data.id.localeCompare(b.data.id));
    const edges = [...this.edges.values()].sort((a, b) => a.data.id.localeCompare(b.data.id));
    const nodesByType: Record<string, number> = {};
    const edgesByType: Record<string, number> = {};
    for (const node of nodes) nodesByType[node.data.type] = (nodesByType[node.data.type] ?? 0) + 1;
    for (const edge of edges) edgesByType[edge.data.type] = (edgesByType[edge.data.type] ?? 0) + 1;
    return {
      nodes,
      edges,
      summary: { nodeCount: nodes.length, edgeCount: edges.length, nodesByType, edgesByType },
    };
  }

  getMapping(): { warnings: MigrationDiagnostic[]; unmapped: MigrationUnmappedField[] } {
    return {
      warnings: [...this.warnings].sort((a, b) => (a.sourcePath ?? '').localeCompare(b.sourcePath ?? '')),
      unmapped: [...this.unmapped].sort((a, b) => a.sourcePath.localeCompare(b.sourcePath)),
    };
  }
}

interface MapperContext {
  reference: string;
  ppId: string;
  resolver: ReferenceResolver;
  builder: GraphBuilder;
  selfKeys: Set<string>;
}

const BUILTIN_FACTOID_TYPES: Record<string, string> = {
  naissance: 'Naissance',
  deces: 'Décès',
  etude: 'Étude',
  enseignement: 'Enseignement',
  diplomation: 'Diplomation',
  carriere: 'Carrière',
  college: 'Collège',
  diocese_origine: "Diocèse d'origine",
  mobilite: 'Mobilité',
  fondation_college: 'Fondation de collège',
};

function entryPointer(section: string, field: string, index: number, suffix = ''): string {
  return `/${section}/${field}/${index}${suffix ? `/${suffix}` : ''}`;
}

function fieldPointer(section: string, field: string): string {
  return `/${section}/${field}`;
}

function factoidTypeNodeId(slugValue: string): string {
  return `factoid_type:${slugValue}`;
}

function ensureFactoidType(builder: GraphBuilder, context: MapperContext, slugValue: string, fallbackLabel: string): { id: string; label: string } {
  const resolved =
    context.resolver.resolveExact('factoid-types', slugValue) ||
    context.resolver.resolveExact('factoid-types', fallbackLabel);
  const item = resolved?.item;
  const id = factoidTypeNodeId(item?.id ?? slugValue);
  const label = item?.label ?? fallbackLabel;
  builder.addNode({
    id,
    type: 'FactoidType',
    label,
    properties: {
      factoidType_id: id,
      description: item?.description || label,
      ...(item
        ? {
            referenceListId: 'factoid-types',
            referenceItemId: item.id,
            referenceLabel: item.label,
          }
        : {}),
    },
  });
  return { id, label };
}

function ensureFactoidTypeByLabel(builder: GraphBuilder, context: MapperContext, label: string): { id: string; label: string } {
  const resolved = context.resolver.resolveExact('factoid-types', label);
  const item = resolved?.item;
  const slugValue = item?.id ?? slug(label);
  const typeLabel = item?.label ?? label;
  const id = factoidTypeNodeId(slugValue);
  builder.addNode({
    id,
    type: 'FactoidType',
    label: typeLabel,
    properties: {
      factoidType_id: id,
      description: item?.description || typeLabel,
      ...(item
        ? {
            referenceListId: 'factoid-types',
            referenceItemId: item.id,
            referenceLabel: item.label,
          }
        : {}),
    },
  });
  return { id, label: typeLabel };
}

function addFactoid(
  builder: GraphBuilder,
  context: MapperContext,
  input: {
    id: string;
    typeSlug?: string;
    typeLabel: string;
    raw: string;
    description?: string;
    certainty: 'certain' | 'probable' | 'uncertain';
    sourcePaths: string[];
    section: string;
    field: string;
    notes?: string | null;
    problem?: string | null;
  }
): string {
  const type = input.typeSlug
    ? ensureFactoidType(builder, context, input.typeSlug, input.typeLabel)
    : ensureFactoidTypeByLabel(builder, context, input.typeLabel);
  builder.addNode({
    id: input.id,
    type: 'Factoid',
    label: type.label,
    properties: {
      factoid_id: input.id,
      description: input.description ?? input.raw,
      original_text: input.raw,
      certainty: input.certainty,
      notes: input.notes,
      problem: input.problem,
      section: input.section,
      field: input.field,
    },
    sourcePaths: input.sourcePaths,
  });
  builder.addEdge({
    type: 'HasType',
    source: input.id,
    target: type.id,
    label: 'type de fait',
    properties: { certainty: input.certainty },
    sourcePaths: input.sourcePaths,
  });
  builder.addEdge({
    type: 'Participate',
    source: context.ppId,
    target: input.id,
    label: 'participe',
    properties: { certainty: input.certainty, link_type: input.field },
    sourcePaths: input.sourcePaths,
  });
  return input.id;
}

function addTime(
  builder: GraphBuilder,
  factoidId: string,
  specs: EntryTimeSpec[],
  certainty: 'certain' | 'probable' | 'uncertain',
  sourcePaths: string[]
): void {
  for (const spec of specs) {
    if (spec.kind === 'instant' && spec.date !== undefined) {
      const timeId = `instant:${spec.date}`;
      builder.addNode({
        id: timeId,
        type: 'Instant',
        label: String(spec.date),
        properties: {
          date: spec.date,
          instant_id: timeId,
          granularity: spec.granularity,
          precision: spec.precision,
        },
        sourcePaths,
      });
      builder.addEdge({
        type: 'OccuredAt',
        source: factoidId,
        target: timeId,
        label: 'date',
        properties: {
          certainty,
          datingType: spec.datingType,
          precision: spec.precision,
        },
        sourcePaths,
        discriminator: spec.datingType,
      });
      continue;
    }
    if (spec.kind === 'interval' && (spec.begin != null || spec.finish != null)) {
      const from = spec.begin == null ? 'open' : String(spec.begin);
      const to = spec.finish == null ? 'open' : String(spec.finish);
      const timeId = `interval:${from}:${to}`;
      builder.addNode({
        id: timeId,
        type: 'TimeInterval',
        label: `${spec.begin ?? '…'} → ${spec.finish ?? '…'}`,
        properties: {
          begin: spec.begin,
          finish: spec.finish,
          interval_id: timeId,
          granularity: spec.granularity,
          precision: spec.precision,
          open_start: spec.begin == null ? true : undefined,
          open_end: spec.finish == null ? true : undefined,
        },
        sourcePaths,
      });
      builder.addEdge({
        type: 'OccuredAt',
        source: factoidId,
        target: timeId,
        label: 'date',
        properties: {
          certainty,
          beginDatingType: spec.beginDatingType,
          finishDatingType: spec.finishDatingType,
          precision: spec.precision,
        },
        sourcePaths,
      });
    }
  }
}

function addTimeForEntry(
  builder: GraphBuilder,
  factoidId: string,
  entry: unknown,
  certainty: 'certain' | 'probable' | 'uncertain',
  sourcePaths: string[]
): void {
  addTime(builder, factoidId, parseEntryTimeSpecs(entry), certainty, sourcePaths);
}

function ensurePlace(
  builder: GraphBuilder,
  context: MapperContext,
  rawName: unknown,
  sourcePaths: string[]
): { id: string; label: string } | null {
  const name = cleanText(rawName);
  if (!name || isPlaceholder(name)) return null;
  const resolved = context.resolver.resolveName('places', name);
  const item = resolved?.item;
  const id = `place:${item?.id ?? slug(name)}`;
  const label = item?.label ?? name;
  builder.addNode({
    id,
    type: 'Place',
    label,
    properties: {
      place_id: id,
      place_description: label,
      ...(item
        ? {
            referenceListId: 'places',
            referenceItemId: item.id,
            referenceLabel: item.label,
          }
        : {}),
    },
    sourcePaths,
  });
  if (!item) {
    builder.addWarning('unresolved_reference', `Lieu « ${name} » absent du référentiel places.`, {
      section: 'places',
      sourcePath: sourcePaths[0],
      context: { listId: 'places', value: name },
    });
  }
  return { id, label };
}

function ensureMoralEntity(
  builder: GraphBuilder,
  context: MapperContext,
  rawName: unknown,
  preferredType: string | undefined,
  labelHint: string | undefined,
  sourcePaths: string[]
): { id: string; label: string } | null {
  const name = cleanText(rawName);
  if (!name || isPlaceholder(name)) return null;
  const resolved = context.resolver.resolveName('moral-entities', name, preferredType);
  const item = resolved?.item;
  const id = `moral_entity:${item?.id ?? slug(labelHint ?? name)}`;
  const label = item?.label ?? cleanText(labelHint ?? name);
  builder.addNode({
    id,
    type: 'Moral_entity',
    label,
    properties: {
      name: label,
      institutionType: item?.metadata?.institutionType ?? preferredType,
      ...(item
        ? {
            referenceListId: 'moral-entities',
            referenceItemId: item.id,
            referenceLabel: item.label,
          }
        : {}),
    },
    sourcePaths,
  });
  if (!item) {
    builder.addWarning('unresolved_reference', `Institution « ${name} » absente du référentiel moral-entities.`, {
      section: 'moral-entities',
      sourcePath: sourcePaths[0],
      context: { listId: 'moral-entities', value: name, preferredType },
    });
  }
  return { id, label };
}

function linkInstitutionToFactoid(
  builder: GraphBuilder,
  context: MapperContext,
  factoidId: string,
  institutionId: string,
  certainty: 'certain' | 'probable' | 'uncertain',
  sourcePaths: string[],
  linkType: string
): void {
  builder.addEdge({
    type: 'Participate',
    source: institutionId,
    target: factoidId,
    label: linkType,
    properties: { certainty, link_type: linkType },
    sourcePaths,
  });
  builder.addEdge({
    type: 'IsLinkedTo',
    source: context.ppId,
    target: institutionId,
    label: linkType,
    properties: { certainty, link_type: linkType },
    sourcePaths,
  });
}

function addEntryPlaces(
  builder: GraphBuilder,
  context: MapperContext,
  factoidId: string,
  placeNames: unknown[],
  certainty: 'certain' | 'probable' | 'uncertain',
  sourcePaths: string[],
  metaPlacesPointer: string
): Array<{ id: string; label: string }> {
  const added: Array<{ id: string; label: string }> = [];
  const seen = new Set<string>();
  for (let index = 0; index < placeNames.length; index += 1) {
    const raw = placeNames[index];
    if (typeof raw !== 'string') continue;
    const key = normKey(raw);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const place = ensurePlace(builder, context, raw, [`${metaPlacesPointer}/${index}`]);
    if (!place) continue;
    added.push(place);
    builder.addEdge({
      type: 'TookPlaceAt',
      source: factoidId,
      target: place.id,
      label: 'lieu',
      properties: { certainty },
      sourcePaths,
    });
  }
  return added;
}

function addInstitutionFromEntry(
  builder: GraphBuilder,
  context: MapperContext,
  factoidId: string,
  rawName: string,
  preferredType: string | undefined,
  labelHint: string | undefined,
  certainty: 'certain' | 'probable' | 'uncertain',
  sourcePaths: string[],
  linkType: string
): { id: string; label: string } | null {
  const institution = ensureMoralEntity(builder, context, rawName, preferredType, labelHint, sourcePaths);
  if (!institution) return null;
  linkInstitutionToFactoid(builder, context, factoidId, institution.id, certainty, sourcePaths, linkType);
  return institution;
}

function addPersonMentions(
  builder: GraphBuilder,
  factoidId: string,
  people: PersonMention[],
  linkType: string,
  certainty: 'certain' | 'probable' | 'uncertain',
  sourcePaths: string[]
): void {
  const seen = new Set<string>();
  for (const person of people) {
    if (!person.name || seen.has(person.id)) continue;
    seen.add(person.id);
    builder.addNode({
      id: person.id,
      type: 'Person',
      label: person.name,
      properties: {
        person_id: person.id,
        name: person.name,
        shortdesc: person.shortdesc,
      },
      sourcePaths,
    });
    builder.addEdge({
      type: 'Participate',
      source: person.id,
      target: factoidId,
      label: linkType,
      properties: { certainty, link_type: linkType },
      sourcePaths,
    });
  }
}

function addPeopleFromEntry(
  builder: GraphBuilder,
  context: MapperContext,
  factoidId: string,
  entry: unknown,
  entryPointerPath: string,
  linkType: string,
  certainty: 'certain' | 'probable' | 'uncertain',
  sourcePaths: string[]
): void {
  const value = String(entryValue(entry) ?? '');
  const meta = entryMeta(entry);
  const people = [
    ...parsePersonMentions(value, context.selfKeys),
    ...parseMetaNames(meta, context.selfKeys),
  ];
  addPersonMentions(builder, factoidId, people, linkType, certainty, sourcePaths);
}

function addSourcesFromEntry(
  builder: GraphBuilder,
  factoidId: string,
  entry: unknown,
  certainty: 'certain' | 'probable' | 'uncertain',
  sourcePaths: string[],
  entryPointerPath: string
): void {
  const refs = asArray((entry as Record<string, unknown> | null)?.reference);
  for (let index = 0; index < refs.length; index += 1) {
    const reference = cleanText(refs[index]);
    if (!reference) continue;
    const key = normKey(reference);
    if (!key) continue;
    const id = `document:source:${sha1Short(key)}`;
    builder.addNode({
      id,
      type: 'Document',
      label: reference,
      properties: {
        name: reference,
        source_id: id,
        doc_type: 'SOURCE',
      },
      sourcePaths: [`${entryPointerPath}/reference/${index}`],
    });
    builder.addEdge({
      type: 'ReferTo',
      source: factoidId,
      target: id,
      label: 'référence',
      properties: { certainty },
      sourcePaths,
    });
  }
}

function addEntryPeopleAndSources(
  builder: GraphBuilder,
  context: MapperContext,
  factoidId: string,
  entry: unknown,
  entryPointerPath: string,
  certainty: 'certain' | 'probable' | 'uncertain',
  sourcePaths: string[]
): void {
  addPeopleFromEntry(builder, context, factoidId, entry, entryPointerPath, 'mention', certainty, sourcePaths);
  addSourcesFromEntry(builder, factoidId, entry, certainty, sourcePaths, entryPointerPath);
  const notes = joinNotes((entry as Record<string, unknown> | null)?.comment);
  if (notes) {
    builder.addNode({
      id: factoidId,
      type: 'Factoid',
      label: '',
      properties: { notes },
      sourcePaths,
    });
  }
}

function buildReferenceRoot(fiche: Record<string, unknown>, context: MapperContext): void {
  const builder = context.builder;
  const reference = context.reference;
  const ppId = context.ppId;
  const ficheId = `document:fiche:${reference}`;
  const documentTypeId = 'document_type:fiche';
  const title = cleanText(fiche.title) || reference;
  const mongoId = fiche._id ? String(fiche._id) : null;
  const link = typeof fiche.link === 'string' ? fiche.link : null;

  builder.addNode({
    id: ppId,
    type: 'Physical_person',
    label: title,
    properties: {
      reference,
      name: title,
      mongo_ids: mongoId ? [mongoId] : [],
    },
    sourcePaths: ['/reference', '/title'],
  });
  builder.addNode({
    id: ficheId,
    type: 'Document',
    label: `Fiche ${reference}`,
    properties: {
      name: title,
      source_id: `fiche:${reference}`,
      doc_type: 'FICHE',
      link,
      mongo_ids: mongoId ? [mongoId] : [],
    },
    sourcePaths: ['/reference', '/title', '/link'],
  });
  builder.addNode({
    id: documentTypeId,
    type: 'DocumentType',
    label: 'fiche',
    properties: {
      documenttypedescription: 'fiche',
    },
    sourcePaths: ['/reference'],
  });
  builder.addEdge({
    type: 'AttachedTo',
    source: ficheId,
    target: documentTypeId,
    label: 'type de document',
    properties: { certainty: 'certain' },
    sourcePaths: ['/reference'],
  });
  builder.addEdge({
    type: 'IssuedBy',
    source: ficheId,
    target: ppId,
    label: 'fiche de',
    properties: { certainty: 'certain', link_type: 'fiche de' },
    sourcePaths: ['/reference'],
  });
}

function buildIdentity(fiche: Record<string, unknown>, context: MapperContext): void {
  const builder = context.builder;
  const identity = fiche.identity;
  if (!identity || typeof identity !== 'object' || Array.isArray(identity)) {
    builder.addWarning('missing_identity', 'La fiche ne contient pas de section identity.', { section: 'identity' });
    builder.addUnmapped('/identity', 'section_absente', 'identity');
    return;
  }
  const section = identity as Record<string, unknown>;
  const ppId = context.ppId;
  const mainEntry = firstEntry(section.name);
  const mainName = cleanText(entryValue(mainEntry));
  const shortDescription = cleanText(entryValue(firstEntry(section.shortDescription)));
  const gender = genderCode(entryValue(firstEntry(section.gender)));
  const activityPeriod = displayText(entryValue(firstEntry(section.datesOfActivity)));
  const activityMediane = parseActivityMediane(section, fiche.extras);

  builder.addNode({
    id: ppId,
    type: 'Physical_person',
    label: mainName || context.reference,
    properties: {
      reference: context.reference,
      name: mainName || context.reference,
      shortdesc: shortDescription || undefined,
      genre: gender || undefined,
      activityPeriod: activityPeriod || undefined,
      activityMediane: activityMediane ?? undefined,
      mongo_ids: fiche._id ? [String(fiche._id)] : [],
    },
    sourcePaths: ['/identity/name/0/value', '/identity/shortDescription/0/value'],
  });

  if (!mainName) {
    builder.addWarning('missing_main_name', 'identity.name est vide : le nom principal est absent.', {
      section: 'identity',
      sourcePath: '/identity/name/0/value',
    });
  }

  const nameEntries: Array<{ entry: unknown; value: string; relation: 'Main_name' | 'Named'; path: string }> = [];
  if (mainName && mainEntry) {
    nameEntries.push({ entry: mainEntry, value: mainName, relation: 'Main_name', path: '/identity/name/0/value' });
  }
  const seenVariants = new Set<string>();
  asArray(section.nameVariant).forEach((entry, index) => {
    const value = cleanText(entryValue(entry));
    if (!value || seenVariants.has(value)) return;
    seenVariants.add(value);
    nameEntries.push({ entry, value, relation: 'Named', path: `/identity/nameVariant/${index}/value` });
  });
  for (const item of nameEntries) {
    const kind = item.relation === 'Main_name' ? 'name' : 'nameVariant';
    const id = `name:${context.reference}:${kind}:${sha1Short(item.value)}`;
    const certainty = certaintyFrom(entryValue(item.entry));
    builder.addNode({
      id,
      type: 'Name',
      label: item.value,
      properties: {
        completeName: item.value,
        certainty,
      },
      sourcePaths: [item.path],
    });
    builder.addEdge({
      type: item.relation,
      source: id,
      target: ppId,
      label: item.relation === 'Main_name' ? 'nom principal' : 'nom',
      properties: { certainty },
      sourcePaths: [item.path],
    });
  }

  const datesEntry = firstEntry(section.datesOfLife);
  if (datesEntry) {
    const parsed = parseDatesOfLife(datesEntry);
    const certainty = parsed.certainty;
    const pointer = '/identity/datesOfLife/0';
    if (parsed.birth !== null) {
      const factoidId = `factoid:${context.reference}:naissance`;
      addFactoid(builder, context, {
        id: factoidId,
        typeSlug: 'naissance',
        typeLabel: 'Naissance',
        raw: parsed.raw,
        description: `Naissance (${parsed.birth})`,
        certainty,
        sourcePaths: [pointer],
        section: 'identity',
        field: 'datesOfLife',
        notes: joinNotes((datesEntry as Record<string, unknown>)?.comment),
      });
      addTime(
        builder,
        factoidId,
        [
          {
            kind: 'instant',
            date: parsed.birth,
            datingType: parsed.birthRawType ?? 'SIMPLE',
            precision: 'year',
            granularity: 'year',
          },
        ],
        certainty,
        [pointer]
      );
      if (parsed.ambiguous) {
        builder.addWarning('ambiguous_date', 'Date de naissance ambiguë ou incomplète.', {
          section: 'identity',
          field: 'datesOfLife',
          sourcePath: pointer,
        });
      }
    }
    if (parsed.death !== null) {
      const factoidId = `factoid:${context.reference}:deces`;
      addFactoid(builder, context, {
        id: factoidId,
        typeSlug: 'deces',
        typeLabel: 'Décès',
        raw: parsed.raw,
        description: `Décès (${parsed.death})`,
        certainty,
        sourcePaths: [pointer],
        section: 'identity',
        field: 'datesOfLife',
        notes: joinNotes((datesEntry as Record<string, unknown>)?.comment),
      });
      addTime(
        builder,
        factoidId,
        [
          {
            kind: 'instant',
            date: parsed.death,
            datingType: parsed.deathRawType ?? 'SIMPLE',
            precision: 'year',
            granularity: 'year',
          },
        ],
        certainty,
        [pointer]
      );
    }
    if (parsed.birth !== null || parsed.death !== null) {
      addEntryPeopleAndSources(
        builder,
        context,
        parsed.birth !== null
          ? `factoid:${context.reference}:naissance`
          : `factoid:${context.reference}:deces`,
        datesEntry,
        pointer,
        certainty,
        [pointer]
      );
    }
  }

  if (section.status !== undefined) {
    builder.addUnmapped('/identity/status', 'champ_ignore', 'identity');
  }
  const known = new Set([
    'name',
    'nameVariant',
    'shortDescription',
    'datesOfLife',
    'datesOfActivity',
    'activityMediane',
    'gender',
    'status',
  ]);
  for (const key of Object.keys(section)) {
    if (!known.has(key)) {
      builder.addWarning('unknown_field', `Champ identity inconnu : ${key}.`, {
        section: 'identity',
        field: key,
        sourcePath: `/identity/${key}`,
      });
      builder.addUnmapped(`/identity/${key}`, 'champ_inconnu', 'identity');
    }
  }
}

function extractDioceseName(entry: unknown): string {
  const meta = entryMeta(entry);
  const candidates = [
    ...asArray(meta.institutions),
    ...asArray(meta.places),
    entryValue(entry),
  ];
  for (const candidate of candidates) {
    const value = displayText(candidate);
    if (!value || isPlaceholder(value)) continue;
    const name = value
      .replace(/^Dioc[eè]se\s+(?:d[’']|de\s+|du\s+|des\s+)?/i, '')
      .replace(/\?+\s*$/g, '')
      .trim();
    if (name) return name;
  }
  return '';
}

function buildOrigin(fiche: Record<string, unknown>, context: MapperContext): void {
  const builder = context.builder;
  const origin = fiche.origin;
  if (!origin || typeof origin !== 'object' || Array.isArray(origin)) {
    builder.addWarning('missing_origin', 'La fiche ne contient pas de section origin.', { section: 'origin' });
    builder.addUnmapped('/origin', 'section_absente', 'origin');
    return;
  }
  const section = origin as Record<string, unknown>;
  const birthEntries = asArray(section.birthPlace);
  birthEntries.forEach((entry, index) => {
    const raw = cleanText(entryValue(entry));
    if (!raw || isPlaceholder(raw)) return;
    const pointer = `/origin/birthPlace/${index}`;
    const certainty = certaintyFrom(entryValue(entry));
    const factoidId = `factoid:${context.reference}:naissance`;
    addFactoid(builder, context, {
      id: factoidId,
      typeSlug: 'naissance',
      typeLabel: 'Naissance',
      raw,
      description: displayText(raw) || raw,
      certainty,
      sourcePaths: [pointer],
      section: 'origin',
      field: 'birthPlace',
      notes: joinNotes((entry as Record<string, unknown>)?.comment),
    });
    const meta = entryMeta(entry);
    const placeNames = asArray(meta.places);
    if (placeNames.length === 0) {
      const parenthetical = /\(([^)]+)\)/.exec(raw);
      if (parenthetical) placeNames.push(parenthetical[1]);
    }
    addEntryPlaces(
      builder,
      context,
      factoidId,
      placeNames,
      certainty,
      [pointer],
      `${pointer}/meta/places`
    );
    addTimeForEntry(builder, factoidId, entry, certainty, [pointer]);
    addEntryPeopleAndSources(builder, context, factoidId, entry, pointer, certainty, [pointer]);
  });

  const dioceseEntry = firstEntry(section.diocese ?? section.diosese);
  if (dioceseEntry) {
    const raw = cleanText(entryValue(dioceseEntry));
    if (raw && !isPlaceholder(raw)) {
      const pointer = '/origin/diocese/0';
      const certainty = certaintyFrom(raw);
      const factoidId = `factoid:${context.reference}:origin:diocese:${sha1Short(raw)}`;
      addFactoid(builder, context, {
        id: factoidId,
        typeSlug: 'diocese_origine',
        typeLabel: "Diocèse d'origine",
        raw,
        description: displayText(raw) || raw,
        certainty,
        sourcePaths: [pointer],
        section: 'origin',
        field: 'diocese',
        notes: joinNotes((dioceseEntry as Record<string, unknown>)?.comment),
      });
      const dioceseName = extractDioceseName(dioceseEntry);
      if (dioceseName) {
        const labelHint = /^dioc[eè]se/i.test(displayText(raw)) ? displayText(raw).replace(/\?+\s*$/g, '') : `Diocèse de ${dioceseName}`;
        const institution = addInstitutionFromEntry(
          builder,
          context,
          factoidId,
          dioceseName,
          'diocese',
          labelHint,
          certainty,
          [`${pointer}/meta/institutions/0`, `${pointer}/value`],
          'diocèse'
        );
        if (institution) {
          builder.addEdge({
            type: 'IsLinkedTo',
            source: context.ppId,
            target: institution.id,
            label: "diocèse d'origine",
            properties: { certainty, link_type: 'diocese_origine' },
            sourcePaths: [pointer],
          });
        }
      }
      addTimeForEntry(builder, factoidId, dioceseEntry, certainty, [pointer]);
      addEntryPeopleAndSources(builder, context, factoidId, dioceseEntry, pointer, certainty, [pointer]);
    }
  }

  asArray(section.movesInOutParis).forEach((entry, index) => {
    const raw = cleanText(entryValue(entry));
    if (!raw || isPlaceholder(raw)) return;
    const pointer = `/origin/movesInOutParis/${index}`;
    const certainty = certaintyFrom(raw);
    const factoidId = `factoid:${context.reference}:origin:movesInOutParis:${sha1Short(raw)}`;
    addFactoid(builder, context, {
      id: factoidId,
      typeSlug: 'mobilite',
      typeLabel: 'Mobilité',
      raw,
      description: displayText(raw) || raw,
      certainty,
      sourcePaths: [pointer],
      section: 'origin',
      field: 'movesInOutParis',
      notes: joinNotes((entry as Record<string, unknown>)?.comment),
    });
    const meta = entryMeta(entry);
    addEntryPlaces(builder, context, factoidId, asArray(meta.places), certainty, [pointer], `${pointer}/meta/places`);
    addTimeForEntry(builder, factoidId, entry, certainty, [pointer]);
    addEntryPeopleAndSources(builder, context, factoidId, entry, pointer, certainty, [pointer]);
  });

  const known = new Set(['birthPlace', 'diocese', 'diosese', 'movesInOutParis']);
  for (const key of Object.keys(section)) {
    if (!known.has(key)) {
      builder.addWarning('unknown_field', `Champ origin inconnu : ${key}.`, {
        section: 'origin',
        field: key,
        sourcePath: `/origin/${key}`,
      });
      builder.addUnmapped(`/origin/${key}`, 'champ_inconnu', 'origin');
    }
  }
}

function extractParentheticalPlaces(raw: string): string[] {
  const results: string[] = [];
  const regex = /\(([^)]+)\)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    const candidate = cleanText(match[1]).replace(/\?+\s*$/g, '').trim();
    if (!candidate || /\d{3,4}/.test(candidate)) continue;
    if (/(couvent|abbaye|coll[eè]ge|universit[ée]|facult[ée]|école|ecole|prieur[ée]|monast[èe]re)/i.test(candidate)) continue;
    if (/^[A-ZÀ-ÝŒÆ]/.test(candidate)) results.push(candidate);
  }
  return results;
}

const INSTITUTION_KEYWORD = /(couvent|abbaye|coll[eè]ge|universit[ée]|facult[ée]|[ée]cole|prieur[ée]|monast[èe]re|studium|clo[iî]tre|s[ée]minaire)/i;

function extractInstitutionFromCurriculumValue(raw: string): string | null {
  const text = displayText(raw)
    .replace(/\s+\d{3,4}(?:\s*[-–]\s*\d{3,4})?.*$/, '')
    .replace(/\s*[;:].*$/, '')
    .trim();
  if (!text) return null;
  const match = INSTITUTION_KEYWORD.exec(text);
  if (!match) return null;
  return cleanText(text.slice(match.index));
}

function buildCurriculum(fiche: Record<string, unknown>, context: MapperContext): void {
  const builder = context.builder;
  const curriculum = fiche.curriculum;
  if (!curriculum || typeof curriculum !== 'object' || Array.isArray(curriculum)) {
    builder.addWarning('missing_curriculum', 'La fiche ne contient pas de section curriculum.', {
      section: 'curriculum',
    });
    builder.addUnmapped('/curriculum', 'section_absente', 'curriculum');
    return;
  }
  const section = curriculum as Record<string, unknown>;
  if (section.university !== undefined) {
    builder.addUnmapped('/curriculum/university', 'champ_ignore', 'curriculum');
  }

  const buildCurriculumEntry = (
    field: string,
    entry: unknown,
    index: number,
    typeSlug: string,
    typeLabel: string,
    options: {
      kind: 'preUniversity' | 'grades' | 'universityCollege' | 'collegeFundations';
      institutionPreferredType?: string;
    }
  ): void => {
    const raw = cleanText(entryValue(entry));
    if (!raw || isPlaceholder(raw)) return;
    const pointer = `/curriculum/${field}/${index}`;
    const certainty = certaintyFrom(raw);
    const meta = entryMeta(entry);
    const factoidId = `factoid:${context.reference}:curriculum:${field}:${sha1Short(raw)}`;
    addFactoid(builder, context, {
      id: factoidId,
      typeSlug,
      typeLabel,
      raw,
      description: displayText(raw) || raw,
      certainty,
      sourcePaths: [pointer],
      section: 'curriculum',
      field,
      notes: joinNotes((entry as Record<string, unknown>)?.comment),
    });

    if (options.kind === 'grades') {
      const rank = context.resolver.resolveInText('ranks', raw);
      if (rank) {
        const rankId = `rank:${rank.item.id}`;
        builder.addNode({
          id: rankId,
          type: 'Rank',
          label: rank.item.label,
          properties: {
            rank_id: rankId,
            rankname: rank.item.label,
            referenceListId: 'ranks',
            referenceItemId: rank.item.id,
            referenceLabel: rank.item.label,
          },
          sourcePaths: [pointer],
        });
        builder.addEdge({
          type: 'Participate',
          source: rankId,
          target: factoidId,
          label: 'grade',
          properties: { certainty, link_type: 'grade' },
          sourcePaths: [pointer],
        });
      } else {
        builder.addWarning('unknown_grade', `Le grade « ${displayText(raw)} » n'a pas été résolu dans ranks.`, {
          section: 'curriculum',
          field,
          sourcePath: pointer,
        });
      }
    } else if (options.kind === 'preUniversity') {
      const role = context.resolver.resolveInText('roles', raw);
      if (role) {
        const roleId = `role:${role.item.id}`;
        builder.addNode({
          id: roleId,
          type: 'Role',
          label: role.item.label,
          properties: {
            role_id: roleId,
            role_description: role.item.label,
            referenceListId: 'roles',
            referenceItemId: role.item.id,
            referenceLabel: role.item.label,
          },
          sourcePaths: [pointer],
        });
        builder.addEdge({
          type: 'Participate',
          source: roleId,
          target: factoidId,
          label: 'rôle',
          properties: { certainty, link_type: 'role' },
          sourcePaths: [pointer],
        });
      }
    }

    const metaPlaces = asArray(meta.places);
    const parentheticalPlaces = options.kind === 'grades' ? extractParentheticalPlaces(raw) : [];
    const places = addEntryPlaces(
      builder,
      context,
      factoidId,
      [...metaPlaces, ...parentheticalPlaces],
      certainty,
      [pointer],
      `${pointer}/meta/places`
    );

    if (options.kind === 'universityCollege' || options.kind === 'collegeFundations') {
      const institutionNames: string[] = [];
      for (const value of asArray(meta.institutions)) {
        if (typeof value === 'string' && cleanText(value)) institutionNames.push(cleanText(value));
      }
      const fromValue = extractInstitutionFromCurriculumValue(raw);
      if (fromValue) institutionNames.push(fromValue);
      for (const name of institutionNames) {
        const institution = addInstitutionFromEntry(
          builder,
          context,
          factoidId,
          name,
          options.institutionPreferredType ?? 'college',
          name,
          certainty,
          [pointer],
          'institution'
        );
        if (institution && places.length > 0) {
          for (const place of places) {
            builder.addEdge({
              type: 'Address',
              source: institution.id,
              target: place.id,
              label: 'localisation',
              properties: { certainty, link_type: 'localisation' },
              sourcePaths: [pointer],
            });
          }
        }
      }
    }

    addTimeForEntry(builder, factoidId, entry, certainty, [pointer]);
    addEntryPeopleAndSources(builder, context, factoidId, entry, pointer, certainty, [pointer]);
  };

  asArray(section.preUniversity).forEach((entry, index) => {
    buildCurriculumEntry('preUniversity', entry, index, 'enseignement', 'Enseignement', {
      kind: 'preUniversity',
    });
  });
  asArray(section.grades).forEach((entry, index) => {
    const raw = cleanText(entryValue(entry));
    const rank = context.resolver.resolveInText('ranks', raw);
    const lowGrade = rank
      ? /(?:etudiant|suppot|gradue|bachelier)/.test(normKey(rank.item.label))
      : /(?:etudiant|bachelier)/.test(normKey(raw));
    buildCurriculumEntry(
      'grades',
      entry,
      index,
      lowGrade ? 'etude' : 'diplomation',
      lowGrade ? 'Étude' : 'Diplomation',
      { kind: 'grades' }
    );
  });
  asArray(section.universityCollege).forEach((entry, index) => {
    buildCurriculumEntry('universityCollege', entry, index, 'college', 'Collège', {
      kind: 'universityCollege',
      institutionPreferredType: 'college',
    });
  });
  asArray(section.collegeFundations).forEach((entry, index) => {
    buildCurriculumEntry('collegeFundations', entry, index, 'fondation_college', 'Fondation de collège', {
      kind: 'collegeFundations',
      institutionPreferredType: 'college',
    });
  });

  const known = new Set(['preUniversity', 'grades', 'university', 'universityCollege', 'collegeFundations']);
  for (const key of Object.keys(section)) {
    if (!known.has(key)) {
      builder.addWarning('unknown_field', `Champ curriculum inconnu : ${key}.`, {
        section: 'curriculum',
        field: key,
        sourcePath: `/curriculum/${key}`,
      });
      builder.addUnmapped(`/curriculum/${key}`, 'champ_inconnu', 'curriculum');
    }
  }
}

function collectSelfKeys(fiche: Record<string, unknown>): Set<string> {
  const keys = new Set<string>();
  const identity = fiche.identity && typeof fiche.identity === 'object' ? (fiche.identity as Record<string, unknown>) : {};
  for (const field of ['name', 'nameVariant']) {
    for (const entry of asArray(identity[field])) {
      const value = cleanText(entryValue(entry));
      const key = normKey(value);
      if (key) keys.add(key);
    }
  }
  return keys;
}

export function buildMigrationGraph(
  fiche: Record<string, unknown>,
  referenceLists: Record<string, ReferenceListDocument>
): MapperResult {
  const reference = String(fiche.reference ?? '').trim();
  if (!reference) {
    throw new Error('La fiche ne contient pas de référence exploitable.');
  }
  const builder = new GraphBuilder();
  const resolver = new ReferenceResolver(referenceLists);
  const context: MapperContext = {
    reference,
    ppId: `physical_person:${reference}`,
    resolver,
    builder,
    selfKeys: collectSelfKeys(fiche),
  };
  buildReferenceRoot(fiche, context);
  buildIdentity(fiche, context);
  buildOrigin(fiche, context);
  buildCurriculum(fiche, context);

  const supportedTopLevel = new Set(['_id', 'reference', 'title', 'link', 'identity', 'origin', 'curriculum']);
  for (const key of Object.keys(fiche)) {
    if (supportedTopLevel.has(key)) continue;
    if (key === 'raw') {
      builder.addUnmapped('/raw', 'raw_ignore');
      continue;
    }
    if (key === '__v') continue;
    builder.addUnmapped(`/${key}`, 'section_hors_perimetre', key);
    builder.addWarning('unsupported_section', `Section « ${key} » hors périmètre de la phase 2.0.`, {
      section: key,
      sourcePath: `/${key}`,
    });
  }

  // Les champs connus mais utilisés uniquement comme attributs ne sont pas des
  // erreurs ; on retire les faux "unmapped" de datesOfActivity ajouté plus haut.
  const { warnings, unmapped } = builder.getMapping();
  return {
    graph: builder.toGraph(),
    warnings,
    unmapped: unmapped.filter((item) => item.sourcePath !== '/identity/datesOfActivity'),
  };
}
