// @flow
/**
 * Chargement des fichiers `.env`.
 *
 * Un fichier `.env` est chargé automatiquement s'il existe :
 * 1. `api/.env` ;
 * 2. `.env` à la racine du dépôt ;
 * 3. `.env` du répertoire courant.
 *
 * Les variables déjà définies dans l'environnement du processus ont priorité.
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
  return [
    path.resolve(__dirname, '../../.env'), // api/.env
    path.resolve(__dirname, '../../../.env'), // .env racine
    path.resolve(process.cwd(), '.env'),
  ];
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
