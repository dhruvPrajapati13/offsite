import {
  allocateByWeight,
  amountInWords,
  computePay,
  computeSalary,
  DEFAULT_TEMPLATE_COMPONENTS as STD,
  summarizePayrollMonth,
  type PayrollDayStatus,
} from '@offsite/shared';

const entries = (list: [string, PayrollDayStatus, number?, string?][]) =>
  new Map(list.map(([d, status, ot, projectId]) => [d, { status, overtimeHours: ot ?? 0, projectId: projectId ?? null }]));

describe('computeSalary (Standard template)', () => {
  it('splits gross into basic, HRA and the rest, with PF capped at ₹15,000 basic', () => {
    const r = computeSalary(STD, { monthlyGross: 50000, earnedGross: 50000 });
    expect(r.earnings).toEqual([
      { name: 'Basic', amount: 25000 },
      { name: 'HRA', amount: 10000 },
      { name: 'Special allowance', amount: 15000 },
    ]);
    expect(r.gross).toBe(50000);
    // PF 12% of min(25000, 15000) = 1800; no ESI above ₹21,000; PT 200.
    expect(r.deductions).toEqual([
      { name: 'Provident fund (PF)', amount: 1800 },
      { name: 'Professional tax', amount: 200 },
    ]);
    expect(r.totalDeductions).toBe(2000);
  });

  it('applies ESI at or below ₹21,000 and prorates everything for a part month', () => {
    const r = computeSalary(STD, { monthlyGross: 18000, earnedGross: 9000 });
    expect(r.gross).toBe(9000);
    expect(r.earnings[0]).toEqual({ name: 'Basic', amount: 4500 });
    // PF 12% of 4500 = 540; ESI 0.75% of 9000 = 67.5; PT 200
    expect(r.deductions.map((d) => d.amount)).toEqual([540, 67.5, 200]);
  });

  it('charges nothing fixed when nothing was earned', () => {
    expect(computeSalary(STD, { monthlyGross: 30000, earnedGross: 0 }).totalDeductions).toBe(0);
  });
});

describe('summarizePayrollMonth', () => {
  // November 2026: Sundays are 1, 8, 15, 22, 29.
  it('counts entries, holidays, week-offs, absences and future days', () => {
    const s = summarizePayrollMonth({
      month: '2026-11',
      entries: entries([
        ['2026-11-02', 'present', 2, 'p1'],
        ['2026-11-03', 'half_day', 0, 'p1'],
        ['2026-11-04', 'paid_leave'],
        ['2026-11-05', 'unpaid_leave'],
        ['2026-11-08', 'present', 0, 'p2'], // worked on a Sunday: entry wins
      ]),
      holidays: new Set(['2026-11-09']),
      weekOffDays: [0],
      today: '2026-11-20',
    });
    expect(s).toMatchObject({
      daysInMonth: 30,
      presentDays: 2,
      halfDays: 1,
      paidLeaveDays: 1,
      unpaidLeaveDays: 1,
      weekOffDays: 4,
      holidayDays: 1,
      overtimeHours: 2,
      futureDays: 8, // 21–30 minus Sundays 22 and 29
      projectDays: { p1: 1.5, p2: 1, office: 1 },
    });
    // 6..20 working days unmarked (1..20 = 20 days − 4 marked (2,3,4,5) − entry on 8th − holiday 9th − Sundays 1, 15) = 12
    expect(s.absentDays).toBe(12);
  });

  it('pays a half day of approved leave in full', () => {
    const s = summarizePayrollMonth({
      month: '2026-11',
      entries: new Map([
        ['2026-11-03', { status: 'half_day' as const, overtimeHours: 0, projectId: 'p1', source: 'leave' }],
        ['2026-11-04', { status: 'half_day' as const, overtimeHours: 0, projectId: 'p1', source: 'manual' }],
      ]),
      holidays: new Set(),
      weekOffDays: [0],
      today: '2026-11-04',
    });
    expect(s).toMatchObject({ presentDays: 0.5, paidLeaveDays: 0.5, halfDays: 1, projectDays: { p1: 1.5 } });
  });

  it('ignores days before joining', () => {
    const s = summarizePayrollMonth({ month: '2026-11', entries: new Map(), holidays: new Set(), weekOffDays: [0], today: '2026-12-31', joiningDate: '2026-11-16' });
    expect(s.weekOffDays + s.absentDays).toBe(15);
  });
});

describe('computePay', () => {
  const summary = summarizePayrollMonth({
    month: '2026-11',
    entries: entries(Array.from({ length: 30 }, (_, i) => [`2026-11-${String(i + 1).padStart(2, '0')}`, 'present', 0, 'p1'] as [string, PayrollDayStatus, number, string])),
    holidays: new Set(),
    weekOffDays: [],
    today: '2026-12-31',
  });

  it('pays monthly staff by payable days and recovers advances last', () => {
    const r = computePay({ wageType: 'monthly', rate: 30000, overtimeRate: 0, components: STD, summary, tds: 1000, adjustment: 500, advanceDue: 2000 });
    expect(r.payableDays).toBe(30);
    expect(r.gross).toBe(30000);
    // PF 12% of 15000 = 1800, PT 200 → 2000; net = 30000 − 2000 − 1000 + 500 − 2000
    expect(r.net).toBe(25500);
    expect(r.advanceRecovery).toBe(2000);
  });

  it('pays daily staff for days worked, plus overtime outside the split', () => {
    const s = { ...summary, presentDays: 20, halfDays: 2, weekOffDays: 4, overtimeHours: 5 };
    const r = computePay({ wageType: 'daily', rate: 700, overtimeRate: 100, components: STD, summary: s });
    expect(r.payableDays).toBe(21);
    expect(r.gross).toBe(14700);
    expect(r.overtimePay).toBe(500);
    expect(r.earnings.at(-1)).toEqual({ name: 'Overtime', amount: 500 });
    // PF 12% × 7350 = 882, ESI 0.75% × 14700 = 110.25, PT 200
    expect(r.totalDeductions).toBe(1192.25);
    expect(r.net).toBe(14007.75);
  });

  it('never recovers more than the net', () => {
    const r = computePay({ wageType: 'monthly', rate: 10000, overtimeRate: 0, components: { earnings: STD.earnings, deductions: [] }, summary, advanceDue: 50000 });
    expect(r.advanceRecovery).toBe(10000);
    expect(r.net).toBe(0);
  });
});

describe('helpers', () => {
  it('allocates in proportion and keeps the total exact', () => {
    const parts = allocateByWeight(100, { a: 1, b: 1, c: 1 });
    expect(Object.values(parts).reduce((s, v) => s + v, 0)).toBeCloseTo(100, 10);
    expect(parts.a).toBe(33.34); // ties go by key
    // Leftover paise follow the largest remainder, whatever the key order.
    expect(allocateByWeight(26150, { b: 0.5, a: 21 })).toEqual({ a: 25541.86, b: 608.14 });
    expect(allocateByWeight(50, {})).toEqual({ office: 50 });
  });

  it('writes amounts in Indian words', () => {
    expect(amountInWords(152345.5)).toBe('Rupees One Lakh Fifty Two Thousand Three Hundred Forty Five and Fifty Paise Only');
    expect(amountInWords(12000000)).toBe('Rupees One Crore Twenty Lakh Only');
  });
});
