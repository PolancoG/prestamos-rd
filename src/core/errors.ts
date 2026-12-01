/** Application error types. User facing messages never include stack traces. */

export class AppError extends Error {
  readonly code: string;
  readonly userMessage: string;
  readonly details?: Record<string, unknown>;

  constructor(code: string, userMessage: string, details?: Record<string, unknown>) {
    super(userMessage);
    this.name = 'AppError';
    this.code = code;
    this.userMessage = userMessage;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  readonly issues: string[];
  constructor(issues: string[] | string) {
    const list = Array.isArray(issues) ? issues : [issues];
    super('VALIDATION', list[0] ?? 'Datos inválidos.', { issues: list });
    this.name = 'ValidationError';
    this.issues = list;
  }
}

export class NotFoundError extends AppError {
  constructor(entity = 'El registro') {
    super('NOT_FOUND', `${entity} no existe o fue eliminado.`);
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends AppError {
  constructor(message: string) {
    super('CONFLICT', message);
    this.name = 'ConflictError';
  }
}

export class AuthError extends AppError {
  constructor(message = 'Usuario o contraseña incorrectos.') {
    super('AUTH', message);
    this.name = 'AuthError';
  }
}

export class LockedError extends AppError {
  readonly until: string;
  constructor(until: string) {
    super('LOCKED', 'La cuenta está bloqueada temporalmente por intentos fallidos.');
    this.name = 'LockedError';
    this.until = until;
  }
}

export class SessionError extends AppError {
  constructor(message = 'La sesión expiró. Inicie sesión de nuevo.') {
    super('SESSION', message);
    this.name = 'SessionError';
  }
}

export class IntegrityError extends AppError {
  constructor(message = 'Se detectó una inconsistencia de integridad.') {
    super('INTEGRITY', message);
    this.name = 'IntegrityError';
  }
}

export function toUserMessage(error: unknown): string {
  if (error instanceof AppError) return error.userMessage;
  if (error instanceof Error) {
    // Do not leak internal SQL or stack information to the UI.
    return 'Ocurrió un error inesperado. Intente de nuevo.';
  }
  return 'Ocurrió un error inesperado.';
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
