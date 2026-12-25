export const MODULES = [
  'dashboard',
  'project',
  'teamSchedule',
  'finance',
  'boq',
  'purchasing',
  'subcontracts',
  'equipment',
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
  finance: 'Project finance',
  boq: 'BOQ & client billing',
  purchasing: 'Purchase orders',
  subcontracts: 'Subcontracts',
  equipment: 'Equipment',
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
      project: ['view', 'create', 'edit', 'approve'],
      teamSchedule: ['view', 'create', 'edit'],
      finance: ['view', 'create'],
      boq: ['view', 'create', 'edit', 'approve'],
      purchasing: ['view', 'create', 'edit'],
      subcontracts: ['view', 'create', 'edit'],
      equipment: ['view', 'create', 'edit'],
      reports: ['view'],
    },
  },
  {
    key: 'site_engineer',
    name: 'Supervisor',
    permissions: {
      project: ['view', 'edit'],
      teamSchedule: ['view', 'create'],
      finance: ['create'],
      purchasing: ['view'],
      subcontracts: ['view'],
      equipment: ['view', 'edit'],
    },
  },
  {
    key: 'accountant',
    name: 'Accountant',
    permissions: {
      project: ['view'],
      finance: ['view', 'create', 'edit', 'approve'],
      boq: ['view'],
      purchasing: ['view', 'create', 'edit'],
      subcontracts: ['view', 'create', 'edit'],
      equipment: ['view'],
      payroll: ['view', 'create', 'edit'],
      reports: ['view'],
    },
  },
  {
    key: 'hr',
    name: 'HR',
    permissions: {
      teamSchedule: ['view', 'create', 'edit', 'delete', 'approve'],
      payroll: ['view', 'create', 'edit'],
      reports: ['view'],
    },
  },
];

export function can(matrix: PermissionMatrix | null | undefined, module: ModuleKey, action: ActionKey): boolean {
  return !!matrix?.[module]?.includes(action);
}
