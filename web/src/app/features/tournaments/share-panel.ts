import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { ApiService } from '../../core/api.service';
import { fmt, fmtRange } from '../../core/dates';
import type { ShareInfo, ShareLink, TeamEvent } from '../../core/models';
import { TeamStore } from '../../core/team-store';
import { Sheet } from '../../shared/sheet';
import { drawRefCard, refText, type RefCard } from './share-ref-picture';

type Group = 'A' | 'B' | 'all';

/**
 * Share a tournament outside the team (staff): a page for friends and family, and each ref group's
 * jobs for the players, as a link, a picture or text. Links are read-only, first names only.
 */
@Component({
  selector: 'th-share-panel',
  imports: [Sheet],
  styleUrl: '../stats/matches.css',
  template: `
    <th-sheet heading="Share outside the team" [open]="open()" (closed)="closed.emit()">
      @if (info(); as i) {
        @if (i.canTournament) {
          <section class="share-sec">
            <div class="row" style="justify-content:space-between"><h3 style="margin:0">Friends and family page</h3>
              @if (i.tournament?.on) { <span class="pill p-ok">Link is on</span> } @else if (i.tournament) { <span class="pill p-mute">Off</span> }</div>
            <p class="small muted">For anyone planning to come watch: dates, where, the match schedule and scores, updated as you enter them. No sign-in.</p>
            @if (i.tournament?.on) {
              @let t = i.tournament!;
              <fieldset class="comms-set">
                <legend>What's on it</legend>
                <p class="small muted" style="margin:0 0 4px">Always: dates, where and the match schedule.</p>
                <label class="check-row"><input type="checkbox" [checked]="t.options?.results" (change)="setOpt('results', $any($event.target).checked)"> Scores and the record</label>
                <label class="check-row"><input type="checkbox" [checked]="t.options?.works" (change)="setOpt('works', $any($event.target).checked)"> Matches the team works (reffing)</label>
                <label class="check-row"><input type="checkbox" [checked]="t.options?.roster" (change)="setOpt('roster', $any($event.target).checked)"> Roster: first names and numbers</label>
              </fieldset>
              <div class="share-linkbox"><span class="mono">{{ url(t) }}</span></div>
              <div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap">
                @if (canShare()) { <button class="btn sm primary" type="button" (click)="shareLink(t, familyText())">Share…</button> }
                <button class="btn sm" type="button" (click)="copy(url(t), 'link')">{{ copied() === 'link' ? 'Copied' : 'Copy link' }}</button>
                <a class="btn sm" [href]="smsHref(t)">Text it</a>
                <a class="btn sm" [href]="mailHref(t)">Email it</a>
                <a class="btn sm" [href]="t.path" target="_blank" rel="noopener">Open the page</a>
              </div>
              <p class="small muted" style="margin-top:8px">Works until {{ fmt(i.endsOn) }}, then shows only how the tournament went. Opened {{ t.opens }} {{ t.opens === 1 ? 'time' : 'times' }}.</p>
              <div class="row" style="gap:16px">
                <button class="link-btn small" type="button" (click)="setTournament({ on: false })">Turn the link off</button>
                <button class="link-btn small" type="button" [class.confirming]="confirmReset() === 'tournament'" (click)="reset('tournament')">{{ confirmReset() === 'tournament' ? 'Tap again: the old link stops working' : 'Make a new link' }}</button>
              </div>
            } @else {
              <button class="btn primary" type="button" (click)="setTournament({ on: true })" [disabled]="busy()">{{ i.tournament ? 'Turn the link back on' : 'Make the link' }}</button>
            }
          </section>
        }

        @if (i.ref.length) {
          <section class="share-sec">
            <h3 style="margin:0 0 4px">Ref jobs for the players</h3>
            <p class="small muted">Each ref group's jobs on one screen: everyone in the group sees the whole group's jobs.</p>
            <nav class="chips" aria-label="Ref group" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">
              @for (g of groups(); track g.group) {
                <button class="chip" type="button" [attr.aria-pressed]="g.group === group()" (click)="pick(g.group)">{{ g.label }} · {{ g.players }} {{ g.players === 1 ? 'player' : 'players' }}</button>
              }
            </nav>
            @if (current(); as g) {
              @if (!g.works) {
                <p class="small muted">{{ g.label }} isn't working any matches at this tournament yet. Add them on the Matches tab.</p>
              } @else {
                @if (changed()) { <p class="hint warn" role="status">Jobs changed since you shared {{ g.label }}'s picture or text. The link is already up to date; share again for the chat.</p> }
                @if (picture()) { <div class="share-prev"><img [src]="picture()" [alt]="g.label + ' ref jobs picture'" width="270"></div> }
                @else if (making()) { <div class="share-wait muted small">Making the picture…</div> }
                <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:8px">
                  @if (canShare()) { <button class="btn sm primary" type="button" (click)="sharePicture()" [disabled]="!blob()">Share picture and text…</button> }
                  <button class="btn sm" type="button" (click)="copyRef()" [disabled]="!card()">{{ copied() === 'ref' ? 'Copied' : 'Copy as text' }}</button>
                  <button class="btn sm" type="button" (click)="download()" [disabled]="!blob()">Download picture</button>
                  @if (g.link?.on) { <button class="btn sm" type="button" (click)="copy(url(g.link!), 'reflink')">{{ copied() === 'reflink' ? 'Copied' : 'Copy link' }}</button> }
                </div>
                <p class="small muted" style="margin-top:8px">The link shows changes as soon as you make them; a picture or text already sent doesn't.</p>
                @if (g.link?.on) {
                  <div class="row" style="gap:16px">
                    <button class="link-btn small" type="button" (click)="setRef(g.group, { on: false })">Turn {{ g.label }}'s link off</button>
                    <button class="link-btn small" type="button" [class.confirming]="confirmReset() === g.group" (click)="reset(g.group)">{{ confirmReset() === g.group ? 'Tap again: the old link stops working' : 'Make a new link' }}</button>
                  </div>
                }
              }
            }
          </section>
        }
        <p class="small muted">First names only. Links are hidden from search engines and work for anyone who has them; turn one off any time.</p>
      } @else if (error()) {
        <p class="hint warn" role="alert">{{ error() }}</p>
      } @else { <p class="muted small">Loading…</p> }
      @if (info() && error()) { <p class="hint warn" role="alert">{{ error() }}</p> }
    </th-sheet>`
})
export class SharePanel {
  readonly open = input(false);
  readonly event = input.required<TeamEvent>();
  readonly closed = output<void>();
  private readonly api = inject(ApiService);
  private readonly store = inject(TeamStore);
  readonly info = signal<ShareInfo | null>(null);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly copied = signal('');
  readonly confirmReset = signal('');
  readonly group = signal<Group>('A');
  readonly card = signal<RefCard | null>(null);
  readonly blob = signal<Blob | null>(null);
  readonly picture = signal('');
  readonly making = signal(false);
  readonly fmt = fmt;
  readonly canShare = computed(() => typeof navigator !== 'undefined' && typeof navigator.share === 'function');

  /** Groups with players; Group B only when the team has one. */
  readonly groups = computed(() => (this.info()?.ref ?? []).filter((g) => g.group !== 'B' || g.players > 0));
  readonly current = computed(() => this.groups().find((g) => g.group === this.group()) ?? null);
  readonly changed = computed(() => {
    const g = this.current();
    return !!(g?.link?.sharedAt && g.jobsChangedAt && g.jobsChangedAt > g.link.sharedAt);
  });

  constructor() {
    effect(() => {
      if (!this.open()) return;
      untracked(() => void this.load());
    });
  }

  async load() {
    this.error.set('');
    try {
      const i = await this.api.shareInfo(this.store.teamId(), this.event().eid);
      this.info.set(i);
      const first = i.ref.find((g) => g.works && g.group !== 'all') ?? i.ref.find((g) => g.works);
      if (first && !i.ref.find((g) => g.group === this.group())?.works) this.group.set(first.group);
      if (this.current()?.works) await this.makeCard();
    } catch (err) { this.error.set((err as Error).message); }
  }

  url(l: ShareLink) { return `${location.origin}${l.path}`; }
  familyText() { const e = this.event(); return `Follow ${this.store.teamName()} at ${e.title} (${fmtRange(e.date, e.endDate)}): schedule, courts and scores.`; }
  smsHref(l: ShareLink) { return `sms:?&body=${encodeURIComponent(`${this.familyText()} ${this.url(l)}`)}`; }
  mailHref(l: ShareLink) { return `mailto:?subject=${encodeURIComponent(`${this.store.teamName()} at ${this.event().title}`)}&body=${encodeURIComponent(`${this.familyText()}\n\n${this.url(l)}`)}`; }

  private patchInfo(fn: (i: ShareInfo) => ShareInfo) { const i = this.info(); if (i) this.info.set(fn(i)); }

  async setTournament(v: { on?: boolean; reset?: boolean }) {
    this.busy.set(true); this.error.set('');
    try { const l = await this.api.setTournamentShare(this.store.teamId(), this.event().eid, v); this.patchInfo((i) => ({ ...i, tournament: l })); }
    catch (err) { this.error.set((err as Error).message); }
    finally { this.busy.set(false); }
  }
  async setOpt(k: 'works' | 'results' | 'roster', on: boolean) {
    try { const l = await this.api.setTournamentShare(this.store.teamId(), this.event().eid, { [k]: on }); this.patchInfo((i) => ({ ...i, tournament: l })); }
    catch (err) { this.error.set((err as Error).message); }
  }
  async setRef(group: Group, v: { on?: boolean; reset?: boolean; shared?: boolean }) {
    try {
      const l = await this.api.setRefShare(this.store.teamId(), this.event().eid, group, v);
      this.patchInfo((i) => ({ ...i, ref: i.ref.map((g) => (g.group === group ? { ...g, link: l } : g)) }));
      return l;
    } catch (err) { this.error.set((err as Error).message); return null; }
  }
  reset(what: string) {
    if (this.confirmReset() !== what) { this.confirmReset.set(what); return; }
    this.confirmReset.set('');
    if (what === 'tournament') void this.setTournament({ on: true, reset: true });
    else void this.setRef(what as Group, { on: true, reset: true }).then(() => this.makeCard());
  }

  async pick(g: Group) {
    this.group.set(g);
    if (this.current()?.works) await this.makeCard();
  }

  /** The group's jobs as the link shows them (making the link the first time), then the picture. */
  async makeCard() {
    const g = this.current();
    if (!g) return;
    this.card.set(null); this.blob.set(null); this.picture.set(''); this.making.set(true);
    try {
      const link = g.link?.on ? g.link : await this.setRef(g.group, { on: true });
      if (!link) return;
      const v = await this.api.publicShare(link.code);
      if (v.kind !== 'ref' || this.group() !== g.group) return;
      const e = this.event();
      const card: RefCard = {
        kicker: [this.store.teamName(), e.title].join(' · '), title: `${g.label} ref jobs`, when: fmtRange(e.date, e.endDate),
        matches: v.matches, off: v.off, link: this.url(link), colors: v.colors
      };
      this.card.set(card);
      const b = await drawRefCard(card);
      this.blob.set(b);
      this.picture.set(await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(b); }));
    } catch { this.error.set("The picture couldn't be made on this device. Copy the text instead."); }
    finally { this.making.set(false); }
  }

  private marked() { void this.setRef(this.group(), { shared: true }); }

  async sharePicture() {
    const b = this.blob(), c = this.card();
    if (!b || !c) return;
    const file = new File([b], `${c.title.replace(/[^\w-]+/g, '-').toLowerCase()}.png`, { type: 'image/png' });
    try {
      await navigator.share(navigator.canShare?.({ files: [file] }) ? { files: [file], text: refText(c), title: c.title } : { text: refText(c), title: c.title });
      this.marked();
    } catch (e) { if ((e as { name?: string })?.name !== 'AbortError') this.error.set("Sharing didn't work here. Copy the text or download the picture instead."); }
  }
  async copyRef() { const c = this.card(); if (c && (await this.copy(refText(c), 'ref'))) this.marked(); }
  download() {
    const u = this.picture(), c = this.card();
    if (!u || !c) return;
    const a = document.createElement('a');
    a.href = u; a.download = `${c.title.replace(/[^\w-]+/g, '-').toLowerCase()}.png`; a.click();
    this.marked();
  }
  async shareLink(l: ShareLink, text: string) {
    try { await navigator.share({ title: this.event().title, text, url: this.url(l) }); }
    catch (e) { if ((e as { name?: string })?.name !== 'AbortError') this.error.set("Sharing didn't work here. Copy the link instead."); }
  }
  async copy(text: string, what: string) {
    try { await navigator.clipboard.writeText(text); this.copied.set(what); setTimeout(() => this.copied.set(''), 2500); return true; }
    catch { this.error.set("Couldn't copy on this device."); return false; }
  }
}
