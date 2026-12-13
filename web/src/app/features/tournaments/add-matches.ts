import { Component, ViewEncapsulation, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FORMAT_LABELS, ROUNDS, dayOfWeek, dropped, expandCode, matchLabel, minutesOfDay, nextRound, ordinal, poolName, poolOrder, poolsOn, readCode, readFuture, readMatchNo, readTime, timeText, tournamentDays, workList, type Format } from '@shared/matches';
import type { AddMatches as AddBody } from '../../core/api.service';
import { fmt } from '../../core/dates';
import type { TeamEvent } from '../../core/models';
import { TeamStore } from '../../core/team-store';
import { Sheet } from '../../shared/sheet';

type Mode = 'one' | 'pool' | 'round';
/** What happens if we win, or if we lose: a match we play, one we work, or nothing yet. */
type Outcome = { act: 'play' | 'work' | 'none'; label: string; no: string; date: string; time: string; court: string; who: string };
/** One line of "if we finish": finish this place → play or work this match. */
type Line = { place: number; act: 'play' | 'work'; no: string; time: string; court: string; who: string };
type RoundForm = {
  /** What this round comes after: a new bracket match (added here), one already on the list, or our finish in a pool. */
  after: 'new' | 'match' | 'pool'; afterMatch: string; pool: string; size: number; pday: string;
  bracket: string; name: string; court: string; time: string; gap: number; format: Format; opponent: string; no: string;
  win: Outcome; lose: Outcome;
};
const outcome = (act: Outcome['act']): Outcome => ({ act, label: '', no: '', date: '', time: '', court: '', who: '' });
const freshRound = (): RoundForm => ({
  after: 'new', afterMatch: '', pool: '', size: 3, pday: '',
  bracket: 'Gold', name: 'Quarterfinal', court: '', time: '', gap: 60, format: 3, opponent: '', no: '',
  win: outcome('play'), lose: outcome('work')
});
type Row = { time: string; kind: 'play' | 'work'; text: string; note?: string };
const GAPS = [45, 60, 75, 90];

/**
 * Adding matches quickly (fast match entry): one at a time with taps (good on a phone), a whole pool
 * from its format, or the next round of a bracket with "if we win / if we lose" rows. Everything lands
 * in the Matches table, where any row can be changed.
 */
@Component({
  selector: 'th-add-matches',
  imports: [Sheet],
  styleUrl: '../stats/matches.css',
  encapsulation: ViewEncapsulation.None,
  template: `
    <th-sheet [heading]="'Add matches · ' + dayLabel(date())" [open]="open()" (closed)="closed.emit()">
      <div class="am">
        <div class="mt-seg am-modes" role="group" aria-label="How to add">
          <button type="button" [attr.aria-pressed]="mode() === 'one'" (click)="mode.set('one')">One at a time</button>
          <button type="button" [attr.aria-pressed]="mode() === 'pool'" (click)="mode.set('pool')">Fill from the pool</button>
          <button type="button" [attr.aria-pressed]="mode() === 'round'" (click)="mode.set('round')">Next round</button>
        </div>

        @if (days().length > 1) {
          <div class="am-chips" role="group" aria-label="Day">
            @for (d of days(); track d) { <button type="button" class="chip" [attr.aria-pressed]="d === date()" (click)="setDate(d)">{{ dayLabel(d) }}</button> }
          </div>
        }

        @switch (mode()) {
          @case ('one') {
            <div class="am-chips" role="group" aria-label="Kind of match">
              <button type="button" class="chip" [attr.aria-pressed]="one().kind === 'play'" (click)="setOne('kind', 'play')">We play</button>
              <button type="button" class="chip" [attr.aria-pressed]="one().kind === 'work'" (click)="setOne('kind', 'work')">We work (ref)</button>
            </div>
            <div class="label">Time</div>
            <div class="am-chips" role="group" aria-label="Time">
              @for (t of timeChoices(); track $index) { <button type="button" class="chip" [attr.aria-pressed]="one().time === t" (click)="setOne('time', t)">{{ short(t) }}</button> }
              <input class="am-in" aria-label="Another time" placeholder="Other: 2:15p" [value]="timeChoices().includes(one().time) ? '' : one().time" (change)="setOne('time', $any($event.target).value)">
            </div>
            <div class="label">Court</div>
            <div class="am-chips" role="group" aria-label="Court">
              @for (c of courts(); track c) { <button type="button" class="chip" [attr.aria-pressed]="one().court === c" (click)="setOne('court', c)">{{ c }}</button> }
              <input class="am-in sm" aria-label="Another court" placeholder="Other" [value]="courts().includes(one().court) ? '' : one().court" (change)="setOne('court', $any($event.target).value.trim())">
            </div>
            <label class="am-label am-no">Match # <span class="muted small">(from the pool sheet, if you have it)</span><input class="am-in sm" inputmode="numeric" [value]="one().no" (input)="setOne('no', $any($event.target).value)" placeholder="2"></label>
            @if (one().kind === 'play') {
              <div class="label">Opponent</div>
              <div class="am-chips" role="group" aria-label="Opponent">
                @for (t of teams(); track t) { <button type="button" class="chip" [attr.aria-pressed]="one().opponent === t" (click)="setOne('opponent', one().opponent === t ? '' : t)">{{ t }}</button> }
              </div>
              <input class="am-in wide" aria-label="Opponent" placeholder="Someone else, or leave blank for TBD" [value]="teams().includes(one().opponent) ? '' : one().opponent" (input)="setOne('opponent', $any($event.target).value)">
            } @else {
              <div class="label">Teams playing</div>
              <div class="mt-vs">
                <input [value]="one().a" (input)="setOne('a', $any($event.target).value)" [attr.list]="'am-teams'" aria-label="First team" placeholder="Lakeside 13 Gold">
                <span class="muted">v</span>
                <input [value]="one().b" (input)="setOne('b', $any($event.target).value)" [attr.list]="'am-teams'" aria-label="Second team" placeholder="Coastal 13 Red">
              </div>
              <datalist id="am-teams">@for (t of teams(); track t) { <option [value]="t"></option> }</datalist>
            }
            @if (added()) { <p class="hint ok" role="status">{{ added() }}</p> }
            @if (error()) { <p class="hint warn" role="alert">{{ error() }}</p> }
            <div class="row">
              <button class="btn primary grow" type="button" [disabled]="busy()" (click)="addOne()">{{ busy() ? 'Adding…' : 'Add · next match →' }}</button>
              <button class="btn ghost" type="button" (click)="closed.emit()">Done</button>
            </div>
            <p class="hint">The time, court and teams are guessed from the last match. Tap to change, then add.</p>
          }

          @case ('pool') {
            <div class="g-2">
              <div><div class="label">Teams in the pool</div>
                <div class="am-chips">@for (n of sizes; track n) { <button type="button" class="chip" [attr.aria-pressed]="pool().size === n" (click)="setPool('size', n)">{{ n }}</button> }</div></div>
              <div><div class="label">We're team</div>
                <div class="am-chips">@for (n of seeds(); track n) { <button type="button" class="chip" [attr.aria-pressed]="pool().us === n" (click)="setPool('us', n)">{{ n }}</button> }</div></div>
            </div>
            <div class="label">Other teams, by their number on the pool sheet</div>
            <div class="am-teams">
              @for (n of seeds(); track n) {
                @if (n !== pool().us) {
                  <label class="am-team"><span>{{ n }}</span><input [value]="pool().names[n - 1] ?? ''" (input)="setName(n, $any($event.target).value)" [attr.list]="'am-known'" [attr.aria-label]="'Team ' + n" placeholder="Team name"></label>
                } @else {
                  <div class="am-team us"><span>{{ n }}</span><b>{{ store.teamName() }}</b> <span class="muted small">(us)</span></div>
                }
              }
            </div>
            <datalist id="am-known">@for (t of teams(); track t) { <option [value]="t"></option> }</datalist>
            <div class="mt-three">
              <label>Pool<input [value]="pool().name" (input)="setPool('name', $any($event.target).value)" placeholder="7"></label>
              <label>Court<input [value]="pool().court" (input)="setPool('court', $any($event.target).value)" placeholder="6"></label>
              <label>First match<input [value]="pool().first" (change)="setPool('first', readTime($any($event.target).value) || $any($event.target).value)" placeholder="8:00 AM"></label>
              <label>Apart<select [value]="pool().gap" (change)="setPool('gap', +$any($event.target).value)">@for (g of gaps; track g) { <option [value]="g" [selected]="g === pool().gap">{{ g }} min</option> }</select></label>
              <label>Sets<select (change)="setPool('format', +$any($event.target).value)">@for (f of poolFormats; track f) { <option [value]="f" [selected]="f === pool().format">{{ formatLabel(f) }}</option> }</select></label>
            </div>
            <div class="card am-prev">
              <div class="label">Adds {{ poolRows().length }} of the {{ order().length }} pool matches</div>
              @for (r of poolRows(); track $index) {
                <div class="am-row"><span class="tn">{{ short(r.time) || '—' }}</span><span>{{ r.text }}@if (r.note) { <span class="muted small"> · {{ r.note }}</span> }</span><span class="mt-kind" [class.work]="r.kind === 'work'">{{ r.kind === 'work' ? 'We work' : 'We play' }}</span></div>
              }
            </div>
            <p class="hint">Uses the usual order for a {{ pool().size }}-team pool. Check it against the posted sheet; every row can be changed after.</p>
            @if (error()) { <p class="hint warn" role="alert">{{ error() }}</p> }
            <div class="row">
              <button class="btn primary" type="button" [disabled]="busy() || !poolRows().length" (click)="addPool()">{{ busy() ? 'Adding…' : 'Add ' + poolRows().length + ' matches' }}</button>
              <button class="btn ghost" type="button" (click)="closed.emit()">Cancel</button>
            </div>
          }

          @case ('round') {
            <div class="label">Comes after</div>
            <div class="mt-seg am-after" role="group" aria-label="What this round comes after">
              <button type="button" [attr.aria-pressed]="round().after === 'new'" (click)="setRound('after', 'new')">A new bracket match</button>
              <button type="button" [attr.aria-pressed]="round().after === 'match'" (click)="setRound('after', 'match')">A match we play</button>
              <button type="button" [attr.aria-pressed]="round().after === 'pool'" (click)="setRound('after', 'pool')">Our finish in a pool</button>
            </div>

            @if (round().after === 'pool') {
              <div class="mt-three">
                <label>Pool
                  <select (change)="setRound('pool', $any($event.target).value)">
                    @for (p of pools(); track p) { <option [value]="p" [selected]="p === round().pool">{{ poolName(p) }}</option> }
                    <option value="" [selected]="!pools().includes(round().pool)">Other…</option>
                  </select>
                </label>
                @if (!pools().includes(round().pool)) { <label>Pool name<input [value]="round().pool" (input)="setRound('pool', $any($event.target).value)" placeholder="R1P1"></label> }
                <label>Teams in it<select (change)="setRound('size', +$any($event.target).value)">@for (n of sizes; track n) { <option [value]="n" [selected]="n === round().size">{{ n }}</option> }</select></label>
                <label>Sets<select (change)="setFormat($any($event.target).value)">@for (f of allFormats; track f) { <option [value]="f" [selected]="f === round().format">{{ formatLabel(f) }}</option> }</select></label>
              </div>
              <div class="row am-paste-row">
                <div class="label" style="margin:0">If we finish</div>
                <button class="link-btn small" type="button" (click)="pasting.set(!pasting())" [attr.aria-expanded]="pasting()">{{ pasting() ? 'Hide paste' : 'Paste from the tournament site' }}</button>
              </div>
              @if (pasting()) {
                <label class="am-label">Copy the pool's <b>Future</b> table on the tournament site and paste it here
                  <textarea rows="6" [value]="paste()" (input)="paste.set($any($event.target).value)" placeholder="Future&#10;1st&#10;R1X1M1&#10;Sat 12:30 pm&#10;Ct 9 …"></textarea>
                </label>
                <div class="row"><button class="btn sm" type="button" (click)="readPaste()" [disabled]="!paste().trim()">Read it</button></div>
              }
              @if (pasteNote()) { <p class="hint" role="status">{{ pasteNote() }}</p> }
              <div class="am-lines">
                @for (l of lines(); track $index; let i = $index) {
                  <div class="am-line">
                    <div class="am-line-r">
                      <select class="am-place" aria-label="Finish" (change)="setLine(i, 'place', +$any($event.target).value)">@for (n of places(); track n) { <option [value]="n" [selected]="n === l.place">{{ ordinal(n) }}</option> }</select>
                      <div class="mt-seg sm" role="group" aria-label="Play or work"><button type="button" [attr.aria-pressed]="l.act === 'play'" (click)="setLine(i, 'act', 'play')">Play</button><button type="button" [attr.aria-pressed]="l.act === 'work'" (click)="setLine(i, 'act', 'work')">Work</button></div>
                      <input class="am-code" aria-label="Match code" [value]="l.no" (change)="setLine(i, 'no', expand($any($event.target).value))" placeholder="Code: X1">
                      <button class="link-btn small" type="button" (click)="dropLine(i)" [attr.aria-label]="'Remove the ' + ordinal(l.place) + ' line'">✕</button>
                    </div>
                    <div class="am-line-r">
                      <input class="am-time" aria-label="Time" [value]="l.time" (change)="setLine(i, 'time', readTime($any($event.target).value) || $any($event.target).value)" placeholder="11:30 AM">
                      <input class="am-court" aria-label="Court" [value]="l.court" (input)="setLine(i, 'court', $any($event.target).value)" placeholder="Ct">
                      <input class="am-who" aria-label="Opponent or teams" [value]="l.who" (input)="setLine(i, 'who', $any($event.target).value)" [placeholder]="l.act === 'work' ? 'Teams (if known)' : 'Opponent (if known)'">
                    </div>
                  </div>
                }
                <button class="link-btn small" type="button" (click)="addLine()">+ Add a line</button>
              </div>
              @if (days().length > 1) {
                <label class="am-label">Day<select (change)="setRound('pday', $any($event.target).value)">@for (d of days(); track d) { <option [value]="d" [selected]="d === (round().pday || date())">{{ dayLabel(d) }}</option> }</select></label>
              }
            } @else {
              @if (round().after === 'match') {
                <label class="am-label">Which match
                  <select (change)="setRound('afterMatch', $any($event.target).value)">
                    <option value="" [selected]="!round().afterMatch">Pick a match…</option>
                    @for (m of ourMatches(); track m.id) { <option [value]="m.id" [selected]="m.id === round().afterMatch">{{ m.label }}</option> }
                  </select>
                </label>
              } @else {
                <div class="label">Bracket</div>
                <div class="am-chips">
                  @for (b of brackets; track b) { <button type="button" class="chip" [attr.aria-pressed]="round().bracket === b" (click)="setRound('bracket', b)">{{ b }}</button> }
                  <input class="am-in" aria-label="Other bracket" placeholder="Other" [value]="brackets.includes(round().bracket) ? '' : round().bracket" (input)="setRound('bracket', $any($event.target).value)">
                </div>
                <div class="label">This round</div>
                <div class="am-chips">@for (r of rounds; track r) { <button type="button" class="chip" [attr.aria-pressed]="round().name === r" (click)="setRound('name', r)">{{ r }}</button> }</div>
                <div class="mt-three">
                  <label>Court<input [value]="round().court" (input)="setRound('court', $any($event.target).value)" placeholder="3"></label>
                  <label>Time<input [value]="round().time" (change)="setRound('time', readTime($any($event.target).value) || $any($event.target).value)" placeholder="9:00 AM"></label>
                  <label>Next one<select (change)="setRound('gap', +$any($event.target).value)">@for (g of gaps; track g) { <option [value]="g" [selected]="g === round().gap">{{ g }} min later</option> }</select></label>
                  <label>Sets<select (change)="setFormat($any($event.target).value)">@for (f of allFormats; track f) { <option [value]="f" [selected]="f === round().format">{{ formatLabel(f) }}</option> }</select></label>
                </div>
                <label class="am-label am-no">Match # <span class="muted small">(from the bracket sheet, if posted: 14 or R1X3M1)</span><input class="am-in sm" [value]="round().no" (input)="setRound('no', $any($event.target).value)" placeholder="14"></label>
                <label class="am-label">Opponent <span class="muted small">(if known)</span><input [value]="round().opponent" (input)="setRound('opponent', $any($event.target).value)" [attr.list]="'am-known2'" placeholder="Leave blank until it's known"></label>
                <datalist id="am-known2">@for (t of teams(); track t) { <option [value]="t"></option> }</datalist>
              }
              @for (side of sides; track side) {
                @let o = outcome(side);
                <div class="am-out" [class.win]="side === 'win'" [class.lose]="side === 'lose'">
                  <div class="row am-out-h">
                    <b>{{ side === 'win' ? 'If we win' : 'If we lose' }}</b>
                    <div class="mt-seg sm" role="group" [attr.aria-label]="side === 'win' ? 'If we win' : 'If we lose'">
                      <button type="button" [attr.aria-pressed]="o.act === 'play'" (click)="setOut(side, 'act', 'play')">We play</button>
                      <button type="button" [attr.aria-pressed]="o.act === 'work'" (click)="setOut(side, 'act', 'work')">We work</button>
                      <button type="button" [attr.aria-pressed]="o.act === 'none'" (click)="setOut(side, 'act', 'none')">Nothing yet</button>
                    </div>
                  </div>
                  @if (o.act !== 'none') {
                    <div class="mt-three">
                      <label>Bracket and round<input [value]="o.label" (input)="setOut(side, 'label', $any($event.target).value)" [placeholder]="defaultLabel(side)"></label>
                      <label>Match #<input [value]="o.no" (input)="setOut(side, 'no', $any($event.target).value)" placeholder="R2GM1"></label>
                      @if (days().length > 1) { <label>Day<select (change)="setOut(side, 'date', $any($event.target).value)">@for (d of days(); track d) { <option [value]="d" [selected]="d === (o.date || baseDate())">{{ dayLabel(d) }}</option> }</select></label> }
                      <label>Time<input [value]="o.time" (change)="setOut(side, 'time', readTime($any($event.target).value) || $any($event.target).value)" [placeholder]="defaultTime()"></label>
                      <label>Court<input [value]="o.court" (input)="setOut(side, 'court', $any($event.target).value)" [placeholder]="defaultCourt() || 'Ct'"></label>
                    </div>
                    <label class="am-label">{{ o.act === 'work' ? 'Teams playing' : 'Opponent' }} <span class="muted small">(if known)</span><input [value]="o.who" (input)="setOut(side, 'who', $any($event.target).value)" [placeholder]="o.act === 'work' ? 'Aces v Bolts' : 'Winner of R1X1M1'"></label>
                  }
                </div>
              }
            }
            <div class="card am-prev">
              <div class="label">Adds {{ roundRows().length }} {{ roundRows().length === 1 ? 'match' : 'matches' }}</div>
              @for (r of roundRows(); track $index) {
                <div class="am-row"><span class="tn">{{ short(r.time) || '—' }}</span><span>{{ r.text }}@if (r.note) { <span class="muted small"> · {{ r.note }}</span> }</span><span class="mt-kind" [class.work]="r.kind === 'work'">{{ r.kind === 'work' ? 'We work' : 'We play' }}</span></div>
              } @empty { <div class="muted small">Nothing yet.</div> }
            </div>
            <p class="hint">"If" rows show as possible. Once the score is in (or you confirm where we finished the pool), the ones that didn't happen drop off.</p>
            @if (error()) { <p class="hint warn" role="alert">{{ error() }}</p> }
            <div class="row">
              <button class="btn primary" type="button" [disabled]="busy() || !roundRows().length" (click)="addRound()">{{ busy() ? 'Adding…' : 'Add ' + roundRows().length + (roundRows().length === 1 ? ' match' : ' matches') }}</button>
              <button class="btn ghost" type="button" (click)="closed.emit()">Cancel</button>
            </div>
          }
        }
      </div>
    </th-sheet>
  `
})
export class AddMatches {
  readonly event = input.required<TeamEvent>();
  readonly open = input(false);
  /** The day it opens on, and how it opens. */
  readonly start = input('');
  readonly startMode = input<Mode>('one');
  readonly closed = output<void>();
  readonly store = inject(TeamStore);
  readonly readTime = readTime;
  readonly gaps = GAPS;
  readonly sizes = [3, 4, 5, 6];
  readonly poolFormats = [2, 3];
  readonly allFormats = [2, 3, 5];
  readonly brackets = ['Gold', 'Silver', 'Bronze'];
  readonly rounds = ROUNDS;

  readonly mode = signal<Mode>('one');
  readonly date = signal('');
  readonly busy = signal(false);
  readonly error = signal('');
  readonly added = signal('');
  readonly one = signal({ kind: 'play' as 'play' | 'work', time: '', court: '', opponent: '', a: '', b: '', no: '' });
  readonly pool = signal({ size: 4, us: 2, names: [] as string[], name: '', court: '', first: '8:00 AM', gap: 60, format: 2 as Format });
  readonly round = signal<RoundForm>(freshRound());

  readonly doc = computed(() => this.store.matches()[this.event().eid]);
  readonly days = computed(() => tournamentDays(this.event().date, this.event().endDate));

  constructor() {
    // Each time it opens: the day and mode asked for, and fresh guesses from what's entered.
    effect(() => {
      if (!this.open()) return;
      const d = this.start() || this.days()[0];
      const mode = this.startMode();
      untracked(() => { this.mode.set(mode); this.setDate(d); });
    });
  }

  dayLabel(d: string) { return d ? fmt(d, { weekday: 'short', month: 'short', day: 'numeric' }) : ''; }
  formatLabel(f: number) { return FORMAT_LABELS[f as Format] ?? `${f} sets`; }
  short(t: string) { return t.replace(/:00 /, ' ').replace(' AM', 'a').replace(' PM', 'p'); }

  /** The day's matches, ours and the ones we work, latest first. */
  private onDay(d: string) {
    const doc = this.doc();
    const all = [
      ...Object.values(doc?.matches ?? {}).filter((m) => m.date === d).map((m) => ({ time: m.time, court: m.court })),
      ...workList(doc).filter((w) => w.date === d).map((w) => ({ time: w.time, court: w.court }))
    ];
    return all.filter((x) => minutesOfDay(x.time) !== null).sort((a, b) => minutesOfDay(b.time)! - minutesOfDay(a.time)!);
  }
  /** The next match's time and court: an hour after the day's last, on its court. */
  private guess(d: string, gap = 60) {
    const last = this.onDay(d)[0];
    return { time: last ? timeText(minutesOfDay(last.time)! + gap) : '8:00 AM', court: last?.court ?? '' };
  }
  setDate(d: string) {
    this.date.set(d);
    this.error.set(''); this.added.set('');
    const g = this.guess(d);
    this.one.set({ kind: 'play', time: g.time, court: g.court, opponent: '', a: '', b: '', no: '' });
    this.pool.update((p) => ({ ...p, court: p.court || g.court }));
    this.round.update((r) => ({ ...freshRound(), after: r.after, pool: r.pool || this.pools()[0] || '', court: g.court, time: g.time }));
    this.resetLines();
  }

  // ----- one at a time -----
  readonly timeChoices = computed(() => {
    const m = minutesOfDay(this.guess(this.date()).time) ?? 480;
    return [m - 30, m, m + 30, m + 60].map(timeText);
  });
  readonly courts = computed(() => [...new Set([...this.onDay(this.date()), ...this.onDay(this.days()[0])].map((x) => x.court ?? '').filter(Boolean))].slice(0, 4));
  /** Teams already on this tournament: opponents and work matches, newest pools first. */
  readonly teams = computed(() => {
    const doc = this.doc();
    return [...new Set([...Object.values(doc?.matches ?? {}).map((m) => m.opponent ?? ''), ...workList(doc).flatMap((w) => w.teams)].map((t) => t.trim()).filter(Boolean))].sort().slice(0, 12);
  });
  setOne(k: 'kind' | 'time' | 'court' | 'opponent' | 'a' | 'b' | 'no', v: string) {
    if (k === 'time' && v.trim()) v = readTime(v) || v.trim();
    this.one.update((o) => ({ ...o, [k]: v }));
    this.error.set('');
  }
  async addOne() {
    const o = this.one();
    if (o.time && minutesOfDay(o.time) === null) { this.error.set('Use a time like 8:00 AM.'); return; }
    if (o.kind === 'work' && !o.a.trim() && !o.b.trim()) { this.error.set('Enter the teams playing (at least one).'); return; }
    const body: AddBody = { date: this.date() };
    const no = o.no.trim() ? readMatchNo(o.no) : null;
    const num = no ? { matchNo: no.matchNo, ...(no.pool ? { pool: no.pool } : {}) } : {};
    if (o.kind === 'play') body.play = [{ time: o.time || undefined, court: o.court || undefined, opponent: o.opponent.trim() || undefined, format: this.lastFormat(), ...num }];
    else body.work = [{ time: o.time || undefined, court: o.court || undefined, teams: [o.a.trim(), o.b.trim()], ...num }];
    this.busy.set(true);
    const ok = await this.store.addMatches(this.event().eid, body, '');
    this.busy.set(false);
    if (!ok) return;
    const what = o.kind === 'play' ? (o.opponent.trim() ? `vs ${o.opponent.trim()}` : 'a match') : `${[o.a, o.b].filter((x) => x.trim()).join(' v ')} (we work)`;
    this.added.set(`Added ${what}${o.time ? ` at ${o.time}` : ''}. Next one:`);
    const t = minutesOfDay(o.time);
    this.one.set({ kind: 'play', time: t === null ? this.guess(this.date()).time : timeText(t + 60), court: o.court, opponent: '', a: '', b: '', no: '' });
  }
  private lastFormat(): Format {
    const ms = Object.values(this.doc()?.matches ?? {}).filter((m) => m.date === this.date()).sort((a, b) => b.n - a.n);
    return (ms[0]?.format ?? 2) as Format;
  }

  // ----- fill from the pool -----
  readonly seeds = computed(() => Array.from({ length: this.pool().size }, (_, i) => i + 1));
  readonly order = computed(() => poolOrder(this.pool().size));
  setPool<K extends 'size' | 'us' | 'name' | 'court' | 'first' | 'gap' | 'format'>(k: K, v: string | number) {
    this.pool.update((p) => {
      const next = { ...p, [k]: v };
      if (k === 'size' && next.us > next.size) next.us = next.size;
      return next;
    });
    this.error.set('');
  }
  setName(n: number, v: string) { this.pool.update((p) => { const names = [...p.names]; names[n - 1] = v; return { ...p, names }; }); }
  private teamName(n: number) { const p = this.pool(); return n === p.us ? this.store.teamName() : (p.names[n - 1] ?? '').trim() || `Team ${n}`; }
  readonly poolRows = computed<(Row & { a: string; b: string; no: number })[]>(() => {
    const p = this.pool();
    const first = minutesOfDay(p.first);
    type PR = Row & { a: string; b: string; no: number };
    return this.order().flatMap((m, i): PR[] => {
      const time = first === null ? '' : timeText(first + i * p.gap);
      const a = this.teamName(m.a), b = this.teamName(m.b);
      if (m.a === p.us || m.b === p.us) { const opp = this.teamName(m.a === p.us ? m.b : m.a); return [{ time, kind: 'play', text: `vs ${opp}`, note: `M${i + 1}`, a: opp, b: '', no: i + 1 }]; }
      if (m.w === p.us) return [{ time, kind: 'work', text: `${a} v ${b}`, note: `M${i + 1}`, a, b, no: i + 1 }];
      return [];
    });
  });
  async addPool() {
    const p = this.pool();
    if (minutesOfDay(p.first) === null) { this.error.set('Use a time like 8:00 AM for the first match.'); return; }
    const missing = this.seeds().filter((n) => n !== p.us && !(p.names[n - 1] ?? '').trim());
    if (missing.length) { this.error.set(`Enter team ${missing.join(', ')}'s name (it's how the matches are listed).`); return; }
    const court = p.court.trim() || undefined;
    const pool = p.name.trim() ? { pool: p.name.trim().replace(/^pool\s*/i, '') } : {};
    const rows = this.poolRows();
    const body: AddBody = {
      date: this.date(),
      play: rows.filter((r) => r.kind === 'play').map((r) => ({ time: r.time, court, opponent: r.a, format: p.format, matchNo: String(r.no), ...pool })),
      work: rows.filter((r) => r.kind === 'work').map((r) => ({ time: r.time, court, matchNo: String(r.no), teams: [r.a, r.b] as [string, string], ...pool }))
    };
    await this.submit(body, `Added ${rows.length} pool matches. Ref jobs are filled in.`);
  }

  // ----- next round -----
  readonly sides = ['win', 'lose'] as const;
  readonly ordinal = ordinal;
  readonly poolName = poolName;
  readonly pasting = signal(false);
  readonly paste = signal('');
  readonly pasteNote = signal('');
  readonly lines = signal<Line[]>([]);
  readonly next = computed(() => nextRound(this.round().name));
  setRound<K extends keyof RoundForm>(k: K, v: RoundForm[K]) {
    this.round.update((r) => ({ ...r, [k]: v }));
    if (k === 'after' && v === 'pool' && !this.round().pool && this.pools().length) this.round.update((r) => ({ ...r, pool: this.pools()[0] }));
    if (k === 'pool' || k === 'size') this.resetLines();
    this.error.set('');
  }
  setFormat(v: string) { this.setRound('format', +v as Format); }
  private label(name: string) { const b = this.round().bracket.trim(); return [b, name].filter(Boolean).join(' '); }

  /** The pools on the tournament, from the matches entered (newest day first). */
  readonly pools = computed(() => {
    const doc = this.doc();
    const coded = Object.values(doc?.matches ?? {}).map((m) => readCode(m.matchNo)).filter((c) => c?.kind === 'P').map((c) => c!.pool);
    return [...new Set([...coded, ...this.days().flatMap((d) => poolsOn(doc, d))])];
  });
  readonly places = computed(() => Array.from({ length: Math.max(this.round().size, ...this.lines().map((l) => l.place)) }, (_, i) => i + 1));
  private resetLines() {
    const n = this.round().size;
    this.lines.set(Array.from({ length: n }, (_, i) => ({ place: i + 1, act: 'play' as const, no: '', time: '', court: '', who: '' })));
  }
  setLine<K extends keyof Line>(i: number, k: K, v: Line[K]) { this.lines.update((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l))); this.error.set(''); }
  addLine() { const ls = this.lines(); this.lines.set([...ls, { place: ls.at(-1)?.place ?? 1, act: 'play', no: '', time: ls.at(-1)?.time ?? '', court: ls.at(-1)?.court ?? '', who: '' }]); }
  dropLine(i: number) { this.lines.update((ls) => ls.filter((_, j) => j !== i)); }
  expand(v: string) { return expandCode(v, this.round().pool); }
  /** The Future table pasted from the tournament site, read into lines. */
  readPaste() {
    const { lines, skipped } = readFuture(this.paste());
    if (!lines.length) { this.pasteNote.set("Couldn't find any finishes in that. Copy from \"Future\" down to the last court."); return; }
    this.lines.set(lines.map((l) => ({ place: l.place, act: l.work ? 'work' as const : 'play' as const, no: l.code, time: l.time, court: l.court, who: '' })));
    const day = lines.map((l) => dayOfWeek(this.days(), l.weekday)).find(Boolean);
    if (day) this.round.update((r) => ({ ...r, pday: day }));
    const finishes = new Set(lines.map((l) => l.place)).size;
    if (Math.max(...lines.map((l) => l.place)) > this.round().size) this.round.update((r) => ({ ...r, size: Math.max(...lines.map((l) => l.place)) }));
    this.pasteNote.set(`Found ${finishes} ${finishes === 1 ? 'finish' : 'finishes'} and ${lines.length} ${lines.length === 1 ? 'match' : 'matches'}.${skipped.length ? ` Skipped: ${skipped.join(', ')}.` : ''} Check them below.`);
    this.pasting.set(false);
  }

  /** Matches we play on the tournament that a round can come after. */
  readonly ourMatches = computed(() => {
    const doc = this.doc();
    return Object.entries(doc?.matches ?? {}).filter(([, m]) => !dropped(doc, m) && (m.opponent || m.round || m.matchNo || m.time))
      .sort(([, a], [, b]) => a.date.localeCompare(b.date) || (minutesOfDay(a.time) ?? 9999) - (minutesOfDay(b.time) ?? 9999))
      .map(([id, m]) => ({ id, m, label: [this.dayLabel(m.date), m.time, matchLabel(m), m.round, m.opponent ? `vs ${m.opponent}` : ''].filter(Boolean).join(' · ') }));
  });
  private afterOf() { const r = this.round(); return r.after === 'match' ? this.ourMatches().find((x) => x.id === r.afterMatch)?.m : undefined; }
  outcome(side: 'win' | 'lose') { return side === 'win' ? this.round().win : this.round().lose; }
  setOut<K extends keyof Outcome>(side: 'win' | 'lose', k: K, v: Outcome[K]) {
    this.round.update((r) => ({ ...r, [side]: { ...r[side], [k]: v } }));
    this.error.set('');
  }
  /** The day, time and court the outcomes default to: the match they follow, plus the gap. */
  baseDate() {
    const m = this.afterOf();
    if (!m) return this.date();
    // After a crossover (or anything that depends on a pool finish), what comes next is usually day 2.
    const later = this.days().find((d) => d > m.date);
    return later && (m.ifPlace || readCode(m.matchNo)?.kind === 'X' || /crossover/i.test(m.round ?? '')) ? later : m.date;
  }
  defaultTime() {
    const r = this.round();
    if (r.after === 'match' && this.afterOf() && this.baseDate() !== this.afterOf()!.date) return '';
    const t = minutesOfDay(r.after === 'match' ? this.afterOf()?.time : r.time);
    return t === null ? '' : timeText(t + r.gap);
  }
  defaultCourt() {
    const r = this.round();
    if (r.after !== 'match') return r.court.trim();
    const m = this.afterOf();
    return m && this.baseDate() === m.date ? (m.court ?? '').trim() : '';
  }
  defaultLabel(side: 'win' | 'lose') {
    const r = this.round();
    const before = this.afterOf();
    if (r.after === 'match') {
      // After "Gold Quarterfinal": win → Gold Semifinal. After a crossover: win → Gold, lose → Silver.
      const m = /^(\S+)\s+(.+)$/.exec(before?.round ?? '');
      const bracket = m && !ROUNDS.some((x) => x.toLowerCase() === before!.round!.toLowerCase()) ? m[1] : '';
      const after = nextRound(m && bracket ? m[2] : before?.round ?? '');
      if (side === 'win') return bracket && after ? `${bracket} ${after}` : 'Gold Quarterfinal';
      return bracket ? `${bracket} ${m![2]}` : 'Silver Quarterfinal';
    }
    return side === 'win' ? this.label(this.next() || 'Next round') : this.label(r.name);
  }

  readonly roundRows = computed<Row[]>(() => {
    const r = this.round();
    if (r.after === 'pool') {
      return this.lines().filter((l) => l.no.trim() || l.time.trim() || l.who.trim()).map((l) => ({
        time: l.time, kind: l.act, text: [l.no.trim().toUpperCase(), l.act === 'work' ? (l.who.trim() ? `Work: ${l.who.trim()}` : 'Work') : (l.who.trim() ? `vs ${l.who.trim()}` : '')].filter(Boolean).join(' · ') || 'Match TBD',
        note: `if we finish ${ordinal(l.place)}`
      }));
    }
    const rows: Row[] = [];
    if (r.after === 'new') rows.push({ time: r.time, kind: 'play', text: this.label(r.name), note: r.opponent.trim() ? `vs ${r.opponent.trim()}` : 'opponent TBD' });
    else if (!this.afterOf()) return [];
    for (const side of this.sides) {
      const o = r[side];
      if (o.act === 'none') continue;
      const day = o.date && o.date !== this.baseDate() ? `${this.dayLabel(o.date)} · ` : '';
      rows.push({ time: o.time || this.defaultTime(), kind: o.act, text: `${o.act === 'work' ? 'Work: ' : ''}${o.label.trim() || this.defaultLabel(side)}${o.no.trim() ? ` ${o.no.trim().toUpperCase()}` : ''}`, note: `${day}if we ${side}` });
    }
    return rows;
  });

  async addRound() {
    const r = this.round();
    const bad = [r.time, r.win.time, r.lose.time, ...this.lines().map((l) => l.time)].find((t) => t && minutesOfDay(t) === null);
    if (bad) { this.error.set(`Use a time like 9:00 AM (not "${bad}").`); return; }
    const body: AddBody = { date: this.date(), play: [], work: [] };
    const num = (no: string) => { const v = no.trim(); if (!v) return {}; const x = readMatchNo(v); return { matchNo: x.matchNo }; };
    const teams = (who: string): [string, string] => { const [a, b] = who.split(/\s+(?:v|vs\.?|versus)\s+/i); return [(a ?? '').trim(), (b ?? '').trim()]; };
    if (r.after === 'pool') {
      const pool = r.pool.trim();
      if (!pool) { this.error.set('Pick the pool (or type its name, like R1P1).'); return; }
      const date = r.pday || this.date();
      const lines = this.lines().filter((l) => l.no.trim() || l.time.trim() || l.who.trim());
      if (!lines.length) { this.error.set('Add at least one line: a match code or a time.'); return; }
      for (const l of lines) {
        const base = { ...(date !== this.date() ? { date } : {}), time: l.time || undefined, court: l.court.trim() || undefined, ...num(l.no), round: 'Crossover', ifPlace: l.place, afterPool: pool };
        if (l.act === 'play') body.play!.push({ ...base, format: r.format, opponent: l.who.trim() || undefined });
        else body.work!.push({ ...base, teams: teams(l.who) });
      }
      await this.submit(body, `Added what happens after ${poolName(pool)}. Once the pool's done, confirm where we finished on the Matches tab.`);
      return;
    }
    let after = '';
    if (r.after === 'new') {
      body.play!.push({ time: r.time || undefined, court: r.court.trim() || undefined, opponent: r.opponent.trim() || undefined, format: r.format, round: this.label(r.name), ...num(r.no) });
      after = '#0';
    } else {
      if (!r.afterMatch) { this.error.set('Pick the match this comes after.'); return; }
      after = r.afterMatch;
    }
    const format = r.after === 'match' ? (this.afterOf()?.format ?? r.format) : r.format;
    for (const side of this.sides) {
      const o = r[side];
      if (o.act === 'none') continue;
      const day = o.date || this.baseDate();
      const base = { ...(day !== this.date() ? { date: day } : {}), time: (o.time || this.defaultTime()) || undefined, court: (o.court.trim() || this.defaultCourt()) || undefined, ...num(o.no), round: o.label.trim() || this.defaultLabel(side), ifWe: side, after };
      if (o.act === 'play') body.play!.push({ ...base, format, opponent: o.who.trim() || undefined });
      else body.work!.push({ ...base, teams: teams(o.who) });
    }
    if (!body.play!.length && !body.work!.length) { this.error.set('Choose what happens if we win or lose.'); return; }
    await this.submit(body, r.after === 'new' ? `${this.label(r.name)} added, with what comes next.` : 'Added what comes after that match.');
  }

  private async submit(body: AddBody, done: string) {
    this.busy.set(true);
    const ok = await this.store.addMatches(this.event().eid, body, done);
    this.busy.set(false);
    if (ok) this.closed.emit();
  }
}
