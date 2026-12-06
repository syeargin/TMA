import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ApiService } from '../../core/api.service';
import type { TextPlan } from '../../core/models';
import { TeamStore, textLine } from '../../core/team-store';
import { ToastService } from '../../core/toast.service';
import { TextFamilies } from './text-families';

beforeAll(() => {
  const proto = HTMLDialogElement.prototype as unknown as { showModal?: () => void; close?: () => void };
  if (typeof proto.showModal !== 'function') proto.showModal = function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
  if (typeof proto.close !== 'function') proto.close = function (this: HTMLDialogElement) { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
});
const settle = async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0)); TestBed.tick(); };

function setup(plan: Partial<TextPlan>) {
  const full: TextPlan = { live: true, allowed: true, text: "Teem Hub - 13 Navy: TODAY's practice (6:00 PM) is CANCELLED. teemhub.net/l/xxxxxx", reach: 12, left: 200, quiet: false, ...plan };
  const api = {
    previewScheduleText: vi.fn(() => Promise.resolve(full)),
    sendScheduleText: vi.fn(() => Promise.resolve({ texted: full.reach, held: full.quiet }))
  };
  const toast = { show: vi.fn() };
  TestBed.configureTestingModule({ providers: [
    { provide: ApiService, useValue: api }, { provide: ToastService, useValue: toast },
    { provide: TeamStore, useValue: { teamId: signal('t13') } }
  ] });
  const f = TestBed.createComponent(TextFamilies);
  f.componentRef.setInput('itemKey', 'prac1');
  f.componentRef.setInput('change', 'cancelled');
  f.componentRef.setInput('label', 'Mon, Dec 7 · Practice');
  f.componentRef.setInput('open', true);
  f.detectChanges();
  return { f, api, toast, el: f.nativeElement as HTMLElement };
}

describe('texting families about a date', () => {
  it('shows the text as it will arrive and who it reaches, then sends it', async () => {
    const { f, api, toast, el } = setup({});
    await settle(); f.detectChanges();
    expect(api.previewScheduleText).toHaveBeenCalledWith('t13', { key: 'prac1', change: 'cancelled', note: '' });
    const text = el.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain("TODAY's practice (6:00 PM) is CANCELLED.");
    expect(text).toContain('Goes to 12 people with text alerts on.');
    expect(text).toContain('200 texts left for the club this week.');
    const send = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Send text'))!;
    send.click();
    await settle();
    expect(api.sendScheduleText).toHaveBeenCalledWith('t13', { key: 'prac1', change: 'cancelled', note: '' });
    expect(toast.show).toHaveBeenCalledWith('Texted 12 people.');
  });

  it('says when it goes in quiet hours, and adds a note to the text', async () => {
    const { f, api, el } = setup({ quiet: true, sendsAt: '6:01 AM' });
    await settle(); f.detectChanges();
    expect(el.textContent).toContain('it goes at 6:01 AM');
    expect([...el.querySelectorAll('button')].some((b) => b.textContent?.includes('Text at 6:01 AM'))).toBe(true);
    f.componentInstance.setNote('  The gym lost power. ');
    expect(api.previewScheduleText).toHaveBeenLastCalledWith('t13', { key: 'prac1', change: 'cancelled', note: 'The gym lost power.' });
  });

  it("won't send when nobody has texts on or the week's texts are used", async () => {
    const { f, el } = setup({ reach: 0, reason: 'nobody' });
    await settle(); f.detectChanges();
    expect(el.textContent).toContain('Nobody on the team has text alerts on yet');
    expect([...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Send text'))!.disabled).toBe(true);
  });

  it('words the result of a send', () => {
    expect(textLine(1, false)).toBe('Texted 1 person.');
    expect(textLine(9, true)).toBe("Texts 9 people at 6:01 AM (it's quiet hours).");
    expect(textLine(0, false, 'cap')).toBe("Not texted: the club has used this week's texts.");
  });
});
