import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { answeredAny, dayAnswer, isSplit } from '@shared/attendance';
import { tournamentDays } from '@shared/matches';
import type { ScheduleItem } from '../../core/schedule';
import { TeamStore } from '../../core/team-store';
import { GameDay } from '../tournaments/game-day';
import { RsvpButtons, RsvpCounts } from './rsvp';

const players = [{ pid: 'p1', first: 'Eli' }, { pid: 'p2', first: 'Cam' }, { pid: 'p3', first: 'Jo' }];
const SAT = '2030-12-14', SUN = '2030-12-15';
const wc = { key: 'wc', kind: 'tournament', title: 'Winter Classic', date: SAT, end: SUN, time: '', location: '', note: '', travel: true, cancelled: false } as ScheduleItem;

/** A store with the real answer rules (shared/attendance.ts) over an in-memory family map. */
function fake(start: Record<string, Record<string, string>> = {}) {
  const fam = signal<Record<string, { pid: string; rsvp: Record<string, { v: string }> }>>(
    Object.fromEntries(Object.entries(start).map(([pid, r]) => [pid, { pid, rsvp: Object.fromEntries(Object.entries(r).map(([k, v]) => [k, { v }])) }])));
  const splitting = signal<ReadonlySet<string>>(new Set());
  const sent: Record<string, string>[] = [];
  const store = {
    family: fam, players: () => players, splitting, sent,
    canAnswerFor: () => true, playerName: (pid: string) => players.find((p) => p.pid === pid)?.first ?? '',
    availabilityFor: signal<ScheduleItem | null>(null), attendanceFor: signal<ScheduleItem | null>(null),
    rsvp: (pid: string, key: string) => fam()[pid]?.rsvp?.[key]?.v ?? '',
    answerDays: (it: ScheduleItem) => (it.kind === 'tournament' && it.end > it.date ? tournamentDays(it.date, it.end) : []),
    rsvpOn: (pid: string, key: string, d: string) => dayAnswer(fam()[pid]?.rsvp, key, d),
    isSplit: (pid: string, key: string, days: string[]) => isSplit(fam()[pid]?.rsvp, key, days),
    answered: (pid: string, key: string) => answeredAny(fam()[pid]?.rsvp, key),
    dayCounts: (key: string, d: string) => {
      const c = { yes: 0, maybe: 0, no: 0, none: 0 };
      for (const p of players) c[(dayAnswer(fam()[p.pid]?.rsvp, key, d) || 'none') as keyof typeof c]++;
      return c;
    },
    counts: () => ({ yes: 0, maybe: 0, no: 0, none: 3 }),
    splitOpen: (pid: string, key: string, open: boolean) => { const n = new Set(splitting()); if (open) n.add(`${pid}|${key}`); else n.delete(`${pid}|${key}`); splitting.set(n); },
    setRsvps: (pid: string, answers: Record<string, string>) => {
      sent.push(answers);
      const r = { ...(fam()[pid]?.rsvp ?? {}) };
      for (const [k, v] of Object.entries(answers)) { if (v) r[k] = { v }; else delete r[k]; }
      fam.set({ ...fam(), [pid]: { pid, rsvp: r } });
      return Promise.resolve();
    },
    setRsvp(pid: string, key: string, v: string) { return this.setRsvps(pid, { [key]: v }); },
    // Game day
    can: () => true, has: () => true, settings: () => ({}), attendanceOf: () => undefined,
    canCheckIn: (_e: string, d: string) => d <= '2030-12-14',
    tournamentDay: (eid: string, d: string) => ({ ...wc, key: `${eid}-${d}`, date: d, end: d })
  };
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: TeamStore, useValue: store }] });
  return store;
}
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();
const click = (el: HTMLElement, label: string, n = 0) => {
  const b = [...el.querySelectorAll<HTMLButtonElement>('button')].filter((x) => x.textContent!.trim() === label)[n];
  if (!b) throw new Error(`no button "${label}"`);
  b.click();
};
const pressed = (el: HTMLElement) => [...el.querySelectorAll('button[aria-pressed=true]')].map((b) => b.textContent!.trim());

describe('answering a multi-day tournament', () => {
  const mount = (store = fake()) => {
    const f = TestBed.createComponent(RsvpButtons);
    f.componentRef.setInput('item', wc);
    f.componentRef.setInput('pid', 'p1');
    f.detectChanges();
    return { f, store, el: f.nativeElement as HTMLElement };
  };

  it('asks once for both days by default', () => {
    const { f, store, el } = mount();
    expect(text(el)).toContain('Both days');
    click(el, 'In');
    f.detectChanges();
    expect(store.sent.at(-1)).toEqual({ wc: 'yes' });
    expect(pressed(el)).toEqual(['In']);
    expect(el.querySelectorAll('.rsvp').length).toBe(1);
  });

  it('"Answer each day separately" starts each day from the answer for both days', () => {
    const { f, store, el } = mount(fake({ p1: { wc: 'yes' } }));
    click(el, 'Answer each day separately');
    f.detectChanges();
    expect(store.sent.at(-1)).toEqual({ [`wc-${SAT}`]: 'yes', [`wc-${SUN}`]: 'yes' });
    expect(el.querySelectorAll('.rsvp').length).toBe(2);
    click(el.querySelectorAll<HTMLElement>('.rsvp-day')[0], 'Maybe');
    f.detectChanges();
    expect(store.sent.at(-1)).toEqual({ [`wc-${SAT}`]: 'maybe', [`wc-${SUN}`]: 'yes' });
    expect(pressed(el)).toEqual(['Maybe', 'In']);
  });

  it('with no answer yet, opens each day without saving anything', () => {
    const { f, store, el } = mount();
    click(el, 'Answer each day separately');
    f.detectChanges();
    expect(store.sent).toEqual([]);
    expect(el.querySelectorAll('.rsvp').length).toBe(2);
    click(el.querySelectorAll<HTMLElement>('.rsvp-day')[1], 'Out');
    f.detectChanges();
    expect(store.sent.at(-1)).toEqual({ [`wc-${SUN}`]: 'no' });
    expect(text(el)).toContain('Same answer for both days');
  });

  it('"Same answer for both days" keeps a shared answer, and asks again when the days differ', () => {
    let { f, store, el } = mount(fake({ p1: { wc: 'yes', [`wc-${SAT}`]: 'no', [`wc-${SUN}`]: 'no' } }));
    click(el, 'Same answer for both days');
    f.detectChanges();
    expect(store.sent.at(-1)).toEqual({ wc: 'no', [`wc-${SAT}`]: '', [`wc-${SUN}`]: '' });
    expect(pressed(el)).toEqual(['Out']);
    TestBed.resetTestingModule();
    ({ f, store, el } = mount(fake({ p1: { wc: 'yes', [`wc-${SAT}`]: 'maybe' } })));
    click(el, 'Same answer for both days');
    f.detectChanges();
    expect(store.sent.at(-1)).toEqual({ wc: '', [`wc-${SAT}`]: '' });
    expect(pressed(el)).toEqual([]);
  });

  it('a one-day event keeps the plain buttons', () => {
    const store = fake();
    const f = TestBed.createComponent(RsvpButtons);
    f.componentRef.setInput('item', { ...wc, end: SAT });
    f.componentRef.setInput('pid', 'p1');
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(text(el)).not.toContain('each day');
    click(el, 'Maybe');
    expect(store.sent.at(-1)).toEqual({ wc: 'maybe' });
  });
});

describe('coaches see who is coming each day', () => {
  const family = { p1: { wc: 'yes', [`wc-${SAT}`]: 'maybe' }, p2: { wc: 'yes', [`wc-${SUN}`]: 'no' } };

  it('counts each day, from each day\'s own answer or the answer for both', () => {
    fake(family);
    const f = TestBed.createComponent(RsvpCounts);
    f.componentRef.setInput('item', wc);
    f.detectChanges();
    const days = [...(f.nativeElement as HTMLElement).querySelectorAll('.counts-day')].map(text);
    expect(days).toEqual(['Sat 1 in · 1 maybe · 0 out · 1 no reply', 'Sun 1 in · 0 maybe · 1 out · 1 no reply']);
  });

  it('Game day lists each day, who is out or hasn\'t answered, and opens check-in on the day', () => {
    const store = fake(family);
    const f = TestBed.createComponent(GameDay);
    f.componentRef.setInput('event', { eid: 'wc', kind: 'tournament', title: 'Winter Classic', date: SAT, endDate: SUN });
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const days = [...el.querySelectorAll('.gd-day')].map(text);
    expect(days[0]).toContain('1 in · 1 maybe · 0 out · 1 no reply');
    expect(days[0]).toContain('No reply: Jo');
    expect(days[1]).toContain('Out: Cam');
    expect(el.querySelectorAll('.gd-day')[1].querySelector('button')).toBeNull();
    click(el.querySelectorAll<HTMLElement>('.gd-day')[0], 'Check in');
    expect(store.attendanceFor()).toMatchObject({ key: `wc-${SAT}`, date: SAT, kind: 'tournament' });
  });
});
