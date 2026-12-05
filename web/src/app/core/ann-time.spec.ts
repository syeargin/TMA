import { annPast, annScheduled, annUp, fmtWhen, localInputs, zoneName, zonedMs } from './ann-time';

describe('scheduled announcement times', () => {
  const now = Date.parse('2026-12-04T15:00:00Z');
  const a = (publishAt?: string, downAt?: string) => ({ aid: 'a1', text: 'x', publishAt, downAt });

  it('sorts a post into scheduled, up or past by its times', () => {
    expect(annUp(a(), now)).toBe(true);
    expect(annScheduled(a('2026-12-05T12:00:00Z'), now)).toBe(true);
    expect(annUp(a('2026-12-05T12:00:00Z'), now)).toBe(false);
    expect(annUp(a('2026-12-01T12:00:00Z', '2026-12-10T00:00:00Z'), now)).toBe(true);
    expect(annPast(a(undefined, '2026-12-04T14:59:00Z'), now)).toBe(true);
    expect(annUp(a(undefined, '2026-12-04T14:59:00Z'), now)).toBe(false);
    // Scheduled wins over past: a post rescheduled to go up again isn't shown as down.
    expect(annPast(a('2026-12-06T12:00:00Z', '2026-12-01T00:00:00Z'), now)).toBe(false);
  });

  it('turns a local date and time into the instant in the team zone, across daylight saving', () => {
    expect(new Date(zonedMs('2026-12-08', '07:00', 'America/New_York')).toISOString()).toBe('2026-12-08T12:00:00.000Z');
    expect(new Date(zonedMs('2026-07-08', '07:00', 'America/New_York')).toISOString()).toBe('2026-07-08T11:00:00.000Z');
    expect(new Date(zonedMs('2026-12-08', '07:00', 'America/Los_Angeles')).toISOString()).toBe('2026-12-08T15:00:00.000Z');
  });

  it('shows an instant as the team zone date and time, both ways round', () => {
    expect(localInputs('2026-12-08T12:00:00Z', 'America/New_York')).toEqual({ date: '2026-12-08', time: '07:00' });
    expect(localInputs('2026-12-09T03:30:00Z', 'America/Chicago')).toEqual({ date: '2026-12-08', time: '21:30' });
    expect(fmtWhen('2026-12-08T12:00:00Z', 'America/New_York')).toBe('Tue, Dec 8 · 7:00 AM');
    expect(zoneName('America/New_York')).toBe('Eastern time');
  });
});
