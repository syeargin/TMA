import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { addDays, fmt, fmtRange, iso, pd, today } from '../../core/dates';
import { PatternSuggestion, describe, findPatterns, shortLabel } from '../../core/series';
import type { EventKind, TeamEvent } from '../../core/models';
import { ScheduleItem, courtLabel } from '../../core/schedule';
import { TeamStore } from '../../core/team-store';
import { AddToCalendar } from '../../shared/add-to-calendar';
import { EditMode, EventForm } from './event-form';
import { KindPill, RsvpButtons, RsvpCounts } from './rsvp';
import { MapLink } from '../../shared/map-link';
import { TextFamilies } from './text-families';

type Filter = 'all' | 'practice' | 'tournament' | 'event';
type Range = '8w' | 'season';
type View = 'list' | 'month';
const VIEW_KEY = 'th.schedule.view';
/** '1' once someone chooses to see cancelled dates; hidden otherwise. */
const SHOW_KEY = 'th.schedule.showCancelled';

function savedView(): View {
  try { return localStorage.getItem(VIEW_KEY) === 'month' ? 'month' : 'list'; } catch { return 'list'; }
}

function savedHide(): boolean {
  try { return localStorage.getItem(SHOW_KEY) !== '1'; } catch { return true; }
}

export interface MonthCell { date: string; inMonth: boolean; isToday: boolean; items: ScheduleItem[] }

@Component({
  selector: 'th-schedule',
  imports: [NgTemplateOutlet, RouterLink, AddToCalendar, EventForm, MapLink, KindPill, RsvpButtons, RsvpCounts, TextFamilies],
  templateUrl: './schedule.html'
})
export class Schedule {
  readonly store = inject(TeamStore);
  readonly todayIso = today();
  /** How many players are marked at a practice; 0 when attendance hasn't been taken. */
  taken(key: string): number { return Object.keys(this.store.attendanceOf(key)?.marks ?? {}).length; }
  readonly filter = signal<Filter>('all');
  /** Hide cancelled practices and events: on unless someone turns it off (remembered on this device). */
  readonly hideCancelled = signal(savedHide());
  toggleHide() {
    const h = !this.hideCancelled();
    this.hideCancelled.set(h);
    try { localStorage.setItem(SHOW_KEY, h ? '0' : '1'); } catch { /* private mode */ }
  }
  readonly range = signal<Range>('8w');
  readonly fmt = fmt;
  readonly pd = pd;
  readonly filters: [Filter, string][] = [['all', 'Everything'], ['practice', 'Practices'], ['tournament', 'Tournaments'], ['event', 'Team events']];
  readonly ranges: [Range, string][] = [['8w', 'Next 8 weeks'], ['season', 'Rest of season']];
  readonly describe = describe;
  readonly shortLabel = shortLabel;
  readonly weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  readonly view = signal<View>(savedView());
  /** First of the month shown in month view. */
  readonly monthStart = signal(today().slice(0, 7) + '-01');
  readonly selectedDay = signal<string | null>(today());
  readonly combining = signal('');

  readonly eventOpen = signal(false);
  readonly editing = signal<TeamEvent | null>(null);
  readonly newKind = signal<EventKind>('event');
  readonly editMode = signal<EditMode>('series');
  /** The schedule date picked for "this date" and "this and following". */
  readonly editAt = signal('');
  readonly courtLabel = courtLabel;
  /** Calendar feed sync: what events from the club's calendar are labelled ("A5"). */
  readonly feedLabel = computed(() => this.store.club()?.short || 'Club calendar');
  readonly feedOn = computed(() => this.store.has('calfeed'));
  /** The latest change from the club's calendar, shown for a week. */
  feedChange(it: ScheduleItem): string {
    const c = it.event?.src?.change;
    return c && Date.now() - Date.parse(c.at) < 7 * 864e5 ? c.text : '';
  }
  /** Gone from the club's calendar for two syncs in a row (staff only; an admin decides what to do). */
  feedGone(it: ScheduleItem): boolean { return (it.event?.src?.missing ?? 0) >= 2 && this.store.can('schedule'); }

  readonly pid = this.store.myPid;
  /** ?edit=<schedule key> opens that date's edit form (the "practices need a time" reminder links here). */
  readonly editKey = input<string | undefined>(undefined, { alias: 'edit' });
  private readonly router = inject(Router);
  /** Upcoming practices with no start time, for the banner that steps through them. */
  readonly untimed = computed(() => (this.store.can('schedule') ? this.store.practicesWithoutTime() : []));

  constructor() {
    effect(() => { const v = this.view(); try { localStorage.setItem(VIEW_KEY, v); } catch { /* private mode */ } });
    effect(() => {
      const key = this.editKey();
      const items = this.store.items();
      if (!key || !items.length) return;
      untracked(() => {
        const it = items.find((i) => i.key === key);
        if (it && this.store.can('schedule')) this.fixTime(it);
        // Drop ?edit= so closing the form (or reloading) doesn't open it again.
        void this.router.navigate([], { queryParams: { edit: null }, queryParamsHandling: 'merge', replaceUrl: true });
      });
    });
  }

  private matches(i: ScheduleItem, hiding = true): boolean {
    if (hiding && this.hideCancelled() && i.cancelled) return false;
    const f = this.filter();
    return f === 'all' || (f === 'event' ? i.kind === 'event' || i.kind === 'deadline' : i.kind === f);
  }

  /** One-time events that look like a series a coach could combine. */
  readonly patterns = computed(() => (this.store.can('schedule') ? findPatterns(this.store.events()) : []));
  patternText(p: PatternSuggestion) {
    const extra = p.skip.length ? ` (${p.skip.length} week${p.skip.length === 1 ? '' : 's'} off kept off)` : '';
    return `${p.count} separate “${p.title}” entries${p.time ? ' at ' + p.time : ''} follow a pattern: ${describe(p.repeat)}${extra}.`;
  }
  async combine(p: PatternSuggestion) {
    this.combining.set(p.eids[0]);
    await this.store.combineEvents(p);
    this.combining.set('');
  }

  /** Six Sunday-start weeks covering the shown month. Multi-day tournaments appear on each of their days. */
  readonly grid = computed(() => {
    const first = this.monthStart();
    const month = first.slice(0, 7);
    const start = addDays(first, -pd(first).getDay());
    // Always six weeks, so the calendar keeps the same size from month to month.
    const end = addDays(start, 41);
    const items = this.store.items().filter((i) => i.end >= start && i.date <= end && this.matches(i));
    const now = today();
    const weeks: MonthCell[][] = [];
    for (let d = start; d <= end; d = addDays(d, 1)) {
      if (pd(d).getDay() === 0) weeks.push([]);
      weeks.at(-1)!.push({ date: d, inMonth: d.startsWith(month), isToday: d === now, items: items.filter((i) => i.date <= d && i.end >= d) });
    }
    return weeks;
  });
  readonly monthLabel = computed(() => fmt(this.monthStart(), { month: 'long', year: 'numeric' }));
  readonly dayItems = computed(() => {
    const d = this.selectedDay();
    if (!d) return [];
    for (const w of this.grid()) for (const c of w) if (c.date === d) return c.items;
    return [];
  });
  shiftMonth(n: number) {
    const d = pd(this.monthStart());
    this.monthStart.set(iso(new Date(d.getFullYear(), d.getMonth() + n, 1)));
    this.selectedDay.set(null);
  }
  thisMonth() { this.monthStart.set(today().slice(0, 7) + '-01'); this.selectedDay.set(today()); }
  pick(c: MonthCell) {
    this.selectedDay.set(c.date);
    if (!c.inMonth) this.monthStart.set(c.date.slice(0, 7) + '-01');
  }
  cellLabel(c: MonthCell) {
    const n = c.items.length;
    return `${fmt(c.date, { weekday: 'long', month: 'long', day: 'numeric' })}: ${n ? n + (n === 1 ? ' item' : ' items') : 'nothing scheduled'}`;
  }
  readonly note = computed(() => {
    const name = this.store.playerName(this.pid());
    if (this.pid() && name) return `Marking availability for ${name}. Tap In, Maybe or Out on each row.`;
    if (this.store.can('attendance')) return 'Tap the counts on any row to see and mark each player’s availability.';
    if (this.store.can('family')) return 'Your account isn’t linked to a player yet. Ask your team admin to link you so you can mark availability.';
    return 'Families mark their player’s availability here.';
  });

  /** Cancelled dates the list is hiding (in its range and filter). */
  readonly hiddenCount = computed(() => {
    if (!this.hideCancelled()) return 0;
    const from = today(), lim = this.range() === '8w' ? addDays(from, 56) : '9999';
    return this.store.items().filter((i) => i.cancelled && i.end >= from && i.date <= lim && this.matches(i, false)).length;
  });

  /** Items in range and filter, grouped under month headings. */
  readonly months = computed(() => {
    const from = today();
    const lim = this.range() === '8w' ? addDays(from, 56) : '9999';
    const items = this.store.items().filter((i) => i.end >= from && i.date <= lim && this.matches(i));
    const out: { key: string; label: string; items: ScheduleItem[] }[] = [];
    for (const it of items) {
      const key = it.date.slice(0, 7);
      if (out.at(-1)?.key !== key) out.push({ key, label: fmt(it.date, { month: 'long', year: 'numeric' }), items: [] });
      out.at(-1)!.items.push(it);
    }
    return out;
  });

  when(it: ScheduleItem) {
    if (it.kind !== 'tournament') return it.time;
    return it.end !== it.date ? fmtRange(it.date, it.end) : '';
  }

  add(kind: EventKind) { this.editing.set(null); this.editMode.set('series'); this.editAt.set(''); this.newKind.set(kind); this.eventOpen.set(true); }
  /**
   * Opens a practice that needs a time: the whole series when the series itself has none, otherwise just
   * that date. Dates further out than the list shows switch it to the rest of the season.
   */
  fixTime(it: ScheduleItem) {
    if (it.date > addDays(today(), 56)) this.range.set('season');
    if (this.view() === 'month') { this.monthStart.set(it.date.slice(0, 7) + '-01'); this.selectedDay.set(it.date); }
    this.edit(it, it.series && !it.event?.time?.trim() ? 'series' : 'date');
  }

  /** The banner's "Set the next one". */
  nextUntimed() { const it = this.untimed()[0]; if (it) this.fixTime(it); }

  edit(it: ScheduleItem, mode: EditMode = 'series') {
    if (!it.event) return;
    this.editing.set(it.event);
    this.editMode.set(it.series ? mode : 'series');
    this.editAt.set(it.date);
    this.eventOpen.set(true);
  }
  async toggleCancelled(it: ScheduleItem) {
    const cancel = !it.cancelled;
    const ok = it.practice ? await this.store.setPracticeCancelled(it.key, cancel)
      : it.event && it.series ? await this.store.setOccurrenceCancelled(it.event, it.date, cancel) : false;
    // Cancelled something coming up: offer to text families straight away.
    if (ok && cancel && this.textable(it)) this.textFamilies(it, 'cancelled');
  }

  // ----- texting families (Messaging M4) -----
  readonly textFor = signal<{ key: string; change: 'cancelled' | 'changed'; label: string } | null>(null);
  /** Dates in the next two weeks, when the team can text. */
  textable(it: ScheduleItem) { return this.store.textsOn() && this.store.can('schedule') && it.end >= today() && it.date <= addDays(today(), 14); }
  textFamilies(it: ScheduleItem, change: 'cancelled' | 'changed' = it.cancelled ? 'cancelled' : 'changed') {
    this.textFor.set({ key: it.key, change, label: `${fmt(it.date, { weekday: 'short', month: 'short', day: 'numeric' })} · ${it.title}` });
  }
}
