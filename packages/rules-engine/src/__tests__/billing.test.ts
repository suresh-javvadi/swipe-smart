import { daysUntilDue, nextDueDate } from '../billing';

describe('nextDueDate', () => {
  it('returns this month\'s due day when it is still ahead', () => {
    expect(nextDueDate(20, '2026-12-05')).toBe('2026-12-20');
  });

  it('returns today when the due day is today', () => {
    expect(nextDueDate(20, '2026-12-20')).toBe('2026-12-20');
  });

  it('rolls to next month once this month\'s due day has passed', () => {
    expect(nextDueDate(20, '2026-12-21')).toBe('2027-01-20');
  });

  it('clamps a due day past the end of a short month (e.g. 31 in February)', () => {
    expect(nextDueDate(31, '2027-02-01')).toBe('2027-02-28'); // 2027 is not a leap year
  });

  it('clamps to Feb 29 in a leap year', () => {
    expect(nextDueDate(31, '2028-02-01')).toBe('2028-02-29'); // 2028 is a leap year
  });

  it('rolls a December due date into the next January, carrying the year', () => {
    expect(nextDueDate(15, '2026-12-16')).toBe('2027-01-15');
  });

  it('rejects a dueDay outside 1-31', () => {
    expect(() => nextDueDate(0, '2026-12-01')).toThrow(RangeError);
    expect(() => nextDueDate(32, '2026-12-01')).toThrow(RangeError);
  });

  it('rejects a non-ISO asOfDate', () => {
    // @ts-expect-error -- deliberately wrong type, mirrors the rest of this package's date-safety tests
    expect(() => nextDueDate(20, new Date('2026-12-01'))).toThrow(TypeError);
  });
});

describe('daysUntilDue', () => {
  it('is 0 when due today', () => {
    expect(daysUntilDue('2026-12-20', '2026-12-20')).toBe(0);
  });

  it('counts whole days to a future due date', () => {
    expect(daysUntilDue('2026-12-05', '2026-12-20')).toBe(15);
  });

  it('counts correctly across a month/year boundary', () => {
    expect(daysUntilDue('2026-12-21', '2027-01-20')).toBe(30);
  });
});
