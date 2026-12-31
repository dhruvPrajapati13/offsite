export const MODULES = [
  'dashboard',
  'approvalInbox',
  'companyFinance',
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
  approvalInbox: 'Approvals',
  companyFinance: 'Finance (whole company)',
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

/** What a tick opens, where the name alone could be misread. */
export const MODULE_HINTS: Partial<Record<ModuleKey, string>> = {
  dashboard: 'Company figures for the projects they can open',
  approvalInbox: 'The list of requests waiting for them',
  companyFinance: 'The Finance section: accounts, party balances, payment requests and office entries',
  finance: 'Money entries inside each project only',
};

/** Actions a section offers. Dashboard and Approvals can only be opened. */
export const moduleActions = (module: ModuleKey): readonly ActionKey[] =>
  module === 'dashboard' || module === 'approvalInbox' ? ['view'] : ACTIONS;

/**
 * A role's permissions as they are saved: known actions in a fixed order. Any company finance action includes opening
 * the section, and the same action on project money, because company Finance lists those entries too.
 */
export function normalisePermissions(matrix: PermissionMatrix): PermissionMatrix {
  const company = new Set(matrix.companyFinance);
  if (company.size) company.add('view');
  const wanted: PermissionMatrix = { ...matrix, companyFinance: [...company], finance: [...(matrix.finance ?? []), ...company] };
  const out: PermissionMatrix = {};
  for (const module of MODULES) {
    const actions = moduleActions(module).filter((a) => wanted[module]?.includes(a));
    if (actions.length) out[module] = actions;
  }
  return out;
}

/**
 * The Supervisor role. People in it enter only site expenses and the money they paid or received themselves; the
 * company's own payments, sales and notes are for the office, whatever finance rights an Admin ticks for the role.
 */
export const isSiteStaff = (role: { key: string | null; isAdmin: boolean }) => !role.isAdmin && role.key === 'site_engineer';

export function can(matrix: PermissionMatrix | null | undefined, module: ModuleKey, action: ActionKey): boolean {
  return !!matrix?.[module]?.includes(action);
}

/** A missing project inherits the role. Each override lists exactly the tabs the person may open. */
export const PROJECT_SECTIONS = {
  dashboard: 'Overview', design: 'Design', boq: 'BOQ', party: 'Party', transaction: 'Transactions',
  task: 'Tasks', todo: 'To do', attendance: 'Attendance', material: 'Material',
  'purchase-orders': 'Purchase orders', subcontracts: 'Subcontracts', equipment: 'Equipment',
  files: 'Files', settings: 'Settings',
} as const;
export type ProjectSection = keyof typeof PROJECT_SECTIONS;
export type ProjectSections = Record<string, ProjectSection[]>;
export const SECTION_KEYS = Object.keys(PROJECT_SECTIONS) as ProjectSection[];
const sectionModules: Partial<Record<ProjectSection, ModuleKey>> = {
  boq: 'boq', transaction: 'finance', attendance: 'teamSchedule', 'purchase-orders': 'purchasing',
  subcontracts: 'subcontracts', equipment: 'equipment',
};

export function roleSections(matrix: PermissionMatrix) {
  if (!can(matrix, 'project', 'view')) return [];
  return SECTION_KEYS.filter((key) => {
    const module = sectionModules[key];
    return !module || can(matrix, module, 'view') || (module === 'finance' && can(matrix, module, 'create'));
  });
}

/** Apply view grants within this project only. Never promote a create-only supervisor to seeing other people's money implicitly. */
export function projectPermissions(matrix: PermissionMatrix, sections?: ProjectSection[]): PermissionMatrix {
  if (!sections) return matrix;
  const out = { ...matrix, project: [...new Set<ActionKey>([...(matrix.project ?? []), 'view'])] };
  for (const [key, module] of Object.entries(sectionModules) as [ProjectSection, ModuleKey][]) {
    if (!sections.includes(key)) out[module] = [];
    else if (module !== 'finance' || !can(matrix, 'finance', 'create')) {
      out[module] = [...new Set<ActionKey>([...(matrix[module] ?? []), 'view'])];
    }
  }
  return out;
}
