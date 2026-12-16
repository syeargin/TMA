/**
 * Tournament details for the emails (the packet and the weekly email): the matches staff entered, a
 * player's ref jobs, the first match, and how the team did. All from the tournament's MatchDoc.
 */
import { dayIsOpen, placementText, windowText, dropped, ifText, matchLabel, minutesOfDay, numberKey, poolsOn, tournamentDays, tournamentView, workList, type MatchDoc, type RefSet } from "../../shared/matches.js";
import { shortDate } from "./schedule.js";
import { str, type Team } from "./content.js";

type Row = Record<string, unknown>;
export type MatchLine = { label: string; time: string; court: string; text: string; work: boolean };
export type MatchDay = { date: string; pool: string; rows: MatchLine[];
  /** A later day with nothing entered yet: "Gold or Silver, placed after Saturday's results. First match 8:00–9:00 AM." */
  plan?: string };

const eventOf = (t: Team, eid: string) => t.events.find((e) => e.eid === eid) as Row | undefined;
const daysOf = (t: Team, eid: string) => { const e = eventOf(t, eid); return e ? tournamentDays(str(e.date), str(e.endDate) || undefined) : []; };
const sortKey = (time?: string, no?: string) => (minutesOfDay(time) ?? 10_000) * 1e7 + numberKey(no);

/** The tournament's matches by day, as staff entered them: ours to play and ours to work. Rows that won't happen are left out. */
export function matchDays(t: Team, eid: string): MatchDay[] {
  const doc = t.matches?.[eid];
  if (!doc) return [];
  const days = daysOf(t, eid);
  return days.map((date, i) => {
    const multi = poolsOn(doc, date).length > 1;
    const play = Object.values(doc.matches ?? {}).filter((m) => m.date === date && !dropped(doc, m) && (m.time || m.opponent || m.matchNo || m.round))
      .map((m) => ({ k: sortKey(m.time, m.matchNo), line: { label: matchLabel(m, multi), time: m.time ?? "", court: m.court ?? "", work: false, text: [m.round, m.opponent ? `vs ${m.opponent}` : m.round ? "" : "Opponent TBD"].filter(Boolean).join(" · ") + paren(ifText(doc, m)) } }));
    const work = workList(doc).filter((w) => w.date === date && !dropped(doc, w))
      .map((w) => ({ k: sortKey(w.time, w.matchNo), line: { label: matchLabel(w, multi), time: w.time ?? "", court: w.court ?? "", work: true, text: `We work: ${w.teams.filter(Boolean).join(" v ") || w.round || "teams TBD"}${paren(ifText(doc, w))}` } }));
    const pools = poolsOn(doc, date);
    const rows = [...play, ...work].sort((a, b) => a.k - b.k).map((x) => x.line);
    const pl = doc.dayPlans?.[date];
    const prev = days[i - 1];
    const plan = !rows.length && pl && prev && dayIsOpen(doc, date)
      ? `${pl.what || "Bracket play"}, placed after ${weekdayOf(prev)}'s results.${windowText(pl) ? ` ${windowText(pl)}.` : ""}` : "";
    return { date: shortDate(date), pool: pools.length === 1 ? pools[0] : "", rows, ...(plan ? { plan } : {}) };
  }).filter((d) => d.rows.length || d.plan);
}

/** Bracket matches that only happen one way. */
const weekdayOf = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
const paren = (t: string) => (t ? ` (${t.charAt(0).toLowerCase()}${t.slice(1)})` : "");

const JOB_WORDS: Record<string, string> = { Book: "scorebook", Score: "scoreboard", Libero: "libero tracker", Lines: "line judge" };
const SET_WORDS: Record<RefSet, string> = { s1: "set 1", s2: "set 2", s3: "set 3" };

/** "Maya: line judge (set 1), scorebook (set 2) · M1 at 8:00 AM, Court 6", for each match the player has a job in. */
export function refJobs(t: Team, pid: string, eids: string[]): string[] {
  if (!pid) return [];
  const first = str(t.players.find((p) => p.pid === pid)?.first) || "Your player";
  const out: { k: string; text: string }[] = [];
  for (const eid of eids) {
    const doc = t.matches?.[eid];
    for (const w of workList(doc)) {
      if (dropped(doc, w)) continue;
      const mine = w.jobs?.[pid];
      const jobs = (Object.entries(mine ?? {}) as [RefSet, string][]).filter(([, j]) => j && JOB_WORDS[j]);
      if (!jobs.length) continue;
      const sameJob = new Set(jobs.map(([, j]) => j)).size === 1 && jobs.length === 3;
      const what = sameJob ? JOB_WORDS[jobs[0][1]] : jobs.map(([s, j]) => `${JOB_WORDS[j]} (${SET_WORDS[s]})`).join(", ");
      const where = [matchLabel(w) || "a match", w.time ? `at ${w.time}` : "", ].filter(Boolean).join(" ") + (w.court ? `, Court ${w.court}` : "");
      out.push({ k: `${w.date}${String(sortKey(w.time, w.matchNo)).padStart(12, "0")}`, text: `${first}: ${what} · ${where}${eids.length > 1 || daysOf(t, eid).length > 1 ? ` (${shortDate(w.date)})` : ""}` });
    }
  }
  return out.sort((a, b) => a.k.localeCompare(b.k)).map((x) => x.text);
}

/** The first match of the first day staff entered: "9:00 AM (M2, Court 6)". */
export function firstMatch(t: Team, eid: string): string {
  // The first one the team plays; if none is entered yet, the first one it works.
  const day = matchDays(t, eid).find((d) => d.rows.length);
  const r = day?.rows.find((x) => !x.work) ?? day?.rows[0];
  if (!r?.time) return "";
  const extra = [r.label, r.court ? `Court ${r.court}` : "", r.work ? "we work" : ""].filter(Boolean).join(", ");
  return `${r.time}${extra ? ` (${extra})` : ""}`;
}

/** How the team did: matches won and lost, when any were scored. */
export function resultOf(t: Team, eid: string): { won: number; lost: number; placement?: string } | null {
  const doc = t.matches?.[eid] as MatchDoc | undefined;
  if (!doc) return null;
  const v = tournamentView(doc, daysOf(t, eid));
  const placement = placementText(doc.placement);
  return v.totals.played || placement ? { won: v.totals.won, lost: v.totals.lost, ...(placement ? { placement } : {}) } : null;
}
