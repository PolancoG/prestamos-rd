import { describe, expect, it } from 'vitest';
import {
  assertPermission,
  canAccessOwnedResource,
  ForbiddenError,
  hasGlobalScope,
  hasPermission,
  PERMISSIONS,
  permissionsFor,
  ROLE_PERMISSIONS,
  ROLES,
  type Permission,
  type Role,
} from '../src/core/rbac';

const WRITE_PERMISSIONS: Permission[] = [
  'clients.create',
  'clients.edit',
  'clients.delete',
  'clients.verify',
  'clients.documents',
  'loans.create',
  'loans.approve',
  'loans.cancel',
  'payments.create',
  'payments.void',
  'routes.manage',
  'treasury.adjust',
  'expenses.create',
  'expenses.void',
  'users.manage',
  'settings.manage',
];

describe('role matrix', () => {
  it('gives the administrator every permission', () => {
    for (const permission of PERMISSIONS) {
      expect(hasPermission('admin', permission), permission).toBe(true);
    }
  });

  it('limits the collector to their own operational work', () => {
    expect(hasPermission('collector', 'payments.create')).toBe(true);
    expect(hasPermission('collector', 'clients.create')).toBe(true);
    expect(hasPermission('collector', 'loans.create')).toBe(false);
    expect(hasPermission('collector', 'payments.void')).toBe(false);
    expect(hasPermission('collector', 'treasury.view')).toBe(false);
    expect(hasPermission('collector', 'reports.view')).toBe(false);
    expect(hasPermission('collector', 'audit.view')).toBe(false);
    expect(hasPermission('collector', 'clients.verify')).toBe(false);
  });

  it('lets the supervisor approve loans but not manage users or capital', () => {
    expect(hasPermission('supervisor', 'loans.approve')).toBe(true);
    expect(hasPermission('supervisor', 'clients.verify')).toBe(true);
    expect(hasPermission('supervisor', 'payments.void')).toBe(true);
    expect(hasPermission('supervisor', 'users.manage')).toBe(false);
    expect(hasPermission('supervisor', 'treasury.adjust')).toBe(false);
    expect(hasPermission('supervisor', 'settings.manage')).toBe(false);
  });

  it('gives the cashier collections and expenses without credit approval', () => {
    expect(hasPermission('cashier', 'payments.void')).toBe(true);
    expect(hasPermission('cashier', 'expenses.create')).toBe(true);
    expect(hasPermission('cashier', 'clients.edit')).toBe(false);
    expect(hasPermission('cashier', 'loans.create')).toBe(false);
    expect(hasPermission('cashier', 'treasury.adjust')).toBe(false);
  });

  it('makes the auditor strictly read only', () => {
    for (const permission of WRITE_PERMISSIONS) {
      expect(hasPermission('auditor', permission), permission).toBe(false);
    }
    expect(hasPermission('auditor', 'audit.view')).toBe(true);
    expect(hasPermission('auditor', 'reports.export')).toBe(true);
  });

  it('never grants an unknown role permissions', () => {
    expect(() => permissionsFor('hacker' as Role)).toThrow();
    expect(ROLE_PERMISSIONS.admin.length).toBe(PERMISSIONS.length);
    expect(ROLES).toHaveLength(5);
  });
});

describe('authorization enforcement', () => {
  it('throws ForbiddenError instead of silently ignoring', () => {
    expect(() => assertPermission('collector', 'payments.void')).toThrow(ForbiddenError);
    expect(() => assertPermission('admin', 'payments.void')).not.toThrow();
  });

  it('scopes collectors to their own records', () => {
    expect(hasGlobalScope('admin')).toBe(true);
    expect(hasGlobalScope('collector')).toBe(false);
    expect(canAccessOwnedResource('collector', 'u1', 'u1')).toBe(true);
    expect(canAccessOwnedResource('collector', 'u1', 'u2')).toBe(false);
    expect(canAccessOwnedResource('collector', 'u1', null)).toBe(false);
    expect(canAccessOwnedResource('cashier', 'u1', 'u2')).toBe(true);
  });
});
