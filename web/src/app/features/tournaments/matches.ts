import { Component, OnDestroy, ViewEncapsulation, computed, inject, input, signal } from '@angular/core';
import { FORMATS, FORMAT_LABELS, MAX_SLOTS, WORK_GROUP_LABELS, dayIsOpen, dropped, groupByPhase, finishFromScores, lastBracket, phaseOf, placementText, windowText, ifText, ordinal, poolKey, poolMatches, poolName, poolPaths, duplicateNumbers, matchLabel, matchProblem, minutesOfDay, numberKey, poolsOn, readMatchNo, nextGroup, pointDiff, readTime, record, setsWon, suggestedResult, timeText, tournamentDays, tournamentView, workList, type Format, type Match, type Planned, type Result, type WorkGroup, type WorkMatch } from '@shared/matches';
import { AddMatches } from './add-matches';
import { fmt, fmtRange, today } from '../../core/dates';
import type { TeamEvent } from '../../core/models';
import { fullName } from '../../core/me.service';
import { TeamStore } from '../../core/team-store';
import { RouterLink } from '@angular/router';
import { Sheet } from '../../shared/sheet';
import { ShareResults, tournamentShare, type ShareCard } from '../stats/share-results';

const fmtIso = (d: Date) => d.toISOString().slice(0, 10);
type DayRow = { n: number; id: string; match: Match | null; dropped?: boolean };
type Draft = { eid: string; id: string; date: string; n: number; time: string; court: string; opponent: string; format: Format; sets: { us: string; them: string }[]; result: Result | '' };
const MAX_SETS = 5;

/** A tournament's Matches section: each day's matches, the tournament summary, scores and the scorekeeper. */
@Component({
  selector: 'th-matches',
  imports: [Sheet, ShareResults, RouterLink, AddMatches],
  styleUrl: '../stats/matches.css',
  encapsulation: ViewEncapsulation.None,
  template: `
    @if (keeperBanner()) {
      <div class="banner info" role="status">
        <span class="grow"><b>You're the scorekeeper for this tournament.</b> Tap a match to enter its score. Coaches can change or remove scores.</span>
        @if (nextRow(); as r) { <button class="btn sm primary" type="button" (click)="open(r.date, r.n)">Enter next score</button> }
      </div>
    }
    @if (staff()) {
      <section class="card mt-keeper">
        <div class="card-b row" style="padding-top:12px">
          <span class="grow"><b>Scorekeeper</b> <span class="muted small">· coaches, coordinators and team admins can always enter scores; a scorekeeper can too, for this tournament only.</span></span>
          <span class="pill p-mute">{{ keeperName() || 'None' }}</span>
          <button class="btn sm" type="button" (click)="openKeeper()">{{ keeperName() ? 'Change' : 'Choose a parent' }}</button>
        </div>
      </section>
    }

    <section class="card">
      <div class="card-h"><h3>Tournament summary</h3>
        <span class="muted small">{{ view().totals.played }} of {{ view().totals.played + view().totals.toPlay }} matches played</span>
        <span class="spacer"></span>
        @if (view().totals.played) { <button class="btn sm" type="button" (click)="shareOpen.set(true)">Share</button> }
      </div>
      <div class="card-b">
        @if (placing()) {
          <form class="mt-place-form" (submit)="$event.preventDefault(); savePlacement()" aria-label="Where we finished the tournament">
            <div class="mt-three">
              <label>We finished<select (change)="setPlace('place', +$any($event.target).value)">@for (n of placeChoices; track n) { <option [value]="n" [selected]="n === placeForm().place">{{ ordinal(n) }}</option> }</select></label>
              <label>In <span class="muted small">(bracket, if any)</span><input [value]="placeForm().bracket" (input)="setPlace('bracket', $any($event.target).value)" placeholder="Gold" list="mt-brackets"></label>
              <label>Of <span class="muted small">(teams, if known)</span><input inputmode="numeric" [value]="placeForm().of || ''" (input)="setPlace('of', +$any($event.target).value || 0)" placeholder="6"></label>
              <label>Division<input [value]="placeForm().division" (input)="setPlace('division', $any($event.target).value)" placeholder="13 Power"></label>
            </div>
            <datalist id="mt-brackets">@for (b of bracketWords; track b) { <option [value]="b"></option> }</datalist>
            <p class="hint" style="margin:6px 0">Shows as “{{ placePreview() || '3rd in Gold (13 Power)' }}” here, on the friends and family page, in the weekly email's results and on Stats.</p>
            <div class="row">
              <button class="btn primary sm" type="submit" [disabled]="busyPlace()">Save</button>
              @if (doc()?.placement) { <button class="btn ghost sm" type="button" (click)="clearPlacement()" [disabled]="busyPlace()">Remove</button> }
              <button class="btn ghost sm" type="button" (click)="placing.set(false)">Cancel</button>
            </div>
          </form>
        } @else if (placement()) {
          <div class="row mt-placed">
            <span class="mt-place-badge">{{ ordinalOnly() }}</span>
            <span class="grow"><span class="muted small">Final placement</span><br><b>{{ placement() }}</b></span>
            @if (staff()) { <button class="link-btn small" type="button" (click)="openPlacement()">Edit</button> }
          </div>
        } @else if (staff() && askPlacement()) {
          <div class="row mt-placed ask">
            <span class="grow"><b>Where did we finish?</b> <span class="muted small">Add the final placement, like 3rd in Gold, from the tournament site.</span></span>
            <button class="btn sm" type="button" (click)="openPlacement()">Add final placement</button>
          </div>
        }
        @if (!view().totals.played) { <p class="muted" style="margin:0 0 6px">No scores yet. Results add up here as matches are entered.</p> } @else {
        <div class="mt-tiles">
          <div class="mt-tile"><span class="label">Matches</span><span class="mt-big tn">{{ rec(view().totals) }} <span>won–lost</span></span></div>
          <div class="mt-tile"><span class="label">Sets</span><span class="mt-big tn">{{ view().totals.setsWon }}–{{ view().totals.setsLost }}</span></div>
          <div class="mt-tile"><span class="label">Points</span><span class="mt-big tn">{{ view().totals.pointsFor }}–{{ view().totals.pointsAgainst }} <span>{{ diff(view().totals) }}</span></span></div>
          <div class="mt-tile"><span class="label">Still to play</span><span class="mt-big tn">{{ view().totals.toPlay }}</span></div>
        </div>
        @if (view().days.length > 1) {
          <div class="table-wrap">
            <table>
              <thead><tr><th>Day</th><th>Matches</th><th>Sets</th><th>Points</th></tr></thead>
              <tbody>
                @for (d of view().days; track d.date) {
                  <tr><td><b>{{ day(d.date) }}</b></td><td class="tn">{{ rec(d.totals) }}</td><td class="tn">{{ d.totals.setsWon }}–{{ d.totals.setsLost }}</td><td class="tn">{{ d.totals.pointsFor }}–{{ d.totals.pointsAgainst }}</td></tr>
                }
                <tr><td><b>Total</b></td><td class="tn"><b>{{ rec(view().totals) }}</b></td><td class="tn"><b>{{ view().totals.setsWon }}–{{ view().totals.setsLost }}</b></td><td class="tn"><b>{{ view().totals.pointsFor }}–{{ view().totals.pointsAgainst }}</b></td></tr>
              </tbody>
            </table>
          </div>
        }
        }
      </div>
    </section>

    @for (p of paths(); track p.pool) {
      <section class="card mt-finish" [class.done]="p.finish && changing() !== p.pool" [attr.aria-label]="'Where we finished ' + p.name">
        @if (p.finish && changing() !== p.pool) {
          <div class="row mt-finish-row">
            <span class="grow">We finished <b>{{ ordinal(p.finish) }}</b> in {{ p.name }}. @if (p.after) { <span class="muted small">Next: {{ p.after }}</span> }</span>
            @if (staff()) {
              @if (undoPool() === p.pool) { <button class="link-btn small" type="button" (click)="setFinish(p.pool, null)">Undo</button> }
              <button class="link-btn small" type="button" (click)="changing.set(p.pool)">Change finish</button>
            }
          </div>
        } @else {
          <div class="mt-finish-q">
            <b>How did we finish {{ p.name }}?</b>
            <span class="muted small">@if (p.suggest) { Looks like {{ ordinal(p.suggest) }} from the scores. } The matches after the pool show as “if” rows until you pick.</span>
          </div>
          @if (staff()) {
            <div class="am-chips" role="group" [attr.aria-label]="'Our finish in ' + p.name">
              @for (n of p.places; track n) {
                <button type="button" class="chip" [class.suggest]="n === p.suggest" [attr.aria-pressed]="n === p.finish" [disabled]="busyFinish()" (click)="setFinish(p.pool, n)">{{ ordinal(n) }}@if (n === p.suggest) { <span class="sr-only"> (suggested)</span> }</button>
              }
              @if (changing() === p.pool) { <button class="link-btn small" type="button" (click)="changing.set(null)">Cancel</button> }
            </div>
          }
        }
      </section>
    }

    @for (d of view().days; track d.date) {
      <section class="card">
        <div class="card-h"><h3>{{ day(d.date) }}</h3>
          @if (d.totals.played) { <span class="mt-res" [class.w]="d.totals.won > d.totals.lost" [class.l]="d.totals.won < d.totals.lost" [class.t]="d.totals.won === d.totals.lost">{{ rec(d.totals) }}</span> }
          <span class="muted small">{{ d.rows.length }} {{ d.rows.length === 1 ? 'match' : 'matches' }}@if (d.totals.played) { · sets {{ d.totals.setsWon }}–{{ d.totals.setsLost }} }</span>
          <span class="spacer"></span>
          @if (staff()) {
            <button class="btn sm am-wide" type="button" (click)="openHub(d.date, 'pool')">Fill from the pool</button>
            <button class="btn sm am-wide" type="button" (click)="openHub(d.date, 'round')">Next round</button>
            <button class="btn sm" type="button" (click)="openHub(d.date, 'one')">Add matches</button>
          }
          @else if (canWork()) { <button class="btn sm" type="button" (click)="openAdd(d.date)">Add match</button> }
          @else if (canScore() && d.rows.length < maxSlots) { <button class="btn sm" type="button" (click)="addRow(d.date, d.rows.length)">Add match</button> }
          @if (canScore()) { <button class="btn sm" type="button" [class.primary]="editing() === d.date" [attr.aria-pressed]="editing() === d.date" (click)="toggleEdit(d.date, d.rows)">{{ editing() === d.date ? 'Done' : 'Edit' }}</button> }
        </div>
        <div class="card-b">
          @if (editing() === d.date) {
          <p class="hint" style="margin:0 0 8px">Type straight into the rows; each one saves as you leave it. <b>Enter</b> moves down. Grey times and courts are guesses from the row above. <b>Match #</b> is the number on the pool sheet (“P7 2” sets the pool too). Type “Team v Team” as the opponent for a match we work.</p>
          <div class="table-wrap">
            <table class="mt-table mt-edit">
              <thead><tr><th>Match #</th><th>Time</th><th>Court</th><th>Kind</th><th>Opponent</th><th>Sets</th><th><span class="sr-only">Saved</span></th><th><span class="sr-only">Delete</span></th></tr></thead>
              <tbody>
                @for (x of editRowsFor(d.date); track x.key; let i = $index) {
                  @if (pendingDel()[x.key]; as p) {
                    <tr class="mt-deleted"><td colspan="8"><span class="muted">Deleted · {{ p.label }}</span><button class="link-btn small" style="margin-left:10px" type="button" (click)="undoDelete(x.key)">Undo</button></td></tr>
                  } @else if (confirmDel()?.key === x.key) {
                    <tr class="mt-confirm"><td colspan="8">
                      <div class="row" style="gap:10px;flex-wrap:wrap"><span class="grow small" role="alert">{{ confirmDel()!.text }}</span>
                        @if (confirmDel()!.deps) {
                          <button class="btn sm danger" type="button" (click)="queueDelete(x, d.date, 'delete')">Delete all {{ confirmDel()!.deps + 1 }}</button>
                          <button class="btn sm" type="button" (click)="queueDelete(x, d.date, 'keep')">Delete just this one</button>
                        } @else { <button class="btn sm danger" type="button" (click)="queueDelete(x, d.date, 'keep')">Delete</button> }
                        <button class="btn sm ghost" type="button" (click)="confirmDel.set(null)">Cancel</button></div>
                    </td></tr>
                  } @else if (x.work; as w) {
                    <tr class="mt-work">
                      <td class="e-n">@if (w.pool && multiPool()[d.date]) { <span class="mt-pool">P{{ w.pool }}</span> }<input class="mt-cell no" [class.dup]="dupes()[d.date]?.has(w.id)" [attr.data-cell]="d.date + ':' + i + ':no'" [value]="w.matchNo ?? ''" aria-label="Match number" [disabled]="!canWork()" (change)="cellWork(w, 'matchNo', $event)" (keydown.enter)="down($event, d.date, i, 'no', d.rows.length)"></td>
                      <td class="e-time"><input class="mt-cell tn" [attr.data-cell]="d.date + ':' + i + ':time'" [value]="w.time ?? ''" [placeholder]="x.guess.time" aria-label="Time" [disabled]="!canWork()" (change)="cellWork(w, 'time', $event)" (keydown.enter)="down($event, d.date, i, 'time', d.rows.length)"></td>
                      <td class="e-court"><input class="mt-cell sm" [attr.data-cell]="d.date + ':' + i + ':court'" [value]="w.court ?? ''" [placeholder]="x.guess.court" aria-label="Court" [disabled]="!canWork()" (change)="cellWork(w, 'court', $event)" (keydown.enter)="down($event, d.date, i, 'court', d.rows.length)"></td>
                      <td class="e-kind"><span class="mt-kind work">We work</span></td>
                      <td class="e-opp"><input class="mt-cell" [attr.data-cell]="d.date + ':' + i + ':opp'" [value]="teamsOf(w)" placeholder="Team v Team" aria-label="Teams playing" [attr.list]="'mt-teams-e'" [disabled]="!canWork()" (change)="cellWork(w, 'teams', $event)" (keydown.enter)="down($event, d.date, i, 'opp', d.rows.length)">
                        @if (w.round || w.ifWe || w.ifPlace) { <div class="mt-meta2">@if (w.round) { <span class="mt-round">{{ w.round }}</span> }@if (w.ifWe || w.ifPlace) { <span class="mt-if">{{ ifText(w) }}</span> }</div> }</td>
                      <td class="e-sets"></td>
                      <td class="mt-state small e-st" [class.warn]="dupes()[d.date]?.has(w.id)">{{ dupes()[d.date]?.has(w.id) ? 'Same match # as another row' : cellState()[w.id] ?? '' }}</td>
                      <td class="e-del">@if (canWork()) { <button class="mt-del" type="button" aria-label="Delete this match" title="Delete" (click)="askDelete(x, d.date)">✕</button> }</td>
                    </tr>
                  } @else {
                    @let r = x.row!;
                    <tr [class.mt-gone]="r.dropped">
                      <td class="e-n">@if (r.match?.pool && multiPool()[d.date]) { <span class="mt-pool">P{{ r.match!.pool }}</span> }<input class="mt-cell no" [class.dup]="dupes()[d.date]?.has(r.id)" [attr.data-cell]="d.date + ':' + i + ':no'" [value]="r.match?.matchNo ?? ''" aria-label="Match number" (change)="cellPlay(d.date, r, 'matchNo', $event, x.guess)" (keydown.enter)="down($event, d.date, i, 'no', d.rows.length)"></td>
                      <td class="e-time"><input class="mt-cell tn" [attr.data-cell]="d.date + ':' + i + ':time'" [value]="r.match?.time ?? ''" [placeholder]="x.guess.time" aria-label="Time" (change)="cellPlay(d.date, r, 'time', $event, x.guess)" (keydown.enter)="down($event, d.date, i, 'time', d.rows.length)"></td>
                      <td class="e-court"><input class="mt-cell sm" [attr.data-cell]="d.date + ':' + i + ':court'" [value]="r.match?.court ?? ''" [placeholder]="x.guess.court" aria-label="Court" (change)="cellPlay(d.date, r, 'court', $event, x.guess)" (keydown.enter)="down($event, d.date, i, 'court', d.rows.length)"></td>
                      <td class="e-kind"><span class="mt-kind">We play</span></td>
                      <td class="e-opp"><input class="mt-cell" [attr.data-cell]="d.date + ':' + i + ':opp'" [value]="r.match?.opponent ?? ''" [placeholder]="r.match?.round ? 'Opponent TBD' : 'Opponent'" aria-label="Opponent" [attr.list]="'mt-teams-e'" (change)="cellPlay(d.date, r, 'opponent', $event, x.guess)" (keydown.enter)="down($event, d.date, i, 'opp', d.rows.length)">
                        @if (r.match?.round || r.match?.ifWe || r.match?.ifPlace || r.dropped) { <div class="mt-meta2">@if (r.match?.round) { <span class="mt-round">{{ r.match!.round }}</span> }@if (r.match?.ifWe || r.match?.ifPlace) { <span class="mt-if">{{ ifText(r.match!) }}</span> }@if (r.dropped) { <span class="mt-if gone">Didn't happen</span> }</div> }</td>
                      <td class="e-sets"><select class="mt-cell sm" aria-label="Number of sets" [disabled]="!!r.match?.sets?.length" (change)="cellPlay(d.date, r, 'format', $event, x.guess)">
                        @for (o of formats; track o) { <option [value]="o" [selected]="(r.match?.format ?? lastFormatOf(d.date)) === o">{{ formatLabel(o) }}</option> }
                      </select></td>
                      <td class="mt-state small e-st" [class.warn]="dupes()[d.date]?.has(r.id)">{{ dupes()[d.date]?.has(r.id) ? 'Same match # as another row' : cellState()[r.id] ?? '' }}</td>
                      <td class="e-del">@if (staff() && r.match) { <button class="mt-del" type="button" aria-label="Delete this match" title="Delete" (click)="askDelete(x, d.date)">✕</button> }</td>
                    </tr>
                  }
                }
              </tbody>
            </table>
            <datalist id="mt-teams-e">@for (t of knownTeams(); track t) { <option [value]="t"></option> }</datalist>
          </div>
          <div class="row" style="margin-top:8px">
            @if (d.rows.length < maxSlots) {
              <button class="btn sm" type="button" (click)="addRows(d.date, d.rows.length, 1)">+ Add 1</button>
              @if (d.rows.length + 3 <= maxSlots) { <button class="btn sm" type="button" (click)="addRows(d.date, d.rows.length, 3)">+ Add 3</button> }
            }
            <span class="spacer"></span>
            <button class="btn sm primary" type="button" (click)="toggleEdit(d.date, d.rows)">Done</button>
          </div>
          } @else if (plans().get(d.date); as pl) {
            @if (planEdit() === d.date) {
              <form class="mt-plan-form" (submit)="$event.preventDefault(); savePlan(d.date)" [attr.aria-label]="'Plan for ' + day(d.date)">
                <label class="am-label">What it'll be<input [value]="planForm().what" (input)="setPlan('what', $any($event.target).value)" placeholder="Gold or Silver"></label>
                <div class="am-chips">@for (c of planChoices; track c) { <button type="button" class="chip" [attr.aria-pressed]="planForm().what === c" (click)="setPlan('what', c)">{{ c }}</button> }</div>
                <div class="mt-three">
                  <label>First match from<input [value]="planForm().from" (change)="setPlan('from', readTime($any($event.target).value) || $any($event.target).value)" placeholder="8:00 AM"></label>
                  <label>to<input [value]="planForm().to" (change)="setPlan('to', readTime($any($event.target).value) || $any($event.target).value)" placeholder="9:00 AM"></label>
                </div>
                @if (planError()) { <p class="hint warn" role="alert">{{ planError() }}</p> }
                <div class="row">
                  <button class="btn primary sm" type="submit" [disabled]="busyPlan()">Save</button>
                  @if (pl.saved) { <button class="btn ghost sm" type="button" (click)="clearPlan(d.date)" [disabled]="busyPlan()">Remove</button> }
                  <button class="btn ghost sm" type="button" (click)="planEdit.set(null)">Cancel</button>
                </div>
              </form>
            } @else {
              <div class="mt-plan">
                <div class="mt-plan-ic" aria-hidden="true">?</div>
                <div class="grow">
                  <b>{{ pl.what }}</b>
                  <div class="small">Placed after {{ pl.after }}.@if (pl.window) { {{ pl.window }}. }</div>
                  <div class="small muted">Matches show here once they're out.@if (staff()) { Add them with <b>Next round</b> or <b>Add matches</b>. }</div>
                </div>
                @if (staff()) { <button class="link-btn small" type="button" (click)="openPlan(d.date)">{{ pl.saved ? 'Edit' : 'Add the plan' }}</button> }
              </div>
            }
          } @else {
          <div class="table-wrap">
            <table class="mt-table">
              <thead><tr><th>#</th><th>Time</th><th>Court</th><th>Opponent</th><th>Set scores (us–them)</th><th>Sets</th><th>Result</th><th><span class="sr-only">Actions</span></th></tr></thead>
              <tbody>
                @for (x of rowsFor(d.date); track x.key) {
                  @if (x.head) { <tr class="mt-phase"><th colspan="8" scope="colgroup">{{ x.head }}</th></tr> }
                  @if (x.work; as w) {
                    <tr class="mt-work" [class.mt-gone]="isDropped(w)">
                      <td class="tn c-n mt-no">{{ label(w, d.date) }}</td>
                      <td class="tn c-hide">@if (w.time) { {{ w.time }} } @else { <span class="muted">TBD</span> }</td>
                      <td class="c-hide">@if (w.court) { Ct {{ w.court }} } @else { <span class="muted">–</span> }</td>
                      <td class="c-opp">@if (w.round && !sameAsHeading(w)) { <span class="mt-round">{{ w.round }}</span> }<span class="mt-kind work">We work</span> <b>{{ teamsOf(w) || 'Teams TBD' }}</b>@if (w.ifWe || w.ifPlace) { <span class="mt-if" [class.gone]="isDropped(w)">{{ isDropped(w) ? "Didn't happen" : ifText(w) }}</span> }
                        <div class="mt-meta muted small">{{ w.time || 'Time TBD' }}@if (w.court) { · Ct {{ w.court }} }</div></td>
                      <td colspan="3" class="c-sets"><span class="mt-grp" [class]="'mt-grp g-' + w.group">{{ groupLabel(w.group) }}</span>@if (w.auto) { <span class="muted small"> auto</span> }
                        @if (jobSummary(w); as js) { <div class="muted small">{{ js }}</div> }</td>
                      <td class="mt-act">
                        <a class="link-btn small" [routerLink]="['/teams', store.teamId(), 'tournaments', event().eid, 'ref']">Ref jobs</a>
                        @if (canWork()) { <button class="link-btn small" type="button" style="margin-left:8px" (click)="openWork(w)">Edit</button> }
                      </td>
                    </tr>
                  } @else {
                  @let r = x.row!;
                  <tr [class.mt-next]="nextRow()?.id === r.id" [class.mt-gone]="r.dropped">
                    <td class="tn c-n mt-no">{{ label(r.match, d.date) }}</td>
                    <td class="tn c-hide">@if (r.match?.time) { {{ r.match!.time }} } @else { <span class="muted">TBD</span> }</td>
                    <td class="c-hide">@if (r.match?.court) { Ct {{ r.match!.court }} } @else { <span class="muted">–</span> }</td>
                    <td class="c-opp">@if (r.match?.round && !sameAsHeading(r.match!)) { <span class="mt-round">{{ r.match!.round }}</span> }@if (hasWork()) { <span class="mt-kind">We play</span> }@if (r.match?.opponent) { <b>{{ r.match!.opponent }}</b> } @else { <span class="muted">Opponent TBD</span> }
                      @if (r.match?.ifWe || r.match?.ifPlace) { <span class="mt-if">{{ ifText(r.match!) }}</span> }@if (r.dropped) { <span class="mt-if gone">Didn't happen</span> }
                      <div class="mt-meta muted small">{{ r.match?.time || 'Time TBD' }}@if (r.match?.court) { · Ct {{ r.match!.court }} }</div></td>
                    <td class="c-sets">
                      @if (r.match?.sets?.length) {
                        @for (s of r.match!.sets; track $index) { <span class="mt-set tn" [class.w]="s.us > s.them" [class.l]="s.them > s.us">{{ s.us }}–{{ s.them }}</span> }
                      } @else { <span class="muted small">{{ formatLabel(r.match?.format ?? 3) }} · not played yet</span> }
                    </td>
                    <td class="tn c-hide">@if (r.match?.sets?.length) { {{ won(r.match!) }} } @else { <span class="muted">–</span> }</td>
                    <td class="c-res">
                      @switch (r.match?.result) {
                        @case ('W') { <span class="mt-res w">Win</span> }
                        @case ('L') { <span class="mt-res l">Loss</span> }
                        @default { <span class="mt-res t">To play</span> }
                      }
                    </td>
                    <td class="mt-act">
                      @if (canScore()) {
                        <button class="link-btn small" type="button" (click)="open(d.date, r.n)">{{ r.match?.result ? 'Edit' : 'Enter score' }}</button>
                        @if (staff() && !r.match && r.n === d.rows.length && d.rows.length > 1) { <button class="link-btn small" type="button" style="margin-left:8px" (click)="removeRow(d.date, d.rows.length)">Remove</button> }
                      }
                    </td>
                  </tr>
                  }
                }
              </tbody>
            </table>
          </div>
          @if (staff() && !$first && openLater(d.date)) {
            <p class="hint" style="margin:8px 0 0">Matches for {{ fmt(d.date, { weekday: 'long' }) }} not out yet? <button class="link-btn small" type="button" (click)="openPlan(d.date)">Add a plan</button> such as “Gold or Silver, placed after {{ fmt(days()[$index - 1], { weekday: 'long' }) }}”, with a first-match window. Families see it until the matches are in.</p>
          }
          @if (canScore() && $first) { <p class="hint" style="margin:0">Tap <b>Edit</b> to type times, courts and opponents straight into the rows. @if (staff()) { <b>Add matches</b> adds them one at a time, a whole pool, or the next round.}</p> }
          }
        </div>
      </section>
    }

    @if (hasWork()) {
      <section class="card">
        <div class="card-b row mt-tally" style="padding-top:12px">
          <b>Work this tournament</b>
          @for (g of tally(); track g.group) { <span><span class="mt-grp" [class]="'mt-grp g-' + g.group">{{ groupLabel(g.group) }}</span> {{ g.n }} match{{ g.n === 1 ? '' : 'es' }}</span> }
          <span class="muted small">The next one goes to {{ groupLabel(upNext()) }}. Pick a group on any match to change it.</span>
        </div>
      </section>
    }

    @if (canWork()) {
      <th-sheet [heading]="work()?.id ? 'Edit the match we work' : 'Add a match · ' + day(work()?.date ?? event().date)" [open]="!!work()" (closed)="work.set(null)">
        @if (work(); as w) {
          <form class="mt-form" (submit)="$event.preventDefault(); saveWork()" novalidate>
            @if (!w.id) {
              <div class="mt-seg" role="group" aria-label="Kind of match">
                <button type="button" [attr.aria-pressed]="w.kind === 'play'" (click)="setWork('kind', 'play')">We play</button>
                <button type="button" [attr.aria-pressed]="w.kind === 'work'" (click)="setWork('kind', 'work')">We work (ref)</button>
              </div>
            }
            @if (w.kind === 'play') {
              <p class="muted small">Adds a row for a match the team plays. Enter the opponent, time and court now, and the score when it's played.</p>
              <div class="row"><button class="btn primary" type="button" (click)="addPlay()" [disabled]="busy() || playRows(w.date) >= maxSlots">Add the match we play</button><button class="btn ghost" type="button" (click)="work.set(null)">Cancel</button></div>
            } @else {
              <fieldset class="group"><legend>Teams playing</legend>
                <div class="mt-vs">
                  <input id="mt-w-a" [value]="w.a" (input)="setWork('a', $any($event.target).value)" placeholder="Lakeside 13 Gold" [attr.list]="'mt-teams'" aria-label="First team">
                  <span class="muted">v</span>
                  <input id="mt-w-b" [value]="w.b" (input)="setWork('b', $any($event.target).value)" placeholder="Coastal 13 Red" [attr.list]="'mt-teams'" aria-label="Second team">
                </div>
                <datalist id="mt-teams">@for (t of knownTeams(); track t) { <option [value]="t"></option> }</datalist>
                <p class="hint" style="margin:4px 0 0">Pick from teams already entered, or type a name.</p>
              </fieldset>
              <div class="mt-three">
                <label>Day<select [value]="w.date" (change)="setWork('date', $any($event.target).value)">@for (dd of days(); track dd) { <option [value]="dd" [selected]="dd === w.date">{{ day(dd) }}</option> }</select></label>
                <label>Time<input id="mt-w-time" [value]="w.time" (input)="setWork('time', $any($event.target).value)" placeholder="8:00 AM"></label>
                <label>Court<input id="mt-w-court" [value]="w.court" (input)="setWork('court', $any($event.target).value)" placeholder="6"></label>
                <label>Match #<input id="mt-w-no" [value]="w.matchNo" (input)="setWork('matchNo', $any($event.target).value)" placeholder="1"></label>
              </div>
              <fieldset class="group"><legend>Who works it</legend>
                <div class="mt-seg" role="group" aria-label="Who works it">
                  <button type="button" [attr.aria-pressed]="w.group === null" (click)="setWork('group', null)">{{ groupLabel(autoGroup(w.id)) }} · auto</button>
                  @for (g of groupChoices; track g) { <button type="button" [attr.aria-pressed]="w.group === g" (click)="setWork('group', g)">{{ groupLabel(g) }}</button> }
                </div>
                <p class="hint" style="margin:4px 0 0">Auto keeps the work even: {{ tallyText() }}. Their jobs per set are filled by rotation; change them on Ref jobs.</p>
              </fieldset>
              @if (workError()) { <p class="hint warn" role="alert">{{ workError() }}</p> }
              <div class="row">
                <button class="btn primary" type="submit" [disabled]="busy()">{{ busy() ? 'Saving…' : w.id ? 'Save' : 'Add match' }}</button>
                <button class="btn ghost" type="button" (click)="work.set(null)">Cancel</button>
                <span class="spacer"></span>
                @if (w.id) { <button class="btn" type="button" [class.danger]="!confirmClear()" [class.confirming]="confirmClear()" (click)="removeWork()">{{ confirmClear() ? 'Tap again to remove' : 'Remove' }}</button> }
              </div>
            }
          </form>
        }
      </th-sheet>
    }

    <th-sheet [heading]="draftHeading()" [open]="!!draft()" (closed)="draft.set(null)">
      @if (draft(); as f) {
        <form class="mt-form" (submit)="$event.preventDefault(); save()" novalidate>
          <div class="g-2">
            <label>Time<input [value]="f.time" (input)="set('time', $any($event.target).value)" placeholder="8:00 AM" autocomplete="off"></label>
            <label>Court<input [value]="f.court" (input)="set('court', $any($event.target).value)" placeholder="6" autocomplete="off"></label>
          </div>
          <label>Opponent<input [value]="f.opponent" (input)="set('opponent', $any($event.target).value)" placeholder="Lakeside 13 Gold" autocomplete="off"></label>
          <fieldset class="group"><legend>Number of sets</legend>
            <div class="mt-seg" role="group" aria-label="Number of sets">
              @for (o of formats; track o) { <button type="button" [attr.aria-pressed]="f.format === o" (click)="setFormat(o)">{{ formatLabel(o) }}</button> }
            </div>
          </fieldset>
          <fieldset class="group"><legend>Set scores</legend>
            <div class="mt-setrow label"><span></span><span>Us</span><span></span><span>Them</span><span></span></div>
            @for (s of f.sets; track $index; let i = $index) {
              <div class="mt-setrow">
                <b>Set {{ i + 1 }}</b>
                <input class="mt-score tn" inputmode="numeric" maxlength="2" [attr.aria-label]="'Set ' + (i + 1) + ', our score'" [value]="s.us" (input)="setScore(i, 'us', $any($event.target).value)">
                <span class="muted">–</span>
                <input class="mt-score tn" inputmode="numeric" maxlength="2" [attr.aria-label]="'Set ' + (i + 1) + ', their score'" [value]="s.them" (input)="setScore(i, 'them', $any($event.target).value)">
                <span class="mt-won" [class.w]="setWon(s) === 'W'" [class.l]="setWon(s) === 'L'">{{ setWon(s) === 'W' ? 'Won' : setWon(s) === 'L' ? 'Lost' : '' }}</span>
              </div>
            }
            <p class="hint" style="margin:4px 0 0">{{ f.format === 2 ? 'Both sets are played.' : 'Leave later sets blank if the match ended early.' }}</p>
          </fieldset>
          <fieldset class="group"><legend>Outcome</legend>
            <div class="mt-out" role="group" aria-label="Outcome">
              <button class="w" type="button" [attr.aria-pressed]="outcome() === 'W'" (click)="set('result', 'W')">Win</button>
              <button class="l" type="button" [attr.aria-pressed]="outcome() === 'L'" (click)="set('result', 'L')">Loss</button>
            </div>
            <p class="hint" style="margin:4px 0 0">{{ outcomeHint() }}</p>
          </fieldset>
          @if (problem()) { <p class="hint warn" role="alert">{{ problem() }}</p> }
          <div class="row">
            <button class="btn primary" type="submit" [disabled]="busy() || !!problem()">{{ busy() ? 'Saving…' : 'Save match' }}</button>
            <button class="btn ghost" type="button" (click)="draft.set(null)">Cancel</button>
            <span class="spacer"></span>
            @if (existing()) { <button class="btn" type="button" [class.danger]="!confirmClear()" [class.confirming]="confirmClear()" (click)="clear()">{{ confirmClear() ? 'Tap again to clear' : 'Clear match' }}</button> }
          </div>
        </form>
      }
    </th-sheet>

    @if (staff()) {
      <th-sheet [heading]="'Scorekeeper for ' + event().title" [open]="keeperOpen()" (closed)="keeperOpen.set(false)">
        <form (submit)="$event.preventDefault(); saveKeeper()">
          <p class="muted small">Pick a parent who'll be in the stands. They can enter and fix scores for this tournament, nothing else.</p>
          <div class="stack" style="gap:8px">
            <label class="mt-opt"><input type="radio" name="keeper" [checked]="!keeperPick()" (change)="keeperPick.set('')"> <span><b>No scorekeeper</b><br><span class="muted small">Only staff enter scores</span></span></label>
            @for (p of parents(); track p.sub) {
              <label class="mt-opt"><input type="radio" name="keeper" [checked]="keeperPick() === p.sub" (change)="keeperPick.set(p.sub)"> <span><b>{{ p.name }}</b><br><span class="muted small">{{ p.family }}{{ p.going }}</span></span></label>
            } @empty { <p class="muted">No parents have joined the team yet.</p> }
          </div>
          <div class="row" style="margin-top:14px">
            <button class="btn primary" type="submit" [disabled]="busy()">Save</button>
            <button class="btn ghost" type="button" (click)="keeperOpen.set(false)">Cancel</button>
          </div>
        </form>
      </th-sheet>
    }

    @if (staff()) {
      <th-add-matches [event]="event()" [open]="!!hub()" [start]="hub()?.date ?? ''" [startMode]="hub()?.mode ?? 'one'" (closed)="hub.set(null)" />
    }

    <th-share-results [open]="shareOpen()" (closed)="shareOpen.set(false)" [card]="shareCard()" />
  `
})
export class Matches implements OnDestroy {
  readonly event = input.required<TeamEvent>();
  readonly store = inject(TeamStore);
  readonly formats = FORMATS;
  readonly maxSlots = MAX_SLOTS;
  readonly rec = record;
  readonly diff = pointDiff;
  readonly busy = signal(false);
  readonly draft = signal<Draft | null>(null);
  readonly confirmClear = signal(false);
  readonly keeperOpen = signal(false);
  readonly keeperPick = signal('');
  readonly shareOpen = signal(false);

  readonly doc = computed(() => this.store.matches()[this.event().eid]);
  readonly days = computed(() => tournamentDays(this.event().date, this.event().endDate));
  readonly view = computed(() => tournamentView(this.doc(), this.days()));
  readonly staff = computed(() => !this.store.readOnly() && this.store.can('scores'));
  readonly canScore = computed(() => this.store.canScore(this.event().eid));
  readonly keeperBanner = computed(() => !this.staff() && this.canScore());
  readonly keeperName = computed(() => this.store.authorName(this.doc()?.scorekeeper));
  /** The first row without a result: "Enter next score". */
  readonly nextRow = computed(() => {
    // The earliest match still to play, by time (rows are in the order they were added).
    for (const d of this.view().days) {
      const left = d.rows.filter((r) => r.match && !r.match.result && !r.dropped)
        .sort((a, b) => (minutesOfDay(a.match!.time) ?? 9999) - (minutesOfDay(b.match!.time) ?? 9999) || numberKey(a.match!.matchNo) - numberKey(b.match!.matchNo));
      const r = left[0] ?? d.rows.find((x) => !x.match?.result && !x.dropped);
      if (r) return { ...r, date: d.date };
    }
    return null;
  });
  /** Parents on the team, for the scorekeeper list, with whether their family is going. */
  readonly parents = computed(() => this.store.members()
    .filter((m) => m.sub && m.status !== 'removed' && m.roles.includes('parent'))
    .map((m) => {
      const player = m.pid ? this.store.playerName(m.pid) : '';
      const travel = m.pid && this.event().travel ? this.store.travelOf(m.pid, this.event().eid) : null;
      return { sub: m.sub!, name: fullName(m) || m.person || m.email || 'A parent', family: player ? `${player}'s family` : 'Parent', going: this.event().travel ? (travel ? ' · going, per travel plans' : '') : '' };
    })
    .sort((a, b) => a.name.localeCompare(b.name)));

  day(d: string) { return fmt(d, { weekday: 'short', month: 'short', day: 'numeric' }); }
  formatLabel(f: number) { return FORMAT_LABELS[f as Format] ?? `${f} sets`; }
  won(m: Match) { const s = setsWon(m.sets); return `${s.won}–${s.lost}`; }

  // ----- entering a score -----
  readonly existing = computed(() => { const f = this.draft(); return !!f && !!this.doc()?.matches?.[f.id]; });
  readonly draftHeading = computed(() => { const f = this.draft(); return f ? `Match ${f.n} · ${fmt(f.date, { weekday: 'long' })}` : 'Match'; });

  open(date: string, n: number) {
    const id = `${date}-${n}`;
    const m = this.doc()?.matches?.[id];
    const format = (m?.format ?? this.lastFormat(date)) as Format;
    const sets = Array.from({ length: format }, (_, i) => ({ us: m?.sets[i] ? String(m.sets[i].us) : '', them: m?.sets[i] ? String(m.sets[i].them) : '' }));
    this.confirmClear.set(false);
    this.draft.set({ eid: this.event().eid, id, date, n, time: m?.time ?? '', court: m?.court ?? '', opponent: m?.opponent ?? '', format, sets, result: m?.result ?? '' });
  }
  /** New matches start with the format of the day's last entered one (pool play is often 2 sets). */
  lastFormat(date: string): Format {
    const ms = Object.values(this.doc()?.matches ?? {}).filter((m) => m.date === date).sort((a, b) => b.n - a.n);
    return (ms[0]?.format ?? 3) as Format;
  }
  set<K extends 'time' | 'court' | 'opponent' | 'result'>(k: K, v: Draft[K]) { this.draft.update((f) => (f ? { ...f, [k]: v } : f)); }
  setFormat(format: Format) {
    this.draft.update((f) => f ? { ...f, format, sets: Array.from({ length: format }, (_, i) => f.sets[i] ?? { us: '', them: '' }) } : f);
  }
  setScore(i: number, side: 'us' | 'them', v: string) {
    const clean = v.replace(/\D/g, '').slice(0, 2);
    this.draft.update((f) => f ? { ...f, sets: f.sets.map((s, j) => (j === i ? { ...s, [side]: clean } : s)) } : f);
  }
  setWon(s: { us: string; them: string }): Result | '' {
    const us = Number(s.us || 0), them = Number(s.them || 0);
    return us > them ? 'W' : them > us ? 'L' : '';
  }
  private parsed = computed(() => {
    const f = this.draft();
    if (!f) return null;
    const sets = f.sets.map((s) => ({ us: Number(s.us || 0), them: Number(s.them || 0) }));
    while (sets.length && !sets.at(-1)!.us && !sets.at(-1)!.them) sets.pop();
    return { format: f.format, sets };
  });
  readonly suggested = computed(() => { const p = this.parsed(); return p ? suggestedResult(p) : ''; });
  /** What's shown picked: the one chosen, else what the sets say. */
  readonly outcome = computed(() => this.draft()?.result || this.suggested());
  readonly outcomeHint = computed(() => {
    const p = this.parsed();
    if (!p?.sets.length) return 'Enter the set scores, or just the outcome.';
    const s = setsWon(p.sets);
    if (this.suggested()) return `Filled in from the sets (${s.won}–${s.lost}). Change it if the score sheet says otherwise.`;
    return p.format === 2 && p.sets.length === 2 ? 'The sets are 1–1: pick Win or Loss.' : `Sets so far: ${s.won}–${s.lost}.`;
  });
  readonly problem = computed(() => {
    const p = this.parsed();
    if (!p) return '';
    return matchProblem({ ...p, result: this.outcome() });
  });

  async save() {
    const f = this.draft(), p = this.parsed();
    if (!f || !p || this.problem()) return;
    this.busy.set(true);
    const ok = await this.store.saveMatch(f.eid, f.id, { time: f.time.trim(), court: f.court.trim(), opponent: f.opponent.trim(), format: f.format, sets: p.sets, result: this.outcome() });
    this.busy.set(false);
    if (ok) this.draft.set(null);
  }
  async clear() {
    const f = this.draft();
    if (!f) return;
    if (!this.confirmClear()) { this.confirmClear.set(true); return; }
    if (await this.store.clearMatch(f.eid, f.id)) this.draft.set(null);
  }

  // ----- matches the team works (refs) -----
  readonly groupChoices: WorkGroup[] = ['A', 'B', 'all'];
  readonly canWork = computed(() => !this.store.readOnly() && (this.store.can('scores') || this.store.can('refjobs')));
  readonly works = computed(() => workList(this.doc()));
  readonly hasWork = computed(() => this.works().length > 0);
  readonly hasB = computed(() => this.store.players().some((p) => p.refTeam === 'B'));
  groupLabel(g: WorkGroup) { return WORK_GROUP_LABELS[g]; }
  autoGroup(except?: string) { return nextGroup(this.doc(), this.hasB(), except); }
  readonly upNext = computed(() => this.autoGroup());
  readonly tally = computed(() => (['A', 'B', 'all'] as WorkGroup[]).map((group) => ({ group, n: this.works().filter((w) => w.group === group).length })).filter((g) => g.n || g.group !== 'all'));
  tallyText() { return this.tally().map((g) => `${this.groupLabel(g.group)} has ${g.n} so far`).join(', '); }
  teamsOf(w: WorkMatch) { return w.teams.filter(Boolean).join(' v '); }
  jobSummary(w: WorkMatch) {
    const first = Object.entries(w.jobs ?? {}).map(([pid, j]) => (j.s1 && j.s1 !== 'Off' ? `${j.s1} ${this.store.playerName(pid)}` : '')).filter(Boolean);
    return first.length ? `Set 1: ${first.join(' · ')}` : '';
  }
  /** Teams already typed on this tournament (opponents and work matches), for the team pickers. */
  readonly knownTeams = computed(() => [...new Set([...Object.values(this.doc()?.matches ?? {}).map((m) => m.opponent ?? ''), ...this.works().flatMap((w) => w.teams)].map((t) => t.trim()).filter(Boolean))].sort());
  /** One day's rows, playing and working, in time order (rows without a time keep their place). */
  /**
   * Each day's rows, worked out once when the matches change, not on every redraw: the template asks
   * for them while typing, and a long tournament has a lot of rows (this was a cause of freezes).
   */
  readonly byDay = computed(() => new Map(this.view().days.map((d) => [d.date, this.merged(d.date, d.rows)])));
  rowsFor(date: string) { return this.byDay().get(date) ?? []; }
  /** The day being edited, in the order it had when Edit was tapped. */
  private readonly editList = computed(() => {
    const date = this.editing();
    const d = date ? this.view().days.find((x) => x.date === date) : undefined;
    return d ? { date: d.date, rows: this.editRows(d.date) } : null;
  });
  editRowsFor(date: string) { const e = this.editList(); return e?.date === date ? e.rows : []; }
  readonly plans = computed(() => new Map(this.days().map((d) => [d, this.planFor(d)])));

  merged(date: string, rows: DayRow[]) {
    // By time, then the sheet's match number; rows without a time keep their place at the end.
    const key = (t: string | undefined, i: number, no?: string) => (minutesOfDay(t) ?? 10000 + i) + numberKey(no) / 1e7;
    // A row that didn't happen ("if we win" after a loss) is shown to staff, faded; families don't see it.
    const show = this.staff() || this.canScore();
    const out = [
      ...rows.filter((r) => show || !r.dropped).map((r, i) => ({ key: r.id, k: key(r.match?.time, i, r.match?.matchNo), row: r as DayRow | null, work: null as WorkMatch | null })),
      ...this.works().filter((w) => w.date === date && (show || !this.isDropped(w))).map((w, i) => ({ key: w.id, k: key(w.time, i + 0.5, w.matchNo), row: null, work: w }))
    ];
    out.sort((a, b) => a.k - b.k);
    // Headings: Pool 1 · Crossover · Gold bracket, each group where its first match comes.
    // Rows nothing has been entered in yet go last, under "Not entered yet" when the others have headings.
    const filled = out.filter((x) => x.work || x.row?.match), empty = out.filter((x) => !x.work && !x.row?.match);
    const grouped = groupByPhase(filled, (x) => phaseOf(x.work ?? x.row?.match));
    const heads = grouped.some((x) => x.head);
    return [...grouped, ...empty.map((x, i) => ({ ...x, head: heads && i === 0 ? 'Not entered yet' : '' }))];
  }
  /** Remembered per version of the matches, so each row's text is worked out once. */
  private readonly memo = computed(() => { this.doc(); return { dropped: new WeakMap<object, boolean>(), ifText: new WeakMap<object, string>() }; });
  isDropped(x: Planned) {
    const m = this.memo().dropped;
    let v = m.get(x);
    if (v === undefined) { v = dropped(this.doc(), x); m.set(x, v); }
    return v;
  }
  /** A round label that only repeats its heading ("Crossover" under Crossover) isn't shown again. */
  sameAsHeading(x: { round?: string; matchNo?: string; pool?: string }) {
    const r = (x.round ?? '').trim().toLowerCase(), p = phaseOf(x).toLowerCase();
    return !!r && (r === p || `${r} bracket` === p);
  }

  // ----- a later day whose matches aren't out yet ("Gold or Silver, placed after Saturday") -----
  readonly readTime = readTime;
  readonly planChoices = ['Gold or Silver', 'Gold, Silver or Bronze', 'Bracket play', 'Placed by Saturday\'s results'];
  readonly planEdit = signal<string | null>(null);
  readonly planForm = signal({ what: '', from: '', to: '' });
  readonly planError = signal('');
  readonly busyPlan = signal(false);
  /** The placeholder for a later day with nothing entered yet; null when the day has matches (or it's day 1). */
  planFor(date: string) {
    const days = this.days();
    const i = days.indexOf(date);
    if (i < 1 || !dayIsOpen(this.doc(), date) || this.editing() === date) return null;
    const p = this.doc()?.dayPlans?.[date];
    // Without a saved plan the day keeps its empty rows (staff get a link to add one), unless staff are writing one.
    if (!p && this.planEdit() !== date) return null;
    return { what: p?.what || 'Bracket play', after: `${fmt(days[i - 1], { weekday: 'long' })}'s results`, window: windowText(p), saved: !!p };
  }
  /** A later day with nothing entered and no plan yet. */
  openLater(date: string) { return this.days().indexOf(date) > 0 && dayIsOpen(this.doc(), date) && !this.doc()?.dayPlans?.[date]; }
  readonly fmt = fmt;
  setPlan(k: 'what' | 'from' | 'to', v: string) { this.planForm.update((f) => ({ ...f, [k]: v })); this.planError.set(''); }
  openPlan(date: string) {
    const p = this.doc()?.dayPlans?.[date];
    this.planForm.set({ what: p?.what ?? 'Gold or Silver', from: p?.from ?? '', to: p?.to ?? '' });
    this.planError.set('');
    this.planEdit.set(date);
  }
  async savePlan(date: string) {
    const f = this.planForm();
    const bad = [f.from, f.to].find((t) => t && !readTime(t));
    if (bad) { this.planError.set(`Use a time like 8:00 AM (not "${bad}").`); return; }
    if (f.from && f.to && minutesOfDay(readTime(f.to))! < minutesOfDay(readTime(f.from))!) { this.planError.set('The window ends before it starts.'); return; }
    this.busyPlan.set(true);
    const ok = await this.store.setDayPlan(this.event().eid, date, { what: f.what.trim() || undefined, from: f.from || undefined, to: f.to || undefined }, `Plan saved for ${this.day(date)}`);
    this.busyPlan.set(false);
    if (ok) this.planEdit.set(null);
  }
  async clearPlan(date: string) {
    this.busyPlan.set(true);
    const ok = await this.store.setDayPlan(this.event().eid, date, null, 'Plan removed');
    this.busyPlan.set(false);
    if (ok) this.planEdit.set(null);
  }

  // ----- final placement ("3rd in Gold (13 Power)") -----
  readonly bracketWords = ['Gold', 'Silver', 'Bronze', 'Copper', 'Platinum', 'Challenge', 'Flight 1', 'Flight 2'];
  readonly placeChoices = Array.from({ length: 40 }, (_, i) => i + 1);
  readonly placing = signal(false);
  readonly busyPlace = signal(false);
  readonly placeForm = signal({ place: 1, bracket: '', division: '', of: 0 });
  readonly placement = computed(() => placementText(this.doc()?.placement));
  readonly ordinalOnly = computed(() => { const p = this.doc()?.placement?.place; return p ? ordinal(p) : ''; });
  /** Ask once the last day has come, or every match is played. */
  readonly askPlacement = computed(() => {
    const e = this.event();
    return (e.endDate || e.date) <= today() || (this.view().totals.played > 0 && !this.view().totals.toPlay);
  });
  readonly placePreview = computed(() => { const f = this.placeForm(); return placementText({ place: f.place, bracket: f.bracket.trim() || undefined, division: f.division.trim() || undefined, of: f.of || undefined }); });
  setPlace<K extends 'place' | 'bracket' | 'division' | 'of'>(k: K, v: { place: number; bracket: string; division: string; of: number }[K]) { this.placeForm.update((f) => ({ ...f, [k]: v })); }
  openPlacement() {
    const p = this.doc()?.placement;
    this.placeForm.set({ place: p?.place ?? 1, bracket: p?.bracket ?? lastBracket(this.doc()), division: p?.division ?? (this.event().division ?? ''), of: p?.of ?? 0 });
    this.placing.set(true);
  }
  async savePlacement() {
    const f = this.placeForm();
    this.busyPlace.set(true);
    const ok = await this.store.setPlacement(this.event().eid, { place: f.place, bracket: f.bracket.trim() || undefined, division: f.division.trim() || undefined, of: f.of || undefined }, `Saved: ${this.placePreview()}`);
    this.busyPlace.set(false);
    if (ok) this.placing.set(false);
  }
  async clearPlacement() {
    this.busyPlace.set(true);
    const ok = await this.store.setPlacement(this.event().eid, null, 'Final placement removed');
    this.busyPlace.set(false);
    if (ok) this.placing.set(false);
  }
  /** "If we win the Gold Quarterfinal", or "If we finish 2nd in R1P1" */
  ifText(x: Planned) {
    const m = this.memo().ifText;
    let v = m.get(x);
    if (v === undefined) { v = this.ifTextOf(x); m.set(x, v); }
    return v;
  }
  private ifTextOf(x: Planned) {
    if (!x.ifWe) return ifText(this.doc(), x);
    const d = x.after ? this.doc()?.matches?.[x.after] : undefined;
    const what = d?.round ? `the ${d.round}` : d?.opponent ? `vs ${d.opponent}` : d ? (d.matchNo ? d.matchNo : `match ${d.n}`) : 'the match before';
    return `If we ${x.ifWe} ${what}`;
  }

  // ----- where we finished a pool (decides the "if we finish" rows) -----
  readonly ordinal = ordinal;
  readonly changing = signal<string | null>(null);
  readonly undoPool = signal<string | null>(null);
  readonly busyFinish = signal(false);
  readonly paths = computed(() => {
    const doc = this.doc();
    return poolPaths(doc).map((p) => {
      const played = poolMatches(doc, p.pool).length;
      const teams = Math.max(...p.places, played + 1);
      const places = Array.from({ length: teams }, (_, i) => i + 1);
      const next = p.finish ? [...Object.values(doc?.matches ?? {}), ...Object.values(doc?.work ?? {})]
        .filter((x) => x.afterPool && poolKey(x.afterPool) === p.pool && x.ifPlace === p.finish)
        .map((x) => `${'teams' in x ? 'work' : 'play'} ${x.matchNo ?? x.round ?? ''}${x.time ? ` at ${x.time}` : ''}`.trim()) : [];
      return { ...p, places, suggest: finishFromScores(doc, p.pool, teams), after: next.join(', ') };
    });
  });
  async setFinish(pool: string, place: number | null) {
    this.busyFinish.set(true);
    const name = poolName(pool);
    const ok = await this.store.setFinish(this.event().eid, pool, place, place ? `Got it: ${ordinal(place)} in ${name}` : `Cleared our finish in ${name}`);
    this.busyFinish.set(false);
    if (!ok) return;
    this.changing.set(null);
    this.undoPool.set(place ? pool : null);
  }

  // ----- typing into the table (fast match entry) -----
  readonly editing = signal<string | null>(null);
  /** Row order when Edit was tapped, so rows don't jump while times are being typed. */
  private readonly editOrder = signal<string[]>([]);
  readonly cellState = signal<Record<string, string>>({});
  readonly hub = signal<{ date: string; mode: 'one' | 'pool' | 'round' } | null>(null);
  openHub(date: string, mode: 'one' | 'pool' | 'round') { this.hub.set({ date, mode }); }
  toggleEdit(date: string, rows: DayRow[]) {
    if (this.editing() === date) { this.flushDeletes(); this.editing.set(null); return; }
    this.editOrder.set(this.merged(date, rows).map((x) => x.key));
    this.cellState.set({});
    this.editing.set(date);
  }
  /** The rows in their order when Edit was tapped (new ones at the end), each with a guessed time and court. */
  editRows(date: string) {
    const order = this.editOrder();
    const pos = (k: string, i: number) => { const j = order.indexOf(k); return j < 0 ? 1000 + i : j; };
    const list = this.rowsFor(date).map((x, i) => ({ ...x, p: pos(x.key, i) })).sort((a, b) => a.p - b.p);
    let last: number | null = null, court = '';
    return list.map((x) => {
      const time = x.work ? x.work.time : x.row?.match?.time;
      const c = x.work ? x.work.court : x.row?.match?.court;
      const guess = { time: time ? '' : last === null ? '8:00 AM' : timeText(last + 60), court: c ? '' : court };
      const m = minutesOfDay(time);
      last = m ?? (last === null ? null : last + 60);
      if (c) court = c;
      return { ...x, guess };
    });
  }
  lastFormatOf(date: string) { return this.lastFormat(date); }
  private mark(id: string, v: string) { this.cellState.update((s) => ({ ...s, [id]: v })); }
  async cellPlay(date: string, r: DayRow, field: 'time' | 'court' | 'opponent' | 'format' | 'matchNo', ev: Event, guess: { time: string; court: string }) {
    const el = ev.target as HTMLInputElement;
    let v = el.value.trim();
    if (field === 'time' && v) {
      const t = readTime(v);
      if (!t) { this.mark(r.id, 'Use a time like 8:00 AM'); return; }
      v = t; el.value = t;
    }
    // "Lakeside v Coastal" typed as the opponent: it's a match we work.
    const vs = field === 'opponent' ? /^(.+?)\s+v(?:s)?\.?\s+(.+)$/i.exec(v) : null;
    if (vs && this.canWork()) {
      if (r.match?.result) { this.mark(r.id, 'Has a score: clear it first'); return; }
      this.mark(r.id, 'Saving…');
      const ok = await this.store.saveWorkQuiet(this.event().eid, 'new', { date, teams: [vs[1].trim(), vs[2].trim()], time: r.match?.time || guess.time || undefined, court: r.match?.court || guess.court || undefined });
      if (ok && r.match) await this.store.clearMatch(this.event().eid, r.id);
      el.value = '';
      this.mark(r.id, ok ? 'Moved to a match we work' : 'Not saved');
      return;
    }
    const body: Record<string, string | number> = { [field]: field === 'format' ? Number(v) : v };
    if (field === 'matchNo') {
      const n = readMatchNo(v);
      body['matchNo'] = n.matchNo;
      if (n.pool !== undefined) body['pool'] = n.pool;
      if (r.match && (r.match.matchNo ?? '') === n.matchNo && (n.pool === undefined || (r.match.pool ?? '') === n.pool)) { el.value = n.matchNo; return; }
      el.value = n.matchNo;
    }
    if (!r.match) {
      // A new row takes the guessed time and court unless they were typed.
      if (field !== 'time' && guess.time) body['time'] = guess.time;
      if (field !== 'court' && guess.court) body['court'] = guess.court;
      if (field !== 'format') body['format'] = this.lastFormat(date);
      if (field !== 'format' && !v) return;
    } else if ((r.match as Record<string, unknown>)[field] === body[field] || (field !== 'format' && !v && !(r.match as Record<string, unknown>)[field])) return;
    this.mark(r.id, 'Saving…');
    const ok = await this.store.saveMatchSchedule(this.event().eid, r.id, body);
    this.mark(r.id, ok ? '✓ Saved' : 'Not saved');
  }
  async cellWork(w: WorkMatch, field: 'time' | 'court' | 'teams' | 'matchNo', ev: Event) {
    const el = ev.target as HTMLInputElement;
    let v = el.value.trim();
    if (field === 'time' && v) {
      const t = readTime(v);
      if (!t) { this.mark(w.id, 'Use a time like 8:00 AM'); return; }
      v = t; el.value = t;
    }
    const parts = /^(.+?)\s+v(?:s)?\.?\s+(.+)$/i.exec(v);
    const teams: [string, string] = field === 'teams' ? (parts ? [parts[1].trim(), parts[2].trim()] : [v, '']) : w.teams;
    const no = field === 'matchNo' ? readMatchNo(v) : null;
    if (no) el.value = no.matchNo;
    if (field === 'teams' && !teams[0] && !teams[1] && !w.round && !w.ifWe && !w.ifPlace) { this.mark(w.id, 'Enter the teams'); return; }
    this.mark(w.id, 'Saving…');
    const ok = await this.store.saveWorkQuiet(this.event().eid, w.id, {
      date: w.date, teams,
      time: (field === 'time' ? v : w.time) || undefined, court: (field === 'court' ? v : w.court) || undefined,
      matchNo: (no ? no.matchNo : w.matchNo) || undefined, ...(no?.pool !== undefined ? { pool: no.pool } : {})
    });
    this.mark(w.id, ok ? '✓ Saved' : 'Not saved');
  }
  /** Enter: on to the same cell in the next row, adding a row at the bottom. */
  async down(ev: Event, date: string, i: number, field: string, rows: number) {
    ev.preventDefault();
    (ev.target as HTMLElement).blur();
    const find = () => document.querySelector<HTMLInputElement>(`[data-cell="${date}:${i + 1}:${field}"]`);
    let next = find();
    if (!next && rows < this.maxSlots && this.canScore()) {
      await this.store.setMatchSlots(this.event().eid, date, rows + 1, '');
      await new Promise((r) => setTimeout(r, 50));
      next = find();
    }
    next?.focus();
  }
  // ----- match numbers -----
  /** Days that use more than one pool: their labels carry the pool ("P7 · M2"). */
  readonly multiPool = computed(() => Object.fromEntries(this.days().map((d) => [d, poolsOn(this.doc(), d).length > 1])));
  readonly dupes = computed(() => Object.fromEntries(this.days().map((d) => [d, duplicateNumbers(this.doc(), d)])));
  label(x: { matchNo?: string; pool?: string } | null | undefined, date: string) { return x ? matchLabel(x, this.multiPool()[date]) : ''; }

  // ----- deleting a row (with Undo) -----
  /** Deletes waiting 10 seconds for Undo, by row key. */
  readonly pendingDel = signal<Record<string, { label: string }>>({});
  /** A delete that needs a word first: it has a score, other rows wait on it, or families have its ref jobs. */
  readonly confirmDel = signal<{ key: string; text: string; deps: number } | null>(null);
  private readonly timers = new Map<string, { timer: ReturnType<typeof setTimeout>; run: () => Promise<void> }>();
  private queue: Promise<unknown> = Promise.resolve();
  private rowName(x: { row: DayRow | null; work: WorkMatch | null }) {
    if (x.work) return `${this.label(x.work, x.work.date) || 'Work'} · ${this.teamsOf(x.work) || 'teams TBD'}`;
    const m = x.row?.match;
    return [this.label(m, m?.date ?? ''), m?.round, m?.opponent ? `vs ${m.opponent}` : '', m?.time].filter(Boolean).join(' · ') || `Row ${x.row?.n}`;
  }
  askDelete(x: { key: string; row: DayRow | null; work: WorkMatch | null }, date: string) {
    const notes: string[] = [];
    let deps = 0;
    if (x.row?.match) {
      const id = x.row.id;
      deps = Object.values(this.doc()?.matches ?? {}).filter((m) => m.after === id).length + this.works().filter((w) => w.after === id).length;
      if (x.row.match.result) notes.push('This match has a score and counts in the season stats.');
      if (deps) notes.push(`${deps === 1 ? '1 row waits' : `${deps} rows wait`} on this match (“if we win / lose”).`);
    }
    if (x.work && Object.keys(x.work.jobs ?? {}).length && this.event().date <= fmtIso(new Date(Date.now() + 7 * 86400000))) notes.push('Families may already have their ref jobs for it in the tournament packet.');
    if (notes.length) { this.confirmDel.set({ key: x.key, text: notes.join(' '), deps }); return; }
    this.queueDelete(x, date, 'keep');
  }
  queueDelete(x: { key: string; row: DayRow | null; work: WorkMatch | null }, date: string, dependents: 'keep' | 'delete') {
    this.confirmDel.set(null);
    const eid = this.event().eid;
    // The row is found again when the delete runs: earlier deletes may have moved it up.
    const m = x.row?.match;
    const finger = m ? { date: m.date, updatedAt: m.updatedAt, opponent: m.opponent, time: m.time } : null;
    const wid = x.work?.id;
    const run = async () => {
      this.timers.delete(x.key);
      if (wid) { await this.store.deleteWork(eid, wid); }
      else if (finger) {
        const id = Object.entries(this.doc()?.matches ?? {}).find(([, y]) => y.date === finger.date && y.updatedAt === finger.updatedAt && y.opponent === finger.opponent && y.time === finger.time)?.[0];
        if (id) await this.store.deleteMatch(eid, id, dependents);
      }
      this.pendingDel.update((p) => { const { [x.key]: _, ...rest } = p; return rest; });
      if (this.editing() === date) this.editOrder.set(this.merged(date, this.view().days.find((d) => d.date === date)?.rows ?? []).map((y) => y.key));
    };
    this.pendingDel.update((p) => ({ ...p, [x.key]: { label: this.rowName(x) } }));
    const timer = setTimeout(() => { this.queue = this.queue.then(run); }, 10_000);
    this.timers.set(x.key, { timer, run });
  }
  undoDelete(key: string) {
    const t = this.timers.get(key);
    if (t) clearTimeout(t.timer);
    this.timers.delete(key);
    this.pendingDel.update((p) => { const { [key]: _, ...rest } = p; return rest; });
  }
  /** Done, or leaving the page: deletes waiting for Undo go through now. */
  private flushDeletes() { for (const [, t] of this.timers) { clearTimeout(t.timer); this.queue = this.queue.then(t.run); } }
  ngOnDestroy() { this.flushDeletes(); }

  addRows(date: string, rows: number, k: number) { void this.store.setMatchSlots(this.event().eid, date, Math.min(this.maxSlots, rows + k), k === 1 ? 'Row added' : 'Rows added'); }
  playRows(date: string) { return this.view().days.find((d) => d.date === date)?.rows.length ?? 0; }

  readonly work = signal<{ id: string; kind: 'play' | 'work'; date: string; a: string; b: string; time: string; court: string; matchNo: string; group: WorkGroup | null } | null>(null);
  readonly workError = signal('');
  openAdd(date: string) { this.confirmClear.set(false); this.workError.set(''); this.work.set({ id: '', kind: 'work', date, a: '', b: '', time: '', court: '', matchNo: '', group: null }); }
  openWork(w: WorkMatch) {
    this.confirmClear.set(false); this.workError.set('');
    this.work.set({ id: w.id, kind: 'work', date: w.date, a: w.teams[0], b: w.teams[1], time: w.time ?? '', court: w.court ?? '', matchNo: w.matchNo ?? '', group: w.auto ? null : w.group });
  }
  setWork(k: string, v: string | null) { this.work.update((w) => (w ? { ...w, [k]: v } : w)); }
  async addPlay() {
    const w = this.work();
    if (!w) return;
    const n = this.playRows(w.date);
    this.busy.set(true);
    const ok = await this.store.setMatchSlots(this.event().eid, w.date, n + 1, '');
    this.busy.set(false);
    if (!ok) return;
    this.work.set(null);
    this.open(w.date, n + 1);
  }
  async saveWork() {
    const w = this.work();
    if (!w) return;
    if (!w.a.trim() && !w.b.trim()) { this.workError.set('Enter the teams playing (at least one).'); return; }
    if (w.time.trim() && minutesOfDay(w.time) === null) { this.workError.set('Use a time like 8:00 AM.'); return; }
    this.busy.set(true);
    const ok = await this.store.saveWork(this.event().eid, w.id || 'new', {
      date: w.date, teams: [w.a.trim(), w.b.trim()], time: w.time.trim() || undefined, court: w.court.trim() || undefined, matchNo: w.matchNo.trim() || undefined, group: w.group
    }, w.id ? 'Saved' : 'Match added. Ref jobs are filled in.');
    this.busy.set(false);
    if (ok) this.work.set(null);
  }
  async removeWork() {
    const w = this.work();
    if (!w?.id) return;
    if (!this.confirmClear()) { this.confirmClear.set(true); return; }
    if (await this.store.deleteWork(this.event().eid, w.id)) this.work.set(null);
  }

  // ----- rows -----
  addRow(date: string, rows: number) { void this.store.setMatchSlots(this.event().eid, date, rows + 1, 'Match added'); }
  removeRow(date: string, rows: number) { void this.store.setMatchSlots(this.event().eid, date, rows - 1, 'Match removed'); }

  // ----- scorekeeper -----
  openKeeper() { this.keeperPick.set(this.doc()?.scorekeeper ?? ''); this.keeperOpen.set(true); }
  async saveKeeper() {
    this.busy.set(true);
    const ok = await this.store.setScorekeeper(this.event().eid, this.keeperPick() || null);
    this.busy.set(false);
    if (ok) this.keeperOpen.set(false);
  }

  // ----- sharing -----
  readonly shareCard = computed<ShareCard>(() => {
    const e = this.event();
    const finished = this.view().days.flatMap((d) => d.rows.map((r) => r.match).filter((m): m is Match => !!m?.result));
    return tournamentShare({
      team: this.store.teamName(), club: this.store.club()?.name, title: e.title, when: fmtRange(e.date, e.endDate),
      totals: this.view().totals, placement: placementText(this.doc()?.placement), matches: finished.map((m) => ({ opponent: m.opponent, sets: m.sets, result: m.result as Result })), colors: this.store.club()?.colors
    });
  });
}
