/** Roles and the permission matrix from docs/technical-spec.md §2. */
export const USER_ROLES = ['owner', 'manager', 'reception', 'waiter', 'kitchen', 'inventory'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const PERMISSION_AREAS = [
  'reservations',
  'housekeeping',
  'folios',
  'orders',
  'kots',
  'menu',
  'inventory',
  'staff',
  'reports',
  'admin', // users, devices, settings, audit log
  'approvals', // approve voids / discounts above limit
] as const;
export type PermissionArea = (typeof PERMISSION_AREAS)[number];

export type PermissionAction = 'read' | 'write';

type Grant = '' | 'R' | 'RW';

// Rows: area. Columns: owner, manager, reception, waiter, kitchen, inventory.
// "own"-scoped and "daily"/"stock"-scoped report access from the spec are
// represented as 'R' here and narrowed inside the relevant endpoints.
const MATRIX: Record<PermissionArea, [Grant, Grant, Grant, Grant, Grant, Grant]> = {
  reservations: ['RW', 'RW', 'RW', '', '', ''],
  housekeeping: ['RW', 'RW', 'RW', '', '', ''],
  folios: ['RW', 'RW', 'RW', 'R', '', ''],
  orders: ['RW', 'RW', 'RW', 'RW', 'R', ''],
  kots: ['RW', 'RW', 'R', 'R', 'RW', ''],
  menu: ['RW', 'RW', 'R', 'R', 'R', ''],
  inventory: ['RW', 'RW', '', '', 'R', 'RW'],
  staff: ['RW', 'RW', 'R', 'R', 'R', 'R'],
  reports: ['R', 'R', 'R', '', '', 'R'],
  admin: ['RW', '', '', '', '', ''],
  approvals: ['RW', 'RW', '', '', '', ''],
};

export function can(role: UserRole, area: PermissionArea, action: PermissionAction): boolean {
  const grant = MATRIX[area][USER_ROLES.indexOf(role)];
  if (!grant) return false;
  return action === 'read' ? true : grant === 'RW';
}

export const ROLE_LABELS: Record<UserRole, string> = {
  owner: 'Owner',
  manager: 'Manager',
  reception: 'Reception',
  waiter: 'Waiter',
  kitchen: 'Kitchen',
  inventory: 'Inventory manager',
};
