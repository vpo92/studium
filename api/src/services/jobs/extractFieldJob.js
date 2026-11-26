// @flow
/**
 * Traitement d'extraction des valeurs d'un champ MongoDB (ticket #18).
 *
 * Produit un fichier `.txt` (une valeur par ligne, UTF-8) de toutes les
 * valeurs du champ pointé (`params.field`, ex. `curriculum.grades`) de la
 * collection `prosopography`. Exécuté par le worker, jamais dans le
 * processus HTTP ; lecture seule stricte de la base (find projeté +
 * streaming par curseur, aucun écrit en base).
 *
 * Paramètres :
 *   - `field`      (requis)  chemin pointé du champ ;
 *   - `fileName`   (option)  nom du fichier produit
 *                            (défaut : `extract-<field>-<horodatage>.txt`) ;
 *   - `unique`     (option)  dédoublonne, tri par fréquence décroissante ;
 *   - `withCount`  (option)  préfixe chaque ligne par `<count>\t`.
 *
 * Sortie : `<EXPORT_DIR>/<fileName>` — `EXPORT_DIR` par défaut
 * `<BACKUP_DIR>/exports`, répertoire du volume partagé api/worker ; les
 * fichiers sont listés et téléchargeables via GET /admin/jobs/exports.
 *
 * Reprise : le curseur `_id` de la dernière fiche scannée est persisté
 * toutes les 500 fiches. En extraction « brute », la reprise est exacte
 * (le fichier partiel .part est complété, aucune valeur dupliquée). En
 * mode agrégé (`unique` ou `withCount`), les fréquences portent sur tout
 * le parcours : la reprise redémarre le scan depuis le début.
 *
 * Contrat de données : formes réelles de la base — voir
 * `extractFieldLib.js` (conteneurs à clés numériques, entrée
 * `{ value: string }`, scalaires directs ; formes inconnues comptées en
 * « ignorées », jamais dévinées).
 */
import fs from 'fs';
import path from 'path';
import { ObjectID } from 'mongodb';

import db from '../../utils/db';
import {
  getDbName,
  getMongoUrl,
  stampOf,
} from './backupLib';
import {
  EXTRACT_COLLECTION,
  buildExportName,
  ensureDir,
  extractValues,
  formatLines,
  getExportDir,
  partNameOf,
  resolvePath,
  validateParams,
} from './extractFieldLib';

const BATCH_SIZE = 500;

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} Mo`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} Ko`;
}

function writeChunk(stream: any, lines: Array<string>): Promise<void> {
  return new Promise((resolve, reject) => {
    if (lines.length === 0) {
      resolve();
      return;
    }
    stream.write(lines.join('\n') + '\n', 'utf8', (error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

function closeStream(stream: any): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.end((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

/** Curseur de reprise (`_id` string persisté) ; null si scan complet. */
function startFrom(job: any): string | null {
  const cursor = job.cursor;
  return typeof cursor === 'string' && cursor !== '' ? cursor : null;
}

/** Filtre `{ _id: { $gt: … } }` ; _id ObjectID si le curseur s'y prête. */
function resumeFilter(cursor: string | null): any {
  if (!cursor) {
    return {};
  }
  try {
    return { _id: { $gt: new ObjectID(cursor) } };
  } catch (error) {
    return { _id: { $gt: cursor } };
  }
}

/**
 * Parcourt la collection en flux (jamais toArray) : à chaque lot de
 * BATCH_SIZE fiches, remet `(lastId, docs, values, skippedDelta)` au
 * callback (attendu asynchrone, appelé séquentiellement).
 * Résout les statistiques globales du scan.
 */
function streamDocuments(collection: any, field: string, cursor: string | null,
                         onBatch: any): Promise<any> {
  return new Promise((resolve, reject) => {
    const handle = collection.find(resumeFilter(cursor), {
      projection: { [field]: 1 },
      sort: { _id: 1 },
    });
    const stream = typeof handle.stream === 'function'
      ? handle.stream({ highWaterMark: 200 })
      : handle;

    const stats = { docs: 0, values: 0, skipped: 0 };
    let batchDocs = 0;
    let batchValues = [];
    let batchSkipped = 0;
    let lastId = cursor;
    let settled = false;
    let chain = Promise.resolve();

    const fail = (error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    };
    const succeed = () => {
      if (!settled) {
        settled = true;
        resolve(stats);
      }
    };

    stream.on('data', (doc) => {
      stats.docs += 1;
      batchDocs += 1;
      let values = [];
      try {
        values = extractValues(resolvePath(doc, field), stats);
      } catch (error) {
        stats.skipped += 1;
      }
      batchValues = batchValues.concat(values);
      const id = doc && doc._id !== undefined ? String(doc._id) : '';
      if (id !== '') {
        lastId = id;
      }
      if (batchDocs >= BATCH_SIZE) {
        const pending = {
          lastId: lastId,
          docs: batchDocs,
          values: batchValues,
          skipped: stats.skipped - batchSkipped,
        };
        batchSkipped = stats.skipped;
        batchDocs = 0;
        batchValues = [];
        chain = chain.then(() => onBatch(
          pending.lastId, pending.docs, pending.values, pending.skipped
        )).catch(fail);
      }
    });
    stream.on('end', () => {
      chain.then(() => {
        if (batchDocs > 0) {
          return onBatch(lastId, batchDocs, batchValues,
            stats.skipped - batchSkipped);
        }
        return undefined;
      }).then(succeed).catch(fail);
    });
    stream.on('error', fail);
  });
}

const extractFieldJob = {
  type: 'extract-field',
  label: 'Extraction des valeurs d\'un champ (prosopography)',
  description:
    'Parcourt la collection prosopography (lecture seule, en streaming) et '
    + 'écrit toutes les valeurs du champ pointé (ex. curriculum.grades) dans '
    + 'un fichier .txt UTF-8, une valeur par ligne. Options : « unique » '
    + '(dédoublonne, tri par fréquence décroissante) et « withCount » '
    + '(préfixe <count>\\t). Le fichier est produit dans le répertoire '
    + 'd\'exports du serveur, listé et téléchargeable depuis cette page.',
  unitLabel: 'lot de 500 fiches',

  validate: validateParams,

  run: async (ctx: any): Promise<void> => {
    const client = db.get();
    if (!client) {
      throw new Error('Le worker n\'est pas connecté à MongoDB.');
    }
    const options = validateParams(ctx.job.params);

    const exportDir = getExportDir();
    ensureDir(exportDir);
    const fileName = options.fileName
      || buildExportName(options.field, stampOf(ctx.job));
    const file = path.join(exportDir, fileName);
    const part = path.join(exportDir, partNameOf(fileName));

    // Le worker se connecte via utils/db (driver 2.x : Db ou MongoClient).
    const dbName = getDbName(getMongoUrl());
    const collection = typeof client.db === 'function'
      ? client.db(dbName).collection(EXTRACT_COLLECTION)
      : client.collection(EXTRACT_COLLECTION);

    // Mode agrégé : les fréquences portent sur tout le parcours, la
    // reprise depuis le curseur est impossible -> scan complet.
    const aggregate = options.unique || options.withCount;
    const cursor = aggregate ? null : startFrom(ctx.job);

    const totalDocs = await collection.count({});
    await ctx.setTotal(Math.ceil(totalDocs / BATCH_SIZE) + 1); // +1 : écriture

    const outStream = fs.createWriteStream(part, {
      flags: cursor ? 'a' : 'w',
      encoding: 'utf8',
    });
    await new Promise((resolve, reject) => {
      outStream.once('open', resolve);
      outStream.once('error', reject);
    }).catch((error) => {
      outStream.destroy();
      throw error;
    });

    const counts = aggregate ? new Map() : null;
    const stats = { docs: 0, values: 0, skipped: 0 };
    let cancelled = false;

    try {
      const scanStats = await streamDocuments(
        collection,
        options.field,
        cursor,
        async (lastId, docs, values) => {
          if (ctx.shouldStop()) {
            cancelled = true;
            return;
          }
          stats.docs += docs;
          stats.values += values.length;
          if (counts) {
            for (let i = 0; i < values.length; i++) {
              counts.set(values[i], (counts.get(values[i]) || 0) + 1);
            }
          } else {
            await writeChunk(outStream, values);
          }
          await ctx.step({
            reference: `id ${lastId}`,
            success: true,
            cursor: lastId || undefined,
          });
          await ctx.setMessage(
            `${stats.docs} fiche(s) parcourues, ${stats.values} valeur(s) extraites.`
          );
        }
      );
      stats.skipped = scanStats.skipped;
    } catch (error) {
      outStream.destroy();
      throw error;
    }

    if (cancelled || ctx.shouldStop()) {
      // Annulation (ou arrêt du worker) : on rentre sans lever — le worker
      // clôture le job. Le .part est conservé pour une reprise exacte
      // (mode brut) ; en mode agrégé il sera écrasé au redémarrage.
      await closeStream(outStream);
      return;
    }

    if (counts) {
      await writeChunk(outStream, formatLines(counts, null, options));
    }
    await closeStream(outStream);
    fs.renameSync(part, file);

    await ctx.step({ reference: 'export', success: true });
    ctx.logger.info(
      `extract-field: ${stats.docs} fiche(s), ${stats.values} valeur(s), `
      + `${stats.skipped} entrée(s) ignorée(s) -> ${file}`
    );
  },

  /** Message de clôture : compte rendu de synthèse (critère du ticket). */
  finalMessage: (ctx: any): string => {
    const params = ctx.job.params || {};
    const fileName = params.fileName
      || buildExportName(String(params.field || ''), stampOf(ctx.job));
    const file = path.join(getExportDir(), fileName);
    let size = -1;
    try {
      size = fs.statSync(file).size;
    } catch (error) {
      size = -1;
    }
    const message = ctx.job.message || 'Terminé';
    return `${message} — fichier : ${file}${size >= 0 ? ` (${formatBytes(size)})` : ' (absent)'}`;
  },
};

module.exports = extractFieldJob;
