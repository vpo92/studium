/**
 * Accès aux sources de documents : MongoDB (curseur streaming) ou fichier
 * local (.ndjson / dump BSON type mongodump) — utile pour tester hors Docker.
 */

import fs from 'node:fs';
import { MongoClient, BSON } from 'mongodb';

export function openMongoConnection(uri) {
  return MongoClient.connect(uri, {
    serverSelectionTimeoutMS: 10_000,
    maxPoolSize: 2,
  });
}

/** Itérable asynchrone de documents issu d'une collection MongoDB. */
export function mongoIterable(collection, { sample = 0, exclude = [] }) {
  const projection = {};
  for (const field of exclude) projection[field] = 0;
  if (sample > 0) {
    const pipeline = [{ $sample: { size: sample } }];
    if (Object.keys(projection).length > 0) pipeline.push({ $project: projection });
    return collection.aggregate(pipeline, { batchSize: 500 });
  }
  return Object.keys(projection).length
    ? collection.find({}, { projection, batchSize: 1000 })
    : collection.find({}, { batchSize: 1000 });
}

/**
 * Itérable asynchrone de documents issu d'un fichier local.
 * Formats acceptés : .ndjson / .jsonl (un document JSON par ligne) et
 * dump BSON « mongodump » (documents concaténés, taille 4 octets LE).
 */
export async function fileIterable(filePath) {
  const buffer = fs.readFileSync(filePath);
  if (filePath.endsWith('.ndjson') || filePath.endsWith('.jsonl')) {
    return buffer
      .toString('utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  }
  return (async function* () {
    let offset = 0;
    while (offset + 4 <= buffer.length) {
      const size = buffer.readInt32LE(offset);
      if (size <= 0 || offset + size > buffer.length) {
        throw new Error(`dump BSON corrompu à l'offset ${offset}`);
      }
      yield BSON.deserialize(buffer.subarray(offset, offset + size));
      offset += size;
    }
  })();
}
