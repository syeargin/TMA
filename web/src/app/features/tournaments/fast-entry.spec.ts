import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { MatchDoc } from '@shared/matches';
import type { TeamEvent } from '../../core/models';
import { TeamStore } from '../../core/team-store';
import { AddMatches } from './add-matches';
import { Matches } from './matches';

const event = { eid: 'wc', kind: 'tournament', title: 'Winter Classic', date: '2026-12-12', endDate: '2026-12-13' } as TeamEvent;

function fakeStore(doc: MatchDoc = {}) {
  const store = {
    matches: signal<Record<string, MatchDoc>>({ wc: doc }),
    teamId: signal('t13'),
    teamName: () => '13 Navy',
    readOnly: () => false,
    can: () => true,
    canScore: () => true,
    players: () => [],
    members: () => [],
    club: () => null,
    authorName: () => '',
    playerName: () => '',
    travelOf: () => null,
    addMatches: vi.fn(() => Promise.resolve(true)),
    deleteMatch: vi.fn(() => Promise.resolve(true)),
    deleteWork: vi.fn(() => Promise.resolve(true)),
    saveMatchSchedule: vi.fn(() => Promise.resolve(true)),
    saveWorkQuiet: vi.fn(() => Promise.resolve(true)),
    clearMatch: vi.fn(() => Promise.resolve(true)),
    setMatchSlots: vi.fn(() => Promise.resolve(true))
  };
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: TeamStore, useValue: store }] });
  return store;
}
beforeAll(() => {
  const proto = HTMLDialogElement.prototype as unknown as { showModal?: () => void; close?: () => void };
  if (typeof proto.showModal !== 'function') proto.showModal = function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
  if (typeof proto.close !== 'function') proto.close = function (this: HTMLDialogElement) { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
});
const settle = async () => { await new Promise((r) => setTimeout(r, 0)); TestBed.tick(); };

function sheet(doc: MatchDoc = {}, mode: 'one' | 'pool' | 'round' = 'one') {
  const store = fakeStore(doc);
  const f = TestBed.createComponent(AddMatches);
  f.componentRef.setInput('event', event);
  f.componentRef.setInput('start', '2026-12-12');
  f.componentRef.setInput('startMode', mode);
  f.componentRef.setInput('open', true);
  f.detectChanges();
  TestBed.tick();
  return { store, c: f.componentInstance };
}

describe('adding matches quickly', () => {
  it('adds one match at a time, guessing the next time and court from the last', async () => {
    const { store, c } = sheet({ matches: { '2026-12-12-1': { date: '2026-12-12', n: 1, time: '8:00 AM', court: '6', opponent: 'Lakeside 13 Gold', format: 2, sets: [], result: '' } } });
    expect(c.one()).toMatchObject({ time: '9:00 AM', court: '6' });
    expect(c.teams()).toEqual(['Lakeside 13 Gold']);
    c.setOne('opponent', 'Metro 13 Black');
    await c.addOne();
    expect(store.addMatches).toHaveBeenCalledWith('wc', { date: '2026-12-12', play: [{ time: '9:00 AM', court: '6', opponent: 'Metro 13 Black', format: 2 }] }, '');
    // Ready for the next one, an hour later on the same court.
    expect(c.one()).toMatchObject({ time: '10:00 AM', court: '6', opponent: '' });
    c.setOne('time', '1015');
    expect(c.one().time).toBe('10:15 AM');
    c.setOne('kind', 'work');
    await c.addOne();
    expect(c.error()).toMatch(/teams/);
  });

  it('fills a 4-team pool: the matches we play and work, timed an hour apart', async () => {
    const { store, c } = sheet({}, 'pool');
    c.setPool('court', '6'); c.setPool('name', 'Pool 7');
    ['Lakeside 13 Gold', '', 'Coastal 13 Red', 'Metro 13 Black'].forEach((n, i) => { if (n) c.setName(i + 1, n); });
    expect(c.poolRows().map((r) => `${r.time} ${r.kind} ${r.text}`)).toEqual([
      '8:00 AM work Lakeside 13 Gold v Coastal 13 Red', '9:00 AM play vs Metro 13 Black', '11:00 AM play vs Coastal 13 Red', '1:00 PM play vs Lakeside 13 Gold'
    ]);
    await c.addPool();
    expect(store.addMatches).toHaveBeenCalledWith('wc', {
      date: '2026-12-12',
      play: [
        { time: '9:00 AM', court: '6', opponent: 'Metro 13 Black', format: 2, matchNo: '2', pool: '7' },
        { time: '11:00 AM', court: '6', opponent: 'Coastal 13 Red', format: 2, matchNo: '4', pool: '7' },
        { time: '1:00 PM', court: '6', opponent: 'Lakeside 13 Gold', format: 2, matchNo: '6', pool: '7' }
      ],
      work: [{ time: '8:00 AM', court: '6', matchNo: '1', teams: ['Lakeside 13 Gold', 'Coastal 13 Red'], pool: '7' }]
    }, expect.stringContaining('4 pool matches'));
  });

  it('asks for every team in the pool before adding', async () => {
    const { store, c } = sheet({}, 'pool');
    c.setName(1, 'Lakeside 13 Gold');
    await c.addPool();
    expect(c.error()).toMatch(/team 3, 4/);
    expect(store.addMatches).not.toHaveBeenCalled();
  });

  it('adds the next round with what happens if we win or lose', async () => {
    const { store, c } = sheet({}, 'round');
    c.setRound('court', '3'); c.setRound('time', '9:00 AM');
    expect(c.roundRows().map((r) => `${r.time} ${r.kind} ${r.text} (${r.note})`)).toEqual([
      '9:00 AM play Gold Quarterfinal (opponent TBD)', '10:00 AM play Gold Semifinal (if we win)', '10:00 AM work Work: Gold Quarterfinal (if we lose)'
    ]);
    await c.addRound();
    expect(store.addMatches).toHaveBeenCalledWith('wc', {
      date: '2026-12-12',
      play: [
        { time: '9:00 AM', court: '3', opponent: undefined, format: 3, round: 'Gold Quarterfinal' },
        { time: '10:00 AM', court: '3', format: 3, round: 'Gold Semifinal', ifWe: 'win', after: '#0' }
      ],
      work: [{ time: '10:00 AM', court: '3', round: 'Gold Quarterfinal', ifWe: 'lose', after: '#0', teams: ['', ''] }]
    }, expect.any(String));
  });
});

describe('typing into the Matches table', () => {
  const day = '2026-12-12';
  const doc: MatchDoc = {
    matches: {
      [`${day}-1`]: { date: day, n: 1, time: '9:00 AM', court: '6', opponent: 'Metro 13 Black', format: 2, sets: [], result: '' },
      '2026-12-13-1': { date: '2026-12-13', n: 1, round: 'Gold Quarterfinal', format: 3, sets: [{ us: 20, them: 25 }, { us: 21, them: 25 }], result: 'L' },
      '2026-12-13-2': { date: '2026-12-13', n: 2, round: 'Gold Semifinal', ifWe: 'win', after: '2026-12-13-1', format: 3, sets: [], result: '' }
    }
  };
  function table() {
    const store = fakeStore(doc);
    const f = TestBed.createComponent(Matches);
    f.componentRef.setInput('event', event);
    f.detectChanges();
    return { store, f, c: f.componentInstance, el: f.nativeElement as HTMLElement };
  }
  const input = (v: string) => ({ target: Object.assign(document.createElement('input'), { value: v }) }) as unknown as Event;

  it('works out the rows once per change, not on every redraw while typing', () => {
    const { c, f } = table();
    const rows = c.view().days[0].rows;
    const before = c.rowsFor(day);
    expect(before.length).toBeGreaterThan(0);
    c.toggleEdit(day, rows);
    f.detectChanges();
    const editing = c.editRowsFor(day);
    c.cellState.set({ x: '✓ Saved' });
    c.planForm.set({ what: 'Gold', from: '', to: '' });
    f.detectChanges();
    expect(c.rowsFor(day)).toBe(before);
    expect(c.editRowsFor(day)).toBe(editing);
    expect(editing.map((x) => x.key)).toEqual(c.editRows(day).map((x) => x.key));
    expect(c.editRowsFor('2099-01-01')).toEqual([]);
  });

  it('guesses the next row from the one above and saves a new row with those guesses', async () => {
    const { store, c } = table();
    const rows = c.view().days[0].rows;
    c.toggleEdit(day, rows);
    const er = c.editRows(day);
    expect(er[1].guess).toEqual({ time: '10:00 AM', court: '6' });
    await c.cellPlay(day, er[1].row!, 'opponent', input('Coastal 13 Red'), er[1].guess);
    expect(store.saveMatchSchedule).toHaveBeenCalledWith('wc', `${day}-2`, { opponent: 'Coastal 13 Red', time: '10:00 AM', court: '6', format: 2 });
    expect(c.cellState()[`${day}-2`]).toBe('✓ Saved');
  });

  it('reads quick times, refuses ones it can’t, and turns “Team v Team” into a match we work', async () => {
    const { store, c } = table();
    const rows = c.view().days[0].rows;
    c.toggleEdit(day, rows);
    const r1 = c.editRows(day)[0];
    const ev = input('930');
    await c.cellPlay(day, r1.row!, 'time', ev, r1.guess);
    expect((ev.target as HTMLInputElement).value).toBe('9:30 AM');
    expect(store.saveMatchSchedule).toHaveBeenCalledWith('wc', `${day}-1`, { time: '9:30 AM' });
    await c.cellPlay(day, r1.row!, 'time', input('soon'), r1.guess);
    expect(c.cellState()[`${day}-1`]).toMatch(/like 8:00/);
    await c.cellPlay(day, r1.row!, 'opponent', input('Lakeside 13 Gold v Coastal 13 Red'), r1.guess);
    expect(store.saveWorkQuiet).toHaveBeenCalledWith('wc', 'new', { date: day, teams: ['Lakeside 13 Gold', 'Coastal 13 Red'], time: '9:00 AM', court: '6' });
    expect(store.clearMatch).toHaveBeenCalledWith('wc', `${day}-1`);
  });

  it('labels bracket rows and fades the one that didn’t happen', async () => {
    const { f, el } = table();
    await settle(); f.detectChanges();
    const text = el.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('Gold Semifinal');
    expect(text).toContain('If we win the Gold Quarterfinal');
    expect(text).toContain("Didn't happen");
    expect(el.querySelectorAll('tr.mt-gone').length).toBe(1);
  });
});

describe('match numbers and deleting', () => {
  const day = '2026-12-12';
  const doc: MatchDoc = {
    matches: {
      [`${day}-1`]: { date: day, n: 1, time: '9:00 AM', opponent: 'Metro 13 Black', matchNo: '2', pool: '7', format: 2, sets: [], result: '', updatedAt: 'a' },
      [`${day}-2`]: { date: day, n: 2, time: '11:00 AM', opponent: 'Coastal 13 Red', matchNo: '4', pool: '7', format: 2, sets: [{ us: 25, them: 20 }, { us: 25, them: 22 }], result: 'W', updatedAt: 'b' },
      [`${day}-3`]: { date: day, n: 3, time: '1:00 PM', opponent: 'Lakeside 13 Gold', matchNo: '4', pool: '7', format: 2, sets: [], result: '', updatedAt: 'c' }
    },
    work: { w1: { id: 'w1', date: day, time: '8:00 AM', matchNo: '1', pool: '7', teams: ['Lakeside 13 Gold', 'Coastal 13 Red'], group: 'A' } }
  };
  function table() {
    const store = fakeStore(doc);
    const f = TestBed.createComponent(Matches);
    f.componentRef.setInput('event', event);
    f.detectChanges();
    return { store, f, c: f.componentInstance, el: f.nativeElement as HTMLElement };
  }
  const input = (v: string) => ({ target: Object.assign(document.createElement('input'), { value: v }) }) as unknown as Event;

  it('shows the pool sheet number on every row and flags a number used twice', async () => {
    const { f, el, c } = table();
    await settle(); f.detectChanges();
    const nos = [...el.querySelectorAll('.mt-table:not(.mt-edit) tbody tr:not(.mt-phase)')].slice(0, 4).map((tr) => tr.querySelector('.mt-no')?.textContent?.trim());
    expect(nos).toEqual(['M1', 'M2', 'M4', 'M4']);
    expect([...c.dupes()[day]].sort()).toEqual([`${day}-2`, `${day}-3`]);
  });

  it('reads “P8 6” as pool and number when typed into the table', async () => {
    const { store, c } = table();
    const rows = c.view().days[0].rows;
    c.toggleEdit(day, rows);
    const r3 = c.editRows(day).find((x) => x.key === `${day}-3`)!;
    await c.cellPlay(day, r3.row!, 'matchNo', input('P8 6'), r3.guess);
    expect(store.saveMatchSchedule).toHaveBeenCalledWith('wc', `${day}-3`, { matchNo: '6', pool: '8' });
  });

  it('deletes after 10 seconds unless undone, and asks first when the match has a score', async () => {
    vi.useFakeTimers();
    try {
      const { store, c } = table();
      const rows = c.view().days[0].rows;
      c.toggleEdit(day, rows);
      const list = c.editRows(day);
      const plain = list.find((x) => x.key === `${day}-3`)!;
      c.askDelete(plain, day);
      expect(c.pendingDel()[plain.key].label).toContain('vs Lakeside 13 Gold');
      c.undoDelete(plain.key);
      await vi.advanceTimersByTimeAsync(11_000);
      expect(store.deleteMatch).not.toHaveBeenCalled();
      c.askDelete(plain, day);
      await vi.advanceTimersByTimeAsync(11_000);
      expect(store.deleteMatch).toHaveBeenCalledWith('wc', `${day}-3`, 'keep');
      const scored = list.find((x) => x.key === `${day}-2`)!;
      c.askDelete(scored, day);
      expect(c.confirmDel()?.text).toMatch(/has a score/);
      expect(c.pendingDel()[scored.key]).toBeUndefined();
      c.queueDelete(scored, day, 'keep');
      // Done goes through at once.
      c.toggleEdit(day, rows);
      await vi.advanceTimersByTimeAsync(0);
      expect(store.deleteMatch).toHaveBeenCalledWith('wc', `${day}-2`, 'keep');
      const w = list.find((x) => x.key === 'w1')!;
      c.toggleEdit(day, rows);
      c.queueDelete(w, day, 'keep');
      c.ngOnDestroy();
      await vi.advanceTimersByTimeAsync(0);
      expect(store.deleteWork).toHaveBeenCalledWith('wc', 'w1');
    } finally { vi.useRealTimers(); }
  });
});
