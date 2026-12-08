import { refText } from './share-ref-picture';

describe('ref jobs as text', () => {
  it('lists each match the group works, its jobs, who is off, and the link', () => {
    expect(refText({
      kicker: '13 Navy · Winter Classic', title: 'Group A ref jobs', when: 'Dec 12–13', link: 'https://teemhub.net/s/abc',
      matches: [
        { id: 'w1', date: '2026-12-12', label: 'M1', time: '8:00 AM', court: '6', teams: 'Aces v Bolts', jobs: [{ job: 'Scorebook', who: 'Ella (set 1), Maya (set 2)' }, { job: 'Scoreboard', who: 'Sofia' }] },
        { id: 'w2', date: '2026-12-12', label: '', time: '', court: '', teams: '', jobs: [] }
      ],
      off: ['Zoe']
    })).toBe([
      'Group A ref jobs · Dec 12–13', '',
      'M1 · 8:00 AM · Ct 6 (Aces v Bolts)', 'Scorebook: Ella (set 1), Maya (set 2)', 'Scoreboard: Sofia', '',
      'Time TBD', 'Jobs not assigned yet', '',
      'Off: Zoe', 'Be at the court 10 minutes early.', 'https://teemhub.net/s/abc'
    ].join('\n'));
  });
});
