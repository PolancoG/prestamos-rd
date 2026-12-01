import { AuthError, ConflictError, LockedError, NotFoundError, ValidationError } from '../core/errors';
import { checkPasswordStrength, hashPassword, verifyPassword } from '../core/crypto';
import { newId } from '../core/ids';
import {
  loginSchema,
  userCreateSchema,
  userUpdateSchema,
  usernameSchema,
  validateOrThrow,
  type UserCreateInput,
  type UserUpdateInput,
} from '../core/validation';
import type { Role } from '../core/rbac';
import { BaseService, type ServiceDeps } from './base';
import { DEFAULT_SETTINGS, type AppSettings } from './settings';
import { writeSettings } from './settings-store';
import type { SessionActor } from './session';

export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  role: Role;
  password_hash: string;
  must_change_password: number;
  active: number;
  failed_attempts: number;
  locked_until: string | null;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface UserSummary {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  active: boolean;
  mustChangePassword: boolean;
  lockedUntil: string | null;
  lastLoginAt: string | null;
  createdAt: string;
}

function toSummary(row: UserRow): UserSummary {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    active: row.active === 1,
    mustChangePassword: row.must_change_password === 1,
    lockedUntil: row.locked_until,
    lastLoginAt: row.last_login_at,
    createdAt: row.created_at,
  };
}

function toActor(row: UserRow): SessionActor {
  return { userId: row.id, username: row.username, displayName: row.display_name, role: row.role };
}

let dummyHash: Promise<string> | null = null;
function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword('not-a-real-password-0000');
  return dummyHash;
}

export interface SetupInput {
  businessName: string;
  username: string;
  displayName: string;
  password: string;
}

export class AuthService extends BaseService {
  constructor(deps: ServiceDeps) {
    super(deps);
  }

  async isSetUp(): Promise<boolean> {
    const row = await this.driver.get<{ n: number }>('SELECT COUNT(*) AS n FROM users');
    return (row?.n ?? 0) > 0;
  }

  /**
   * First-run provisioning: creates the business settings and the single
   * administrator. Refuses to run once any user exists, so it cannot be used
   * to mint a second admin on an already configured device.
   */
  async setup(input: SetupInput): Promise<SessionActor> {
    if (await this.isSetUp()) throw new ConflictError('La aplicación ya está configurada.');

    const admin = validateOrThrow(
      userCreateSchema,
      {
        username: input.username,
        displayName: input.displayName,
        role: 'admin',
        password: input.password,
        mustChangePassword: false,
      },
      'Administrador',
    );
    const businessName = (input.businessName ?? '').trim();
    if (businessName.length < 2) throw new ValidationError('El nombre del negocio es requerido.');

    const now = this.nowIso();
    const userId = newId('usr');
    const passwordHash = await hashPassword(admin.password);
    const settings: AppSettings = { ...DEFAULT_SETTINGS, businessName };

    await this.driver.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO users (id, username, display_name, role, password_hash, must_change_password, active, failed_attempts, created_at, updated_at, created_by)
         VALUES (?,?,?,?,?,?,1,0,?,?,?)`,
        [userId, admin.username, admin.displayName, 'admin', passwordHash, 0, now, now, null],
      );
      await writeSettings(tx, settings);
      await this.audit(
        tx,
        'setup.complete',
        'installation',
        userId,
        { businessName, admin: admin.username },
        { actorId: userId, actorName: admin.displayName },
      );
    });

    const actor: SessionActor = {
      userId,
      username: admin.username,
      displayName: admin.displayName,
      role: 'admin',
    };
    this.session.start(actor);
    return actor;
  }

  async login(usernameInput: string, passwordInput: string): Promise<SessionActor> {
    const parsed = loginSchema.safeParse({ username: usernameInput, password: passwordInput });
    if (!parsed.success) {
      // Do not reveal whether the username or the password was malformed.
      await verifyPassword(String(passwordInput ?? ''), await getDummyHash());
      throw new AuthError();
    }
    const { username, password } = parsed.data;
    const row = await this.driver.get<UserRow>('SELECT * FROM users WHERE username = ?', [username]);

    if (!row) {
      await verifyPassword(password, await getDummyHash());
      await this.driver.transaction((tx) =>
        this.audit(tx, 'auth.login_failed', 'user', null, { username, reason: 'unknown_user' }, {
          actorId: null,
          actorName: username,
        }),
      );
      throw new AuthError();
    }

    if (row.locked_until && row.locked_until > this.nowIso()) {
      throw new LockedError(row.locked_until);
    }

    const ok = await verifyPassword(password, row.password_hash);
    if (!ok) {
      const attempts = row.failed_attempts + 1;
      const lock = attempts >= MAX_FAILED_ATTEMPTS;
      const lockedUntil = lock
        ? new Date(this.now().getTime() + LOCK_MINUTES * 60_000).toISOString()
        : null;
      await this.driver.transaction(async (tx) => {
        await tx.run('UPDATE users SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?', [
          lock ? 0 : attempts,
          lockedUntil,
          this.nowIso(),
          row.id,
        ]);
        await this.audit(
          tx,
          lock ? 'auth.locked' : 'auth.login_failed',
          'user',
          row.id,
          { username: row.username, attempts, reason: 'bad_password' },
          { actorId: null, actorName: row.username },
        );
      });
      if (lock) throw new LockedError(lockedUntil as string);
      throw new AuthError();
    }

    if (row.active !== 1) {
      await this.driver.transaction((tx) =>
        this.audit(tx, 'auth.login_blocked', 'user', row.id, { reason: 'inactive' }, {
          actorId: null,
          actorName: row.username,
        }),
      );
      throw new AuthError('Este usuario está desactivado.');
    }

    const now = this.nowIso();
    await this.driver.transaction(async (tx) => {
      await tx.run(
        'UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = ?, updated_at = ? WHERE id = ?',
        [now, now, row.id],
      );
      await this.audit(tx, 'auth.login', 'user', row.id, { username: row.username });
    });

    const actor = toActor(row);
    this.session.start(actor);
    return actor;
  }

  logout(): void {
    const actor = this.session.peek();
    if (actor) {
      // Audit the logout without keeping the session alive for it.
      void this.driver
        .transaction((tx) => this.audit(tx, 'auth.logout', 'user', actor.userId, null))
        .catch(() => {});
    }
    this.session.clear();
  }

  currentActor(): SessionActor | null {
    return this.session.peek();
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    const actor = this.actor();
    const row = await this.driver.get<UserRow>('SELECT * FROM users WHERE id = ?', [actor.userId]);
    if (!row) throw new NotFoundError('El usuario');
    if (!(await verifyPassword(currentPassword, row.password_hash))) {
      await this.driver.transaction((tx) =>
        this.audit(tx, 'auth.password_change_failed', 'user', row.id, { reason: 'bad_current_password' }),
      );
      throw new AuthError('La contraseña actual es incorrecta.');
    }
    const strength = checkPasswordStrength(newPassword, row.username);
    if (!strength.ok) throw new ValidationError(strength.issues);
    if (newPassword === currentPassword) {
      throw new ValidationError('La nueva contraseña debe ser diferente a la actual.');
    }
    const passwordHash = await hashPassword(newPassword);
    await this.driver.transaction(async (tx) => {
      await tx.run(
        'UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?',
        [passwordHash, this.nowIso(), row.id],
      );
      await this.audit(tx, 'auth.password_changed', 'user', row.id, null);
    });
  }

  /**
   * Re-authentication for sensitive actions (voids, large adjustments).
   * Rate limited through the same failed-attempt counter as login.
   */
  async confirmPassword(password: string): Promise<void> {
    const actor = this.actor();
    const row = await this.driver.get<UserRow>('SELECT * FROM users WHERE id = ?', [actor.userId]);
    if (!row) throw new NotFoundError('El usuario');
    if (row.locked_until && row.locked_until > this.nowIso()) throw new LockedError(row.locked_until);
    if (!(await verifyPassword(password, row.password_hash))) {
      const attempts = row.failed_attempts + 1;
      const lock = attempts >= MAX_FAILED_ATTEMPTS;
      await this.driver.transaction(async (tx) => {
        await tx.run('UPDATE users SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?', [
          lock ? 0 : attempts,
          lock ? new Date(this.now().getTime() + LOCK_MINUTES * 60_000).toISOString() : null,
          this.nowIso(),
          row.id,
        ]);
        await this.audit(tx, 'auth.reauth_failed', 'user', row.id, { attempts });
      });
      throw new AuthError('Contraseña incorrecta.');
    }
    this.session.touch();
  }

  // ---------------------------------------------------------------- users ---

  async listUsers(): Promise<UserSummary[]> {
    this.actor('users.view');
    const rows = await this.driver.all<UserRow>('SELECT * FROM users ORDER BY created_at ASC');
    return rows.map(toSummary);
  }

  async createUser(input: UserCreateInput): Promise<UserSummary> {
    const actor = this.actor('users.manage');
    const data = validateOrThrow(userCreateSchema, input, 'Usuario');
    const existing = await this.driver.get<{ id: string }>('SELECT id FROM users WHERE username = ?', [data.username]);
    if (existing) throw new ConflictError('Ya existe un usuario con ese nombre.');
    const id = newId('usr');
    const now = this.nowIso();
    const passwordHash = await hashPassword(data.password);
    await this.driver.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO users (id, username, display_name, role, password_hash, must_change_password, active, failed_attempts, created_at, updated_at, created_by)
         VALUES (?,?,?,?,?,?,1,0,?,?,?)`,
        [id, data.username, data.displayName, data.role, passwordHash, data.mustChangePassword ? 1 : 0, now, now, actor.userId],
      );
      await this.audit(tx, 'user.create', 'user', id, { username: data.username, role: data.role });
    });
    const row = await this.driver.get<UserRow>('SELECT * FROM users WHERE id = ?', [id]);
    return toSummary(row as UserRow);
  }

  async updateUser(userId: string, input: UserUpdateInput): Promise<UserSummary> {
    const actor = this.actor('users.manage');
    const data = validateOrThrow(userUpdateSchema, input, 'Usuario');
    const row = await this.driver.get<UserRow>('SELECT * FROM users WHERE id = ?', [userId]);
    if (!row) throw new NotFoundError('El usuario');
    if (row.id === actor.userId && (!data.active || data.role !== 'admin')) {
      throw new ValidationError('No puede desactivar ni cambiar el rol de su propio usuario.');
    }
    if (row.role === 'admin' && (data.role !== 'admin' || !data.active)) {
      const admins = await this.driver.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id <> ?",
        [userId],
      );
      if ((admins?.n ?? 0) === 0) throw new ValidationError('Debe existir al menos un administrador activo.');
    }
    await this.driver.transaction(async (tx) => {
      await tx.run(
        'UPDATE users SET display_name = ?, role = ?, active = ?, updated_at = ? WHERE id = ?',
        [data.displayName, data.role, data.active ? 1 : 0, this.nowIso(), userId],
      );
      await this.audit(tx, 'user.update', 'user', userId, {
        role: data.role,
        active: data.active,
        previousRole: row.role,
      });
    });
    const updated = await this.driver.get<UserRow>('SELECT * FROM users WHERE id = ?', [userId]);
    return toSummary(updated as UserRow);
  }

  async resetPassword(userId: string, newPassword: string): Promise<void> {
    const actor = this.actor('users.manage');
    const row = await this.driver.get<UserRow>('SELECT * FROM users WHERE id = ?', [userId]);
    if (!row) throw new NotFoundError('El usuario');
    const strength = checkPasswordStrength(newPassword, row.username);
    if (!strength.ok) throw new ValidationError(strength.issues);
    const passwordHash = await hashPassword(newPassword);
    await this.driver.transaction(async (tx) => {
      await tx.run(
        'UPDATE users SET password_hash = ?, must_change_password = 1, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?',
        [passwordHash, this.nowIso(), userId],
      );
      await this.audit(tx, 'user.password_reset', 'user', userId, { by: actor.userId });
    });
  }

  async unlockUser(userId: string): Promise<void> {
    this.actor('users.manage');
    const row = await this.driver.get<UserRow>('SELECT * FROM users WHERE id = ?', [userId]);
    if (!row) throw new NotFoundError('El usuario');
    await this.driver.transaction(async (tx) => {
      await tx.run('UPDATE users SET failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?', [
        this.nowIso(),
        userId,
      ]);
      await this.audit(tx, 'user.unlock', 'user', userId, null);
    });
  }

  /** Validates a username without throwing, for inline UI feedback. */
  static normalizeUsername(value: string): string | null {
    const result = usernameSchema.safeParse(value);
    return result.success ? result.data : null;
  }
}
