import type { DayType, Playbook, Wave } from '@shared/dayplans';
import type { Attached } from './attached';
import type { DayPlan, Placement, WorkGroup, WorkMatch } from '@shared/matches';
export type PlanItemBody = { what: string; time?: string; where?: string; note?: string; cal?: boolean };
import type { PlayerMark } from '@shared/attendance';
import type { ExportRows } from './xlsx-fill';
export type SetupExport = { kind: 'team' | 'club'; name: string; sheets: Record<string, ExportRows>; archived?: string[] };
import type { Feature } from '@shared/features';
import { HttpClient, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, from, switchMap, throwError } from 'rxjs';
import type { Role } from '@shared/permissions';
import { AuthService } from './auth.service';
import { APP_CONFIG } from './config';
import type { Repeat } from './series';
import type { Sheets } from './xlsx';
import type { FeedRules } from '@shared/feed-rules';
import type { Match } from '@shared/matches';
import type { Agenda, AnnouncementInput, Club, TextPlan, TextReason, TextResult, CommsHealth, CommsPage, EmailTemplate, PreviewRequest, PublicShare, SendNowPlan, ShareInfo, ShareLink, FeedCheck, FeedRun, FeedView, ReplaceResult, MessageSettings, MyNotifications, ClubDetail, ClubTeam, Handbook, ImportResult, Invite, LedgerEntry, Me, Meal, MoneyKind, Player, RefAssign, Rsvp, Settings, Task, TeamBundle, TeamEvent, Travel } from './models';

export class ApiError extends Error {
  constructor(readonly status: number, body?: { message?: string; error?: string } | null) {
    super(body?.message || `Request failed (${status}).`);
    this.name = 'ApiError';
    this.code = body?.error;
  }
  readonly code?: string;
}

/** Adds the signed-in user's access token to calls to the Teem Hub API (and only to those). */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const base = inject(APP_CONFIG).apiUrl;
  if (!base || !req.url.startsWith(base)) return next(req);
  // The unsubscribe link in an email works without signing in.
  if (req.url.slice(String(base).replace(/\/$/, '').length).startsWith('/public/')) return next(req);
  const auth = inject(AuthService);
  return from(auth.accessToken()).pipe(
    switchMap((token) => token
      ? next(req.clone({ setHeaders: { authorization: `Bearer ${token}` } }))
      : throwError(() => new ApiError(401, { message: 'Sign in to continue.' })))
  );
};

const enc = encodeURIComponent;
/** The API leaves out what a feed that isn't connected doesn't have. */
const withHistory = (v: FeedView): FeedView => ({ ...v, version: v.version ?? 0, rules: v.rules ?? null, history: v.history ?? [] });

/** The Teem Hub REST API. Every method resolves with the response body or throws an ApiError. */
export type MatchSchedule = { time?: string; court?: string; opponent?: string; matchNo?: string; pool?: string; format?: 2 | 3 | 5 };
type Planned = { round?: string; ifWe?: 'win' | 'lose'; after?: string; pool?: string; ifPlace?: number; afterPool?: string; date?: string };
export type AddMatches = {
  date: string;
  play?: ({ time?: string; court?: string; opponent?: string; matchNo?: string; format?: 2 | 3 | 5 } & Planned)[];
  work?: ({ time?: string; court?: string; matchNo?: string; teams?: [string, string] } & Planned)[];
};

export type ScheduleText = { key: string; change: 'cancelled' | 'changed'; note?: string };

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly base = String(inject(APP_CONFIG).apiUrl ?? '').replace(/\/$/, '');

  async call<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
    if (!this.base) throw new ApiError(0, { message: "The API isn't set up for this environment." });
    try {
      return await firstValueFrom(this.http.request<T>(method, this.base + path, { body }));
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (err instanceof HttpErrorResponse) {
        if (err.status === 0) throw new ApiError(0, { message: "Couldn't reach the server. Check your connection and try again." });
        throw new ApiError(err.status, typeof err.error === 'object' ? err.error : null);
      }
      throw err;
    }
  }

  me() { return this.call<Me>('GET', '/me'); }
  setMyName(firstName: string, lastName: string) { return this.call('PUT', '/me', { firstName, lastName }); }
  clubTeams() { return this.call<{ teams: ClubTeam[] }>('GET', '/teams'); }
  createTeam(t: { clubId?: string; teamId: string; name: string; season?: string; age?: string }) { return this.call('POST', '/teams', t); }
  /** Spreadsheet import. Without apply: a preview. Club imports save in parts: 'club', then each team id. */
  importTeam(teamId: string, sheets: Sheets, apply = false) { return this.call<ImportResult>('POST', `/teams/${enc(teamId)}/import`, { sheets, apply }); }
  importClub(clubId: string, sheets: Sheets, apply: false | string = false, teamId?: string) {
    return this.call<ImportResult>('POST', `/clubs/${enc(clubId)}/import`, { sheets, apply, ...(teamId ? { teamId } : {}) });
  }
  /** Site owners: archive (read-only, out of families' lists) or restore a team. */
  /** Calendar feed sync: the saved link (masked) and rules; check a feed; save; go back to old rules; disconnect. */
  feed(teamId: string) { return this.call<FeedView>('GET', `/teams/${enc(teamId)}/feed`).then(withHistory); }
  checkFeed(teamId: string, url?: string) { return this.call<FeedCheck>('POST', `/teams/${enc(teamId)}/feed/check`, url ? { url } : {}); }
  saveFeed(teamId: string, body: { url?: string; rules: FeedRules; note?: string }) { return this.call<FeedView>('PUT', `/teams/${enc(teamId)}/feed`, body).then(withHistory); }
  restoreFeedRules(teamId: string, v: number) { return this.call<FeedView>('POST', `/teams/${enc(teamId)}/feed/rules/${v}/restore`).then(withHistory); }
  importFeed(teamId: string, from: string, replaceFrom: string | null) { return this.call<{ run: FeedRun; replaced: ReplaceResult | null; feed: FeedView }>('POST', `/teams/${enc(teamId)}/feed/import`, { from, replaceFrom }); }
  syncFeed(teamId: string) { return this.call<{ run: FeedRun; feed: FeedView }>('POST', `/teams/${enc(teamId)}/feed/sync`); }
  reviewFeed(teamId: string, body: { action: string; eid: string; field?: string }) { return this.call<{ feed: FeedView }>('POST', `/teams/${enc(teamId)}/feed/review`, body).then((r) => ({ feed: withHistory(r.feed) })); }
  catchUpFeed(teamId: string) { return this.call<{ feed: FeedView }>('POST', `/teams/${enc(teamId)}/feed/catchup`).then((r) => ({ feed: withHistory(r.feed) })); }
  applyCatchUp(teamId: string) { return this.call<{ feed: FeedView }>('POST', `/teams/${enc(teamId)}/feed/catchup/apply`).then((r) => ({ feed: withHistory(r.feed) })); }
  acceptFeedDrop(teamId: string) { return this.call<{ feed: FeedView }>('POST', `/teams/${enc(teamId)}/feed/attention/accept`).then((r) => ({ feed: withHistory(r.feed) })); }
  /** An admin's own time, place or court for one event from the club's calendar (null: back to the calendar's). */
  overrideEvent(teamId: string, eid: string, ov: Record<string, string | null>) { return this.call('PUT', `/teams/${enc(teamId)}/events/${enc(eid)}/override`, { ov }); }
  eventHistory(teamId: string, eid: string) { return this.call<{ history: { at: string; text: string; reason: string; by?: string }[] }>('GET', `/teams/${enc(teamId)}/events/${enc(eid)}/history`); }
  saveFeedTemplate(clubId: string, preset: string, rules: FeedRules) { return this.call('PUT', `/clubs/${enc(clubId)}/feed-templates/${enc(preset)}`, { rules }); }
  disconnectFeed(teamId: string) { return this.call<FeedView>('DELETE', `/teams/${enc(teamId)}/feed`).then(withHistory); }
  saveAttendance(teamId: string, key: string, marks: Record<string, PlayerMark | null>) { return this.call<{ key: string; marks: Record<string, PlayerMark> }>('PUT', `/teams/${enc(teamId)}/attendance/${enc(key)}`, { marks }); }
  setArchived(teamId: string, archived: boolean) { return this.call<{ archived: boolean }>('POST', `/teams/${enc(teamId)}/${archived ? 'archive' : 'restore'}`); }
  /** Site owners: delete a team and all its data. `confirm` must repeat the team id. */
  /** Your own data (R4). */
  acceptPrivacy(version: string) { return this.call<{ version: string; at: string }>('PUT', '/me/privacy', { version }); }
  exportMyData() { return this.call<Record<string, unknown>>('GET', '/me/export'); }
  /** A team's or club's setup, as rows for the upload template (team admins; club admins and site owners). */
  exportTeam(teamId: string) { return this.call<SetupExport>('GET', `/teams/${enc(teamId)}/export`); }
  exportClub(clubId: string) { return this.call<SetupExport>('GET', `/clubs/${enc(clubId)}/export`); }
  deleteMyAccount(confirm: string) { return this.call('DELETE', '/me', { confirm }); }
  deleteTeam(teamId: string, confirm: string) { return this.call<{ teamId: string; purgeAt?: string }>('DELETE', `/teams/${enc(teamId)}`, { confirm }); }

  // ---------- clubs ----------
  clubs() { return this.call<{ platformAdmin: boolean; clubs: (Club & { inactive?: boolean })[] }>('GET', '/clubs'); }
  createClub(c: { clubId: string; name: string; short?: string; colors?: Club['colors']; adminEmails?: string[] }) { return this.call<Club>('POST', '/clubs', c); }
  club(clubId: string) { return this.call<ClubDetail>('GET', `/clubs/${enc(clubId)}`); }
  saveClub(clubId: string, c: Omit<Club, 'clubId'>) { return this.call<Club>('PUT', `/clubs/${enc(clubId)}`, c); }
  inviteClubAdmin(clubId: string, a: { email: string; firstName?: string; lastName?: string }) { return this.call('POST', `/clubs/${enc(clubId)}/admins`, a); }
  removeClubAdmin(clubId: string, sub: string) { return this.call('DELETE', `/clubs/${enc(clubId)}/admins/${enc(sub)}`); }
  /** Site owners: turn off a club admin's authenticator app (lost phone) so they can set it up again. */
  resetClubAdminMfa(clubId: string, sub: string) { return this.call('POST', `/clubs/${enc(clubId)}/admins/${enc(sub)}/reset-mfa`); }
  withdrawClubInvite(clubId: string, email: string) { return this.call('DELETE', `/clubs/${enc(clubId)}/invites/${enc(email)}`); }
  emailClubInvite(clubId: string, email: string) { return this.call('POST', `/clubs/${enc(clubId)}/invites/${enc(email)}/send`); }

  // Email templates (site owners)
  emailTemplates() { return this.call<{ messages: EmailTemplate[]; sending: boolean }>('GET', '/admin/emails'); }
  previewEmail(msg: string) { return this.call<{ subject: string; fromName: string; html: string; text: string }>('GET', `/admin/emails/${enc(msg)}/preview`); }
  testEmail(msg: string) { return this.call<{ to: string }>('POST', `/admin/emails/${enc(msg)}/test`); }

  // Communications (Messaging M2)
  comms(teamId: string) { return this.call<CommsPage>('GET', `/teams/${enc(teamId)}/comms`); }
  commsHealth(teamId: string) { return this.call<CommsHealth>('GET', `/teams/${enc(teamId)}/comms/health`); }
  saveComms(teamId: string, v: { messages?: Record<string, MessageSettings>; timeZone?: string; pauseUntil?: string | null }) { return this.call('PUT', `/teams/${enc(teamId)}/comms`, v); }
  skipSend(teamId: string, key: string, skip: boolean) { return this.call('PUT', `/teams/${enc(teamId)}/comms/skip`, { key, skip }); }
  /** With a request: the settings being edited (unsaved), as family or staff, for a Send now target. */
  previewComms(teamId: string, msg: string, req?: PreviewRequest) {
    return this.call<{ subject: string; fromName: string; html: string; text: string; empty: boolean; sendDate: string; family: string }>(req ? 'POST' : 'GET', `/teams/${enc(teamId)}/comms/${enc(msg)}/preview`, req);
  }
  testComms(teamId: string, msg: string, req?: PreviewRequest) { return this.call<{ to: string }>('POST', `/teams/${enc(teamId)}/comms/${enc(msg)}/test`, req); }
  sendNowPlan(teamId: string, msg: string, target?: string) { return this.call<SendNowPlan>('GET', `/teams/${enc(teamId)}/comms/${enc(msg)}/send-now${target ? `?target=${encodeURIComponent(target)}` : ''}`); }
  sendNow(teamId: string, msg: string, v: { target?: string; onlyNew: boolean; updated: boolean; skipNext: boolean }) {
    return this.call<{ queued: number; empty: number; skipped: string | null }>('POST', `/teams/${enc(teamId)}/comms/${enc(msg)}/send-now`, v);
  }
  myNotifications() { return this.call<{ teams: MyNotifications[] }>('GET', '/me/notifications'); }
  saveMyNotifications(teamId: string, off: string[]) { return this.call('PUT', `/me/notifications/${enc(teamId)}`, { off }); }
  answerFromEmail(t: string, peek: boolean) { return this.call<{ teamId: string; teamName: string; player: string; title: string; date: string; time: string; answer: 'yes' | 'maybe' | 'no'; current: string; recorded: boolean }>('POST', '/public/answer', { t, peek }); }
  /** Help guide counts (no sign-in): a topic opened, or a search that finished. Never throws. */
  helpEvent(e: { kind: 'view' | 'search'; topic?: string; role?: string; via?: string; found?: boolean }) { return this.call<void>('POST', '/public/help/events', e).catch(() => undefined); }
  helpPopular() { return this.call<{ popular: Record<string, { ids: string[]; from: 'counts' | 'starter' }>; minViews: number }>('GET', '/public/help/popular'); }
  /** A shared tournament page or ref jobs: no sign-in. */
  publicShare(code: string) { return this.call<PublicShare>('GET', `/public/share?k=${encodeURIComponent(code)}`); }
  shareInfo(teamId: string, eid: string) { return this.call<ShareInfo>('GET', `/teams/${enc(teamId)}/events/${enc(eid)}/share`); }
  setTournamentShare(teamId: string, eid: string, v: { on?: boolean; reset?: boolean; works?: boolean; results?: boolean; roster?: boolean }) {
    return this.call<ShareLink>('PUT', `/teams/${enc(teamId)}/events/${enc(eid)}/share/tournament`, v);
  }
  setRefShare(teamId: string, eid: string, group: string, v: { on?: boolean; reset?: boolean; shared?: boolean }) {
    return this.call<ShareLink>('PUT', `/teams/${enc(teamId)}/events/${enc(eid)}/share/ref/${enc(group)}`, v);
  }
  unsubscribe(t: string, undo = false) { return this.call<{ teamName: string; message: string; off: boolean }>('POST', '/public/unsubscribe', { t, undo }); }
  team(teamId: string) { return this.call<TeamBundle>('GET', `/teams/${enc(teamId)}`); }
  invites(teamId: string) { return this.call<{ invites: Invite[] }>('GET', `/teams/${enc(teamId)}/invites`); }
  invite(teamId: string, v: { email: string; firstName?: string; lastName?: string; roles: Role[]; pid?: string; sendEmail?: boolean }) { return this.call('POST', `/teams/${enc(teamId)}/invites`, v); }
  /** Emails an invite (again); revives an expired one for two weeks. */
  emailInvite(teamId: string, email: string) { return this.call<{ email: string; expires: string }>('POST', `/teams/${enc(teamId)}/invites/${enc(email)}/send`); }
  /** Emails every waiting invite that was never emailed (imports save invites without emailing them). */
  emailWaitingInvites(teamId: string) { return this.call<{ queued: number }>('POST', `/teams/${enc(teamId)}/invites/send-waiting`); }
  /** "Trouble signing up?": where their sign-up got to, and the fix for a stuck one. */
  signUpState(teamId: string, email: string) { return this.call<{ state: 'none' | 'unfinished' | 'unlinked' | 'ready'; startedAt: string | null }>('GET', `/teams/${enc(teamId)}/invites/${enc(email)}/signup`); }
  fixSignUp(teamId: string, email: string) { return this.call<{ done: 'reset' | 'linked'; emailed?: boolean }>('POST', `/teams/${enc(teamId)}/invites/${enc(email)}/signup`); }
  cancelInvite(teamId: string, email: string) { return this.call('DELETE', `/teams/${enc(teamId)}/invites/${enc(email)}`); }
  updateMember(teamId: string, sub: string, v: { roles: Role[]; pid?: string; firstName?: string; lastName?: string }) { return this.call('PUT', `/teams/${enc(teamId)}/members/${enc(sub)}`, v); }
  removeMember(teamId: string, sub: string) { return this.call('DELETE', `/teams/${enc(teamId)}/members/${enc(sub)}`); }

  saveEvent(teamId: string, e: TeamEvent) {
    const { eid, ...body } = e;
    return this.call('PUT', `/teams/${enc(teamId)}/events/${enc(eid)}`, body);
  }
  combineEvents(teamId: string, body: { eids: string[]; repeat: Repeat; skip: string[] }) {
    return this.call<{ eid: string; combined: number; answersMoved: number }>('POST', `/teams/${enc(teamId)}/events/combine`, body);
  }
  deleteEvent(teamId: string, eid: string) { return this.call('DELETE', `/teams/${enc(teamId)}/events/${enc(eid)}`); }
  eventAttached(teamId: string, eid: string) { return this.call<Attached>('GET', `/teams/${enc(teamId)}/events/${enc(eid)}/attached`); }
  /** "This and following dates": the series stops before `from`; `event` carries on from there with a new id. */
  splitEvent(teamId: string, eid: string, from: string, event: TeamEvent) {
    return this.call<{ eid: string; answersMoved: number }>('POST', `/teams/${enc(teamId)}/events/${enc(eid)}/split`, { from, event });
  }
  /** One-time move of the old weekly practice times onto the schedule as practice series. */
  convertPractices(teamId: string) { return this.call<{ converted: number; skipped: string[] }>('POST', `/teams/${enc(teamId)}/practices/convert`); }
  setPracticeCancelled(teamId: string, key: string, cancelled: boolean) {
    return this.call(cancelled ? 'PUT' : 'DELETE', `/teams/${enc(teamId)}/practices/cancelled/${enc(key)}`);
  }
  /** Availability for one player; '' clears an answer. */
  setRsvp(teamId: string, pid: string, answers: Record<string, Rsvp | ''>) {
    return this.call('PUT', `/teams/${enc(teamId)}/family/${enc(pid)}`, { rsvp: answers });
  }
  saveAnnouncement(teamId: string, aid: string, a: AnnouncementInput) {
    return this.call<{ aid: string; scheduled?: boolean; emailed?: number; reason?: 'off' | 'cap' | 'already'; texted?: number; textHeld?: boolean; textReason?: TextReason }>('PUT', `/teams/${enc(teamId)}/announcements/${enc(aid)}`, a);
  }
  /** Text families about one cancelled or changed date (Messaging M4): what it would say, then send. */
  previewScheduleText(teamId: string, b: ScheduleText) { return this.call<TextPlan>('POST', `/teams/${enc(teamId)}/texts/schedule/preview`, b); }
  sendScheduleText(teamId: string, b: ScheduleText) { return this.call<TextResult>('POST', `/teams/${enc(teamId)}/texts/schedule`, b); }
  previewUrgentText(teamId: string, b: { title: string; text: string }) { return this.call<TextPlan>('POST', `/teams/${enc(teamId)}/texts/urgent/preview`, b); }
  /** Where a short link from a text goes. */
  resolveLink(code: string) { return this.call<{ path: string }>('GET', `/links/${enc(code)}`);
  }
  deleteAnnouncement(teamId: string, aid: string) { return this.call('DELETE', `/teams/${enc(teamId)}/announcements/${enc(aid)}`); }

  saveMatch(teamId: string, eid: string, mid: string, m: { time?: string; court?: string; opponent?: string; format: number; sets: { us: number; them: number }[]; result: string }) { return this.call<{ match: Match }>('PUT', `/teams/${enc(teamId)}/events/${enc(eid)}/matches/${enc(mid)}`, m); }
  clearMatch(teamId: string, eid: string, mid: string) { return this.call('DELETE', `/teams/${enc(teamId)}/events/${enc(eid)}/matches/${enc(mid)}`); }
  /** Matches the team works (refs): add ('new') or change, remove, and set or rotate its ref jobs. */
  saveWork(teamId: string, eid: string, wid: string, w: { date: string; teams: [string, string]; time?: string; court?: string; matchNo?: string; pool?: string; group?: WorkGroup | null }) { return this.call<{ work: WorkMatch }>('PUT', `/teams/${enc(teamId)}/events/${enc(eid)}/work/${enc(wid)}`, w); }
  deleteWork(teamId: string, eid: string, wid: string) { return this.call('DELETE', `/teams/${enc(teamId)}/events/${enc(eid)}/work/${enc(wid)}`); }
  saveWorkJobs(teamId: string, eid: string, wid: string, v: { jobs: RefAssign } | { rotate: true }) { return this.call<{ work: WorkMatch }>('PUT', `/teams/${enc(teamId)}/events/${enc(eid)}/work/${enc(wid)}/jobs`, v); }
  /** Time, court, opponent or sets format typed into the Matches table; the score stays. */
  saveMatchSchedule(teamId: string, eid: string, mid: string, m: MatchSchedule) { return this.call<{ match: Match }>('PUT', `/teams/${enc(teamId)}/events/${enc(eid)}/matches/${enc(mid)}/schedule`, m); }
  /** Deletes a match we play and its row; later rows move up. Rows waiting on it are kept as plain rows or deleted too. */
  deleteMatch(teamId: string, eid: string, mid: string, dependents: 'keep' | 'delete') { return this.call<{ deleted: number; deletedWork: number }>('POST', `/teams/${enc(teamId)}/events/${enc(eid)}/matches/${enc(mid)}/delete`, { dependents }); }
  /** Several matches at once: quick add, fill from the pool, the next round. */
  /** Where we finished a pool (null clears it): the other places' rows drop off. */
  setFinish(teamId: string, eid: string, pool: string, place: number | null) { return this.call<{ pool: string; place: number | null }>('PUT', `/teams/${enc(teamId)}/events/${enc(eid)}/matches/finish`, { pool, place }); }
  setDayPlan(teamId: string, eid: string, date: string, plan: DayPlan | null) { return this.call<{ date: string; plan: DayPlan | null }>('PUT', `/teams/${enc(teamId)}/events/${enc(eid)}/matches/dayplan`, { date, plan }); }
  setPlacement(teamId: string, eid: string, placement: Placement | null) { return this.call<{ placement: Placement | null }>('PUT', `/teams/${enc(teamId)}/events/${enc(eid)}/matches/placement`, { placement }); }
  addMatches(teamId: string, eid: string, b: AddMatches) { return this.call<{ matches: Match[]; work: WorkMatch[] }>('POST', `/teams/${enc(teamId)}/events/${enc(eid)}/matches/bulk`, b); }
  setMatchSlots(teamId: string, eid: string, date: string, slots: number) { return this.call('PUT', `/teams/${enc(teamId)}/events/${enc(eid)}/matchslots`, { date, slots }); }
  setScorekeeper(teamId: string, eid: string, sub: string | null) { return this.call('PUT', `/teams/${enc(teamId)}/events/${enc(eid)}/scorekeeper`, { sub }); }
  saveRefJobs(teamId: string, eid: string, assign: RefAssign) { return this.call('PUT', `/teams/${enc(teamId)}/events/${enc(eid)}/refjobs`, { assign }); }
  setRefGroups(teamId: string, groups: Record<string, 'A' | 'B'>) { return this.call('PUT', `/teams/${enc(teamId)}/refgroups`, { groups }); }
  saveAgenda(teamId: string, eid: string, agenda: Agenda) { return this.call('PUT', `/teams/${enc(teamId)}/events/${enc(eid)}/agenda`, agenda); }
  saveMeal(teamId: string, m: Meal) {
    const { eid, mid, ...body } = m;
    return this.call('PUT', `/teams/${enc(teamId)}/events/${enc(eid)}/meals/${enc(mid)}`, body);
  }
  /** Tournament day plans (shared/dayplans.ts). */
  savePlaybook(teamId: string, p: Playbook) { const { updatedAt: _a, updatedBy: _b, ...body } = p; return this.call<Playbook>('PUT', `/teams/${enc(teamId)}/dayplans`, body); }
  setPlanDay(teamId: string, eid: string, day: string, v: { type: DayType; wave: Wave | null; agenda?: string[] }) { return this.call('PUT', `/teams/${enc(teamId)}/events/${enc(eid)}/dayplan/${enc(day)}`, v); }
  addPlanItem(teamId: string, eid: string, day: string, v: PlanItemBody) { return this.call('POST', `/teams/${enc(teamId)}/events/${enc(eid)}/dayplan/${enc(day)}/items`, v); }
  savePlanItem(teamId: string, eid: string, day: string, id: string, v: PlanItemBody) { return this.call('PUT', `/teams/${enc(teamId)}/events/${enc(eid)}/dayplan/${enc(day)}/items/${enc(id)}`, v); }
  deletePlanItem(teamId: string, eid: string, day: string, id: string) { return this.call('DELETE', `/teams/${enc(teamId)}/events/${enc(eid)}/dayplan/${enc(day)}/items/${enc(id)}`); }
  setArrival(teamId: string, eid: string, arrival: boolean) { return this.call('PUT', `/teams/${enc(teamId)}/events/${enc(eid)}/dayplan`, { arrival }); }
  saveOrderLink(teamId: string, eid: string, mid: string, v: { vendor?: string; orderLink: string }) { return this.call('PUT', `/teams/${enc(teamId)}/events/${enc(eid)}/meals/${enc(mid)}/order-link`, v); }
  myOrder(teamId: string, eid: string, mid: string, pid: string, state: 'added' | 'skip' | null) { return this.call('POST', `/teams/${enc(teamId)}/events/${enc(eid)}/meals/${enc(mid)}/my-order`, { pid, state }); }
  deleteMeal(teamId: string, eid: string, mid: string) { return this.call('DELETE', `/teams/${enc(teamId)}/events/${enc(eid)}/meals/${enc(mid)}`); }
  claimMeal(teamId: string, eid: string, mid: string, pid: string) { return this.call('POST', `/teams/${enc(teamId)}/events/${enc(eid)}/meals/${enc(mid)}/claim`, { pid }); }
  releaseMeal(teamId: string, eid: string, mid: string) { return this.call('DELETE', `/teams/${enc(teamId)}/events/${enc(eid)}/meals/${enc(mid)}/claim`); }
  /** One family's travel for one tournament; null clears it. */
  /** The family's own choice: may other team families see their phone numbers and emails? */
  setShareContacts(teamId: string, pid: string, share: boolean) {
    return this.call('PUT', `/teams/${enc(teamId)}/family/${enc(pid)}`, { shareContacts: share });
  }
  setTravel(teamId: string, pid: string, eid: string, travel: Travel | null) {
    return this.call('PUT', `/teams/${enc(teamId)}/family/${enc(pid)}`, { travel: { [eid]: travel } });
  }
  setUniform(teamId: string, pid: string, sizes: Record<string, string>) {
    return this.call('PUT', `/teams/${enc(teamId)}/family/${enc(pid)}`, { uniform: { sizes } });
  }

  recordPayment(teamId: string, p: { kind: MoneyKind; cat: string; pid?: string; amountCents: number; date: string; desc: string }) {
    return this.call('POST', `/teams/${enc(teamId)}/payments`, p);
  }
  withdrawPayment(teamId: string, payId: string) { return this.call('DELETE', `/teams/${enc(teamId)}/payments/${enc(payId)}`); }
  settlePayment(teamId: string, payId: string, action: 'confirm' | 'decline') {
    return this.call('POST', `/teams/${enc(teamId)}/payments/${enc(payId)}/${action}`);
  }
  saveLedger(teamId: string, l: LedgerEntry) {
    const { lid, kind, cat, pid, payee, amountCents, date, desc } = l;
    return this.call('PUT', `/teams/${enc(teamId)}/ledger/${enc(lid)}`, { kind, cat, pid: pid || undefined, payee: payee || undefined, amountCents, date, desc });
  }
  deleteLedger(teamId: string, lid: string) { return this.call('DELETE', `/teams/${enc(teamId)}/ledger/${enc(lid)}`); }

  savePlayer(teamId: string, p: Player) {
    const { pid, first, last, jersey, shirt, town, allergies, refTeam, order, parents } = p;
    return this.call('PUT', `/teams/${enc(teamId)}/players/${enc(pid)}`, { first, last, jersey, shirt, town, allergies, refTeam, order, parents: parents ?? [] });
  }
  deletePlayer(teamId: string, pid: string) { return this.call('DELETE', `/teams/${enc(teamId)}/players/${enc(pid)}`); }

  saveHandbook(teamId: string, h: Handbook) { return this.call('PUT', `/teams/${enc(teamId)}/handbook`, { sections: h.sections }); }
  saveTask(teamId: string, t: Task) {
    const { kid, title, desc, owner, status, order } = t;
    return this.call('PUT', `/teams/${enc(teamId)}/tasks/${enc(kid)}`, { title, desc, owner, status, order });
  }
  deleteTask(teamId: string, kid: string) { return this.call('DELETE', `/teams/${enc(teamId)}/tasks/${enc(kid)}`); }
  /** Team settings. Practices and cancellations are left out, so the API keeps what coaches saved. */
  saveSettings(teamId: string, s: Settings) {
    const { teamName, season, age, coaches, teamCode, dues, budget, checklist, uniformItems, practiceColors, attendanceExcusedCounts, attendanceTournamentDays } = s;
    return this.call('PUT', `/teams/${enc(teamId)}/settings`, { teamName, season, age, coaches, teamCode, dues, budget, checklist, uniformItems, practiceColors, attendanceExcusedCounts, attendanceTournamentDays });
  }
  /** Switch optional features on (true) or off (false). */
  saveFeatures(teamId: string, features: Partial<Record<Feature, boolean>>) {
    return this.call<{ features: Partial<Record<Feature, boolean>> }>('PUT', `/teams/${enc(teamId)}/features`, { features });
  }
}
