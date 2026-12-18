import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { MatchDoc } from '@shared/matches';
import { TeamStore } from '../../core/team-store';
import { AddMatches } from './add-matches';
import { Matches } from './matches';

beforeAll(() => {
  const proto = HTMLDialogElement.prototype as unknown as { showModal?: () => void; close?: () => void };
  if (typeof proto.showModal !== 'function') proto.showModal = function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
  if (typeof proto.close !== 'function') proto.close = function (this: HTMLDialogElement) { this.removeAttribute('open'); };
});
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ');
const wc = { eid: 'wc', kind: 'tournament', title: 'Winter Classic', date: '2026-12-12', endDate: '2026-12-13' };
const SAT = '2026-12-12', SUN = '2026-12-13';
const pool = (n: number, no: string, opponent: string, result: '' | 'W' | 'L') =>
  ({ date: SAT, n, time: `${8 + n}:00 AM`, court: '9', opponent, format: 3 as const, sets: [], result, matchNo: no, pool: 'R1P1' });

function fake(doc: MatchDoc) {
  const store = {
    teamId: signal('t13'), teamName: () => 'Test 13', club: () => null, readOnly: () => false, has: () => true,
    can: () => true, you: () => ({ sub: 'u', roles: ['coach'], pid: 'p1' }), matches: () => ({ wc: doc }), tournaments: () => [wc],
    canScore: () => true, authorName: () => '', members: () => [], players: () => [], playerName: () => '', travelOf: () => null, refjobs: () => ({}),
    addMatches: vi.fn((_e: string, _b: unknown, _d: string) => Promise.resolve(true)), setDayPlan: vi.fn((_e: string, _d: string, _p: unknown, _m: string) => Promise.resolve(true)), setPlacement: vi.fn((_e: string, _p: unknown, _m: string) => Promise.resolve(true)), setFinish: vi.fn((_e: string, _p: string, _n: number | null, _d: string) => Promise.resolve(true)),
    saveWork: vi.fn(), deleteWork: vi.fn(), saveWorkJobs: vi.fn(), setMatchSlots: vi.fn(), saveMatch: vi.fn(), setRefGroups: vi.fn(), saveRefJobs: vi.fn()
  };
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: TeamStore, useValue: store }] });
  return store;
}
const click = (el: HTMLElement, label: string) => {
  const b = [...el.querySelectorAll<HTMLButtonElement>('button')].find((x) => x.textContent!.trim() === label);
  if (!b) throw new Error(`no button "${label}"`);
  b.click();
};
function form(doc: MatchDoc) {
  const store = fake(doc);
  const f = TestBed.createComponent(AddMatches);
  f.componentRef.setInput('event', wc);
  f.componentRef.setInput('start', SAT);
  f.componentRef.setInput('startMode', 'round');
  f.componentRef.setInput('open', true);
  f.detectChanges();
  return { f, store, el: f.nativeElement as HTMLElement };
}
const type = (input: HTMLInputElement | HTMLTextAreaElement, v: string, ev = 'input') => { input.value = v; input.dispatchEvent(new Event(ev)); };

describe('Next round: what comes after a pool or a match', () => {
  const doc: MatchDoc = { slots: { [SAT]: 2 }, matches: { [`${SAT}-1`]: pool(1, 'R1P1M1', 'Aces', ''), [`${SAT}-2`]: pool(2, 'R1P1M3', 'Bolts', '') } };

  it('reads the Future table pasted from the tournament site into finish lines, and adds them on the right day', async () => {
    const { f, store, el } = form(doc);
    click(el, 'Our finish in a pool');
    f.detectChanges();
    expect(text(el)).toContain('If we finish');
    click(el, 'Paste from the tournament site');
    f.detectChanges();
    type(el.querySelector('textarea')!, ['Pool standings', 'Future', '1st', 'R1X1M1', 'Sat 12:30 pm', 'Ct 9 A5 Sportsplex',
      '1st', 'Work: NGV 13 Nikki Natl', 'R1X2M1', 'Sat 11:30 am', 'Ct 7 A5 Sportsplex',
      '2nd', 'R1X3M1', 'Sat 11:30 am', 'Ct 9 A5 Sportsplex', '3rd', 'GRIT 13 Premier', 'plays', 'R1X2M1', 'Sat 11:30 am', 'Ct 7 A5 Sportsplex'].join('\n'));
    f.detectChanges();
    click(el, 'Read it');
    f.detectChanges();
    expect(text(el)).toContain('Found 3 finishes and 4 matches');
    expect(text(el)).toContain('Adds 4 matches');
    expect(text(el)).toContain('if we finish 1st');
    click(el, 'Add 4 matches');
    await f.whenStable();
    const body = store.addMatches.mock.calls[0][1] as { play: Record<string, unknown>[]; work: Record<string, unknown>[] };
    expect(body.play.map((p) => [p['matchNo'], p['ifPlace'], p['afterPool'], p['date'] ?? SAT, p['time']])).toEqual([
      ['R1X1M1', 1, 'R1P1', SAT, '12:30 PM'], ['R1X3M1', 2, 'R1P1', SAT, '11:30 AM'], ['R1X2M1', 3, 'R1P1', SAT, '11:30 AM']]);
    expect(body.work).toEqual([expect.objectContaining({ matchNo: 'R1X2M1', ifPlace: 1, afterPool: 'R1P1', court: '7', teams: ['', ''] })]);
  });

  it('after a match we play: full details for if we win and if we lose, on day 2', async () => {
    const { f, store, el } = form({ ...doc, matches: { ...doc.matches, [`${SAT}-3`]: { date: SAT, n: 3, time: '11:30 AM', court: '9', opponent: '', format: 3, sets: [], result: '', matchNo: 'R1X3M1', round: 'Crossover', ifPlace: 2, afterPool: 'R1P1' } } });
    click(el, 'A match we play');
    f.detectChanges();
    const pick = el.querySelector<HTMLSelectElement>('label.am-label select')!;
    const x = [...pick.options].find((o) => o.text.includes('R1X3M1'))!;
    pick.value = x.value; pick.dispatchEvent(new Event('change'));
    f.detectChanges();
    const outs = [...el.querySelectorAll<HTMLElement>('.am-out')];
    expect(outs.map((o) => o.querySelector('b')!.textContent)).toEqual(['If we win', 'If we lose']);
    const fill = (o: HTMLElement, label: string, v: string) => {
      const l = [...o.querySelectorAll('label')].find((x) => x.textContent!.trim().startsWith(label))!;
      const i = l.querySelector('input, select') as HTMLInputElement;
      type(i, v, i.tagName === 'SELECT' || label === 'Time' ? 'change' : 'input');
    };
    expect(outs[0].querySelector<HTMLSelectElement>('select')!.value).toBe(SUN);
    fill(outs[0], 'Bracket and round', 'Gold Quarterfinal'); fill(outs[0], 'Match #', 'R2GM1'); fill(outs[0], 'Day', SUN); fill(outs[0], 'Time', '8:00 AM'); fill(outs[0], 'Court', '5');
    click(outs[1], 'We play');
    f.detectChanges();
    fill(outs[1], 'Bracket and round', 'Silver Quarterfinal'); fill(outs[1], 'Match #', 'R2SM2'); fill(outs[1], 'Day', SUN); fill(outs[1], 'Time', '9 am');
    f.detectChanges();
    expect(text(el)).toContain('Adds 2 matches');
    click(el, 'Add 2 matches');
    await f.whenStable();
    const body = store.addMatches.mock.calls[0][1] as { play: Record<string, unknown>[] };
    expect(body.play).toEqual([
      expect.objectContaining({ round: 'Gold Quarterfinal', matchNo: 'R2GM1', date: SUN, time: '8:00 AM', court: '5', ifWe: 'win', after: `${SAT}-3`, format: 3 }),
      expect.objectContaining({ round: 'Silver Quarterfinal', matchNo: 'R2SM2', date: SUN, time: '9:00 AM', court: undefined, ifWe: 'lose', after: `${SAT}-3` })
    ]);
  });
});

describe('Matches tab: confirming where we finished the pool', () => {
  const paths = (a: '' | 'W' | 'L', b: '' | 'W' | 'L', finish?: number): MatchDoc => ({
    slots: { [SAT]: 4 },
    ...(finish ? { finishes: { R1P1: finish } } : {}),
    matches: {
      [`${SAT}-1`]: pool(1, 'R1P1M1', 'Aces', a), [`${SAT}-2`]: pool(2, 'R1P1M3', 'Bolts', b),
      [`${SAT}-3`]: { date: SAT, n: 3, time: '12:30 PM', court: '9', opponent: '', format: 3, sets: [], result: '', matchNo: 'R1X1M1', ifPlace: 1, afterPool: 'R1P1' },
      [`${SAT}-4`]: { date: SAT, n: 4, time: '11:30 AM', court: '9', opponent: '', format: 3, sets: [], result: '', matchNo: 'R1X3M1', ifPlace: 2, afterPool: 'R1P1' }
    }
  });
  const open = (doc: MatchDoc) => {
    const store = fake(doc);
    const f = TestBed.createComponent(Matches);
    f.componentRef.setInput('event', wc);
    f.detectChanges();
    return { f, store, el: f.nativeElement as HTMLElement };
  };

  it('asks how we finished, suggests it from the scores, and shows the rows as "if"', async () => {
    const { f, store, el } = open(paths('W', 'W'));
    expect(text(el)).toContain('How did we finish R1P1?');
    expect(text(el)).toContain('Looks like 1st from the scores');
    expect(text(el)).toContain('If we finish 1st in R1P1');
    expect(text(el)).toContain('If we finish 2nd in R1P1');
    click(el.querySelector('.mt-finish')!, '1st (suggested)');
    await f.whenStable();
    expect(store.setFinish).toHaveBeenCalledWith('wc', 'R1P1', 1, 'Got it: 1st in R1P1');
  });

  it('once confirmed, the other path drops off and staff can change it', () => {
    const { f, store, el } = open(paths('W', 'L', 2));
    expect(text(el.querySelector('.mt-finish')!)).toContain('We finished 2nd in R1P1');
    expect(text(el.querySelector('.mt-finish')!)).toContain('Next: play R1X3M1 at 11:30 AM');
    const gone = [...el.querySelectorAll('tr.mt-gone')].map(text);
    expect(gone).toHaveLength(1);
    expect(gone[0]).toContain('R1X1M1');
    expect(gone[0]).toContain("Didn't happen");
    click(el, 'Change finish');
    f.detectChanges();
    expect(text(el)).toContain('How did we finish R1P1?');
    click(el.querySelector('.mt-finish')!, '3rd');
    expect(store.setFinish).toHaveBeenCalledWith('wc', 'R1P1', 3, 'Got it: 3rd in R1P1');
  });
});

describe('Matches tab: round headings, the day 2 plan and final placement', () => {
  const coded: MatchDoc = {
    slots: { [SAT]: 4, [SUN]: 2 },
    matches: {
      [`${SAT}-1`]: pool(1, 'R1P1M1', 'Aces', 'W'), [`${SAT}-2`]: pool(2, 'R1P1M3', 'Bolts', 'L'),
      [`${SAT}-3`]: { date: SAT, n: 3, time: '11:30 AM', court: '9', opponent: '', format: 3, sets: [], result: '', matchNo: 'R1X3M1', round: 'Crossover' }
    },
    work: { w1: { id: 'w1', date: SAT, time: '9:30 AM', court: '9', matchNo: 'R1P1M2', teams: ['Aces', 'Bolts'], group: 'A', jobs: {} } }
  };
  const open = (doc: MatchDoc, ev = wc) => {
    const store = fake(doc);
    const f = TestBed.createComponent(Matches);
    f.componentRef.setInput('event', ev);
    f.detectChanges();
    return { f, store, el: f.nativeElement as HTMLElement };
  };

  it('groups each day under Pool 1 and Crossover headings', () => {
    const { el } = open(coded);
    const sat = [...el.querySelectorAll('section.card')].find((s) => s.querySelector('.mt-table'))!;
    const rows = [...sat.querySelectorAll('tbody tr')].map((tr) => tr.classList.contains('mt-phase') ? `# ${text(tr)}` : text(tr.querySelector('.mt-no')!));
    expect(rows).toEqual(['# Pool 1', 'R1P1M1', 'R1P1M2', 'R1P1M3', '# Crossover', 'R1X3M1', '# Not entered yet', '']);
  });

  it('a later day with nothing entered offers a plan, then shows it instead of empty rows', async () => {
    const { f, store, el } = open(coded);
    expect(text(el)).toContain('Matches for Sunday not out yet?');
    click(el, 'Add a plan');
    f.detectChanges();
    const form = el.querySelector<HTMLFormElement>('.mt-plan-form')!;
    expect(form.querySelector<HTMLInputElement>('input')!.value).toBe('Gold or Silver');
    const [from, to] = [...form.querySelectorAll<HTMLInputElement>('.mt-three input')];
    from.value = '8 am'; from.dispatchEvent(new Event('change'));
    to.value = '9 am'; to.dispatchEvent(new Event('change'));
    f.detectChanges();
    click(form, 'Save');
    await f.whenStable();
    expect(store.setDayPlan).toHaveBeenCalledWith('wc', SUN, { what: 'Gold or Silver', from: '8:00 AM', to: '9:00 AM' }, 'Plan saved for Sun, Dec 13');
    TestBed.resetTestingModule();
    const again = open({ ...coded, dayPlans: { [SUN]: { what: 'Gold or Silver', from: '8:00 AM', to: '9:00 AM' } } });
    const plan = again.el.querySelector('.mt-plan')!;
    expect(text(plan.querySelector('b')!)).toBe('Gold or Silver');
    expect(text(plan)).toContain("Placed after Saturday's results. First match 8:00–9:00 AM.");
  });

  it('asks where we finished once the tournament is over, suggests the bracket, and shows the placement', async () => {
    const over = { ...wc, date: '2026-01-10', endDate: '2026-01-11', division: '13 Power' };
    const doc: MatchDoc = { matches: { '2026-01-11-1': { date: '2026-01-11', n: 1, time: '10:00 AM', court: '1', opponent: 'NGV', format: 3, sets: [{ us: 25, them: 20 }, { us: 25, them: 22 }], result: 'W', matchNo: 'R2GM5' } } };
    const { f, store, el } = open(doc, over);
    expect(text(el)).toContain('Where did we finish?');
    click(el, 'Add final placement');
    f.detectChanges();
    const form = el.querySelector<HTMLFormElement>('.mt-place-form')!;
    const sel = form.querySelector<HTMLSelectElement>('select')!;
    sel.value = '3'; sel.dispatchEvent(new Event('change'));
    f.detectChanges();
    expect(text(form)).toContain('Shows as “3rd in Gold (13 Power)”');
    click(form, 'Save');
    await f.whenStable();
    expect(store.setPlacement).toHaveBeenCalledWith('wc', { place: 3, bracket: 'Gold', division: '13 Power', of: undefined }, 'Saved: 3rd in Gold (13 Power)');
    TestBed.resetTestingModule();
    const done = open({ ...doc, placement: { place: 3, bracket: 'Gold', division: '13 Power' } }, over);
    const placed = done.el.querySelector('.mt-placed')!;
    expect(text(placed.querySelector('.mt-place-badge')!)).toBe('3rd');
    expect(text(placed.querySelector('b')!)).toBe('3rd in Gold (13 Power)');
  });
});
