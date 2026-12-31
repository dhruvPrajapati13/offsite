import type { PermissionMatrix, ProjectSections } from './permissions.js';
import type { ProjectStatus } from './schemas.js';

export interface MeCompany {
  id: string;
  name: string;
  logoUrl: string | null;
  memberId: string;
  projectSections: ProjectSections;
  role: { id: string; key: string | null; name: string; isAdmin: boolean; permissions: PermissionMatrix };
  allProjects: boolean;
}

export interface MeResponse {
  user: { id: string; name: string; email: string };
  companies: MeCompany[];
}

export interface AuthResponse extends MeResponse {
  accessToken: string;
}

/** Sign-up's answer when a code was mailed: nothing exists until it is entered. */
export interface SignupPending {
  verification: { id: string; email: string };
}

/** What the person opening an invitation link sees. */
export interface InvitationView {
  companyName: string;
  roleName: string;
  invitedBy: string;
  name: string;
  email: string;
  /** They already use Offsite: they join with their own password, not one from the mail. */
  hasAccount: boolean;
  /** They have an account but only sign in with Google: they need to set a password first. */
  needsPassword: boolean;
}

/** What the sign-in pages can offer. */
export interface AuthOptions {
  email: boolean;
  google: boolean;
}

/** Someone Google has just identified who isn't signed in yet. */
export interface GooglePending {
  name: string;
  email: string;
  /** company: new here, so they name their company · password: connects the account with this email. */
  step: 'company' | 'password';
  /** Companies that have invited this address. */
  invitedTo: string[];
}

/** Someone invited who hasn't joined yet. */
export interface PendingInvitation {
  id: string;
  name: string;
  email: string;
  role: { id: string; name: string; isAdmin: boolean };
  allProjects: boolean;
  projectIds: string[];
  invitedBy: string;
  expiresAt: string;
  expired: boolean;
}

export interface ProjectListItem {
  id: string;
  name: string;
  code: string | null;
  city: string | null;
  address: string | null;
  status: ProjectStatus;
  stage: string;
  category: string;
  progress: number;
  /** null when the member can't view finance. */
  moneyIn: number | null;
  moneyOut: number | null;
  pinned: boolean;
  color: string;
  startDate: string | null;
  endDate: string | null;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
