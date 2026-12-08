import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { DAY_NAMES, timeLabel } from '@shared/messages';
import { ApiService } from '../../core/api.service';
import type { CommsHealth, CommsMessage, CommsPage, HealthAttention, MessageHealth, MessageSettings, SendNowPlan, SentLog, UpcomingSend } from '../../core/models';
import { TeamStore } from '../../core/team-store';
import { Messages } from '../../shared/messages';
import { Page } from '../../shared/page';

type Draft = CommsMessage['settings'];

/** Half-hour steps from 6 AM to 9 PM. */
const TIMES = Array.from({ length: 31 }, (_, i) => {
  const m = 6 * 60 + i * 30;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
});
const ZONES = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu'];
const ZONE_LABELS: Record<string, string> = {
  'America/New_York': 'Eastern', 'America/Chicago': 'Central', 'America/Denver': 'Mountain', 'America/Phoenix': 'Arizona',
  'America/Los_Angeles': 'Pacific', 'America/Anchorage': 'Alaska', 'Pacific/Honolulu': 'Hawaii'
};

/** Team settings → Communications: which scheduled emails go out, when, to whom, and what's coming up. */
@Component({
  selector: 'th-communications',
  imports: [Messages, RouterLink],
  templateUrl: './communications.html'
})
export class Communications extends Page {
  readonly store = inject(TeamStore);
  private readonly api = inject(ApiService);
  private readonly sanitizer = inject(DomSanitizer);

  readonly page = signal<CommsPage | null>(null);
  readonly tab = signal<'messages' | 'upcoming' | 'health'>('messages');
  readonly health = signal<CommsHealth | null>(null);
  readonly showQuiet = signal(false);
  readonly drafts = signal<Record<string, Draft>>({});
  readonly timeZone = signal('America/New_York');
  readonly pauseUntil = signal('');
  readonly dirty = signal(false);
  readonly preview = signal<{ msg: string; html: SafeHtml; subject: string; note: string } | null>(null);
  /** Only which message is previewed, so a new preview doesn't load another. */
  private readonly previewMsg = computed(() => this.preview()?.msg);
  /** Who the preview is shown as: a family, or a staff member. */
  readonly viewAs = signal<Record<string, 'family' | 'staff'>>({});
  asOf(id: string) { return this.viewAs()[id] ?? 'family'; }
  /** The upcoming tournaments the packet preview can be shown for, and the one picked. */
  readonly previewTargets = signal<{ key: string; label: string }[]>([]);
  readonly previewTarget = signal('');
  /** The Send now panel, open under one message. */
  readonly sending = signal<{
    msg: string; plan: SendNowPlan | null; target: string; onlyNew: boolean; updated: boolean; skipNext: boolean; loading: boolean;
  } | null>(null);
  /** The scheduled messages, the ones that can be sent now. */
  readonly scheduled = ['weekly', 'staffDigest', 'packet', 'availability', 'dues'];
  private previewTimer: ReturnType<typeof setTimeout> | undefined;
  /** The request behind the preview on screen, so the same one isn't loaded twice. */
  private shown = '';
  /** The message whose preview was last asked for: a slower answer for another one is dropped. */
  private wanted = '';

  readonly days = DAY_NAMES.map((label, i) => ({ value: i, label }));
  readonly times = TIMES.map((value) => ({ value, label: timeLabel(value) }));
  readonly zones = computed(() => {
    const z = this.timeZone();
    return [...new Set([...ZONES, z])].map((value) => ({ value, label: ZONE_LABELS[value] ? `${ZONE_LABELS[value]} (${value})` : value }));
  });
  readonly groups = computed(() => {
    const all = this.page()?.messages ?? [];
    const pick = (ids: string[]) => all.filter((m) => ids.includes(m.id));
    return [
      { title: 'Every week', sub: 'A summary on the day and time you choose.', messages: pick(['weekly', 'staffDigest']) },
      { title: 'Reminders', sub: 'A set number of days before a tournament, an event or a due date.', messages: pick(['packet', 'availability', 'dues']) },
      { title: 'When something happens', sub: 'Sent right away.', messages: pick(['payment', 'announcement', 'change', 'feedAlert']) }
    ].filter((g) => g.messages.length);
  });
  readonly later = computed(() => (this.page()?.catalog ?? []).filter((m) => !m.live && !m.required));
  readonly always = computed(() => (this.page()?.catalog ?? []).filter((m) => m.required).map((m) => m.label));
  readonly upcomingCount = computed(() => (this.page()?.upcoming ?? []).filter((u) => !u.skipped && !u.paused).length);

  constructor() {
    super();
    void this.load();
    // Someone else saved: reload, unless there are unsaved changes here.
    this.store.changed.pipe(takeUntilDestroyed()).subscribe((c) => { if ((c.includes('settings') || c.includes('*')) && !this.dirty()) void this.load(); });
    // The open preview follows the settings being edited, a moment after the last change.
    effect(() => {
      const open = this.previewMsg();
      const d = open ? this.drafts()[open] : undefined;
      this.viewAs();
      this.previewTarget();
      if (!open || !d) return;
      untracked(() => {
        clearTimeout(this.previewTimer);
        this.previewTimer = setTimeout(() => { void this.loadPreview(open); }, 400);
      });
    });
  }

  async load() {
    void this.loadHealth();
    try {
      const p = await this.api.comms(this.store.teamId());
      this.page.set(p);
      this.drafts.set(Object.fromEntries(p.messages.map((m) => [m.id, structuredClone(m.settings)])));
      this.timeZone.set(p.timeZone);
      this.pauseUntil.set(p.pauseUntil ?? '');
      this.dirty.set(false);
      if (p.messages.some((m) => m.id === 'packet')) void this.loadTargets();
    } catch (err) { this.error.set((err as Error).message); }
  }

  /** The upcoming tournaments the packet can be previewed for. */
  async loadTargets() {
    try {
      const plan = await this.api.sendNowPlan(this.store.teamId(), 'packet');
      this.previewTargets.set(plan.targets);
      if (!plan.targets.some((t) => t.key === this.previewTarget())) this.previewTarget.set(plan.target ?? '');
    } catch { /* the picker stays hidden */ }
  }

  /** Picking who to preview as, or which tournament, opens that message's preview. */
  setViewAs(m: CommsMessage, as: 'family' | 'staff') {
    this.viewAs.set({ ...this.viewAs(), [m.id]: as });
    if (this.preview()?.msg !== m.id) void this.showPreview(m);
  }
  pickTarget(m: CommsMessage, key: string) {
    this.previewTarget.set(key);
    if (this.preview()?.msg !== m.id) void this.showPreview(m);
  }

  /** Delivery health loads on its own, so a slow or failed load never holds up the settings. */
  async loadHealth() {
    try { this.health.set(await this.api.commsHealth(this.store.teamId())); }
    catch (err) { console.warn('delivery health', err); }
  }

  /** "Mar 4" for the dates on the Delivery health tab. */
  day(iso: string) {
    return iso ? new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '';
  }
  openRate(m: MessageHealth) { return m.delivered ? `${Math.round((100 * m.opened) / m.delivered)}%` : '–'; }
  nextOf(m: MessageHealth) { return m.nextLabel ? `${m.next} ${m.nextLabel}` : '–'; }
  bounced(a: HealthAttention) { return a.kind === 'bounced' ? a : null; }
  complained(a: HealthAttention) { return a.kind === 'complained' ? a : null; }
  unreachable(a: HealthAttention) { return a.kind === 'unreachable' ? a : null; }
  quiet(a: HealthAttention) { return a.kind === 'notOpening' ? a : null; }

  draft(id: string): Draft { return this.drafts()[id]; }
  private change(id: string, fn: (d: Draft) => void) {
    const next = structuredClone(this.drafts());
    fn(next[id]);
    this.drafts.set(next);
    this.dirty.set(true);
  }
  setOn(id: string, on: boolean) { this.change(id, (d) => (d.on = on)); }
  setDay(id: string, v: string) { this.change(id, (d) => (d.day = Number(v))); }
  setTime(id: string, v: string) { this.change(id, (d) => (d.time = v)); }
  setDays(id: string, v: string) { this.change(id, (d) => (d.days = Math.min(14, Math.max(1, Math.round(Number(v) || 1))))); }
  whatOf(m: CommsMessage) { return m.config.timing.kind === 'before' ? m.config.timing.what : ''; }
  whenOf(m: CommsMessage) { return m.config.timing.kind === 'event' ? m.config.timing.when : ''; }
  setAudience(id: string, key: string, on: boolean) { this.change(id, (d) => (d.audience[key] = on)); }
  setRule(id: string, key: string, on: boolean) { this.change(id, (d) => (d.rules[key] = on)); }
  setSection(id: string, key: string, on: boolean) { this.change(id, (d) => (d.sections = { ...d.sections, [key]: on })); }
  setField(id: string, key: string, on: boolean) { this.change(id, (d) => (d.fields = { ...d.fields, [key]: on })); }
  setNote(id: string, v: string) { this.change(id, (d) => (d.note = v.slice(0, 1000))); }
  /** Staff can be shown the preview when the message goes to them. */
  staffGetIt(m: CommsMessage) { return m.id !== 'staffDigest' && !!this.draft(m.id)?.audience['staff']; }
  /** The weekly email and the packet can be previewed as a family or as a coach. */
  canViewAs(m: CommsMessage) { return m.id === 'weekly' || m.id === 'packet'; }
  /** "Winter Classic" from "Tournament packet: Winter Classic". */
  targetName(label: string) { return label.replace(/^[^:]+: /, ''); }
  setZone(v: string) { this.timeZone.set(v); this.dirty.set(true); }
  setPause(v: string) { this.pauseUntil.set(v); this.dirty.set(true); }
  /** Times the catalog offers, plus a saved one that isn't on the half hour. */
  timesFor(id: string) {
    const t = this.draft(id)?.time;
    return t && !TIMES.includes(t) ? [{ value: t, label: timeLabel(t) }, ...this.times] : this.times;
  }

  save() {
    return this.run(async () => {
      // Only what each message uses: event messages have no day or time.
      const messages = Object.fromEntries(Object.entries(this.drafts()).map(([id, d]) => {
        const kind = this.page()?.messages.find((m) => m.id === id)?.config.timing.kind;
        const base = this.body(d);
        return [id, kind === 'weekly' ? { ...base, day: d.day, time: d.time } : kind === 'before' ? { ...base, days: d.days, time: d.time } : base];
      }));
      await this.api.saveComms(this.store.teamId(), { messages, timeZone: this.timeZone(), pauseUntil: this.pauseUntil() || null });
      await this.load();
      this.notice.set('Saved. The Upcoming tab shows what goes out next.');
    });
  }

  /** What's saved for a message (event messages have no day or time). */
  private body(d: Draft): MessageSettings {
    return { on: d.on, audience: d.audience, rules: d.rules, ...(d.sections ? { sections: d.sections } : {}), ...(d.fields ? { fields: d.fields } : {}), note: d.note ?? '' };
  }

  cancel() { void this.load(); }

  skip(u: UpcomingSend) {
    return this.run(async () => {
      await this.api.skipSend(this.store.teamId(), u.key, !u.skipped);
      await this.load();
      this.notice.set(u.skipped ? `${u.label} on ${this.sendDay(u)} will go out again.` : `Skipped the ${u.label} on ${this.sendDay(u)}. The ones after it still go.`);
    });
  }

  async showPreview(m: CommsMessage) {
    if (this.preview()?.msg === m.id) { this.preview.set(null); this.wanted = ''; return; }
    this.wanted = m.id;
    if (m.id === 'packet' && !this.previewTargets().length) await this.loadTargets();
    await this.loadPreview(m.id);
  }

  /** The next email as it would go with the settings on screen (saved or not). */
  async loadPreview(id: string) {
    const m = this.page()?.messages.find((x) => x.id === id);
    if (!m) return;
    this.error.set('');
    const as = this.canViewAs(m) ? this.asOf(m.id) : 'family';
    const target = m.id === 'packet' ? this.previewTarget() : '';
    const req = { settings: this.body(this.draft(m.id)), as, ...(target ? { target } : {}) };
    const key = JSON.stringify([id, req]);
    if (key === this.shown && this.preview()?.msg === id) return;
    try {
      const r = await this.api.previewComms(this.store.teamId(), m.id, req);
      this.shown = key;
      const who = m.id === 'staffDigest' ? 'as a staff member with every included role would get it'
        : m.id === 'payment' || m.id === 'announcement' || m.id === 'change' || m.id === 'feedAlert' ? 'with made-up details, in your team’s name'
        : as === 'staff' ? `as a coach would get it${this.staffGetIt(m) ? '' : ' (staff aren’t getting it as it’s set up now)'}` : `as ${r.family || 'the first'}'s family would get it`;
      const emptyNote = m.id === 'availability' ? ` ${r.family || 'This family'} has already answered, so they wouldn’t get one.` : ' Nothing is scheduled that week, so with "Skip the week" on it wouldn’t be sent.';
      const what = target ? `The ${this.targetName(this.previewTargets().find((x) => x.key === target)?.label ?? '')} packet` : `The next ${m.label.toLowerCase()}`;
      const note = `${what} ${who}${this.dirty() ? ', with your unsaved changes' : ''}.${r.empty ? emptyNote : ''}`;
      // A newer request may have moved the preview to another message meanwhile.
      if (this.wanted !== m.id) return;
      this.preview.set({ msg: m.id, html: this.sanitizer.bypassSecurityTrustHtml(r.html), subject: r.subject, note });
    } catch (err) { this.error.set((err as Error).message); }
  }

  test(m: CommsMessage) {
    return this.run(async () => {
      const r = await this.api.testComms(this.store.teamId(), m.id, {
        settings: this.body(this.draft(m.id)), as: this.canViewAs(m) ? this.asOf(m.id) : 'family',
        ...(m.id === 'packet' && this.previewTarget() ? { target: this.previewTarget() } : {})
      });
      this.notice.set(`Sent this week’s ${m.label.toLowerCase()} to ${r.to}, as one person on the team would get it.`);
    });
  }

  // ---------- Send now ----------

  async openSend(m: CommsMessage, target?: string) {
    const cur = this.sending();
    if (cur?.msg === m.id && target === undefined) { this.sending.set(null); return; }
    this.error.set('');
    this.sending.set({ msg: m.id, plan: cur?.msg === m.id ? cur.plan : null, target: target ?? '', onlyNew: false, updated: false, skipNext: true, loading: true });
    try {
      const plan = await this.api.sendNowPlan(this.store.teamId(), m.id, target);
      const s = this.sending();
      if (s?.msg !== m.id) return;
      this.sending.set({ ...s, plan, target: plan.target ?? '', onlyNew: !!plan.plan?.already && s.onlyNew, updated: m.id === 'packet' && !!plan.plan?.sentBefore, loading: false });
    } catch (err) {
      this.error.set((err as Error).message);
      this.sending.set(null);
    }
  }
  setSending(patch: Partial<{ onlyNew: boolean; updated: boolean; skipNext: boolean }>) {
    const s = this.sending();
    if (s) this.sending.set({ ...s, ...patch });
  }
  /** How many it goes to with the options chosen. */
  sendCount() {
    const s = this.sending();
    const p = s?.plan?.plan;
    return p ? (s!.onlyNew ? p.reach - p.already : p.reach) : 0;
  }
  /** "Sun, Nov 8 at 6:00 PM" for the scheduled send this one can replace. */
  when(iso: string | null | undefined) {
    if (!iso) return '';
    const z = this.page()?.timeZone;
    const d = new Date(iso);
    return `${d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: z })} at ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: z })}`;
  }
  async previewSend(m: CommsMessage) {
    const s = this.sending();
    if (!s) return;
    try {
      const r = await this.api.previewComms(this.store.teamId(), m.id, { as: 'family', ...(s.target ? { target: s.target } : {}), updated: s.updated });
      this.shown = '';
      this.wanted = m.id;
      this.preview.set({ msg: m.id, html: this.sanitizer.bypassSecurityTrustHtml(r.html), subject: r.subject, note: `What ${r.family || 'one'}'s family would get now. Each person gets their own.` });
    } catch (err) { this.error.set((err as Error).message); }
  }
  confirmSend(m: CommsMessage) {
    const s = this.sending();
    if (!s?.plan?.plan) return;
    return this.run(async () => {
      const r = await this.api.sendNow(this.store.teamId(), m.id, { ...(s.target ? { target: s.target } : {}), onlyNew: s.onlyNew, updated: s.updated, skipNext: s.skipNext });
      this.sending.set(null);
      await this.load();
      const skipped = r.skipped ? ` The scheduled one on ${this.when(s.plan!.plan!.scheduledAt)} won’t go.` : '';
      this.notice.set(r.queued ? `Sent the ${m.label.toLowerCase()} to ${r.queued} ${r.queued === 1 ? 'person' : 'people'}, each with their own details.${skipped}` : `Nobody needed it${r.empty ? ': there was nothing to send them' : ''}.`);
    });
  }
  sentWhen(l: SentLog) { return this.when(l.at); }

  sendDay(u: UpcomingSend) {
    return new Date(u.sendAt).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: this.page()?.timeZone });
  }
  sendTime(u: UpcomingSend) {
    return new Date(u.sendAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: this.page()?.timeZone });
  }
}
