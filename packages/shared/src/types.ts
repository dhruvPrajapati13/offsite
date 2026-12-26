import type { PermissionMatrix } from './permissions.js';
import type { ProjectStatus } from './schemas.js';

export interface MeCompany {
  id: string;
  name: string;
  logoUrl: string | null;
  memberId: string;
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
  /** They already use Offsite: they join with the password they have. */
  hasAccount: boolean;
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
