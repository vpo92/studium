import type { ValidationIssue } from '../../shared/types.ts';

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly title: string;
  readonly type: string;
  readonly errors?: ValidationIssue[];

  constructor(
    statusCode: number,
    code: string,
    title: string,
    message: string,
    options?: { type?: string; errors?: ValidationIssue[] }
  ) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.title = title;
    this.type = options?.type ?? `https://daphne.local/problems/${code.toLowerCase()}`;
    this.errors = options?.errors;
  }
}

export class ValidationError extends AppError {
  constructor(
    message: string,
    errors: ValidationIssue[] = [],
    title = 'Méta-modèle invalide'
  ) {
    super(422, 'VALIDATION', title, message, {
      type: 'https://daphne.local/problems/validation',
      errors,
    });
  }
}

export class InvalidFileError extends AppError {
  constructor(message: string) {
    super(422, 'INVALID_FILE', 'Fichier de méta-modèle invalide', message, {
      type: 'https://daphne.local/problems/invalid-file',
    });
  }
}

export class NotFoundError extends AppError {
  constructor(message: string) {
    super(404, 'NOT_FOUND', 'Ressource introuvable', message, {
      type: 'https://daphne.local/problems/not-found',
    });
  }
}

export class ConflictError extends AppError {
  constructor(code: string, message: string) {
    super(409, code, 'Conflit', message, {
      type: `https://daphne.local/problems/${code.toLowerCase()}`,
    });
  }
}

export class PreconditionRequiredError extends AppError {
  constructor() {
    super(
      428,
      'PRECONDITION_REQUIRED',
      "En-tête If-Match requis",
      "L'en-tête If-Match est obligatoire pour modifier un méta-modèle existant.",
      { type: 'https://daphne.local/problems/precondition-required' }
    );
  }
}

export class PreconditionFailedError extends AppError {
  constructor(currentRevision?: number) {
    super(
      412,
      'PRECONDITION_FAILED',
      'Révision obsolète',
      currentRevision === undefined
        ? "La révision fournie ne correspond pas à la révision courante."
        : `La révision fournie ne correspond pas à la révision courante (${currentRevision}). Rechargez le méta-modèle.`,
      { type: 'https://daphne.local/problems/precondition-failed' }
    );
  }
}
