/**
 * Sharing outside the team: read-only links anyone can open, no sign-in.
 *
 * - A tournament page for friends and family: dates, where, the match schedule and results. One link
 *   per tournament; it works until 3 days after the tournament, then shows only how it went.
 * - Ref jobs for one ref group (A, B or the whole team): who does what in each match the group works.
 *
 *   TEAM#<t> / SHARE#<eid>#tournament | SHARE#<eid>#ref#<group>   { code, on, options, createdAt, createdBy, opens, sharedAt }
 *   SHARE#<sha256(code)> / META                                    { teamId, clubId, eid, kind, group }
 *
 * The link holds a long random code; only its hash finds the record (like calendar links). Players
 * show by first name (and number, where staff turn on the roster); nothing about families.
 */
import { createHash, randomBytes } from "node:crypto";
import { DeleteCommand, GetCommand, PutCommand, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE } from "./db.js";
import { keys } from "./keys.js";
import { getClub } from "./clubs.js";
import { getComms, zoneOf } from "./comms/planner.js";
import { localParts } from "./comms/zoned.js";
import {
  dayIsOpen, dropped, groupByPhase, ifText, matchLabel, numberKey, minutesOfDay, onDuty, phaseOf, placementText, poolsOn, setText, tournamentDays, tournamentView, windowText, workList,
  type MatchDoc, type RefSet, type WorkGroup
} from "../shared/matches.js";

export type ShareKind = "tournament" | "ref";
export const SHARE_DAYS_AFTER = 3;
export const SHARE_CODE = /^[A-Za-z0-9_-]{20,64}$/;
export type TournamentOptions = { works: boolean; results: boolean; roster: boolean };
export const DEFAULT_OPTIONS: TournamentOptions = { works: true, results: true, roster: false };

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const hash = (code: string) => createHash("sha256").update(code).digest("hex");
const pointer = (code: string) => ({ PK: `SHARE#${hash(code)}`, SK: "META" });
export const shareKey = (teamId: string, eid: string, kind: ShareKind, group?: WorkGroup) =>
  ({ PK: `TEAM#${teamId}`, SK: kind === "tournament" ? `SHARE#${eid}#tournament` : `SHARE#${eid}#ref#${group}` });

export type ShareRecord = {
  code: string; on: boolean; kind: ShareKind; eid: string; group?: WorkGroup;
  options?: TournamentOptions; createdAt: string; createdBy: string; opens: number; sharedAt?: string;
};

const toRecord = (r: Row | undefined): ShareRecord | null => r ? {
  code: str(r.code), on: r.on !== false, kind: r.kind as ShareKind, eid: str(r.eid), ...(r.group ? { group: r.group as WorkGroup } : {}),
  ...(r.kind === "tournament" ? { options: { ...DEFAULT_OPTIONS, ...(r.options as Partial<TournamentOptions> | undefined) } } : {}),
  createdAt: str(r.createdAt), createdBy: str(r.createdBy), opens: Number(r.opens ?? 0), ...(r.sharedAt ? { sharedAt: str(r.sharedAt) } : {})
} : null;

/** A tournament's share links: the friends and family page and each group's ref jobs. */
export async function sharesFor(teamId: string, eid: string): Promise<ShareRecord[]> {
  const r = await ddb.send(new QueryCommand({
    TableName: TABLE, KeyConditionExpression: "PK = :p AND begins_with(SK, :s)",
    ExpressionAttributeValues: { ":p": `TEAM#${teamId}`, ":s": `SHARE#${eid}#` }
  }));
  return (r.Items ?? []).map((i) => toRecord(i)!);
}

/**
 * Turns a link on (making it the first time), changes its options, turns it off, or replaces it with a
 * new one (the old link stops working).
 */
export async function setShare(
  teamId: string, clubId: string, eid: string, kind: ShareKind, group: WorkGroup | undefined, by: string,
  change: { on?: boolean; reset?: boolean; options?: Partial<TournamentOptions>; shared?: boolean }
): Promise<ShareRecord> {
  const key = shareKey(teamId, eid, kind, group);
  const cur = toRecord((await ddb.send(new GetCommand({ TableName: TABLE, Key: key }))).Item);
  const now = new Date().toISOString();
  const fresh = !cur || change.reset;
  const code = fresh ? randomBytes(18).toString("base64url") : cur.code;
  const on = change.on ?? (fresh ? true : cur.on);
  const rec: ShareRecord = {
    code, on, kind, eid, ...(group ? { group } : {}),
    ...(kind === "tournament" ? { options: { ...DEFAULT_OPTIONS, ...cur?.options, ...change.options } } : {}),
    createdAt: fresh ? now : cur.createdAt, createdBy: fresh ? by : cur.createdBy, opens: fresh ? 0 : cur.opens,
    ...(change.shared ? { sharedAt: now } : !fresh && cur.sharedAt ? { sharedAt: cur.sharedAt } : {})
  };
  if (cur && cur.code !== code) await ddb.send(new DeleteCommand({ TableName: TABLE, Key: pointer(cur.code) }));
  await ddb.send(new PutCommand({ TableName: TABLE, Item: { ...key, type: "Share", ...rec } }));
  if (on) await ddb.send(new PutCommand({ TableName: TABLE, Item: { ...pointer(code), type: "SharePointer", teamId, clubId, eid, kind, ...(group ? { group } : {}) } }));
  else await ddb.send(new DeleteCommand({ TableName: TABLE, Key: pointer(code) }));
  return rec;
}

/** Turns off every link for a tournament (it was deleted). */
export async function dropShares(teamId: string, eid: string) {
  for (const s of await sharesFor(teamId, eid)) {
    await ddb.send(new DeleteCommand({ TableName: TABLE, Key: pointer(s.code) }));
    await ddb.send(new DeleteCommand({ TableName: TABLE, Key: shareKey(teamId, eid, s.kind, s.group) }));
  }
}

// ---------- what the link shows ----------

export type PublicRow = {
  id: string; work: boolean; label: string; time: string; court: string; date: string;
  /** Ours: "vs Spikes 13", "Gold Semifinal"; worked: "Aces v Bolts". */
  text: string; ifWe?: "win" | "lose";
  /** The heading this row sits under: "Pool 1", "Crossover", "Gold bracket" ("" when nothing says). */
  phase?: string;
  /** Set on the first row under each heading. */
  head?: string;
  /** What it waits on: "If we win M3", "If we finish 2nd in R1P1". */
  cond?: string;
  result?: "W" | "L"; score?: string;
};
export type PublicDay = { date: string; pool: string; rows: PublicRow[] };
/** Rows carry the heading they sit under on their day: "Pool 1", "Crossover", "Gold bracket". */
export type JobLine = { job: string; who: string };
export type RefMatch = { id: string; date: string; label: string; time: string; court: string; teams: string; jobs: JobLine[] };
export type RefPlayer = { first: string; items: { what: string; where: string }[] };

export type PublicView =
  | { kind: "tournament"; over: boolean; team: string; club: string; colors?: { primary: string; accent: string }; title: string; date: string; endDate: string;
      place: { venue: string; address: string; city: string; map: string }; days: PublicDay[]; record: { won: number; lost: number } | null;
      /** "3rd in Gold (13 Power)", when staff entered it and results are shown. */
      placement?: string;
      /** A later day whose matches aren't out yet: "Gold or Silver, placed after Saturday", first match 8:00–9:00 AM. */
      plans?: Record<string, { what: string; window: string }>;
      next: string | null; roster: { first: string; jersey: string }[]; works: boolean; results: boolean; updatedAt: string; today: string }
  | { kind: "ref"; over: boolean; team: string; club: string; colors?: { primary: string; accent: string }; title: string; date: string; endDate: string;
      group: WorkGroup; groupLabel: string; matches: RefMatch[]; players: RefPlayer[]; off: string[]; updatedAt: string };

const JOB_NAMES: Record<string, string> = { Book: "Scorebook", Score: "Scoreboard", Libero: "Libero tracker", Lines: "Line judge" };
const SET_NO: Record<RefSet, string> = { s1: "1", s2: "2", s3: "3" };
const sortKey = (time?: string, no?: string) => (minutesOfDay(time) ?? 10_000) * 1e7 + numberKey(no);
export const GROUP_LABELS: Record<WorkGroup, string> = { A: "Group A", B: "Group B", all: "Whole team" };

/** What a share link opens, or null if it's off, unknown, or the team is gone or archived. */
export async function publicView(code: string, now = new Date()): Promise<PublicView | null> {
  if (!SHARE_CODE.test(code)) return null;
  const p = (await ddb.send(new GetCommand({ TableName: TABLE, Key: pointer(code) }))).Item;
  if (!p) return null;
  const teamId = str(p.teamId), clubId = str(p.clubId), eid = str(p.eid), kind = p.kind as ShareKind;
  const group = (p.group as WorkGroup | undefined) ?? "all";
  const recKey = shareKey(teamId, eid, kind, group);
  const [rec, ev, doc, settings, dir, club, comms, players] = await Promise.all([
    ddb.send(new GetCommand({ TableName: TABLE, Key: recKey })).then((r) => toRecord(r.Item)),
    ddb.send(new GetCommand({ TableName: TABLE, Key: keys.event(teamId, eid) })).then((r) => r.Item),
    ddb.send(new GetCommand({ TableName: TABLE, Key: { PK: `TEAM#${teamId}`, SK: `EVENT#${eid}#MATCHES` } })).then((r) => r.Item as MatchDoc | undefined),
    ddb.send(new GetCommand({ TableName: TABLE, Key: { PK: `TEAM#${teamId}`, SK: "META#SETTINGS" } })).then((r) => r.Item ?? {}),
    ddb.send(new GetCommand({ TableName: TABLE, Key: keys.teamDir(clubId, teamId) })).then((r) => r.Item),
    getClub(clubId),
    getComms(teamId),
    ddb.send(new QueryCommand({
      TableName: TABLE, KeyConditionExpression: "PK = :p AND begins_with(SK, :s)", ProjectionExpression: "SK, #f, jersey, refTeam, active",
      ExpressionAttributeNames: { "#f": "first" }, ExpressionAttributeValues: { ":p": `TEAM#${teamId}`, ":s": "PLAYER#" }
    })).then((r) => (r.Items ?? []).filter((i) => !String(i.SK).endsWith("#CONTACTS") && i.active !== false)
      .map((i) => ({ pid: String(i.SK).slice(7), first: str(i.first), jersey: str(i.jersey), refTeam: str(i.refTeam) || undefined })))
  ]);
  if (!rec || rec.code !== code || !rec.on || !ev || ev.kind !== "tournament" || ev.cancelled || dir?.archived) return null;
  const date = str(ev.date), endDate = str(ev.endDate) || date;
  const today = localParts(now, zoneOf(comms)).date;
  const over = addDays(endDate, SHARE_DAYS_AFTER) < today;
  const team = str(settings.teamName) || teamId;
  const base = { team, club: club?.name ?? "", ...(club?.colors ? { colors: club.colors } : {}), title: str(ev.title) || "Tournament", date, endDate, updatedAt: str((doc as Row | undefined)?.updatedAt) || str(ev.updatedAt) };
  const days = tournamentDays(date, endDate);
  const view = tournamentView(doc, days);
  const record = view.totals.played ? { won: view.totals.won, lost: view.totals.lost } : null;
  const placement = placementText((doc as MatchDoc | undefined)?.placement);

  if (kind === "ref") {
    if (over) return { kind, over, ...base, group, groupLabel: GROUP_LABELS[group], matches: [], players: [], off: [] };
    const sorted = [...players].sort((a, b) => a.first.localeCompare(b.first));
    const duty = onDuty(sorted, group);
    const first = new Map(sorted.map((p) => [p.pid, p.first || "A player"]));
    const works = workList(doc).filter((w) => !dropped(doc, w) && (group === "all" || w.group === group))
      .sort((a, b) => a.date.localeCompare(b.date) || sortKey(a.time, a.matchNo) - sortKey(b.time, b.matchNo));
    const matches: RefMatch[] = works.map((w) => {
      // Each job, with who does it in which set: "Ella (set 1), Maya (set 2)", or just "Sofia" for every set.
      const byJob = new Map<string, Map<string, RefSet[]>>();
      for (const [pid, sets] of Object.entries(w.jobs ?? {})) {
        for (const [s, job] of Object.entries(sets ?? {}) as [RefSet, string][]) {
          if (!JOB_NAMES[job] || !first.has(pid)) continue;
          const m = byJob.get(job) ?? new Map<string, RefSet[]>();
          m.set(pid, [...(m.get(pid) ?? []), s]);
          byJob.set(job, m);
        }
      }
      const setsIn = setsOf(w.jobs);
      const jobs = ["Book", "Score", "Libero", "Lines"].filter((j) => byJob.has(j)).map((j) => ({
        job: JOB_NAMES[j] + (j === "Lines" && byJob.get(j)!.size > 1 ? "s" : ""),
        who: [...byJob.get(j)!.entries()].sort(([, x], [, y]) => [...x].sort()[0].localeCompare([...y].sort()[0])).map(([pid, sets]) => sets.length >= setsIn ? first.get(pid)! : `${first.get(pid)} (set ${sets.sort().map((s) => SET_NO[s]).join(", ")})`).join(", ")
      }));
      return { id: w.id, date: w.date, label: matchLabel(w), time: w.time ?? "", court: w.court ?? "", teams: w.teams.filter(Boolean).join(" v "), jobs };
    });
    const playerRows: RefPlayer[] = duty.map((p) => ({
      first: p.first || "A player",
      items: works.flatMap((w) => {
        const mine = (Object.entries(w.jobs?.[p.pid] ?? {}) as [RefSet, string][]).filter(([, j]) => JOB_NAMES[j]).sort(([a], [b]) => a.localeCompare(b));
        if (!mine.length) return [];
        // One job for every set: just the job. Otherwise each set's.
        const same = new Set(mine.map(([, j]) => j)).size === 1 && mine.length >= setsOf(w.jobs);
        const what = same ? JOB_NAMES[mine[0][1]] : mine.map(([s, j]) => `${JOB_NAMES[j]}, set ${SET_NO[s]}`).join(" · ");
        const multiDay = days.length > 1;
        const where = [matchLabel(w), w.time, w.court ? `Ct ${w.court}` : "", multiDay ? shortDay(w.date) : ""].filter(Boolean).join(" · ");
        return [{ what, where }];
      })
    }));
    return {
      kind, over, ...base, group, groupLabel: GROUP_LABELS[group], matches,
      players: playerRows.filter((p) => p.items.length), off: playerRows.filter((p) => !p.items.length).map((p) => p.first)
    };
  }

  const opts = rec.options ?? DEFAULT_OPTIONS;
  const place = {
    venue: str(ev.location), address: str(ev.address), city: str(ev.city),
    map: (str(ev.address) || str(ev.location) || str(ev.city)) ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([str(ev.location), str(ev.address), str(ev.city)].filter(Boolean).join(", "))}` : ""
  };
  if (over) return { kind, over, ...base, place, days: [], record: opts.results ? record : null, ...(opts.results && placement ? { placement } : {}), next: null, roster: [], works: opts.works, results: opts.results, today };
  const out: PublicDay[] = days.map((d) => {
    const multi = poolsOn(doc, d).length > 1;
    const play: (PublicRow & { k: number })[] = Object.entries(doc?.matches ?? {}).filter(([, m]) => m.date === d && !dropped(doc, m) && (m.time || m.opponent || m.matchNo || m.round))
      .map(([id, m]) => ({
        k: sortKey(m.time, m.matchNo), id, work: false, date: d, label: matchLabel(m, multi), time: m.time ?? "", court: m.court ?? "",
        text: [m.round, m.opponent ? `vs ${m.opponent}` : m.round ? "" : "Opponent TBD"].filter(Boolean).join(" · "), ...(m.ifWe ? { ifWe: m.ifWe } : {}), ...(phaseOf(m) ? { phase: phaseOf(m) } : {}), ...(ifText(doc, m) ? { cond: ifText(doc, m) } : {}),
        ...(opts.results && m.result ? { result: m.result, score: setText(m.sets) } : {})
      }));
    const work: (PublicRow & { k: number })[] = opts.works ? workList(doc).filter((w) => w.date === d && !dropped(doc, w)).map((w) => ({
      k: sortKey(w.time, w.matchNo), id: w.id, work: true, date: d, label: matchLabel(w, multi), time: w.time ?? "", court: w.court ?? "",
      text: w.teams.filter(Boolean).join(" v ") || w.round || "Teams TBD", ...(w.ifWe ? { ifWe: w.ifWe } : {}), ...(phaseOf(w) ? { phase: phaseOf(w) } : {}), ...(ifText(doc, w) ? { cond: ifText(doc, w) } : {})
    })) : [];
    const pools = poolsOn(doc, d);
    // Grouped under Pool 1 · Crossover · Gold bracket when the codes or rounds say; the first row of each group carries `head`.
    const rows = groupByPhase([...play, ...work].sort((a, b) => a.k - b.k).map(({ k: _k, ...r }) => r), (r) => r.phase ?? "")
      .map(({ head, ...r }) => (head ? { ...r, head } : r));
    return { date: d, pool: pools.length === 1 && !rows.some((r) => "head" in r) ? pools[0] : "", rows };
  });
  // Later days with nothing entered yet, and a plan staff gave ("Gold or Silver, placed after Saturday").
  const plans: Record<string, { what: string; window: string }> = {};
  for (const d of days.slice(1)) {
    const pl = (doc as MatchDoc | undefined)?.dayPlans?.[d];
    if (pl && dayIsOpen(doc as MatchDoc | undefined, d)) plans[d] = { what: pl.what ?? "", window: windowText(pl) };
  }
  // The next match the team plays: the first one without a result, today or later.
  const next = out.filter((d) => d.date >= today).flatMap((d) => d.rows).find((r) => !r.work && !r.result)?.id ?? null;
  return {
    kind, over, ...base, place, days: out, record: opts.results ? record : null, ...(opts.results && placement ? { placement } : {}), next,
    ...(Object.keys(plans).length ? { plans } : {}),
    roster: opts.roster ? [...players].sort((a, b) => (parseInt(a.jersey, 10) || 999) - (parseInt(b.jersey, 10) || 999) || a.first.localeCompare(b.first)).map((p) => ({ first: p.first, jersey: p.jersey })) : [],
    works: opts.works, results: opts.results, today
  };
}

/** Counts an open of a friends and family page (a rough count: every load). */
export async function noteOpen(code: string) {
  const p = (await ddb.send(new GetCommand({ TableName: TABLE, Key: pointer(code) }))).Item;
  if (!p) return;
  await ddb.send(new UpdateCommand({
    TableName: TABLE, Key: shareKey(str(p.teamId), str(p.eid), p.kind as ShareKind, p.group as WorkGroup | undefined),
    UpdateExpression: "ADD opens :one", ConditionExpression: "attribute_exists(PK)", ExpressionAttributeValues: { ":one": 1 }
  })).catch(() => {});
}

/** How many sets a match's jobs cover (1 to 3). */
const setsOf = (jobs: Partial<Record<string, Partial<Record<RefSet, string>>>> | undefined) =>
  new Set(Object.values(jobs ?? {}).flatMap((x) => Object.entries(x ?? {}).filter(([, j]) => JOB_NAMES[j ?? ""]).map(([s]) => s))).size || 1;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const shortDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
export const shareEnds = (endDate: string) => addDays(endDate, SHARE_DAYS_AFTER);
