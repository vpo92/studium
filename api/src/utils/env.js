// @flow
/**
 * Chargement minimal des fichiers `.env`, sans écraser les variables déjà
 * définies dans l'environnement du processus.
 *
 * Fichiers lus, dans cet ordre :
 * 1. chemin indiqué par `ENV_FILE` ;
 * 2. `api/.env` ;
 * 3. `.env` à la racine du dépôt ;
 * 4. `.env` du répertoire courant.
 */

const fs = require('fs');
const path = require('path');

function stripQuotes(value) {
  if (
    (value.charAt(0) === '"' && value.charAt(value.length - 1) === '"') ||
    (value.charAt(0) === "'" && value.charAt(value.length - 1) === "'")
  ) {
    return value.slice(1, -1);
  }
  return value;
}

/**
 * Charge un fichier `.env` sans écraser les variables déjà définies.
 * Retourne true si le fichier a été lu.
 */
function loadEnvFile(file) {
  if (!file || !fs.existsSync(file)) {
    return false;
  }

  const content = fs.readFileSync(file, 'utf8');
  content.split(/\r?\n/).forEach(line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.charAt(0) === '#') {
      return;
    }
    const match = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) {
      return;
    }
    const key = match[1];
    const value = stripQuotes(match[2].trim());
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  });

  return true;
}

function envCandidates() {
  const candidates = [];
  if (process.env.ENV_FILE) {
    candidates.push(path.resolve(process.cwd(), process.env.ENV_FILE));
  }
  candidates.push(path.resolve(__dirname, '../../.env')); // api/.env
  candidates.push(path.resolve(__dirname, '../../../.env')); // .env racine
  candidates.push(path.resolve(process.cwd(), '.env'));
  return candidates;
}

/**
 * Charge le premier fichier `.env` trouvé.
 */
function loadDefaultEnv() {
  const candidates = envCandidates();
  for (let i = 0; i < candidates.length; i += 1) {
    if (loadEnvFile(candidates[i])) {
      return candidates[i];
    }
  }
  return null;
}

module.exports = {
  loadEnvFile,
  loadDefaultEnv,
};
