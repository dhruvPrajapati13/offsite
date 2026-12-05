import type { PermissionMatrix } from './permissions.js';
import type { ProjectStatus } from './schemas.js';

export interface MeCompany {
  id: string;
  name: string;
  logoUrl: string | null;
  memberId: string;
  role: { id: string; name: string; isAdmin: boolean; permissions: PermissionMatrix };
  allProjects: boolean;
}

export interface MeResponse {
  user: { id: string; name: string; email: string };
  companies: MeCompany[];
}

export interface AuthResponse extends MeResponse {
  accessToken: string;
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
  openTodos: number;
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
