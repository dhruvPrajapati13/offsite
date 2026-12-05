/**
 * Milestone 3 demo data for Team Schedule: staff profiles, shifts, leave types, public holidays, the leave
 * approval rule, this week's roster, staff attendance for last month and this month so far, and two leave
 * requests (one approved, one waiting for HR). Runs once per company (skipped if it already has shifts).
 */
import { addDaysIso, dayDate, daysInRange, dayStatus, monthRange, workingDays } from '@offsite/shared';
import type { PrismaClient } from '../src/generated/prisma/client.js';

const HOLIDAYS: [string, string][] = [
  ['2026-01-26', 'Republic Day'],
  ['2026-03-04', 'Holi'],
  ['2026-03-20', 'Id-ul-Fitr'],
  ['2026-04-03', 'Good Friday'],
  ['2026-08-15', 'Independence Day'],
  ['2026-08-28', 'Raksha Bandhan'],
  ['2026-10-02', 'Gandhi Jayanti'],
  ['2026-10-20', 'Dussehra'],
  ['2026-11-08', 'Diwali'],
  ['2026-11-09', 'Govardhan Puja'],
  ['2026-12-25', 'Christmas'],
  ['2027-01-26', 'Republic Day'],
  ['2027-03-10', 'Id-ul-Fitr'],
  ['2027-03-22', 'Holi'],
  ['2027-03-26', 'Good Friday'],
  ['2027-08-15', 'Independence Day'],
  ['2027-10-02', 'Gandhi Jayanti'],
  ['2027-10-09', 'Dussehra'],
  ['2027-10-29', 'Diwali'],
  ['2027-12-25', 'Christmas'],
];

function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Same instant as "HH:MM" local time on that date. */
function at(iso: string, hhmm: string) {
  const [y, m, d] = iso.split('-').map(Number);
  const [h, min] = hhmm.split(':').map(Number);
  return new Date(y, m - 1, d, h, min);
}

export async function seedTeam(prisma: PrismaClient, companyId: string) {
  if (await prisma.shift.count({ where: { companyId } })) return false;

  const byEmail = (email: string) => prisma.companyMember.findFirstOrThrow({ where: { companyId, user: { email } }, include: { user: true } });
  const [admin, pm, site, accounts, hr] = await Promise.all(
    ['admin@offsite.test', 'pm@offsite.test', 'site@offsite.test', 'accounts@offsite.test', 'hr@offsite.test'].map(byEmail),
  );
  const indore = await prisma.branch.findFirst({ where: { companyId, name: 'Indore HQ' } });
  const gvr = await prisma.project.findFirst({ where: { companyId, code: 'GVR-01' } });
  const hrRole = await prisma.role.findFirstOrThrow({ where: { companyId, key: 'hr' } });

  // ---------- Profiles ----------
  const profiles: [typeof admin, string, 'office' | 'site', string][] = [
    [admin, 'Managing Director', 'office', '2019-04-01'],
    [pm, 'Project Manager', 'site', '2021-06-14'],
    [site, 'Site Engineer', 'site', '2023-02-01'],
    [accounts, 'Accounts Executive', 'office', '2022-08-01'],
    [hr, 'HR Manager', 'office', '2022-01-10'],
  ];
  for (const [m, designation, staffType, joining] of profiles) {
    await prisma.companyMember.update({ where: { id: m.id }, data: { designation, staffType, joiningDate: dayDate(joining), branchId: indore?.id ?? null } });
  }

  // ---------- Setup ----------
  const general = await prisma.shift.create({ data: { companyId, name: 'General', startTime: '09:00', endTime: '18:00', breakMinutes: 60, graceMinutes: 10 } });
  const siteShift = await prisma.shift.create({ data: { companyId, name: 'Site', startTime: '08:00', endTime: '17:00', breakMinutes: 45, graceMinutes: 15 } });
  // New companies already get Casual, Sick and Loss of pay (company-setup.ts); add what's missing.
  const leaveTypes = [
    { name: 'Casual leave', code: 'CL', yearlyQuota: 12, paid: true, carryForward: false },
    { name: 'Sick leave', code: 'SL', yearlyQuota: 7, paid: true, carryForward: false },
    { name: 'Earned leave', code: 'EL', yearlyQuota: 15, paid: true, carryForward: true },
    { name: 'Loss of pay', code: 'LOP', yearlyQuota: 0, paid: false, carryForward: false },
  ];
  for (const t of leaveTypes) {
    if (!(await prisma.leaveType.count({ where: { companyId, code: t.code, deletedAt: null } }))) await prisma.leaveType.create({ data: { companyId, ...t } });
  }
  const casual = await prisma.leaveType.findFirstOrThrow({ where: { companyId, code: 'CL', deletedAt: null } });
  const sick = await prisma.leaveType.findFirstOrThrow({ where: { companyId, code: 'SL' } });
  await prisma.holiday.createMany({ data: HOLIDAYS.map(([date, name]) => ({ companyId, date: dayDate(date), name })), skipDuplicates: true });
  if (!(await prisma.approvalRule.count({ where: { companyId, docType: 'leave_request' } }))) {
    await prisma.approvalRule.create({
      data: { companyId, docType: 'leave_request', name: 'Leave applications', levels: { create: { level: 1, roleId: hrRole.id } } },
    });
  }

  const company = await prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { weekOffDays: true } });
  const cal = { holidays: new Set(HOLIDAYS.map(([d]) => d)), weekOffDays: company.weekOffDays };
  const today = localToday();
  const plan: Record<string, { projectId: string | null; shiftId: string }> = {
    [admin.id]: { projectId: null, shiftId: general.id },
    [pm.id]: { projectId: gvr?.id ?? null, shiftId: general.id },
    [site.id]: { projectId: gvr?.id ?? null, shiftId: siteShift.id },
    [accounts.id]: { projectId: null, shiftId: general.id },
    [hr.id]: { projectId: null, shiftId: general.id },
  };

  // ---------- Roster: this week (Monday to Sunday), working days only ----------
  let monday = today;
  while (dayDate(monday).getUTCDay() !== 1) monday = addDaysIso(monday, -1);
  for (const d of workingDays(monday, addDaysIso(monday, 6), cal)) {
    await prisma.rosterEntry.createMany({
      data: Object.entries(plan).map(([memberId, p]) => ({ companyId, memberId, date: dayDate(d), projectId: p.projectId, shiftId: p.shiftId, createdById: hr.userId })),
    });
  }

  // ---------- Leave: one approved last month (applied to attendance), one waiting for HR ----------
  const lastMonth = (() => {
    const [y, m] = today.split('-').map(Number);
    return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  })();
  const last = monthRange(lastMonth);
  const leaveDays = workingDays(addDaysIso(last.from, 9), addDaysIso(last.from, 20), cal).slice(0, 2);
  const levels = [{ level: 1, roleId: hrRole.id, memberId: null, label: 'HR' }];
  if (leaveDays.length === 2) {
    const approved = await prisma.leaveRequest.create({
      data: {
        companyId,
        memberId: site.id,
        leaveTypeId: casual.id,
        fromDate: dayDate(leaveDays[0]),
        toDate: dayDate(leaveDays[1]),
        days: 2,
        reason: 'Sister’s wedding',
        status: 'approved',
        decidedAt: dayDate(addDaysIso(leaveDays[0], -3)),
      },
    });
    await prisma.approvalRequest.create({
      data: {
        companyId,
        docType: 'leave_request',
        docId: approved.id,
        title: `Casual leave for ${site.user.name}: 2 days from ${leaveDays[0]}`,
        levels,
        currentLevel: 1,
        status: 'approved',
        link: `/c/${companyId}/team-schedule/leave?open=${approved.id}`,
        requestedById: site.id,
        decidedAt: dayDate(addDaysIso(leaveDays[0], -3)),
        actions: { create: [{ level: 0, action: 'submit', memberId: site.id }, { level: 1, action: 'approve', memberId: hr.id, comment: 'Enjoy the wedding' }] },
      },
    });
    for (const d of leaveDays) {
      await prisma.staffAttendance.create({ data: { companyId, memberId: site.id, date: dayDate(d), status: 'paid_leave', source: 'leave', note: 'Casual leave' } });
    }
  }
  const nextWeek = workingDays(addDaysIso(today, 7), addDaysIso(today, 14), cal)[0];
  if (nextWeek) {
    const pending = await prisma.leaveRequest.create({
      data: { companyId, memberId: accounts.id, leaveTypeId: sick.id, fromDate: dayDate(nextWeek), toDate: dayDate(nextWeek), days: 1, reason: 'Dental surgery' },
    });
    await prisma.approvalRequest.create({
      data: {
        companyId,
        docType: 'leave_request',
        docId: pending.id,
        title: `Sick leave for ${accounts.user.name}: 1 day from ${nextWeek}`,
        levels,
        currentLevel: 1,
        status: 'pending',
        link: `/c/${companyId}/team-schedule/leave?open=${pending.id}`,
        requestedById: accounts.id,
        actions: { create: { level: 0, action: 'submit', memberId: accounts.id } },
      },
    });
    await prisma.notification.create({
      data: { companyId, memberId: hr.id, type: 'approval_needed', title: `Approval needed: Sick leave for ${accounts.user.name}`, body: 'Level 1 · HR', link: `/c/${companyId}/approvals` },
    });
  }

  // ---------- Staff attendance: last month and this month up to yesterday ----------
  const existing = new Set(
    (await prisma.staffAttendance.findMany({ where: { companyId }, select: { memberId: true, date: true } })).map((e) => `${e.memberId}|${e.date.toISOString().slice(0, 10)}`),
  );
  const rows = [];
  for (const [i, d] of daysInRange(last.from, addDaysIso(today, -1)).entries()) {
    if (dayStatus(null, d, cal) !== null) continue; // holidays and week-offs come from the rule
    for (const [j, [memberId, p]] of Object.entries(plan).entries()) {
      if (existing.has(`${memberId}|${d}`)) continue;
      const roll = (i * 7 + j * 11) % 23;
      const status = roll === 0 ? 'absent' : roll === 1 ? 'half_day' : 'present';
      const isSite = p.shiftId === siteShift.id;
      const late = roll % 5;
      rows.push({
        companyId,
        memberId,
        date: dayDate(d),
        status: status as 'absent' | 'half_day' | 'present',
        projectId: status === 'absent' ? null : p.projectId,
        punchIn: status === 'absent' ? null : at(d, isSite ? `07:${50 + late}` : `08:${50 + late}`),
        punchOut: status === 'absent' ? null : status === 'half_day' ? at(d, isSite ? '12:30' : '13:30') : at(d, isSite ? `17:${10 + late * 3}` : `18:${5 + late * 4}`),
        overtimeHours: status === 'present' && roll % 6 === 2 ? 2 : 0,
        source: 'punch',
        markedById: memberId,
      });
    }
  }
  if (rows.length) await prisma.staffAttendance.createMany({ data: rows, skipDuplicates: true });
  return true;
}
