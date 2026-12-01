/**
 * Role based access control.
 *
 * Permissions are checked in the service layer (never only in the UI), so a
 * compromised or buggy screen cannot bypass them. The matrix below is the
 * single source of truth and is covered by tests.
 */

export const PERMISSIONS = [
  'dashboard.view',
  'clients.view',
  'clients.create',
  'clients.edit',
  'clients.delete',
  'clients.verify',
  'clients.documents',
  'loans.view',
  'loans.create',
  'loans.approve',
  'loans.cancel',
  'payments.view',
  'payments.create',
  'payments.void',
  'routes.view',
  'routes.manage',
  'treasury.view',
  'treasury.adjust',
  'expenses.view',
  'expenses.create',
  'expenses.void',
  'reports.view',
  'reports.export',
  'users.view',
  'users.manage',
  'audit.view',
  'settings.view',
  'settings.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLES = ['admin', 'supervisor', 'collector', 'cashier', 'auditor'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Administrador',
  supervisor: 'Supervisor',
  collector: 'Cobrador',
  cashier: 'Cajero',
  auditor: 'Auditor',
};

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  admin: 'Control total, usuarios, ajustes de capital y auditoría.',
  supervisor: 'Aprueba préstamos, verifica identidad y supervisa cobros.',
  collector: 'Ve solo sus clientes y rutas; registra cobros.',
  cashier: 'Cobra, registra gastos y consulta la cartera.',
  auditor: 'Acceso de solo lectura a todo, incluida la auditoría.',
};

const ADMIN_PERMISSIONS = PERMISSIONS;

const SUPERVISOR_PERMISSIONS: readonly Permission[] = [
  'dashboard.view',
  'clients.view',
  'clients.create',
  'clients.edit',
  'clients.verify',
  'clients.documents',
  'loans.view',
  'loans.create',
  'loans.approve',
  'loans.cancel',
  'payments.view',
  'payments.create',
  'payments.void',
  'routes.view',
  'routes.manage',
  'treasury.view',
  'expenses.view',
  'expenses.create',
  'expenses.void',
  'reports.view',
  'reports.export',
  'users.view',
  'audit.view',
  'settings.view',
];

const COLLECTOR_PERMISSIONS: readonly Permission[] = [
  'dashboard.view',
  'clients.view',
  'clients.create',
  'clients.edit',
  'clients.documents',
  'loans.view',
  'payments.view',
  'payments.create',
  'routes.view',
];

const CASHIER_PERMISSIONS: readonly Permission[] = [
  'dashboard.view',
  'clients.view',
  'loans.view',
  'payments.view',
  'payments.create',
  'payments.void',
  'treasury.view',
  'expenses.view',
  'expenses.create',
  'reports.view',
  'reports.export',
  'settings.view',
];

const AUDITOR_PERMISSIONS: readonly Permission[] = [
  'dashboard.view',
  'clients.view',
  'loans.view',
  'payments.view',
  'routes.view',
  'treasury.view',
  'expenses.view',
  'reports.view',
  'reports.export',
  'users.view',
  'audit.view',
  'settings.view',
];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  admin: ADMIN_PERMISSIONS,
  supervisor: SUPERVISOR_PERMISSIONS,
  collector: COLLECTOR_PERMISSIONS,
  cashier: CASHIER_PERMISSIONS,
  auditor: AUDITOR_PERMISSIONS,
};

/** Roles that can see every client/loan, not only their own portfolio. */
const GLOBAL_SCOPE_ROLES: readonly Role[] = ['admin', 'supervisor', 'cashier', 'auditor'];

export class ForbiddenError extends Error {
  readonly code = 'FORBIDDEN';
  constructor(message = 'No tiene permiso para realizar esta acción.') {
    super(message);
    this.name = 'ForbiddenError';
  }
}

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

export function permissionsFor(role: Role): ReadonlySet<Permission> {
  if (!isRole(role)) throw new Error('rol inválido');
  return new Set(ROLE_PERMISSIONS[role]);
}

export function hasPermission(role: Role, permission: Permission): boolean {
  if (!isRole(role)) return false;
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function hasAnyPermission(role: Role, permissions: readonly Permission[]): boolean {
  return permissions.some((permission) => hasPermission(role, permission));
}

export function assertPermission(role: Role, permission: Permission): void {
  if (!hasPermission(role, permission)) throw new ForbiddenError();
}

export function hasGlobalScope(role: Role): boolean {
  return GLOBAL_SCOPE_ROLES.includes(role);
}

/** Collectors only see data assigned to them; everyone else sees everything. */
export function canAccessOwnedResource(role: Role, userId: string, ownerId: string | null | undefined): boolean {
  if (hasGlobalScope(role)) return true;
  return !!ownerId && ownerId === userId;
}
