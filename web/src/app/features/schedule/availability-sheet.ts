import { Component, computed, inject } from '@angular/core';
import { fmt } from '../../core/dates';
import { TeamStore } from '../../core/team-store';
import { Sheet } from '../../shared/sheet';
import { RsvpButtons, RsvpDayStatus, RsvpStatus } from './rsvp';

/** Everyone's answer for one practice or event. Coaches and coordinators can answer for any player. */
@Component({
  selector: 'th-availability-sheet',
  imports: [Sheet, RsvpButtons, RsvpDayStatus, RsvpStatus],
  template: `
    <th-sheet [heading]="heading()" [open]="!!store.availabilityFor()" (closed)="store.availabilityFor.set(null)">
      @if (store.availabilityFor(); as it) {
        <p class="muted small">{{ when() }}</p>
        @if (days().length) {
          <table class="av-days">
            <thead><tr><th scope="col"><span class="sr-only">Day</span></th><th scope="col">In</th><th scope="col">Maybe</th><th scope="col">Out</th><th scope="col">No reply</th></tr></thead>
            <tbody>
              @for (d of perDay(); track d.date) {
                <tr><th scope="row">{{ d.label }}</th><td class="tn">{{ d.c.yes }}</td><td class="tn">{{ d.c.maybe }}</td><td class="tn">{{ d.c.no }}</td><td class="tn">{{ d.c.none }}</td></tr>
              }
            </tbody>
          </table>
        }
        <ul class="list">
          @for (p of store.players(); track p.pid) {
            <li class="li">
              <span class="grow"><b>{{ p.first }} {{ p.last }}</b>@if (p.jersey) { <span class="muted small"> #{{ p.jersey }}</span> }
                @if (days().length && store.isSplit(p.pid, it.key, days())) { <span class="pill p-mute av-split" title="Answered each day separately">split</span> }</span>
              @if (store.canAnswerFor(p.pid)) {
                <th-rsvp [item]="it" [pid]="p.pid" [compact]="true" />
              } @else if (days().length) {
                <th-day-status [item]="it" [pid]="p.pid" />
              } @else {
                <th-status [value]="store.rsvp(p.pid, it.key)" />
              }
            </li>
          } @empty {
            <li class="empty">No players on the roster yet.</li>
          }
        </ul>
      }
    </th-sheet>`
})
export class AvailabilitySheet {
  readonly store = inject(TeamStore);
  readonly heading = computed(() => this.store.availabilityFor()?.title ?? 'Availability');
  readonly when = computed(() => {
    const it = this.store.availabilityFor();
    if (!it) return '';
    if (this.days().length) return `${fmt(it.date, { weekday: 'long', month: 'long', day: 'numeric' })} – ${fmt(it.end, { weekday: 'long', month: 'long', day: 'numeric' })}`;
    const c = this.store.counts(it.key);
    return `${fmt(it.date, { weekday: 'long', month: 'long', day: 'numeric' })}${it.time ? ' · ' + it.time : ''} — ${c.yes} in, ${c.maybe} maybe, ${c.no} out, ${c.none} no reply`;
  });
  /** A tournament that runs more than one day: its days, with each day's counts. */
  readonly days = computed(() => { const it = this.store.availabilityFor(); return it ? this.store.answerDays(it) : []; });
  readonly perDay = computed(() => {
    const it = this.store.availabilityFor();
    return it ? this.days().map((d) => ({ date: d, label: fmt(d, { weekday: 'short', month: 'short', day: 'numeric' }), c: this.store.dayCounts(it.key, d) })) : [];
  });
}
