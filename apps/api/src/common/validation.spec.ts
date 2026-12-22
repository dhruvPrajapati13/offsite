import {
  accountSchema, changePasswordSchema, companyTransactionSchema, inviteMemberSchema, loginSchema,
  materialBillSchema, partySchema, paymentRequestSchema, projectSchema, registerSchema, salaryAdvanceSchema,
  staffPaySchema, transferSchema, updateCompanySchema, updateMemberSchema, workerSchema,
} from '@offsite/shared';

const id = '12345678-1234-4789-8abc-000000000001';
const date = '2026-03-02';
const payment = { purpose: 'Cement', amount: 100 };
const user = { email: 'qa@example.test', name: 'Site Owner', companyName: 'Builders' };

describe('Shared form validation', () => {
  it.each(['1,,2', '12,34', '1,23,45', '0x10', '1e10', '100.9999', '10..5', 1.234])('rejects malformed amounts (%s)', (amount) => {
    expect(paymentRequestSchema.safeParse({ ...payment, amount }).success).toBe(false);
    expect(companyTransactionSchema.safeParse({ type: 'expense', date, amount }).success).toBe(false);
    expect(transferSchema.safeParse({ date, amount, fromAccountId: id, toAccountId: id.replace(/1$/, '2') }).success).toBe(false);
    expect(accountSchema.safeParse({ name: 'Bank', type: 'bank', openingBalance: amount }).success).toBe(false);
    expect(partySchema.safeParse({ name: 'Supplier', type: 'vendor', openingBalance: amount }).success).toBe(false);
    expect(salaryAdvanceSchema.safeParse({ date, memberId: id, amount, monthlyRecovery: 1 }).success).toBe(false);
  });

  it('keeps properly grouped amounts, signed balances, paise and fractional quantities', () => {
    for (const amount of ['1,23,456.78', '123,456.78', '123456.78', 123456.78]) {
      expect(paymentRequestSchema.parse({ ...payment, amount }).amount).toBe(123456.78);
      expect(companyTransactionSchema.parse({ type: 'expense', date, amount }).amount).toBe(123456.78);
    }
    expect(accountSchema.parse({ type: 'bank', name: 'Bank', openingBalance: '-1,000' }).openingBalance).toBe(-1000);
    const bill = { date, partyId: id, lines: [{ materialId: id, quantity: '0.001', rate: '5' }] };
    expect(materialBillSchema.parse(bill).lines[0].quantity).toBe(0.001);
    expect(materialBillSchema.safeParse({ ...bill, paidAmount: '1,,2' }).success).toBe(false);
  });

  it('rejects whitespace passwords without trimming meaningful spaces', () => {
    const password = '  \t      ';
    expect(registerSchema.safeParse({ ...user, password }).success).toBe(false);
    expect(loginSchema.safeParse({ ...user, password }).success).toBe(false);
    expect(changePasswordSchema.safeParse({ currentPassword: 'old', newPassword: password }).success).toBe(false);
    expect(registerSchema.parse({ ...user, password: ' pass word ' }).password).toBe(' pass word ');
  });

  it.each(['abc', '0000000000', '1234567890', '987654321', '+91 123', '+91 +91 9876543210', '+1 123'])('rejects invalid phone %s', (phone) => {
    expect(updateCompanySchema.safeParse({ name: 'Company', phone }).success).toBe(false);
    expect(partySchema.safeParse({ name: 'Vendor', type: 'vendor', phone }).success).toBe(false);
    expect(workerSchema.safeParse({ name: 'Worker', dailyWage: 100, phone }).success).toBe(false);
    expect(inviteMemberSchema.safeParse({ ...user, roleId: id, phone }).success).toBe(false);
    expect(updateMemberSchema.safeParse({ phone }).success).toBe(false);
  });

  it('allows optional and international phones while preserving PATCH semantics', () => {
    for (const phone of ['9876543210', '+91 98765-43210', '+44 20 7946 0958', '+971 50 123 4567']) {
      expect(updateMemberSchema.parse({ phone }).phone).toBe(phone);
    }
    expect(updateMemberSchema.parse({}).phone).toBeUndefined();
    expect(updateMemberSchema.parse({ phone: ' ' }).phone).toBeNull();
  });

  it('validates company and party tax ID structure and normalizes lowercase', () => {
    const data = { name: 'Supplier', type: 'vendor' };
    for (const schema of [partySchema, updateCompanySchema]) {
      for (const fields of [{ pan: 'xyz' }, { gstin: 'XXXXXXXXXXXXXXX' }, { gstin: '23ABCDE1234F1X5' }]) {
        expect(schema.safeParse({ ...data, ...fields }).success).toBe(false);
      }
      expect(schema.parse({ ...data, pan: 'abcde1234f', gstin: '23abcde1234f1z5' }))
        .toMatchObject({ pan: 'ABCDE1234F', gstin: '23ABCDE1234F1Z5' });
    }
  });

  it('checks optional finance and payroll account numbers as strings', () => {
    const account = { type: 'bank', name: 'Bank' };
    const pay = { wageType: 'daily', dailyRate: 100 };
    for (const value of ['!!!', '12345678', '000000000', '1234567890123456789', 'A123456789']) {
      expect(accountSchema.safeParse({ ...account, accountNumber: value }).success).toBe(false);
      expect(staffPaySchema.safeParse({ ...pay, bankAccount: value }).success).toBe(false);
    }
    for (const value of ['001234567', '123456789012345678', '']) {
      expect(accountSchema.parse({ ...account, accountNumber: value }).accountNumber).toBe(value || null);
      expect(staffPaySchema.parse({ ...pay, bankAccount: value }).bankAccount).toBe(value || null);
    }
  });

  it('distinguishes absent project budgets from zero and reports all errors together', () => {
    for (const value of ['   ', '', null, undefined]) {
      expect(projectSchema.parse({ name: 'Site', estimatedBudget: value }).estimatedBudget).toBeNull();
    }
    expect(projectSchema.parse({ name: 'Site', estimatedBudget: '0', startDate: date, endDate: date }).estimatedBudget).toBe(0);
    const result = projectSchema.safeParse({ name: ' ', estimatedBudget: -1, startDate: date, endDate: '2026-03-01' });
    expect(result.error?.issues.map((i) => i.path[0]).sort()).toEqual(['endDate', 'estimatedBudget', 'name']);
  });
});
