import { Component, computed, inject, input, output } from '@angular/core';
import type { TeamEvent } from '../../core/models';
import { TeamStore } from '../../core/team-store';
import { ToastService } from '../../core/toast.service';
import { duties, safeUrl, shortUrl } from '../../core/tournament';
import { MapLink } from '../../shared/map-link';
import { dayKey } from '@shared/attendance';
import { tournamentDays } from '@shared/matches';
import { fmt } from '../../core/dates';

interface Row { label: string; text?: string; link?: string; copy?: string; note?: string; map?: boolean }

/** The game-day sheet: where, when, what to wear and bring. */
@Component({
  selector: 'th-game-day',
  imports: [MapLink],
  template: `
    <div class="grid g-2">
      <section class="card">
        <div class="card-h"><h3>Game-day sheet</h3><span class="spacer"></span>
          @if (store.can('schedule')) { <button class="btn sm primary" type="button" (click)="edit.emit()">Edit</button> }
        </div>
        <div class="card-b">
          <div class="kv">
            @for (r of rows(); track r.label) {
              <div>{{ r.label }}</div>
              <div>
                @if (r.copy) {
                  <button class="link-btn tn" type="button" (click)="copy(r.copy)"><b>{{ r.copy }}</b> (copy)</button>
                } @else if (r.map) {
                  <th-map-link [address]="event().address" [place]="event().location" [city]="event().city" />
                } @else if (r.link) {
                  <a [href]="r.link" target="_blank" rel="noopener">{{ short(r.link) }}</a>
                } @else if (r.text) {
                  <span class="pw">{{ r.text }}</span>@if (r.note) { <span class="muted"> — {{ r.note }}</span> }
                } @else {
                  <span class="tbd">TBD</span>
                }
              </div>
            }
          </div>
        </div>
      </section>
      <div class="stack">
        @if (dayRows().length) {
          <section class="card" aria-label="Who's coming each day">
            <div class="card-h"><h3>Who's coming</h3></div>
            <div class="card-b stack" style="gap:10px">
              @for (d of dayRows(); track d.date) {
                <div class="gd-day">
                  <div class="row" style="gap:8px">
                    <b>{{ d.label }}</b>
                    <span class="small"><span class="tn">{{ d.c.yes }}</span> in · <span class="tn">{{ d.c.maybe }}</span> maybe · <span class="tn">{{ d.c.no }}</span> out@if (d.c.none) { · <span class="tn">{{ d.c.none }}</span> no reply }</span>
                    <span class="spacer"></span>
                    @if (d.checkIn) {
                      <button class="btn sm" [class.primary]="!d.taken" type="button" (click)="checkIn(d.date)">{{ d.taken ? 'Check-in (' + d.taken + ')' : 'Check in' }}</button>
                    }
                  </div>
                  @if (staff() && (d.out.length || d.none.length)) {
                    <div class="small muted">@if (d.out.length) { Out: {{ d.out.join(', ') }} }@if (d.out.length && d.none.length) { · }@if (d.none.length) { No reply: {{ d.none.join(', ') }} }</div>
                  }
                </div>
              }
            </div>
          </section>
        }
        <section class="card">
          <div class="card-h"><h3>What to bring</h3></div>
          <div class="card-b">
            @if (checklist().length) {
              <ul class="checklist">@for (c of checklist(); track $index) { <li>{{ c }}</li> }</ul>
            } @else { <div class="empty">No checklist yet.</div> }
          </div>
        </section>
        <section class="card">
          <div class="card-h"><h3>Tournament rules</h3></div>
          <div class="card-b small stack" style="gap:6px">
            <p>Players check in with {{ coachNames() }} before leaving the team for any reason, and always go with an exit buddy.</p>
            <p>No phones or AirPods out during play. Text the coaches for anything urgent.</p>
            <p>Leave calls to the coaches. Route feedback to the team coordinator, not the bench.</p>
          </div>
        </section>
      </div>
    </div>`
})
export class GameDay {
  readonly event = input.required<TeamEvent>();
  readonly edit = output<void>();
  readonly store = inject(TeamStore);
  private readonly toast = inject(ToastService);
  readonly short = shortUrl;

  readonly coachNames = computed(() => (this.store.settings()?.coaches ?? []).map((c) => c.name).join(' or ') || 'the coaches');
  readonly checklist = computed(() => {
    const own = this.event().checklist ?? [];
    return own.length ? own : this.store.settings()?.checklist ?? [];
  });

  readonly rows = computed<Row[]>(() => {
    const e = this.event();
    const linkOr = (v?: string): Pick<Row, 'text' | 'link'> => (safeUrl(v) ? { link: safeUrl(v) } : { text: v });
    const code = e.teamCode || this.store.settings()?.teamCode;
    return [
      { label: 'Location', text: e.location, map: !!(e.location || e.address || e.city) },
      { label: 'Parking', text: e.parking },
      { label: 'Waves', text: e.waves },
      { label: 'Arrival time', text: e.arrival },
      { label: 'First match', text: e.start },
      { label: 'Where to meet', text: e.meet },
      { label: 'Uniforms', text: e.uniforms },
      { label: 'Admission', ...linkOr(e.admissions) },
      { label: 'Team code', copy: code },
      { label: 'Match schedule', ...linkOr(e.scheduleLink) },
      { label: 'Ticket help', ...linkOr(e.ticketHelp) },
      ...duties(e).map((d) => d.pid === 'na'
        ? { label: d.label, text: 'Not needed' }
        : { label: d.label, text: `${this.store.playerName(d.pid)}'s family`, note: 'pick up after the last practice, return before the next one' }),
      { label: 'Food plan', text: e.foodPlan },
      { label: 'Restaurant reservations', text: e.reservations },
      { label: 'Notes', text: e.notes }
    ];
  });

  /** Each day's answers, and check-in from the morning of the day on. */
  readonly staff = computed(() => this.store.can('attendance'));
  readonly dayRows = computed(() => {
    const e = this.event();
    if (!this.store.players().length) return [];
    return tournamentDays(e.date, e.endDate).map((d) => {
      const answer = (pid: string) => this.store.rsvpOn(pid, e.eid, d);
      const marks = this.store.attendanceOf(dayKey(e.eid, d))?.marks ?? {};
      const taken = Object.keys(marks).length;
      return {
        date: d, label: fmt(d, { weekday: 'short', month: 'short', day: 'numeric' }), c: this.store.dayCounts(e.eid, d),
        out: this.store.players().filter((p) => answer(p.pid) === 'no').map((p) => p.first),
        none: this.store.players().filter((p) => !answer(p.pid)).map((p) => p.first),
        checkIn: this.store.canCheckIn(e.eid, d), taken: taken ? `${taken} marked` : ''
      };
    });
  });
  checkIn(date: string) { const it = this.store.tournamentDay(this.event().eid, date); if (it) this.store.attendanceFor.set(it); }

  async copy(text: string) {
    try { await navigator.clipboard.writeText(text); this.toast.show('Copied'); }
    catch { this.toast.show(text); }
  }
}
