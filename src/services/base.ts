import type { SqlDriver } from '../data/driver';
import type { FieldCipher } from '../data/fields';
import type { Permission } from '../core/rbac';
import { assertPermission } from '../core/rbac';
import { todayLocalISO } from '../core/dates';
import { SessionManager, type SessionActor } from './session';
import { appendAuditEntry } from './audit-service';

export interface ServiceDeps {
  driver: SqlDriver;
  cipher: FieldCipher;
  session: SessionManager;
  /** Injectable clock: financial dates are computed from it, never from a raw Date. */
  now?: () => Date;
}

/**
 * Shared plumbing for every service: authorization, clock and audit.
 *
 * Permissions are checked here, in the service, not in the UI. A screen that
 * forgets a check cannot bypass it because the call throws first.
 */
export class BaseService {
  protected readonly driver: SqlDriver;
  protected readonly cipher: FieldCipher;
  protected readonly session: SessionManager;
  private readonly clock: () => Date;

  constructor(deps: ServiceDeps) {
    this.driver = deps.driver;
    this.cipher = deps.cipher;
    this.session = deps.session;
    this.clock = deps.now ?? (() => new Date());
  }

  /** Requires an active session and, optionally, a permission. */
  protected actor(permission?: Permission): SessionActor {
    const actor = this.session.require();
    if (permission) assertPermission(actor.role, permission);
    return actor;
  }

  protected now(): Date {
    return this.clock();
  }

  protected nowIso(): string {
    return this.clock().toISOString();
  }

  protected today(): string {
    return todayLocalISO(this.clock());
  }

  protected async audit(
    driver: SqlDriver,
    action: string,
    entity: string,
    entityId: string | null,
    detail: unknown = null,
    actorOverride?: { actorId: string | null; actorName: string | null },
  ): Promise<void> {
    const current = this.session.peek();
    const actor = actorOverride ?? {
      actorId: current?.userId ?? null,
      actorName: current?.displayName ?? null,
    };
    await appendAuditEntry(driver, {
      actorId: actor.actorId,
      actorName: actor.actorName,
      at: this.nowIso(),
      action,
      entity,
      entityId,
      detail,
    });
  }
}
