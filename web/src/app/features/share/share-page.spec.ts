import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { ApiError } from '../../core/api.service';
import { SharePage } from './share-page';

const settle = async () => { await new Promise((r) => setTimeout(r, 0)); TestBed.tick(); };

function setUp(api: Record<string, unknown>) {
  TestBed.configureTestingModule({ imports: [SharePage], providers: [provideRouter([]), { provide: ApiService, useValue: api }] });
  const f = TestBed.createComponent(SharePage);
  f.componentRef.setInput('code', 'abcdefghijklmnopqrstuv');
  f.detectChanges();
  return f;
}

describe('SharePage', () => {
  it('shows the tournament for friends and family: next match, today first, results and reffing', async () => {
    const f = setUp({ publicShare: () => Promise.resolve({
      kind: 'tournament', over: false, team: '13 Navy', club: 'A5', title: 'Winter Classic', date: '2026-12-12', endDate: '2026-12-13', updatedAt: '',
      place: { venue: 'Eastside Sports Center', address: '1200 Morse Rd', city: 'Columbus', map: 'https://www.google.com/maps/search/?api=1&query=x' },
      record: { won: 1, lost: 0 }, next: 'm2', roster: [], works: true, results: true, today: '2026-12-13',
      days: [
        { date: '2026-12-12', pool: 'A', rows: [{ id: 'm1', work: false, label: 'M2', time: '9:00 AM', court: '6', date: '2026-12-12', text: 'vs Spikes 13', result: 'W', score: '25–20, 25–18' }] },
        { date: '2026-12-13', pool: '', rows: [
          { id: 'w1', work: true, label: 'M1', time: '8:00 AM', court: '4', date: '2026-12-13', text: 'Aces v Bolts' },
          { id: 'm2', work: false, label: '', time: '10:00 AM', court: '4', date: '2026-12-13', text: 'Gold Semifinal', ifWe: 'win' }
        ] }
      ]
    }) });
    await settle();
    const flat = (f.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');
    expect((f.nativeElement as HTMLElement).querySelector('.share-next-t')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('10:00 AM · Court 4');
    expect(flat).toContain('1–0 so far');
    expect(flat).toContain('Team works: Aces v Bolts');
    expect(flat).toContain('Reffing');
    expect(flat).toContain('If we win');
    expect(flat).not.toContain('vs Spikes 13'); // Sunday shows first: it's today
    expect((f.nativeElement as HTMLElement).querySelector('a[href^="https://www.google.com/maps"]')!.getAttribute('rel')).toContain('noreferrer');
  });

  it('shows a group’s ref jobs by player, one job per line, and by match', async () => {
    const f = setUp({ publicShare: () => Promise.resolve({
      kind: 'ref', over: false, team: '13 Navy', club: '', title: 'Winter Classic', date: '2026-12-12', endDate: '2026-12-12', updatedAt: '', group: 'A', groupLabel: 'Group A',
      matches: [{ id: 'w1', date: '2026-12-12', label: 'M1', time: '8:00 AM', court: '6', teams: 'Aces v Bolts', jobs: [{ job: 'Scorebook', who: 'Ella (set 1), Maya (set 2)' }] }],
      players: [{ first: 'Maya', items: [{ what: 'Line judge, set 1 · Scorebook, set 2', where: 'M1 · 8:00 AM · Ct 6' }] }], off: ['Zoe']
    }) });
    await settle();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('h1')!.textContent).toContain('Ref jobs · Group A');
    expect([...el.querySelectorAll('.share-who')[0].querySelectorAll(':scope > div > div > div')].map((d) => d.textContent!.trim()).slice(0, 2)).toEqual(['Line judge, set 1', 'Scorebook, set 2']);
    expect(el.textContent).toContain('Zoe');
    [...el.querySelectorAll<HTMLButtonElement>('.chip')].find((b) => b.textContent!.includes('By match'))!.click();
    await settle();
    expect([...el.querySelectorAll('.share-job')].map((j) => [...j.children].map((c) => c.textContent!.trim()))).toEqual([['Scorebook', 'Ella (set 1), Maya (set 2)']]);
  });

  it('says when a link was turned off', async () => {
    const f = setUp({ publicShare: () => Promise.reject(new ApiError(404, { message: 'gone' })) });
    await settle();
    expect((f.nativeElement as HTMLElement).textContent).toContain('This link was turned off or replaced');
  });
});
