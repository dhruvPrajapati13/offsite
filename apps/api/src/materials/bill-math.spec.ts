import { computeMaterialBill, nextDocNumber } from '@offsite/shared';

describe('computeMaterialBill', () => {
  it('prices a purchase bill line with 18% GST (video: 400 bags × 335)', () => {
    const b = computeMaterialBill({ lines: [{ quantity: 400, rate: 335, gstRate: 18 }] });
    expect(b.subtotal).toBe(134000);
    expect(b.cgst).toBe(12060);
    expect(b.sgst).toBe(12060);
    expect(b.total).toBe(158120);
    expect(b.lines[0]).toEqual({ taxable: 134000, tax: 24120, amount: 158120 });
  });

  it('prices a transfer (video: 50 bags × 335 at 18%)', () => {
    expect(computeMaterialBill({ lines: [{ quantity: 50, rate: 335, gstRate: 18 }] }).total).toBe(19765);
  });

  it('prices a return without GST (video: 10 bags × 335)', () => {
    expect(computeMaterialBill({ lines: [{ quantity: 10, rate: 335 }] }).total).toBe(3350);
  });

  it('applies a bill-level GST rate when a line has none', () => {
    expect(computeMaterialBill({ lines: [{ quantity: 10, rate: 100 }], gstRate: 5 }).total).toBe(1050);
  });

  it('applies line discount %, charges, bill discount, deduction and round-off', () => {
    const b = computeMaterialBill({
      lines: [{ quantity: 100, rate: 10, discount: 10 }],
      charges: 50,
      discount: 20,
      deduction: 100,
      roundOff: -0.4,
    });
    expect(b.lines[0].taxable).toBe(900);
    expect(b.subtotal).toBe(900);
    expect(b.total).toBe(829.6);
  });

  it('accepts numbers typed as strings', () => {
    expect(computeMaterialBill({ lines: [{ quantity: '2', rate: '7.5', gstRate: '0' }] }).total).toBe(15);
  });
});

describe('nextDocNumber', () => {
  it('continues after the highest number with the prefix', () => {
    expect(nextDocNumber('MR', ['MR-3', 'MR-12', 'X-99', 'MR-abc'])).toBe('MR-13');
  });
  it('starts at 1', () => {
    expect(nextDocNumber('GRN', [])).toBe('GRN-1');
  });
});
