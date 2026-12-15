/**
 * Journalisation minimale sur la console standard.
 *
 * Les lignes sont écrites sur stdout (debug/info) et stderr (warn/error) afin
 * d'être collectées telles quelles par Docker (Dozzle, `docker logs`, etc.).
 * Le niveau est configurable avec LOG_LEVEL (debug, info, warn, error, silent).
 */

const LEVELS = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

function activeLevel() {
  const requested = String(process.env.LOG_LEVEL || 'info').trim().toLowerCase();
  return LEVELS[requested] ? requested : 'info';
}

/** Masque le mot de passe et les éventuels paramètres sensibles d'une URL. */
export function redactMongoUrl(url) {
  if (!url) {
    return null;
  }
  const raw = String(url);
  try {
    const parsed = new URL(raw);
    if (parsed.password) {
      parsed.password = '***';
    }
    return parsed.toString();
  } catch {
    return raw.replace(/\/\/[^/@\s]+@/, '//***@');
  }
}

export function sanitizeText(value) {
  if (typeof value !== 'string') {
    return value;
  }
  return value.replace(
    /\b(mongodb(?:\+srv)?:\/\/)[^\s/@]+@/gi,
    '$1***@'
  );
}

export function serializeError(error) {
  if (!error) {
    return undefined;
  }
  if (typeof error !== 'object') {
    return { message: sanitizeText(String(error)) };
  }
  return {
    name: error.name,
    message: sanitizeText(error.message || String(error)),
    code: error.code,
    status: error.status,
    // La pile est utile pour les erreurs 500, sans exposer les identifiants.
    stack: error.stack ? sanitizeText(error.stack) : undefined,
  };
}

function normalizeMeta(meta) {
  if (!meta || typeof meta !== 'object') {
    return undefined;
  }
  const seen = new WeakSet();
  try {
    return JSON.parse(JSON.stringify(meta, (key, value) => {
      if (value instanceof Error) {
        return serializeError(value);
      }
      if (value && typeof value === 'object') {
        if (seen.has(value)) {
          return '[circular]';
        }
        seen.add(value);
      }
      return typeof value === 'string' ? sanitizeText(value) : value;
    }));
  } catch (error) {
    return { logError: sanitizeText(error.message) };
  }
}

function write(level, message, meta) {
  if (LEVELS[level] < LEVELS[activeLevel()]) {
    return;
  }
  const timestamp = new Date().toISOString();
  const details = normalizeMeta(meta);
  const suffix = details && Object.keys(details).length
    ? ` ${JSON.stringify(details)}`
    : '';
  const line = `${timestamp} ${level.toUpperCase()} [graph-explorer] ${sanitizeText(String(message))}${suffix}`;

  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  debug: (message, meta) => write('debug', message, meta),
  info: (message, meta) => write('info', message, meta),
  warn: (message, meta) => write('warn', message, meta),
  error: (message, meta) => write('error', message, meta),
};
