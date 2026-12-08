import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Subject } from 'rxjs';
import { ApiService } from '../../core/api.service';
import type { CommsHealth, CommsPage } from '../../core/models';
import { TeamStore } from '../../core/team-store';
import { Communications } from './communications';

describe('Communications: delivery health', () => {
  const page: CommsPage = { timeZone: 'America/New_York', pauseUntil: null, messages: [], upcoming: [], catalog: [] };
  const health: CommsHealth = {
    since: '2026-09-24', sent: 418, delivered: 412, bounced: 6, complained: 0, families: 18, familiesOpening: 16, turnedOff: 1, opensSince: '2026-10-01', count: 3,
    attention: [
      { kind: 'bounced', email: 'd.torres@gmial.com', who: 'Dana Torres', invite: true, bounces: 6, since: '2026-10-04T12:00:00Z', suggest: 'gmail.com', detail: '' },
      { kind: 'unreachable', family: 'Kim family', pid: 'p3', why: 'Turned off team email, so they only see changes when they open Teem Hub.' },
      { kind: 'notOpening', families: [{ family: 'Parker family', pid: 'p1', emails: 5, lastOpen: '' }] }
    ],
    messages: [
      { id: 'availability', label: 'Availability reminder', sent: 21, delivered: 21, opened: 18, bounced: 0, complained: 0, next: 17, nextLabel: 'answered', off: 0 },
      { id: 'invite', label: 'Team invites', sent: 3, delivered: 2, opened: 2, bounced: 1, complained: 0, next: 0, nextLabel: '', off: null }
    ]
  };
  const settle = async () => { await new Promise((r) => setTimeout(r, 0)); TestBed.tick(); };

  it('shows the tiles, what needs attention and each message’s numbers', async () => {
    TestBed.configureTestingModule({
      imports: [Communications],
      providers: [
        provideRouter([]),
        { provide: ApiService, useValue: { comms: () => Promise.resolve(page), commsHealth: () => Promise.resolve(health) } },
        { provide: TeamStore, useValue: { teamId: signal('t13'), changed: new Subject<string[]>() } }
      ]
    });
    const f = TestBed.createComponent(Communications);
    f.detectChanges();
    await settle();
    const el = f.nativeElement as HTMLElement;
    const tab = [...el.querySelectorAll<HTMLButtonElement>('nav .chip')].find((b) => b.textContent!.includes('Delivery health'))!;
    expect(tab.textContent!.replace(/\s+/g, ' ').trim()).toBe('Delivery health · 3');
    tab.click();
    await settle();
    const text = el.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('412 of 418');
    expect(text).toContain('16 of 18');
    expect(text).toContain('6 emails bounced since Oct 4. Did you mean gmail.com?');
    expect(text).toContain('Kim family');
    expect(text).toContain('1 family hasn’t opened team email in 4 weeks');
    expect(text).not.toContain('Parker family');
    el.querySelector<HTMLButtonElement>('.health-item .link-btn')!.click();
    await settle();
    expect(el.textContent).toContain('Parker family: 5 emails since the start');
    const rows = [...el.querySelectorAll('.health-table tbody tr')].map((r) => [...r.children].map((c) => c.textContent!.replace(/\s+/g, ' ').trim()));
    expect(rows).toEqual([
      ['Availability reminder', '21', '21', '86%', '17 answered', '0'],
      ['Team invites', '3', '2 · 1 bounced', '100%', '–', 'Always sent']
    ]);
  });
});

describe('Communications: what’s included and Send now', () => {
  const weekly = {
    id: 'weekly', label: 'Weekly at-a-glance', help: 'The week ahead.', schedule: 'on Sundays at 6:00 PM', reach: 3,
    config: {
      timing: { kind: 'weekly' as const, day: 0, time: '18:00' },
      audience: [{ key: 'parent', label: 'Families', on: true }, { key: 'staff', label: 'Staff', on: true }], rules: [],
      sections: [
        { key: 'note', label: 'A note from the coaches', on: false, help: 'At the top.' },
        { key: 'week', label: 'This week', on: true, help: 'Every date.', fixed: true },
        { key: 'results', label: 'Last weekend’s results', on: false, help: 'Won and lost.' }
      ]
    },
    settings: { on: true, kind: 'weekly', day: 0, time: '18:00', days: 0, audience: { parent: true, staff: true }, rules: {}, sections: { note: false, week: true, results: false } }
  };
  const page: CommsPage = {
    timeZone: 'America/New_York', pauseUntil: null, messages: [weekly], upcoming: [], catalog: [],
    recent: [{ at: '2026-11-03T15:00:00Z', msg: 'weekly', label: 'Weekly at-a-glance', queued: 3, manual: true, byName: 'Sam Owner' }]
  };
  const settle = async () => { await new Promise((r) => setTimeout(r, 0)); TestBed.tick(); };

  function setUp(api: Record<string, unknown>) {
    TestBed.configureTestingModule({
      imports: [Communications],
      providers: [
        provideRouter([]),
        { provide: ApiService, useValue: { comms: () => Promise.resolve(structuredClone(page)), commsHealth: () => new Promise(() => {}), ...api } },
        { provide: TeamStore, useValue: { teamId: signal('t13'), changed: new Subject<string[]>() } }
      ]
    });
    const f = TestBed.createComponent(Communications);
    f.detectChanges();
    return f;
  }

  it('turns sections on and off, writes a note, and previews the unsaved settings as family or staff', async () => {
    const previews: any[] = [];
    const saves: any[] = [];
    const f = setUp({
      previewComms: (_t: string, _m: string, req: any) => { previews.push(req); return Promise.resolve({ subject: 'Your week', html: '<p>hi</p>', text: '', empty: false, sendDate: '', family: 'Maya' }); },
      saveComms: (_t: string, v: any) => { saves.push(v); return Promise.resolve({}); }
    });
    await settle();
    const el = f.nativeElement as HTMLElement;
    const boxes = [...el.querySelectorAll<HTMLInputElement>('.comms-section input')];
    expect(boxes.map((b) => [b.checked, b.disabled])).toEqual([[false, false], [true, true], [false, false]]);
    boxes[0].click();
    await settle();
    const note = el.querySelector<HTMLTextAreaElement>('#weekly-note')!;
    note.value = 'Bring a jacket!';
    note.dispatchEvent(new Event('input'));
    boxes[2].click();
    await settle();
    [...el.querySelectorAll<HTMLButtonElement>('.comms-actions .link-btn')].find((b) => b.textContent!.trim() === 'Preview')!.click();
    await settle();
    expect(previews[0]).toMatchObject({ as: 'family', settings: { sections: { note: true, results: true }, note: 'Bring a jacket!' } });
    expect(el.textContent).toContain('with your unsaved changes');
    [...el.querySelectorAll<HTMLButtonElement>('.comms-as .chip')].find((b) => b.textContent!.includes('A coach'))!.click();
    await new Promise((r) => setTimeout(r, 450));
    await settle();
    expect(previews.at(-1)).toMatchObject({ as: 'staff' });
    el.querySelector<HTMLButtonElement>('.comms-save .btn.primary')!.click();
    await settle();
    expect(saves[0].messages.weekly).toMatchObject({ sections: { note: true, results: true }, note: 'Bring a jacket!' });
  });

  it('sends now to everyone the scheduled one would reach, and lists it under Recently sent', async () => {
    const sent: any[] = [];
    const f = setUp({
      sendNowPlan: () => Promise.resolve({
        targets: [{ key: 'weekly:2026-11-08', label: 'This week' }], target: 'weekly:2026-11-08', paused: false,
        plan: { reach: 3, already: 1, sentBefore: true, leftOut: { off: ['Ollie (Ella’s family)'], noEmail: [] }, scheduledAt: '2026-11-08T23:00:00Z', scheduledKey: 'weekly:2026-11-08' }
      }),
      sendNow: (_t: string, _m: string, v: any) => { sent.push(v); return Promise.resolve({ queued: 2, empty: 0, skipped: 'weekly:2026-11-08' }); }
    });
    await settle();
    const el = f.nativeElement as HTMLElement;
    [...el.querySelectorAll<HTMLButtonElement>('.comms-actions .link-btn')].find((b) => b.textContent!.includes('Send now'))!.click();
    await settle();
    const panel = el.querySelector('.send-now')!;
    const text = panel.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('Goes to 3 people');
    expect(text).toContain('turned it off: Ollie (Ella’s family)');
    expect(text).toContain('Skip the scheduled one on Sun, Nov 8 at 6:00 PM');
    panel.querySelectorAll<HTMLInputElement>('input[type=radio]')[1].click();
    await settle();
    const go = panel.querySelector<HTMLButtonElement>('.btn.primary')!;
    expect(go.textContent!.trim()).toBe('Send to 2 people');
    go.click();
    await settle();
    expect(sent[0]).toEqual({ target: 'weekly:2026-11-08', onlyNew: true, updated: false, skipNext: true });
    expect(el.textContent).toContain('Sent the weekly at-a-glance to 2 people');
    [...el.querySelectorAll<HTMLButtonElement>('nav .chip')].find((b) => b.textContent!.includes('Upcoming'))!.click();
    await settle();
    expect(el.textContent!.replace(/\s+/g, ' ')).toContain('3 emails · sent by Sam Owner');
  });

  it('previews the packet for a picked tournament, as a family or a coach, even when staff don’t get it', async () => {
    const packet = {
      ...weekly, id: 'packet', label: 'Tournament packet', config: { ...weekly.config, sections: [], audience: [{ key: 'parent', label: 'Families', on: true }, { key: 'staff', label: 'Staff', on: false }] },
      settings: { ...weekly.settings, audience: { parent: true, staff: false }, sections: {} }
    };
    const previews: any[] = [];
    page.messages = [weekly, packet];
    const f = setUp({
      sendNowPlan: () => Promise.resolve({ targets: [{ key: 'packet:a', label: 'Tournament packet: Winter Classic' }, { key: 'packet:b', label: 'Tournament packet: MLK Classic' }], target: 'packet:a', plan: null, paused: false }),
      previewComms: (_t: string, _m: string, req: any) => { previews.push(req); return Promise.resolve({ subject: 'Packet', html: '<p>hi</p>', text: '', empty: false, sendDate: '', family: 'Maya' }); }
    });
    page.messages = [weekly];
    await settle();
    const el = f.nativeElement as HTMLElement;
    const card = [...el.querySelectorAll<HTMLElement>('section.comms-msg')].find((c) => c.textContent!.includes('Tournament packet'))!;
    // Both controls show before the preview is opened.
    expect(card.querySelector('#packet-preview-target')).not.toBeNull();
    expect(card.querySelector('.comms-as')!.textContent).toContain('A coach');
    [...card.querySelectorAll<HTMLButtonElement>('.comms-actions .link-btn')].find((b) => b.textContent!.trim() === 'Preview')!.click();
    await settle(); await settle();
    expect(previews[0]).toMatchObject({ target: 'packet:a', as: 'family' });
    const sel = card.querySelector<HTMLSelectElement>('#packet-preview-target')!;
    expect([...sel.options].map((o) => o.textContent!.trim())).toEqual(['Winter Classic', 'MLK Classic']);
    sel.value = 'packet:b';
    sel.dispatchEvent(new Event('change'));
    [...card.querySelectorAll<HTMLButtonElement>('.comms-as .chip')].find((b) => b.textContent!.includes('A coach'))!.click();
    await new Promise((r) => setTimeout(r, 450));
    await settle();
    expect(previews.at(-1)).toMatchObject({ target: 'packet:b', as: 'staff' });
    expect(card.textContent).toContain('The MLK Classic packet as a coach would get it (staff aren’t getting it');
  });
});
