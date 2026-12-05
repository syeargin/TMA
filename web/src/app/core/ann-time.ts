import type { Announcement } from './models';

/**
 * Scheduled announcements on the site: the same up / scheduled / past rules the API applies, and times
 * shown and entered in the team's time zone (it may differ from the device's).
 */
const ms = (iso?: string) => (iso ? Date.parse(iso) : NaN);
export const annUp = (a: Announcement, now = Date.now()) => !(ms(a.publishAt) > now) && !(ms(a.downAt) <= now);
export const annScheduled = (a: Announcement, now = Date.now()) => ms(a.publishAt) > now;
export const annPast = (a: Announcement, now = Date.now()) => !annScheduled(a, now) && ms(a.downAt) <= now;

type Parts = { year: string; month: string; day: string; hour: string; minute: string; second: string };
const parts = (at: Date, tz: string): Parts => Object.fromEntries(new Intl.DateTimeFormat('en-US', {
  timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
}).formatToParts(at).map((p) => [p.type, p.value])) as Parts;

/** "2026-12-08" and "07:00" for an instant, in the zone: what the date and time inputs show. */
export function localInputs(iso: string, tz: string): { date: string; time: string } {
  const p = parts(new Date(iso), tz);
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/** The instant a local date and time happen in the zone (daylight saving included). */
export function zonedMs(date: string, time: string, tz: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const off = (at: number) => { const p = parts(new Date(at), tz); return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(at / 1000) * 1000; };
  let t = guess - off(guess);
  t = guess - off(t);
  return t;
}

/** "Mon, Dec 8 · 7:00 AM" in the zone. */
export function fmtWhen(iso: string, tz: string): string {
  const d = new Date(iso);
  const day = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(d);
  const time = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(d);
  return `${day} · ${time}`;
}

/** "ET" style label for the zone, for the composer. */
export function zoneName(tz: string): string {
  const long = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'long' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value ?? tz;
  return long.replace(/ (Standard|Daylight) Time$/, ' time').replace(/^(.*) Time$/, '$1 time');
}
