import { z } from 'zod';
import { ACTIONS, MODULES, normalisePermissions } from './permissions.js';

export const trimmed = (max = 200) => z.string().trim().max(max);
export const optionalText = (max = 500) =>
  z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));
export const optionalDate = z
  .union([z.iso.date(), z.iso.datetime(), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v ? new Date(v) : null));

// ---------- Auth ----------
export const newPasswordSchema = z.string().min(8, 'Use at least 8 characters').max(128);

export const registerSchema = z.object({
  name: trimmed(100).min(2, 'Enter your name'),
  email: z.email('Enter a valid email').trim().toLowerCase(),
  password: newPasswordSchema,
  companyName: trimmed(150).min(2, 'Enter your company name'),
});
export type RegisterInput = z.input<typeof registerSchema>;

/** `id` is the sign-up's, from the answer to the form: a code only works for the sign-up it was sent for. */
export const verifySignupSchema = z.object({ id: z.uuid(), code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6 digits from the mail') });
export const resendSignupSchema = z.object({ id: z.uuid() });

export const loginSchema = z.object({
  email: z.email('Enter a valid email').trim().toLowerCase(),
  password: z.string().min(1, 'Enter your password'),
});
export type LoginInput = z.input<typeof loginSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: newPasswordSchema,
});

export const forgotPasswordSchema = z.object({ email: z.email('Enter a valid email').trim().toLowerCase() });
/** `token` is from the link in the mail; it works once. */
export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  newPassword: newPasswordSchema,
});

/** `token` is from the link in the invitation mail. */
export const invitationSchema = z.object({ token: z.string().min(20).max(200) });
/** The password from the mail, or their own when the address has an account. */
export const acceptInvitationSchema = invitationSchema.extend({ password: z.string().min(1, 'Enter your password').max(128) });

/** The last step of signing in with Google for the first time: a company to make, or the password of the account to connect. */
export const finishGoogleSchema = z.object({
  companyName: trimmed(150).min(2, 'Enter your company name').optional(),
  password: z.string().min(1, 'Enter your password').max(128).optional(),
});

export const createCompanySchema = z.object({ name: trimmed(150).min(2) });

// ---------- Company settings ----------
export const updateCompanySchema = z.object({
  name: trimmed(150).min(2),
  phone: optionalText(30),
  email: z.union([z.email(), z.literal(''), z.null()]).optional().transform((v) => v || null),
  address: optionalText(500),
  gstin: optionalText(20),
  pan: optionalText(15),
});
export type UpdateCompanyInput = z.input<typeof updateCompanySchema>;

export const branchSchema = z.object({
  name: trimmed(100).min(1, 'Enter a name'),
  address: optionalText(500),
});
export const departmentSchema = z.object({ name: trimmed(100).min(1, 'Enter a name') });

// ---------- Roles & members ----------
export const permissionMatrixSchema = z.partialRecord(z.enum(MODULES), z.array(z.enum(ACTIONS)));

export const roleSchema = z.object({
  name: trimmed(60).min(2, 'Enter a role name'),
  permissions: permissionMatrixSchema.transform(normalisePermissions),
});

export const inviteMemberSchema = z.object({
  name: trimmed(100).min(2, 'Enter a name'),
  email: z.email('Enter a valid email').trim().toLowerCase(),
  phone: optionalText(30),
  roleId: z.uuid('Pick a role'),
  allProjects: z.boolean().default(false),
  projectIds: z.array(z.uuid()).default([]),
});

export const updateMemberSchema = z.object({
  /** Name and sign-in email: changed only for someone whose login belongs to this company alone. */
  name: trimmed(100).min(2, 'Enter a name').optional(),
  email: z.email('Enter a valid email').trim().toLowerCase().optional(),
  /** Mobile number: links staff and worker parties with the same number to this login (their petty cash). Empty clears it. */
  phone: z.union([z.string().trim().max(30, 'Up to 30 characters'), z.null()]).optional(),
  roleId: z.uuid().optional(),
  allProjects: z.boolean().optional(),
  projectIds: z.array(z.uuid()).optional(),
});

// ---------- Masters ----------
export const costCodeSchema = z.object({
  code: trimmed(20).min(1, 'Enter a code'),
  name: trimmed(100).min(1, 'Enter a name'),
  /** The cost code it sits under (one level). */
  groupId: z
    .union([z.uuid(), z.literal(''), z.null()])
    .optional()
    .transform((v) => v || null),
});
export const unitSchema = z.object({
  name: trimmed(40).min(1, 'Enter a unit name'),
  symbol: trimmed(15).min(1, 'Enter a symbol'),
});

// ---------- Projects ----------
export const PROJECT_STATUSES = ['ongoing', 'on_hold', 'completed', 'archived'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  ongoing: 'Ongoing',
  on_hold: 'On hold',
  completed: 'Completed',
  archived: 'Archived',
};
export const PROJECT_STAGES = ['planning', 'design', 'construction', 'finishing', 'handover'] as const;
export const PROJECT_STAGE_LABELS: Record<(typeof PROJECT_STAGES)[number], string> = {
  planning: 'Planning',
  design: 'Design',
  construction: 'Construction',
  finishing: 'Finishing',
  handover: 'Handover',
};
export const PROJECT_CATEGORIES = ['residential', 'commercial', 'industrial', 'infrastructure', 'interior', 'other'] as const;
export const PROJECT_CATEGORY_LABELS: Record<(typeof PROJECT_CATEGORIES)[number], string> = {
  residential: 'Residential',
  commercial: 'Commercial',
  industrial: 'Industrial',
  infrastructure: 'Infrastructure',
  interior: 'Interior',
  other: 'Other',
};

export const optionalNumber = (min: number, max: number) =>
  z
    .union([z.number(), z.string()])
    .optional()
    .nullable()
    .transform((v, ctx) => {
      if (v === undefined || v === null || v === '') return null;
      const n = Number(v);
      if (Number.isNaN(n) || n < min || n > max) {
        ctx.addIssue({ code: 'custom', message: `Enter a number between ${min} and ${max}` });
        return z.NEVER;
      }
      return n;
    });

export const projectSchema = z.object({
  name: trimmed(150).min(2, 'Enter a project name'),
  code: optionalText(30),
  clientName: optionalText(150),
  address: optionalText(500),
  city: optionalText(80),
  latitude: optionalNumber(-90, 90),
  longitude: optionalNumber(-180, 180),
  siteRadiusM: optionalNumber(10, 10000),
  startDate: optionalDate,
  endDate: optionalDate,
  stage: z.enum(PROJECT_STAGES).default('planning'),
  category: z.enum(PROJECT_CATEGORIES).default('residential'),
  status: z.enum(PROJECT_STATUSES).default('ongoing'),
  estimatedBudget: optionalNumber(0, 1e13),
  branchId: z.union([z.uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
}).refine((p) => !p.startDate || !p.endDate || p.endDate >= p.startDate, {
  message: 'End date must be on or after the start date',
  path: ['endDate'],
});
export type ProjectInput = z.input<typeof projectSchema>;

export const projectStatusSchema = z.object({ status: z.enum(PROJECT_STATUSES) });

export const projectListQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(PROJECT_STATUSES).optional(),
  stage: z.enum(PROJECT_STAGES).optional(),
  category: z.enum(PROJECT_CATEGORIES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export const projectMembersSchema = z.object({ memberIds: z.array(z.uuid()) });

// ---------- Files ----------
export const folderSchema = z.object({
  name: trimmed(100).min(1, 'Enter a folder name'),
  parentId: z.union([z.uuid(), z.null()]).optional().transform((v) => v ?? null),
});
