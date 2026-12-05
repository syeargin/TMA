import { Component, ViewEncapsulation, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FORMAT_LABELS, ROUNDS, minutesOfDay, nextRound, poolOrder, readMatchNo, readTime, timeText, tournamentDays, workList, type Format } from '@shared/matches';
import type { AddMatches as AddBody } from '../../core/api.service';
import { fmt } from '../../core/dates';
import type { TeamEvent } from '../../core/models';
import { TeamStore } from '../../core/team-store';
import { Sheet } from '../../shared/sheet';

type Mode = 'one' | 'pool' | 'round';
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
              <label>Sets<select (change)="setRound('format', +$any($event.target).value)">@for (f of allFormats; track f) { <option [value]="f" [selected]="f === round().format">{{ formatLabel(f) }}</option> }</select></label>
            </div>
            <label class="am-label am-no">Match # <span class="muted small">(from the bracket sheet, if posted)</span><input class="am-in sm" [value]="round().no" (input)="setRound('no', $any($event.target).value)" placeholder="14"></label>
            <label class="am-label">Opponent <span class="muted small">(if known)</span><input [value]="round().opponent" (input)="setRound('opponent', $any($event.target).value)" [attr.list]="'am-known2'" placeholder="Leave blank until it's known"></label>
            <datalist id="am-known2">@for (t of teams(); track t) { <option [value]="t"></option> }</datalist>
            @if (next()) { <label class="checks" style="flex-direction:row"><input type="checkbox" [checked]="round().ifWin" (change)="setRound('ifWin', $any($event.target).checked)"> If we win, we play the {{ next().toLowerCase() }}</label> }
            <label class="checks" style="flex-direction:row"><input type="checkbox" [checked]="round().ifLose" (change)="setRound('ifLose', $any($event.target).checked)"> If we lose, we work a match</label>
            <div class="card am-prev">
              <div class="label">Adds {{ roundRows().length }} {{ roundRows().length === 1 ? 'match' : 'matches' }}</div>
              @for (r of roundRows(); track $index) {
                <div class="am-row"><span class="tn">{{ short(r.time) || '—' }}</span><span>{{ r.text }}@if (r.note) { <span class="muted small"> · {{ r.note }}</span> }</span><span class="mt-kind" [class.work]="r.kind === 'work'">{{ r.kind === 'work' ? 'We work' : 'We play' }}</span></div>
              }
            </div>
            <p class="hint">"If" rows show as possible. Once the score is in, the one that didn't happen drops off.</p>
            @if (error()) { <p class="hint warn" role="alert">{{ error() }}</p> }
            <div class="row">
              <button class="btn primary" type="button" [disabled]="busy()" (click)="addRound()">{{ busy() ? 'Adding…' : 'Add ' + roundRows().length + (roundRows().length === 1 ? ' match' : ' matches') }}</button>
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
  readonly round = signal({ bracket: 'Gold', name: 'Quarterfinal' as string, court: '', time: '', gap: 60, format: 3 as Format, opponent: '', ifWin: true, ifLose: true, no: '' });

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
    this.round.update((r) => ({ ...r, court: g.court, time: g.time }));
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
  readonly next = computed(() => nextRound(this.round().name));
  setRound<K extends 'bracket' | 'name' | 'court' | 'time' | 'gap' | 'format' | 'opponent' | 'ifWin' | 'ifLose' | 'no'>(k: K, v: string | number | boolean) {
    this.round.update((r) => ({ ...r, [k]: v }));
    this.error.set('');
  }
  private label(name: string) { const b = this.round().bracket.trim(); return [b, name].filter(Boolean).join(' '); }
  readonly roundRows = computed<Row[]>(() => {
    const r = this.round();
    const t = minutesOfDay(r.time);
    const later = t === null ? '' : timeText(t + r.gap);
    const first = this.label(r.name);
    const rows: Row[] = [{ time: r.time, kind: 'play', text: first, note: r.opponent.trim() ? `vs ${r.opponent.trim()}` : 'opponent TBD' }];
    if (this.next() && r.ifWin) rows.push({ time: later, kind: 'play', text: this.label(this.next()), note: 'if we win' });
    if (r.ifLose) rows.push({ time: later, kind: 'work', text: `Work: ${first}`, note: 'if we lose · teams TBD' });
    return rows;
  });
  async addRound() {
    const r = this.round();
    if (r.time && minutesOfDay(r.time) === null) { this.error.set('Use a time like 9:00 AM.'); return; }
    const rows = this.roundRows();
    const court = r.court.trim() || undefined;
    const body: AddBody = {
      date: this.date(),
      play: [{ time: r.time || undefined, court, opponent: r.opponent.trim() || undefined, format: r.format, round: this.label(r.name), ...(r.no.trim() ? { matchNo: readMatchNo(r.no).matchNo } : {}) },
        ...(rows.some((x) => x.note === 'if we win') ? [{ time: rows[1].time || undefined, court, format: r.format, round: this.label(this.next()), ifWe: 'win' as const, after: '#0' }] : [])],
      work: r.ifLose ? [{ time: rows.at(-1)!.time || undefined, court, round: this.label(r.name), ifWe: 'lose' as const, after: '#0', teams: ['', ''] as [string, string] }] : []
    };
    await this.submit(body, rows.length > 1 ? `${this.label(r.name)} added, with what comes next.` : `${this.label(r.name)} added.`);
  }

  private async submit(body: AddBody, done: string) {
    this.busy.set(true);
    const ok = await this.store.addMatches(this.event().eid, body, done);
    this.busy.set(false);
    if (ok) this.closed.emit();
  }
}
