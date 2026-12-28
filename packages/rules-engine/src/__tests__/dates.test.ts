import { assertIsoDate, toIsoDate } from '../dates';

describe('toIsoDate', () => {
  it('passes through an already-correct "YYYY-MM-DD" string', () => {
    expect(toIsoDate('2026-12-27')).toBe('2026-12-27');
  });

  it('converts a real JS Date object (what Prisma returns for @db.Date) to "YYYY-MM-DD"', () => {
    expect(toIsoDate(new Date('2026-12-27T00:00:00.000Z'))).toBe('2026-12-27');
  });

  it('converts a Date with a non-midnight time component by taking its UTC calendar date', () => {
    expect(toIsoDate(new Date('2026-12-27T18:45:00.000Z'))).toBe('2026-12-27');
  });

  it('throws on an invalid Date (NaN timestamp)', () => {
    expect(() => toIsoDate(new Date('not a date'))).toThrow(/invalid Date/);
  });

  it('throws on a string that is not "YYYY-MM-DD"', () => {
    expect(() => toIsoDate('27/12/2026')).toThrow(/YYYY-MM-DD/);
    expect(() => toIsoDate('2026-12-27T00:00:00.000Z')).toThrow(/YYYY-MM-DD/);
  });

  it('throws on a calendar-invalid date string', () => {
    expect(() => toIsoDate('2026-02-30')).toThrow(/not a real calendar date/);
    expect(() => toIsoDate('2026-13-01')).toThrow(/not a real calendar date/);
  });
});

describe('assertIsoDate', () => {
  it('accepts a valid ISO date string without throwing', () => {
    expect(() => assertIsoDate('2026-12-27', 'test')).not.toThrow();
  });

  it('throws with a clear message when given a Date object instead of a string', () => {
    expect(() => assertIsoDate(new Date(), 'myFunction')).toThrow(/myFunction/);
    expect(() => assertIsoDate(new Date(), 'myFunction')).toThrow(/Date object/);
  });

  it('throws on null, undefined and non-date values', () => {
    expect(() => assertIsoDate(null, 'ctx')).toThrow(/null/);
    expect(() => assertIsoDate(undefined, 'ctx')).toThrow(/undefined/);
    expect(() => assertIsoDate(20261227, 'ctx')).toThrow(/number/);
  });

  it('leap-day handling: accepts a real Feb 29 and rejects a fake one', () => {
    expect(() => assertIsoDate('2028-02-29', 'ctx')).not.toThrow(); // 2028 is a leap year
    expect(() => assertIsoDate('2026-02-29', 'ctx')).toThrow(/not a real calendar date/); // 2026 is not
  });
});
