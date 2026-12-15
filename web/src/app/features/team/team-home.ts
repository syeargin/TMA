import { isJob } from '@shared/dayplans';
import { workList } from '@shared/matches';
import { AttendanceCard } from './attendance-card';
import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { addDays, daysUntil, fmt, fmtRange, newId, pd, today } from '../../core/dates';
import { orderByLabel, taskStart } from '../../core/tournament';
import type { Announcement, AnnouncementInput, TextPlan } from '../../core/models';
import { ApiService } from '../../core/api.service';
import { annPast, annScheduled, annUp, fmtWhen, localInputs, zoneName, zonedMs } from '../../core/ann-time';
import { money, pending } from '../../core/money';
import { ScheduleItem, takesRsvp } from '../../core/schedule';
import { TeamStore } from '../../core/team-store';
import { Sheet } from '../../shared/sheet';
import { roleLabel } from '../../shared/roles';
import { AddToCalendar } from '../../shared/add-to-calendar';
import { MapLink } from '../../shared/map-link';
import { KindPill, RsvpButtons, RsvpCounts, RsvpStatus } from '../schedule/rsvp';

interface Todo { title: string; sub: string; link: string | string[]; query?: Record<string, string>; tone?: 'warn' | 'ok' }
interface Contact { name: string; role: string; phone?: string }

@Component({
  selector: 'th-team-home',
  imports: [AttendanceCard, RouterLink, ReactiveFormsModule, Sheet, AddToCalendar, MapLink, KindPill, RsvpButtons, RsvpCounts, RsvpStatus],
  templateUrl: './team-home.html'
})
export class TeamHome implements OnDestroy {
  readonly store = inject(TeamStore);
  private readonly api = inject(ApiService);
  private readonly fb = inject(NonNullableFormBuilder);
  readonly fmt = fmt;
  readonly fmtRange = fmtRange;
  readonly pd = pd;
  readonly pid = this.store.myPid;
  readonly money = money;

  readonly upcoming = computed(() => this.store.items().filter((i) => i.end >= today()));
  readonly next = computed(() => this.upcoming().find((i) => !i.cancelled && i.kind !== 'deadline') ?? null);
  readonly nextTournament = computed(() => this.upcoming().find((i) => i.kind === 'tournament') ?? null);
  readonly week = computed(() => this.upcoming().filter((i) => i.date <= addDays(today(), 7)));
  readonly weekCount = computed(() => this.week().filter((i) => !i.cancelled).length);

  /** "today" / "tomorrow" / "in 5 days" */
  until(date: string) {
    const d = daysUntil(date);
    return d <= 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days`;
  }
  daysUntil = daysUntil;
  whenOf(it: ScheduleItem) { return it.kind === 'tournament' ? fmtRange(it.date, it.end) : it.time; }

  readonly needsLink = computed(() => !this.store.readOnly() && this.store.you().roles.includes('parent') && !this.store.you().pid);

  readonly todos = computed<Todo[]>(() => {
    const out: Todo[] = [];
    const pid = this.pid();
    if (pid) {
      const soon = this.upcoming().filter((i) => takesRsvp(i) && !i.cancelled && i.date <= addDays(today(), 14) && !this.store.answered(pid, i.key));
      if (soon.length) out.push({
        title: `Mark ${this.store.playerName(pid) || 'your player'}'s availability`,
        sub: `${soon.length} practice${soon.length > 1 ? 's and events' : ' or event'} in the next 2 weeks need${soon.length > 1 ? '' : 's'} a reply`,
        link: 'schedule'
      });
    }
    const t0 = today();
    if (pid && this.store.duesCents() && this.store.has('fund')) {
      const d = this.store.dues(pid);
      const left = this.store.duesCents() - d.paid;
      const due = this.store.settings()?.dues?.due;
      if (left > 0) out.push({
        title: `Team fund: ${money(left)} to go`,
        sub: d.waiting ? `${money(d.waiting)} recorded, waiting to be confirmed` : `${due ? 'Due ' + fmt(due, { month: 'long', day: 'numeric' }) + '. ' : ''}Record it here once you’ve paid.`,
        link: 'fund', tone: d.waiting ? 'warn' : undefined
      });
    }
    if (this.store.can('finance')) {
      const p = pending(this.store.payments());
      if (p.length) out.push({ title: `Confirm ${p.length} payment${p.length > 1 ? 's or requests' : ' or request'}`, sub: 'Sent in by families', link: 'fund' });
    }
    if (pid && this.store.has('travel')) {
      const need = this.store.tournaments().filter((e) => e.travel && e.date >= t0 && daysUntil(e.date) <= 150 && !this.store.travelOf(pid, e.eid));
      if (need.length) out.push({
        title: `Add travel plans for ${need[0].title}`,
        sub: `${fmtRange(need[0].date, need[0].endDate)}${need[0].city ? ' · ' + need[0].city : ''}${need.length > 1 ? ` · plus ${need.length - 1} more trip${need.length > 2 ? 's' : ''}` : ''}`,
        link: ['tournaments', need[0].eid, 'travel'], tone: 'warn'
      });
    }
    if ((pid || this.store.can('meals')) && this.store.has('meals')) {
      const upcomingIds = new Set(this.store.tournaments().filter((e) => (e.endDate || e.date) >= t0).map((e) => e.eid));
      const open = this.store.meals().filter((m) => !m.claimedBy && upcomingIds.has(m.eid) && !m.stale && (!m.style || isJob(m.style)));
      if (open.length) {
        const first = this.store.tournaments().find((e) => e.eid === open[0].eid)!;
        out.push({ title: `${open.length} team meal${open.length > 1 ? 's' : ''} need a family`, sub: `Starting with ${first.title}`, link: ['tournaments', first.eid, 'meals'], tone: 'warn' });
      }
    }
    // Day plans: add your own order to a group order (once the link is posted, no earlier than the lead time),
    // and start the group order when your family has the job.
    if (pid && this.store.has('meals')) {
      const lead = this.store.playbook().familyLeadHours;
      const now = Date.now();
      for (const m of this.store.meals()) {
        const e = this.store.tournaments().find((x) => x.eid === m.eid);
        if (!e || (e.endDate || e.date) < t0) continue;
        if (m.claimedBy === pid && m.style === 'delivered' && !m.orderLink) {
          out.push({ title: `Start the group order for ${m.meal.toLowerCase()}`, sub: `${e.title}${m.day ? ' · ' + fmt(m.day) : ''}${m.orderBy ? ' · order by ' + orderByLabel(m.orderBy) : ''}`, link: ['tournaments', e.eid, 'meals'], tone: 'warn' });
          continue;
        }
        const start = taskStart(m, lead);
        if (start == null || start > now || m.orders?.[pid] || (m.day ? this.store.rsvpOn(pid, e.eid, m.day) : this.store.rsvp(pid, e.eid)) !== 'yes') continue;
        if (m.orderBy && new Date(m.orderBy).getTime() < now) continue;
        out.push({
          title: `Add ${this.store.playerName(pid) || 'your player'}'s ${m.meal.toLowerCase()} order`,
          sub: `${e.title}${m.day ? ' · ' + fmt(m.day) : ''}${m.vendor ? ' · ' + m.vendor + ' group order' : ''}${m.orderBy ? ' · by ' + orderByLabel(m.orderBy) : ''}`,
          link: ['tournaments', e.eid, 'meals'], tone: 'warn'
        });
      }
    }
    // Matches the team works: each family's jobs, from the day before.
    if (pid && this.store.has('matches')) {
      const soon = addDays(t0, 1);
      for (const e of this.store.tournaments()) {
        if ((e.endDate || e.date) < t0 || e.date > soon) continue;
        for (const w of workList(this.store.matches()[e.eid])) {
          const j = w.jobs?.[pid];
          if (w.date < t0 || w.date > soon || !j) continue;
          const jobs = (['s1', 's2', 's3'] as const).map((s, i) => (j[s] && j[s] !== 'Off' ? `set ${i + 1} ${j[s]!.toLowerCase()}` : '')).filter(Boolean);
          if (!jobs.length) continue;
          out.push({
            title: `${this.store.playerName(pid) || 'Your player'} works ${w.matchNo ? 'match ' + w.matchNo : 'a match'}${w.time ? ' · ' + w.time : ''}`,
            sub: `${w.date === t0 ? 'Today' : 'Tomorrow'}${w.court ? ' · Court ' + w.court : ''} · ${w.teams.filter(Boolean).join(' v ')} · ${jobs.join(', ')}`,
            link: ['tournaments', e.eid, 'ref'], tone: 'warn'
          });
        }
      }
    }
    // A parent made a tournament's scorekeeper: straight to its matches.
    for (const e of this.store.keeperOf()) {
      out.push({ title: `Enter scores for ${e.title}`, sub: `You're the scorekeeper · ${fmtRange(e.date, e.endDate)}`, link: ['tournaments', e.eid, 'matches'], tone: 'warn' });
    }
    if (this.store.can('refjobs')) {
      const nt = this.store.tournaments().find((e) => (e.endDate || e.date) >= t0);
      if (nt && !Object.keys(this.store.refjobs()[nt.eid]?.assign ?? {}).length && this.store.players().length) {
        out.push({ title: `Assign ref jobs for ${nt.title}`, sub: fmtRange(nt.date, nt.endDate), link: ['tournaments', nt.eid, 'ref'], tone: 'ok' });
      }
    }
    if (this.store.can('tasks')) {
      const open = this.store.tasks().filter((x) => x.status !== 'Done' && x.status !== 'N/A');
      if (open.length) out.push({ title: `${open.length} coordinator task${open.length > 1 ? 's' : ''} open`, sub: open[0].title, link: ['info', 'tasks'], tone: 'ok' });
    }
    if (this.store.can('settings') && !this.store.duesCents() && this.store.has('fund')) {
      out.push({ title: 'Set team dues', sub: 'Dues, coaches, checklist and uniform items live in team settings', link: 'info', tone: 'ok' });
    }
    // Only when the team has no practices at all: imported and newer teams keep them as practice series
    // on the schedule, not in the old weekly "practice times" setting.
    if (this.store.can('schedule') && !this.store.settings()?.practices?.length && !this.store.items().some((i) => i.kind === 'practice')) {
      out.push({ title: 'Add practice times', sub: 'Weekly practices fill the schedule for the season', link: 'schedule', tone: 'ok' });
    }
    if (this.store.can('schedule')) {
      const untimed = this.store.practicesWithoutTime();
      if (untimed.length) {
        const first = untimed[0];
        out.push({
          title: `${untimed.length} practice${untimed.length > 1 ? 's need' : ' needs'} a time`,
          sub: `Starting with ${fmt(first.date, { weekday: 'short', month: 'short', day: 'numeric' })} · ${first.title}${first.series ? ' (repeats)' : ''}`,
          link: 'schedule', query: { edit: first.key }, tone: 'warn'
        });
      }
    }
    if (this.store.can('accounts')) {
      const unlinked = this.store.members().filter((m) => m.roles.includes('parent') && !m.pid);
      if (unlinked.length) out.push({
        title: `Link ${unlinked.length} parent${unlinked.length > 1 ? 's' : ''} to their player`,
        sub: 'So they can mark availability for their family', link: 'members', tone: 'warn'
      });
    }
    return out;
  });

  readonly contacts = computed<Contact[]>(() => {
    const out: Contact[] = (this.store.settings()?.coaches ?? []).map((c) => ({ name: c.name, role: 'Coach', phone: c.phone }));
    for (const role of (this.store.has('meals') ? ['coordinator', 'food'] : ['coordinator']) as ('coordinator' | 'food')[]) {
      for (const m of this.store.members().filter((x) => x.roles.includes(role))) {
        const name = this.store.authorName(m.sub);
        if (!name) continue;
        const parent = this.store.players().find((p) => p.pid === m.pid)?.parents?.[0];
        out.push({ name, role: roleLabel(role), phone: parent?.cell });
      }
    }
    return out;
  });

  // ----- announcements -----
  /** Ticks every minute, so a scheduled post moves to the list (and a taken-down one to Past) while the page is open. */
  readonly clock = signal(Date.now());
  private readonly tick = setInterval(() => this.clock.set(Date.now()), 60_000);
  ngOnDestroy() { clearInterval(this.tick); }
  readonly zone = computed(() => zoneName(this.store.timeZone()));
  when(iso: string) { return fmtWhen(iso, this.store.timeZone()); }
  readonly scheduledAnns = computed(() => this.store.can('announce')
    ? this.store.announcements().filter((a) => annScheduled(a, this.clock())).sort((a, b) => String(a.publishAt).localeCompare(String(b.publishAt))) : []);
  readonly liveAnns = computed(() => this.store.announcements().filter((a) => annUp(a, this.clock())));
  readonly pastAnns = computed(() => this.store.can('announce')
    ? this.store.announcements().filter((a) => annPast(a, this.clock())).sort((a, b) => String(b.downAt).localeCompare(String(a.downAt))) : []);
  readonly showPast = signal(false);
  /** New for a day after it goes up, unless you posted it. */
  isNew(a: Announcement) { return !!a.at && this.clock() - Date.parse(a.at) < 86_400_000 && a.by !== (this.store.you() as { sub?: string }).sub; }

  readonly annOpen = signal(false);
  readonly annBusy = signal(false);
  readonly annError = signal('');
  readonly annPassed = signal(false);
  /** The post being edited, or null for a new one. */
  readonly annEditing = signal<Announcement | null>(null);
  /** Editing a post that's already up: its go-up time can't change. */
  readonly annLive = computed(() => { const a = this.annEditing(); return !!a && !annScheduled(a); });
  readonly annEmailed = computed(() => !!this.annEditing()?.emailedAt);
  readonly confirmDelete = signal<string | null>(null);
  readonly annForm = this.fb.group({ title: '', text: '', pinned: false, email: false, urgent: false, mode: 'now' as 'now' | 'schedule', date: '', time: '07:00', until: false, downDate: '', downTime: '23:59' });
  submitLabel() {
    const v = this.annForm.getRawValue();
    if (this.annEditing()) return 'Save';
    return v.mode === 'schedule' ? 'Schedule' : 'Post';
  }

  postAnnouncement() {
    this.annEditing.set(null);
    this.urgentPlan.set(null);
    this.annForm.reset({ title: '', text: '', pinned: false, email: false, urgent: false, mode: 'now', date: addDays(today(), 1), time: '07:00', until: false, downDate: '', downTime: '23:59' });
    this.annError.set(''); this.annPassed.set(false);
    this.annOpen.set(true);
  }
  /** Who an urgent text would reach, shown under the box. */
  readonly urgentPlan = signal<TextPlan | null>(null);
  async urgentReach() {
    if (!this.annForm.controls.urgent.value) return;
    const v = this.annForm.getRawValue();
    try { this.urgentPlan.set(await this.api.previewUrgentText(this.store.teamId(), { title: v.title, text: v.text })); } catch { this.urgentPlan.set(null); }
  }
  urgentWhen(p: TextPlan) {
    const who = `Texts ${p.reach} ${p.reach === 1 ? 'person' : 'people'}`;
    if (this.annForm.controls.mode.value === 'schedule' && !this.annLive()) return `${who} when it goes up.`;
    return p.quiet ? `${who} at ${p.sendsAt} (no texts 9 PM to 6 AM).` : `${who} right away.`;
  }
  editAnnouncement(a: Announcement) {
    const tz = this.store.timeZone();
    const up = a.publishAt && annScheduled(a) ? localInputs(a.publishAt, tz) : { date: addDays(today(), 1), time: '07:00' };
    const down = a.downAt ? localInputs(a.downAt, tz) : { date: '', time: '23:59' };
    this.annEditing.set(a);
    this.urgentPlan.set(null);
    this.annForm.reset({ title: a.title ?? '', text: a.text, pinned: !!a.pinned, email: !!a.emailOnPublish, urgent: !!a.urgent && !a.textedAt, mode: annScheduled(a) ? 'schedule' : 'now',
      date: up.date, time: up.time, until: !!a.downAt, downDate: down.date, downTime: down.time });
    this.annError.set(''); this.annPassed.set(false);
    this.annOpen.set(true);
  }
  /** now: post now even though a schedule was chosen (its time had passed). */
  async submitAnnouncement(now = false) {
    const v = this.annForm.getRawValue();
    const editing = this.annEditing();
    if (!v.text.trim() || !v.title.trim()) return;
    this.annError.set(''); this.annPassed.set(false);
    const tz = this.store.timeZone();
    const schedule = !now && !this.annLive() && v.mode === 'schedule';
    if (schedule && (!v.date || !v.time)) { this.annError.set('Pick the date and time it goes up.'); return; }
    if (schedule && zonedMs(v.date, v.time, tz) <= Date.now()) { this.annPassed.set(true); return; }
    if (v.until && (!v.downDate || !v.downTime)) { this.annError.set('Pick when it comes down, or untick "Take it down after a date".'); return; }
    if (v.until) {
      const downMs = zonedMs(v.downDate, v.downTime, tz);
      const upMs = schedule ? zonedMs(v.date, v.time, tz) : Date.now();
      if (downMs <= upMs) { this.annError.set('The take-down time needs to be after it goes up.'); return; }
    }
    const body: AnnouncementInput = {
      title: v.title.trim(), text: v.text.trim(), pinned: v.pinned, email: this.store.emailPosts() && !this.annEmailed() && v.email,
      ...(this.store.textsOn() && !this.annEditing()?.textedAt ? { urgent: v.urgent } : {}),
      ...(this.annLive() ? {} : { publishAt: schedule ? `${v.date}T${v.time}` : null }),
      downAt: v.until ? `${v.downDate}T${v.downTime}` : editing?.downAt ? null : undefined
    };
    this.annBusy.set(true);
    const ok = await this.store.saveAnnouncement(editing?.aid ?? newId('a'), body, editing ? 'Saved' : 'Posted',
      schedule ? fmtWhen(new Date(zonedMs(v.date, v.time, tz)).toISOString(), tz) : '');
    this.annBusy.set(false);
    if (ok) this.annOpen.set(false);
  }
  postNow(a: Announcement) {
    void this.store.saveAnnouncement(a.aid, { text: a.text, publishAt: null, email: this.store.emailPosts() && !!a.emailOnPublish }, 'Posted');
  }
  putBackUp(a: Announcement) { void this.store.saveAnnouncement(a.aid, { text: a.text, downAt: null }, 'Back up'); }
  togglePin(a: Announcement) {
    void this.store.saveAnnouncement(a.aid, { text: a.text, pinned: !a.pinned }, a.pinned ? 'Unpinned' : 'Pinned');
  }
  deleteAnnouncement(a: Announcement) {
    if (this.confirmDelete() !== a.aid) { this.confirmDelete.set(a.aid); return; }
    this.confirmDelete.set(null);
    void this.store.deleteAnnouncement(a.aid);
  }
  annDate(a: Announcement) { return a.at ? fmt(a.at.slice(0, 10), { month: 'short', day: 'numeric' }) : ''; }
}
