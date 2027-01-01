import { daysUntilDue, nextDueDate, repaymentPeriod } from '../billing';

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

describe('repaymentPeriod', () => {
  const period = (billingDay: number, dueDay: number, date: string) => repaymentPeriod({ billingDay, dueDay }, date);

  it.each([
    // [what, billingDay, dueDay, purchase, statement, due, days]
    ['the day before the billing day', 7, 27, '2027-01-06', '2027-01-07', '2027-01-27', 21],
    ['the billing day, counted on the earlier bill', 7, 27, '2027-01-07', '2027-01-07', '2027-01-27', 20],
    ['the day after the billing day', 7, 27, '2027-01-08', '2027-02-07', '2027-02-27', 50],
    ['a due day before the billing day, so due next month', 21, 10, '2027-01-21', '2027-01-21', '2027-02-10', 20],
    ['the due date of an older bill is ignored', 21, 10, '2027-01-05', '2027-01-21', '2027-02-10', 36],
    ['December into January and February', 15, 4, '2026-12-16', '2027-01-15', '2027-02-04', 50],
    ['a due day clamped in February', 10, 30, '2027-01-11', '2027-02-10', '2027-02-28', 48],
    ['a due day clamped in a leap February', 10, 30, '2028-01-11', '2028-02-10', '2028-02-29', 49],
    ['across a 28-day month', 20, 9, '2027-02-21', '2027-03-20', '2027-04-09', 47],
    ['across a 29-day month', 20, 9, '2028-02-20', '2028-02-20', '2028-03-09', 18],
    ['across a 30-day month', 20, 9, '2027-04-20', '2027-04-20', '2027-05-09', 19],
    ['across a 31-day month', 20, 9, '2027-05-20', '2027-05-20', '2027-06-09', 20],
    ['billing day 31 in a 30-day month', 31, 20, '2027-04-30', '2027-04-30', '2027-05-20', 20],
    ['billing day 31 in February', 31, 20, '2027-02-27', '2027-02-28', '2027-03-20', 21],
    ['billing day 31 in a leap February', 31, 20, '2028-02-28', '2028-02-29', '2028-03-20', 21],
    ['the same billing and due day: due a month after the bill', 5, 5, '2027-03-05', '2027-03-05', '2027-04-05', 31],
  ])('%s', (_what, billingDay, dueDay, date, statementDate, dueDate, days) => {
    expect(period(billingDay, dueDay, date)).toMatchObject({ statementDate, dueDate, days });
  });

  it('on a billing day only, says what buying a day later would give', () => {
    expect(period(7, 27, '2027-01-07').ifBoughtNextDay).toEqual({ dueDate: '2027-02-27', days: 50 });
    expect(period(31, 20, '2027-02-28').ifBoughtNextDay).toEqual({ dueDate: '2027-04-20', days: 50 });
    expect(period(7, 27, '2027-01-06').ifBoughtNextDay).toBeNull();
    expect(period(7, 27, '2027-01-08').ifBoughtNextDay).toBeNull();
    // Both days clamp to 29 Feb, so either bill is due on 30 March: waiting gains nothing.
    expect(period(29, 30, '2028-02-29')).toMatchObject({ dueDate: '2028-03-30', ifBoughtNextDay: null });
  });

  it('for every setting and day, is due after its statement and never longer on the billing day than after it', () => {
    for (let billingDay = 1; billingDay <= 31; billingDay++) {
      for (let dueDay = 1; dueDay <= 31; dueDay++) {
        for (let day = 0; day < 430; day += 3) {
          const date = new Date(Date.UTC(2027, 11, 1 + day)).toISOString().slice(0, 10); // Dec 2027 to Feb 2029
          const p = period(billingDay, dueDay, date);
          if (!(p.statementDate >= date && p.dueDate > p.statementDate && p.days > 0 && p.days <= 62)) throw new Error(`${billingDay}/${dueDay} ${date}: ${JSON.stringify(p)}`);
          if (p.ifBoughtNextDay && p.statementDate !== date) throw new Error(`${billingDay}/${dueDay} ${date}: wrong billing day`);
          if (p.ifBoughtNextDay && p.ifBoughtNextDay.dueDate <= p.dueDate) throw new Error(`${billingDay}/${dueDay} ${date}: not the shorter period`);
        }
      }
    }
  });

  it('rejects a native Date', () => {
    // @ts-expect-error deliberately the wrong type
    expect(() => period(7, 27, new Date('2027-01-07'))).toThrow(TypeError);
  });
});
