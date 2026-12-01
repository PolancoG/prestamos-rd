import { SessionError } from '../core/errors';
import type { Role } from '../core/rbac';

export interface SessionActor {
  userId: string;
  username: string;
  displayName: string;
  role: Role;
}

export const DEFAULT_IDLE_TIMEOUT_MS = 15 * 60 * 1000;

/**
 * In-memory session state.
 *
 * Nothing about the session is persisted: closing the app or letting the idle
 * timer expire requires the password again. Only the user id/role are kept in
 * memory, never the password or the password hash.
 */
export class SessionManager {
  private actor: SessionActor | null = null;
  private lastActivityAt = 0;
  readonly idleTimeoutMs: number;
  private readonly now: () => number;

  constructor(options: { idleTimeoutMs?: number; now?: () => number } = {}) {
    this.idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
    this.now = options.now ?? (() => Date.now());
  }

  start(actor: SessionActor): void {
    this.actor = { ...actor };
    this.lastActivityAt = this.now();
  }

  /** Marks activity; called on user interaction, not on background timers. */
  touch(): void {
    if (this.actor) this.lastActivityAt = this.now();
  }

  clear(): void {
    this.actor = null;
    this.lastActivityAt = 0;
  }

  peek(): SessionActor | null {
    return this.actor ? { ...this.actor } : null;
  }

  isExpired(): boolean {
    if (!this.actor) return true;
    return this.now() - this.lastActivityAt > this.idleTimeoutMs;
  }

  /** Returns the actor or throws; expires the session when idle too long. */
  require(): SessionActor {
    if (!this.actor) throw new SessionError();
    if (this.isExpired()) {
      this.clear();
      throw new SessionError('La sesión expiró por inactividad. Inicie sesión de nuevo.');
    }
    return { ...this.actor };
  }

  /** Sensitive actions (voids, user changes) demand a recent login. */
  requireFresh(maxAgeMs = 5 * 60 * 1000): SessionActor {
    const actor = this.require();
    if (this.now() - this.lastActivityAt > maxAgeMs) {
      throw new SessionError('Confirme su contraseña para continuar con esta operación.');
    }
    return actor;
  }
}
