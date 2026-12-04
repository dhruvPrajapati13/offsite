export const MODULES = [
  'dashboard',
  'project',
  'teamSchedule',
  'finance',
  'payroll',
  'reports',
  'settings',
] as const;
export type ModuleKey = (typeof MODULES)[number];

export const ACTIONS = ['view', 'create', 'edit', 'delete', 'approve'] as const;
export type ActionKey = (typeof ACTIONS)[number];

/** Permission matrix stored on a Role: module -> list of allowed actions. */
export type PermissionMatrix = Partial<Record<ModuleKey, ActionKey[]>>;

export const MODULE_LABELS: Record<ModuleKey, string> = {
  dashboard: 'Dashboard',
  project: 'Project',
  teamSchedule: 'Team Schedule',
  finance: 'Finance',
  payroll: 'Payroll',
  reports: 'Reports',
  settings: 'Settings',
};

const all = (): ActionKey[] => [...ACTIONS];

export const SYSTEM_ROLES: { key: string; name: string; permissions: PermissionMatrix; isAdmin?: boolean }[] = [
  {
    key: 'admin',
    name: 'Admin',
    isAdmin: true,
    permissions: Object.fromEntries(MODULES.map((m) => [m, all()])) as PermissionMatrix,
  },
  {
    key: 'project_manager',
    name: 'Project Manager',
    permissions: {
      dashboard: ['view'],
      project: ['view', 'create', 'edit', 'approve'],
      teamSchedule: ['view', 'create', 'edit'],
      finance: ['view', 'create'],
      reports: ['view'],
    },
  },
  {
    key: 'site_engineer',
    name: 'Site Engineer',
    permissions: {
      dashboard: ['view'],
      project: ['view', 'edit'],
      teamSchedule: ['view', 'create'],
      finance: ['create'],
    },
  },
  {
    key: 'accountant',
    name: 'Accountant',
    permissions: {
      dashboard: ['view'],
      project: ['view'],
      finance: ['view', 'create', 'edit', 'approve'],
      payroll: ['view', 'create', 'edit'],
      reports: ['view'],
    },
  },
  {
    key: 'hr',
    name: 'HR',
    permissions: {
      dashboard: ['view'],
      teamSchedule: ['view', 'create', 'edit', 'delete', 'approve'],
      payroll: ['view', 'create', 'edit'],
      reports: ['view'],
    },
  },
];

export function can(matrix: PermissionMatrix | null | undefined, module: ModuleKey, action: ActionKey): boolean {
  return !!matrix?.[module]?.includes(action);
}
