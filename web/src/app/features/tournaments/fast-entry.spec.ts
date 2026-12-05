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
    c.setPool('court', '6');
    ['Lakeside 13 Gold', '', 'Coastal 13 Red', 'Metro 13 Black'].forEach((n, i) => { if (n) c.setName(i + 1, n); });
    expect(c.poolRows().map((r) => `${r.time} ${r.kind} ${r.text}`)).toEqual([
      '8:00 AM work Lakeside 13 Gold v Coastal 13 Red', '9:00 AM play vs Metro 13 Black', '11:00 AM play vs Coastal 13 Red', '1:00 PM play vs Lakeside 13 Gold'
    ]);
    await c.addPool();
    expect(store.addMatches).toHaveBeenCalledWith('wc', {
      date: '2026-12-12',
      play: [
        { time: '9:00 AM', court: '6', opponent: 'Metro 13 Black', format: 2 },
        { time: '11:00 AM', court: '6', opponent: 'Coastal 13 Red', format: 2 },
        { time: '1:00 PM', court: '6', opponent: 'Lakeside 13 Gold', format: 2 }
      ],
      work: [{ time: '8:00 AM', court: '6', matchNo: '1', teams: ['Lakeside 13 Gold', 'Coastal 13 Red'] }]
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
      '9:00 AM play Gold Quarterfinal (opponent TBD)', '10:00 AM play Gold Semifinal (if we win)', '10:00 AM work Work: Gold Quarterfinal (if we lose · teams TBD)'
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

  it('guesses the next row from the one above and saves a new row with those guesses', async () => {
    const { store, c } = table();
    const rows = c.view().days[0].rows;
    c.toggleEdit(day, rows);
    const er = c.editRows(day, rows);
    expect(er[1].guess).toEqual({ time: '10:00 AM', court: '6' });
    await c.cellPlay(day, er[1].row!, 'opponent', input('Coastal 13 Red'), er[1].guess);
    expect(store.saveMatchSchedule).toHaveBeenCalledWith('wc', `${day}-2`, { opponent: 'Coastal 13 Red', time: '10:00 AM', court: '6', format: 2 });
    expect(c.cellState()[`${day}-2`]).toBe('✓ Saved');
  });

  it('reads quick times, refuses ones it can’t, and turns “Team v Team” into a match we work', async () => {
    const { store, c } = table();
    const rows = c.view().days[0].rows;
    c.toggleEdit(day, rows);
    const r1 = c.editRows(day, rows)[0];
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
