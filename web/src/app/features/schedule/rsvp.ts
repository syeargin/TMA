import { Component, computed, inject, input } from '@angular/core';
import { fmt, today } from '../../core/dates';
import { dayKey, dayKeysOf, joinDays, splitDays } from '@shared/attendance';
import type { Rsvp } from '../../core/models';
import { ScheduleItem, takesRsvp } from '../../core/schedule';
import { TeamStore } from '../../core/team-store';

/**
 * In / Maybe / Out for one player on one item. Tap the chosen answer again to clear it.
 * A tournament that runs more than one day takes one answer for every day by default; "Answer each
 * day separately" gives each day its own buttons, and "Same answer for both days" goes back to one.
 */
@Component({
  selector: 'th-rsvp',
  template: `
    @if (show()) {
      @if (!days().length) {
        <span class="rsvp" role="group" [attr.aria-label]="label()">
          <button class="y" type="button" [attr.aria-pressed]="value() === 'yes'" (click)="set('yes')">In</button>
          <button class="m" type="button" [attr.aria-pressed]="value() === 'maybe'" (click)="set('maybe')">Maybe</button>
          <button class="n" type="button" [attr.aria-pressed]="value() === 'no'" (click)="set('no')">Out</button>
        </span>
      } @else if (!splitView()) {
        <span class="rsvp-days">
          <span class="rsvp" role="group" [attr.aria-label]="label() + ', ' + every()">
            <button class="y" type="button" [attr.aria-pressed]="value() === 'yes'" (click)="setAll('yes')">In</button>
            <button class="m" type="button" [attr.aria-pressed]="value() === 'maybe'" (click)="setAll('maybe')">Maybe</button>
            <button class="n" type="button" [attr.aria-pressed]="value() === 'no'" (click)="setAll('no')">Out</button>
          </span>
          @if (!compact()) { <span class="muted small rsvp-every">{{ every() }}</span> }
          <button class="link-btn small" type="button" (click)="split()">{{ compact() ? 'Each day' : 'Answer each day separately' }}</button>
        </span>
      } @else {
        <span class="rsvp-days split">
          @for (d of days(); track d) {
            <span class="rsvp-day">
              <span class="rsvp-dn">{{ dayName(d) }}</span>
              <span class="rsvp" role="group" [attr.aria-label]="label() + ', ' + dayLong(d)">
                <button class="y" type="button" [attr.aria-pressed]="dayValue(d) === 'yes'" (click)="setDay(d, 'yes')">In</button>
                <button class="m" type="button" [attr.aria-pressed]="dayValue(d) === 'maybe'" (click)="setDay(d, 'maybe')">Maybe</button>
                <button class="n" type="button" [attr.aria-pressed]="dayValue(d) === 'no'" (click)="setDay(d, 'no')">Out</button>
              </span>
            </span>
          }
          <button class="link-btn small" type="button" (click)="join()">{{ compact() ? 'Same every day' : 'Same answer for ' + (days().length === 2 ? 'both days' : 'every day') }}</button>
        </span>
      }
    }`
})
export class RsvpButtons {
  readonly item = input.required<ScheduleItem>();
  readonly pid = input.required<string>();
  /** In a list row: shorter link text, no "Both days" line. */
  readonly compact = input(false);
  private readonly store = inject(TeamStore);

  readonly value = computed(() => this.store.rsvp(this.pid(), this.item().key));
  readonly show = computed(() => {
    const it = this.item();
    return this.store.canAnswerFor(this.pid()) && takesRsvp(it) && !it.cancelled && it.end >= today();
  });
  readonly label = computed(() => `${this.store.playerName(this.pid()) || 'Player'}'s availability for ${this.item().title}`);
  readonly days = computed(() => this.store.answerDays(this.item()));
  readonly every = computed(() => (this.days().length === 2 ? 'Both days' : `All ${this.days().length} days`));
  readonly splitView = computed(() => this.store.isSplit(this.pid(), this.item().key, this.days()) || this.store.splitting().has(`${this.pid()}|${this.item().key}`));
  dayName(d: string) { return fmt(d, { weekday: 'short' }); }
  dayLong(d: string) { return fmt(d, { weekday: 'long', month: 'short', day: 'numeric' }); }
  dayValue(d: string) { return this.store.rsvpOn(this.pid(), this.item().key, d); }
  private answers() { return this.store.family()[this.pid()]?.rsvp; }

  set(v: Rsvp) { void this.store.setRsvp(this.pid(), this.item().key, this.value() === v ? '' : v); }
  /** One answer for every day: clears any day's own answer. */
  setAll(v: Rsvp) {
    const key = this.item().key;
    const changes: Record<string, string> = { [key]: this.value() === v ? '' : v };
    for (const k of dayKeysOf(this.answers(), key)) changes[k] = '';
    void this.store.setRsvps(this.pid(), changes);
  }
  setDay(d: string, v: Rsvp) {
    if (this.dayValue(d) === v) return;
    this.store.splitOpen(this.pid(), this.item().key, false);
    // Writing every day keeps the days that weren't changed at what they showed.
    const changes = { ...splitDays(this.answers(), this.item().key, this.days()), [dayKey(this.item().key, d)]: v };
    void this.store.setRsvps(this.pid(), changes);
  }
  split() {
    const changes = splitDays(this.answers(), this.item().key, this.days());
    if (Object.keys(changes).length) void this.store.setRsvps(this.pid(), changes);
    else this.store.splitOpen(this.pid(), this.item().key, true);
  }
  join() {
    this.store.splitOpen(this.pid(), this.item().key, false);
    void this.store.setRsvps(this.pid(), joinDays(this.answers(), this.item().key, this.days()));
  }
}

/**
 * "3 in · 1 maybe · 0 out · 5 no reply" — opens the list of every player's answer.
 * A tournament that runs more than one day shows a line for each day.
 */
@Component({
  selector: 'th-counts',
  template: `
    @if (show()) {
      @if (!days().length) {
        <button class="link-btn counts" type="button" (click)="store.availabilityFor.set(item())">
          <span class="tn">{{ c().yes }}</span> in · <span class="tn">{{ c().maybe }}</span> maybe · <span class="tn">{{ c().no }}</span> out
          @if (c().none) { · <span class="tn">{{ c().none }}</span> no reply }
        </button>
      } @else {
        <button class="link-btn counts days" type="button" (click)="store.availabilityFor.set(item())">
          @for (d of perDay(); track d.date) {
            <span class="counts-day"><b>{{ d.name }}</b>&nbsp;<span class="tn">{{ d.c.yes }}</span> in · <span class="tn">{{ d.c.maybe }}</span> maybe · <span class="tn">{{ d.c.no }}</span> out@if (d.c.none) { · <span class="tn">{{ d.c.none }}</span> no reply }</span>
          }
        </button>
      }
    }`
})
export class RsvpCounts {
  readonly item = input.required<ScheduleItem>();
  readonly store = inject(TeamStore);
  readonly c = computed(() => this.store.counts(this.item().key));
  readonly days = computed(() => this.store.answerDays(this.item()));
  readonly perDay = computed(() => this.days().map((d) => ({ date: d, name: fmt(d, { weekday: 'short' }), c: this.store.dayCounts(this.item().key, d) })));
  readonly show = computed(() => takesRsvp(this.item()) && !this.item().cancelled && this.store.players().length > 0);
}

/** Travel / Local / Team event / Deadline / Cancelled. */
@Component({
  selector: 'th-kind-pill',
  template: `
    @if (item().cancelled && item().kind !== 'practice') { <span class="pill p-bad">Cancelled</span> }
    @switch (item().kind) {
      @case ('tournament') { <span class="pill" [class.p-travel]="item().travel" [class.p-local]="!item().travel">{{ item().travel ? 'Travel' : 'Local' }}</span> }
      @case ('practice') { @if (item().cancelled) { <span class="pill p-bad">Cancelled</span> } }
      @case ('deadline') { <span class="pill p-mute">Deadline</span> }
      @default { <span class="pill p-warn">Team event</span> }
    }`
})
export class KindPill {
  readonly item = input.required<ScheduleItem>();
}

/** A player's answer as a pill (In / Maybe / Out / No reply). */
@Component({
  selector: 'th-status',
  template: `
    @switch (value()) {
      @case ('yes') { <span class="pill p-ok">In</span> }
      @case ('maybe') { <span class="pill p-warn">Maybe</span> }
      @case ('no') { <span class="pill p-bad">Out</span> }
      @default { @if (showNone()) { <span class="pill p-mute">No reply</span> } }
    }`
})
export class RsvpStatus {
  readonly value = input.required<Rsvp | ''>();
  readonly showNone = input(true);
}

/** A player's answer for each day of a multi-day tournament: one pill when it's the same every day. */
@Component({
  selector: 'th-day-status',
  imports: [RsvpStatus],
  template: `
    @if (split()) {
      <span class="day-status">
        @for (d of days(); track d) { <span class="day-st"><span class="muted small">{{ name(d) }}</span>&nbsp;<th-status [value]="store.rsvpOn(pid(), item().key, d)" /></span> }
      </span>
    } @else {
      <th-status [value]="store.rsvp(pid(), item().key)" />
    }`
})
export class RsvpDayStatus {
  readonly item = input.required<Pick<ScheduleItem, 'key' | 'kind' | 'date' | 'end'>>();
  readonly pid = input.required<string>();
  readonly store = inject(TeamStore);
  readonly days = computed(() => this.store.answerDays(this.item()));
  readonly split = computed(() => this.store.isSplit(this.pid(), this.item().key, this.days()));
  name(d: string) { return fmt(d, { weekday: 'short' }); }
}
