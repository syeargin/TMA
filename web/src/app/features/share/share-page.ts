import { Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { Meta } from '@angular/platform-browser';
import { ApiService } from '../../core/api.service';
import { fmt, fmtRange } from '../../core/dates';
import { HeaderService } from '../../core/header.service';
import type { PublicRow, PublicShare } from '../../core/models';

/**
 * /s/:code: a tournament page or a ref group's jobs, shared by staff with people outside the team.
 * No sign-in. First names only. Refreshes itself every minute while it's open.
 */
@Component({
  selector: 'th-share-page',
  template: `
    <main class="share-page">
      @if (view(); as v) {
        <header class="share-h" [style.background]="v.colors?.primary || null">
          <div class="share-kicker">{{ [v.club, v.team].filter(nonEmpty).join(' · ') }}</div>
          @if (v.kind === 'ref') {
            <h1>Ref jobs · {{ v.groupLabel }}</h1>
            <div class="share-sub">{{ v.title }} · {{ fmtRange(v.date, v.endDate) }}</div>
          } @else {
            <h1>{{ v.title }}</h1>
            <div class="share-sub">{{ fmtRange(v.date, v.endDate) }}@if (v.placement) { · <b>Finished {{ v.placement }}</b> }@if (v.record && v.record.won + v.record.lost) { · <b>{{ v.record.won }}–{{ v.record.lost }}</b>@if (!v.placement) { so far } }</div>
          }
        </header>

        @if (v.over) {
          <section class="card pad share-over">
            <b>This tournament is over.</b>
            @if (v.kind === 'tournament' && v.placement) { {{ v.team }} finished <b>{{ v.placement }}</b>@if (v.record) {, {{ v.record.won }}–{{ v.record.lost }}}. }
            @else if (v.kind === 'tournament' && v.record) { {{ v.team }} went {{ v.record.won }}–{{ v.record.lost }}. }
            <div class="muted small" style="margin-top:4px">Thanks for following along.</div>
          </section>
        } @else if (v.kind === 'tournament') {
          @if (nextRow(); as n) {
            <section class="share-next">
              <div class="share-lbl">Next match</div>
              <div class="share-next-t">{{ n.time || 'Time TBD' }}@if (n.court) { · Court {{ n.court }} }</div>
              <div class="small">{{ n.text }}@if (n.label) { · {{ n.label }} }@if (dayCount() > 1) { · {{ fmt(n.date) }} }</div>
            </section>
          }
          @if (v.place.venue || v.place.address || v.place.city) {
            <section class="share-where">
              <div><b>{{ v.place.venue || v.place.city }}</b>@if (v.place.address || (v.place.venue && v.place.city)) { <div class="muted small">{{ [v.place.address, v.place.venue ? v.place.city : ''].filter(nonEmpty).join(', ') }}</div> }</div>
              @if (v.place.map) { <a class="link-btn small" [href]="v.place.map" target="_blank" rel="noopener noreferrer">Directions</a> }
            </section>
          }
          @if (v.days.length > 1) {
            <nav class="chips share-days" aria-label="Day">
              @for (d of v.days; track d.date; let i = $index) {
                <button class="chip" type="button" [attr.aria-pressed]="i === dayIndex()" (click)="day.set(i)">{{ fmt(d.date) }}</button>
              }
            </nav>
          }
          @if (shownDay(); as d) {
            <section class="card share-list">
              @if (d.pool) { <div class="share-lbl" style="padding:10px 14px 0">Pool {{ d.pool }}</div> }
              @for (r of d.rows; track r.id) {
                @if (r.head) { <div class="share-lbl share-phase">{{ r.head }}</div> }
                <div class="share-row" [class.work]="r.work" [class.next]="r.id === v.next">
                  <div class="share-time">{{ r.time || 'TBD' }}<div class="muted small">@if (r.court) { Ct {{ r.court }} }</div></div>
                  <div class="grow">
                    @if (r.work) { <span class="muted">Team works: {{ r.text }}</span> } @else { <b>{{ r.text }}</b> }
                    <div class="muted small">{{ [r.label, r.cond || (r.ifWe ? 'If we ' + r.ifWe : ''), r.score || ''].filter(nonEmpty).join(' · ') }}</div>
                  </div>
                  @if (r.result) { <span class="pill" [class.p-ok]="r.result === 'W'" [class.p-bad]="r.result === 'L'">{{ r.result === 'W' ? 'Won' : 'Lost' }}</span> }
                  @else if (r.work) { <span class="pill p-feed">Reffing</span> }
                  @else if (r.id === v.next) { <span class="pill p-mute">Up next</span> }
                </div>
              } @empty {
                @if (v.plans?.[d.date]; as pl) {
                  <div class="share-plan"><b>{{ pl.what || 'Bracket play' }}</b><div class="small">Placed after {{ prevDay(d.date) }}'s results.@if (pl.window) { {{ pl.window }}. }</div><div class="muted small">Matches show here once they're out.</div></div>
                } @else {
                  <div class="empty">The match schedule isn't in yet. Check back closer to the day.</div>
                }
              }
            </section>
          } @else {
            <section class="card pad"><span class="muted">The match schedule isn't in yet. Check back closer to the day.</span></section>
          }
          @if (v.roster.length) {
            <section class="card pad" style="margin-top:12px">
              <div class="share-lbl">Roster</div>
              <div class="share-roster">@for (p of v.roster; track $index) { <span>@if (p.jersey) { <b>#{{ p.jersey }}</b> }{{ p.first }}</span> }</div>
            </section>
          }
          <p class="muted small share-foot">Times are as entered by the coaches and can shift if matches run long.@if (v.updatedAt) { Updated {{ when(v.updatedAt) }}. } This page refreshes by itself.</p>
        } @else {
          <nav class="chips share-days" aria-label="View">
            <button class="chip" type="button" [attr.aria-pressed]="!byMatch()" (click)="byMatch.set(false)">By player</button>
            <button class="chip" type="button" [attr.aria-pressed]="byMatch()" (click)="byMatch.set(true)">By match</button>
          </nav>
          @if (!byMatch()) {
            <section class="card share-list">
              @for (p of v.players; track p.first) {
                <div class="share-who"><b>{{ p.first }}</b>
                  <div>@for (i of p.items; track $index) { <div>@for (w of i.what.split(' · '); track $index) { <div>{{ w }}</div> }<div class="muted small">{{ i.where }}</div></div> }</div>
                </div>
              } @empty { <div class="empty">No jobs are assigned yet.</div> }
              @if (v.off.length) { <div class="share-who"><b>Off</b><div class="muted">{{ v.off.join(', ') }}</div></div> }
            </section>
          } @else {
            @for (m of v.matches; track m.id) {
              <section class="card pad share-wm">
                <div class="share-wm-h"><b>{{ [m.label, m.time, m.court ? 'Court ' + m.court : ''].filter(nonEmpty).join(' · ') }}</b><span class="muted small">{{ m.teams }}</span></div>
                @for (j of m.jobs; track j.job) { <div class="share-job"><span>{{ j.job }}</span><b>{{ j.who }}</b></div> }
                @empty { <div class="muted small">Jobs aren't assigned yet.</div> }
              </section>
            } @empty { <section class="card pad"><span class="muted">{{ v.groupLabel }} isn't working any matches yet.</span></section> }
          }
          <p class="muted small share-foot">Be at the court 10 minutes early.@if (v.updatedAt) { Updated {{ when(v.updatedAt) }}. }</p>
        }
        <p class="share-credit">Shared by {{ v.team }} staff with Teem Hub</p>
      } @else if (error()) {
        <section class="card pad" style="margin-top:24px"><h2 style="margin-top:0">Link not working</h2><p>{{ error() }}</p></section>
      } @else {
        <p class="muted" style="margin-top:24px;text-align:center">Loading…</p>
      }
    </main>`
})
export class SharePage {
  readonly code = input.required<string>();
  private readonly api = inject(ApiService);
  readonly view = signal<PublicShare | null>(null);
  readonly error = signal('');
  readonly day = signal<number | null>(null);
  readonly byMatch = signal(false);
  readonly fmt = fmt;
  readonly fmtRange = fmtRange;
  readonly nonEmpty = (s: string) => !!s;

  /** The day before, for "placed after Saturday's results". */
  prevDay(date: string) { const v = this.view(); const ds = v?.kind === 'tournament' ? v.days.map((d) => d.date) : []; const i = ds.indexOf(date); return i > 0 ? fmt(ds[i - 1], { weekday: 'long' }) : 'the first day'; }
  readonly dayCount = computed(() => { const v = this.view(); return v?.kind === 'tournament' ? v.days.length : 0; });
  /** The day picked, else today if it's a tournament day, else the first. */
  readonly dayIndex = computed(() => {
    const v = this.view();
    if (v?.kind !== 'tournament') return 0;
    const picked = this.day();
    if (picked !== null && picked < v.days.length) return picked;
    const t = v.days.findIndex((d) => d.date === v.today);
    return t >= 0 ? t : 0;
  });
  readonly shownDay = computed(() => { const v = this.view(); return v?.kind === 'tournament' ? v.days[this.dayIndex()] ?? null : null; });
  readonly nextRow = computed<PublicRow | null>(() => {
    const v = this.view();
    return v?.kind === 'tournament' && v.next ? v.days.flatMap((d) => d.rows).find((r) => r.id === v.next) ?? null : null;
  });

  constructor() {
    inject(HeaderService).reset();
    // Not for search engines (the API says so too).
    const meta = inject(Meta);
    meta.updateTag({ name: 'robots', content: 'noindex, nofollow' });
    meta.updateTag({ name: 'referrer', content: 'no-referrer' });
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void this.load(); }, 60_000);
    inject(DestroyRef).onDestroy(() => { clearInterval(timer); meta.removeTag("name='robots'"); meta.removeTag("name='referrer'"); });
    queueMicrotask(() => void this.load());
  }

  async load() {
    try { this.view.set(await this.api.publicShare(this.code())); this.error.set(''); }
    catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 404) { this.view.set(null); this.error.set('This link was turned off or replaced. Ask the team for a new one.'); }
      else if (!this.view()) this.error.set((err as Error).message);
    }
  }

  when(iso: string) { return new Date(iso).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }); }
}
