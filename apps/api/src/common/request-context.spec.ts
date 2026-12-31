import { can, SYSTEM_ROLES } from '@offsite/shared';
import { projectAccessWhere, type MemberContext } from './request-context.js';

const member = (over: Partial<MemberContext> = {}): MemberContext => ({
  id: 'm1',
  companyId: 'c1',
  userId: 'u1',
  roleId: 'r1',
  isAdmin: false,
  siteStaff: false,
  allProjects: false,
  permissions: {},
  ...over,
});

describe('permissions', () => {
  it('grants only listed actions', () => {
    const se = SYSTEM_ROLES.find((r) => r.key === 'site_engineer')!.permissions;
    expect(can(se, 'project', 'view')).toBe(true);
    expect(can(se, 'project', 'delete')).toBe(false);
    expect(can(se, 'settings', 'view')).toBe(false);
    expect(can(undefined, 'project', 'view')).toBe(false);
  });

  it('gives the Admin role every action on every module', () => {
    const admin = SYSTEM_ROLES.find((r) => r.isAdmin)!.permissions;
    expect(Object.values(admin).every((a) => a?.length === 5)).toBe(true);
  });
});

describe('projectAccessWhere', () => {
  it('does not restrict admins or all-project members', () => {
    expect(projectAccessWhere(member({ isAdmin: true }))).toEqual({});
    expect(projectAccessWhere(member({ allProjects: true }))).toEqual({});
  });

  it('limits other members to projects they belong to', () => {
    expect(projectAccessWhere(member())).toEqual({ members: { some: { memberId: 'm1' } } });
  });
});
