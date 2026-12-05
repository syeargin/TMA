/**
 * Tournament match tracker and season stats, shared by the API (checks) and the site (totals, the
 * Stats tab, the shared results). Stored per tournament as TEAM#t / EVENT#eid#MATCHES:
 *   { matches: { "<date>-<n>": Match }, slots: { "<date>": n }, scorekeeper: "<member sub>" }
 * Each tournament day shows `slots[date]` rows (3 unless staff changed it), "Match 1" to "Match n".
 * A row is a match once something is entered in it; totals count only matches with a result.
 */

export const DEFAULT_SLOTS = 3;
export const MAX_SLOTS = 12;
/** 2 = two sets, always both played (pool play); 3 and 5 = best of. */
export const FORMATS = [2, 3, 5] as const;
export type Format = (typeof FORMATS)[number];
export const FORMAT_LABELS: Record<Format, string> = { 2: "2 sets", 3: "Best of 3", 5: "Best of 5" };
export type Result = "W" | "L";

export type SetScore = { us: number; them: number };
export type Match = {
  date: string; n: number;
  time?: string; court?: string; opponent?: string;
  /** Its number on the pool or bracket sheet (see Numbered). */
  matchNo?: string;
  format: Format;
  sets: SetScore[];
  /** Win or loss. The site fills it in from the sets; staff can change it. */
  result?: Result | "";
  updatedAt?: string; updatedBy?: string;
} & Planned;
/**
 * Bracket play (fast match entry): a label like "Gold Semifinal", and a row that only happens if we
 * win (or lose) another match. Once that match has a result, the row that didn't happen drops off.
 */
export type Planned = { round?: string; ifWe?: "win" | "lose"; after?: string; pool?: string };
/**
 * A match's number on the tournament's sheet ("2", or "154" in a bracket), and its pool ("7") when a
 * day has more than one. Text, as the tournament writes it. Rows without one show no number.
 */
export type Numbered = { matchNo?: string; pool?: string };
/** A match the team works (refs) instead of plays: two other teams, and which of our ref groups is on duty. */
export type RefSet = "s1" | "s2" | "s3";
export type RefAssign = Record<string, Partial<Record<RefSet, string>>>;
export type WorkGroup = "A" | "B" | "all";
export type WorkMatch = {
  id: string; date: string; time?: string; court?: string;
  /** The match's number on the pool sheet. */
  matchNo?: string;
  teams: [string, string];
  group: WorkGroup;
  /** The group was picked automatically (to keep the work even). */
  auto?: boolean;
  /** Each on-duty player's job per set. */
  jobs?: RefAssign;
  /** How many times "Rotate again" moved the jobs on. */
  shift?: number;
  updatedAt?: string; updatedBy?: string;
} & Planned;
export type MatchDoc = { matches?: Record<string, Match>; slots?: Record<string, number>; scorekeeper?: string; work?: Record<string, WorkMatch> };

export const REF_SETS: RefSet[] = ["s1", "s2", "s3"];
export const REF_JOBS = ["Book", "Score", "Libero", "Lines", "Off", "Playing"];
export const WORK_GROUP_LABELS: Record<WorkGroup, string> = { A: "Group A", B: "Group B", all: "Whole team" };
const ROTATION = ["Book", "Score", "Libero", "Lines", "Lines", "Off"];

/** The players on duty: the group's (each player's ref group, A unless set), or everyone. */
export function onDuty<P extends { pid: string; refTeam?: string }>(players: readonly P[], group: WorkGroup): P[] {
  return group === "all" ? [...players] : players.filter((p) => (p.refTeam === "B" ? "B" : "A") === group);
}

/**
 * Each player covers one job per set, rotating so the jobs move around. `offset` shifts the start, so a
 * group that works several matches doesn't give the same player the book every time.
 */
export function rotateJobs(pids: readonly string[], offset = 0): RefAssign {
  const out: RefAssign = {};
  const n = pids.length;
  pids.forEach((pid, i) => {
    out[pid] = {};
    REF_SETS.forEach((s, si) => { out[pid][s] = ROTATION[(i + offset + si * 2) % n] || "Off"; });
  });
  return out;
}

/** Work matches in time order (then as entered). */
export const workList = (doc: MatchDoc | undefined) =>
  Object.values(doc?.work ?? {}).sort((a, b) => a.date.localeCompare(b.date) || (minutesOfDay(a.time) ?? 9999) - (minutesOfDay(b.time) ?? 9999) || a.id.localeCompare(b.id));

/** The group the next work match goes to: the one with fewer so far (A first), or the whole team without a B group. */
export function nextGroup(doc: MatchDoc | undefined, hasB: boolean, except?: string): WorkGroup {
  if (!hasB) return "all";
  const list = workList(doc).filter((w) => w.id !== except);
  const a = list.filter((w) => w.group === "A").length, b = list.filter((w) => w.group === "B").length;
  return b < a ? "B" : "A";
}

/** Minutes after midnight for "8:00 AM" or "13:30"; null without a time. */
export function minutesOfDay(t?: string): number | null {
  const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?\s*$/i.exec(t ?? "");
  if (!m) return null;
  let h = +m[1];
  const min = +(m[2] ?? 0);
  if (h > 23 || min > 59) return null;
  if (m[3]) h = (h % 12) + (m[3].toUpperCase() === "PM" ? 12 : 0);
  return h * 60 + min;
}

export const matchId = (date: string, n: number) => `${date}-${n}`;
export const MATCH_ID = /^(\d{4}-\d{2}-\d{2})-(\d{1,2})$/;

/** The days of a tournament, first to last (at most 7). */
export function tournamentDays(date: string, endDate?: string): string[] {
  const out: string[] = [];
  let d = date;
  const last = endDate && endDate >= date ? endDate : date;
  while (d <= last && out.length < 7) {
    out.push(d);
    d = new Date(Date.parse(`${d}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);
  }
  return out;
}

/** Sets won and lost, from the sets that have a score. */
export function setsWon(sets: readonly SetScore[]): { won: number; lost: number } {
  let won = 0, lost = 0;
  for (const s of sets) {
    if (!played(s)) continue;
    if (s.us > s.them) won++;
    else if (s.them > s.us) lost++;
  }
  return { won, lost };
}
const played = (s: SetScore) => s.us > 0 || s.them > 0;

/**
 * The result the sets say, or "" when they don't settle it: best of 3 or 5 needs a team to reach a
 * majority, and 2 sets needs both won or both lost (a 1–1 split is left to staff to call).
 */
export function suggestedResult(m: Pick<Match, "format" | "sets">): Result | "" {
  const { won, lost } = setsWon(m.sets);
  if (m.format === 2) return won === 2 ? "W" : lost === 2 ? "L" : "";
  const need = Math.ceil(m.format / 2);
  return won >= need ? "W" : lost >= need ? "L" : "";
}

/** A problem with a match as entered, or "" when it's fine. */
export function matchProblem(m: Pick<Match, "format" | "sets" | "result">): string {
  if (m.sets.length > m.format) return `${FORMAT_LABELS[m.format]} has at most ${m.format} sets.`;
  for (const [i, s] of m.sets.entries()) {
    if (!Number.isInteger(s.us) || !Number.isInteger(s.them) || s.us < 0 || s.them < 0 || s.us > 99 || s.them > 99) return `Set ${i + 1}: scores are whole numbers from 0 to 99.`;
    if (played(s) && s.us === s.them) return `Set ${i + 1} can't end tied.`;
  }
  const { won, lost } = setsWon(m.sets);
  if (m.format !== 2 && Math.max(won, lost) > Math.ceil(m.format / 2)) return "There's a set after the match was already won.";
  const s = suggestedResult(m);
  if (m.result && s && m.result !== s) return `The sets say ${s === "W" ? "win" : "loss"}. Check the scores.`;
  return "";
}

export type Totals = {
  played: number; won: number; lost: number;
  setsWon: number; setsLost: number; pointsFor: number; pointsAgainst: number;
  /** Rows on the tracker with no result yet. */
  toPlay: number;
};
const zero = (): Totals => ({ played: 0, won: 0, lost: 0, setsWon: 0, setsLost: 0, pointsFor: 0, pointsAgainst: 0, toPlay: 0 });

function add(t: Totals, m: Match) {
  if (!m.result) { t.toPlay++; return; }
  t.played++;
  if (m.result === "W") t.won++; else t.lost++;
  const s = setsWon(m.sets);
  t.setsWon += s.won; t.setsLost += s.lost;
  for (const x of m.sets) { t.pointsFor += x.us; t.pointsAgainst += x.them; }
}

/** A row that waits on another match ("if we win") whose result went the other way: it won't happen. */
export function dropped(doc: MatchDoc | undefined, x: Planned | null | undefined): boolean {
  if (!x?.ifWe || !x.after) return false;
  const r = doc?.matches?.[x.after]?.result;
  return (x.ifWe === "win" && r === "L") || (x.ifWe === "lose" && r === "W");
}

/** Slots shown for a day: what staff set, never fewer than the matches entered on it. */
export function slotsFor(doc: MatchDoc | undefined, date: string): number {
  const entered = Object.values(doc?.matches ?? {}).filter((m) => m.date === date).reduce((n, m) => Math.max(n, m.n), 0);
  return Math.max(doc?.slots?.[date] ?? DEFAULT_SLOTS, entered);
}

/** One tournament's rows by day (entered matches, and empty slots as null) with each day's totals. */
export function tournamentView(doc: MatchDoc | undefined, days: readonly string[]) {
  const total = zero();
  const out = days.map((date) => {
    const t = zero();
    const rows: { n: number; id: string; match: Match | null; dropped?: boolean }[] = [];
    for (let n = 1; n <= slotsFor(doc, date); n++) {
      const match = doc?.matches?.[matchId(date, n)] ?? null;
      const gone = dropped(doc, match);
      rows.push({ n, id: matchId(date, n), match, ...(gone ? { dropped: true } : {}) });
      if (gone) continue;
      if (match) add(t, match); else t.toPlay++;
    }
    for (const k of Object.keys(t) as (keyof Totals)[]) total[k] += t[k];
    return { date, rows, totals: t };
  });
  return { days: out, totals: total };
}

/** Every match with a result, oldest first, with the tournament it was in. */
export type SeasonMatch = Match & { eid: string; title: string };

export function seasonMatches(tournaments: readonly { eid: string; title: string }[], docs: Record<string, MatchDoc | undefined>): SeasonMatch[] {
  const out: SeasonMatch[] = [];
  for (const t of tournaments) for (const m of Object.values(docs[t.eid]?.matches ?? {})) if (m.result) out.push({ ...m, eid: t.eid, title: t.title });
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.n - b.n);
}

/** The Stats tab: totals, last results, each set number's record and opponents met more than once. */
export function seasonStats(matches: readonly SeasonMatch[]) {
  const totals = zero();
  for (const m of matches) add(totals, m);
  const bySet: { won: number; lost: number }[] = [];
  for (const m of matches) {
    m.sets.forEach((s, i) => {
      if (!played(s)) return;
      bySet[i] ??= { won: 0, lost: 0 };
      if (s.us > s.them) bySet[i].won++; else bySet[i].lost++;
    });
  }
  const opp = new Map<string, { name: string; won: number; lost: number; setsWon: number; setsLost: number }>();
  for (const m of matches) {
    const name = (m.opponent ?? "").trim();
    if (!name) continue;
    const key = name.toLowerCase().replace(/\s+/g, " ");
    const o = opp.get(key) ?? { name, won: 0, lost: 0, setsWon: 0, setsLost: 0 };
    if (m.result === "W") o.won++; else o.lost++;
    const s = setsWon(m.sets);
    o.setsWon += s.won; o.setsLost += s.lost;
    opp.set(key, o);
  }
  const last = matches.slice(-10).map((m) => m.result as Result);
  return {
    totals,
    last,
    latest: matches.at(-1) ?? null,
    bySet: bySet.map((s, i) => ({ set: i + 1, ...s })),
    opponents: [...opp.values()].filter((o) => o.won + o.lost > 1).sort((a, b) => b.won + b.lost - (a.won + a.lost) || a.name.localeCompare(b.name))
  };
}

const sign = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
export const pointDiff = (t: Pick<Totals, "pointsFor" | "pointsAgainst">) => sign(t.pointsFor - t.pointsAgainst);
export const record = (t: Pick<Totals, "won" | "lost">) => `${t.won}–${t.lost}`;
export const setText = (sets: readonly SetScore[]) => sets.filter(played).map((s) => `${s.us}–${s.them}`).join(", ");

/** "8:00 AM" for minutes after midnight (wrapping past midnight). */
export function timeText(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60), mm = m % 60;
  return `${h % 12 || 12}:${String(mm).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/**
 * A time as typed in a hurry: "8", "830", "8:30", "2p", "2:15 pm", "14:00". Hours 7 to 11 without
 * AM/PM are morning and 1 to 6 afternoon (tournament hours). "" when it can't tell.
 */
export function readTime(input: string): string {
  const t = input.trim().toLowerCase().replace(/\./g, "");
  if (!t) return "";
  const m = /^(\d{1,2})(?::?(\d{2}))?\s*(a|am|p|pm)?$/.exec(t);
  if (!m) return "";
  let h = +m[1];
  const min = +(m[2] ?? 0);
  if (h > 23 || min > 59) return "";
  if (m[3]) { if (h > 12 || h === 0) return ""; h = (h % 12) + (m[3].startsWith("p") ? 12 : 0); }
  else if (h >= 1 && h <= 6) h += 12;
  return timeText(h * 60 + min);
}

/** One match on a pool sheet: team numbers (1-based) playing, and the team that works it. */
export type PoolMatch = { a: number; b: number; w: number };

/**
 * The order a one-court pool is usually played in. 3 and 4 teams follow the common pool sheets;
 * 5 and 6 are worked out so nobody plays twice in a row and the work is shared out. Sheets vary,
 * so the site says to check it against the posted one.
 */
export function poolOrder(size: number): PoolMatch[] {
  if (size === 3) return [{ a: 1, b: 3, w: 2 }, { a: 2, b: 3, w: 1 }, { a: 1, b: 2, w: 3 }];
  if (size === 4) return [{ a: 1, b: 3, w: 2 }, { a: 2, b: 4, w: 1 }, { a: 1, b: 4, w: 3 }, { a: 2, b: 3, w: 4 }, { a: 3, b: 4, w: 1 }, { a: 1, b: 2, w: 4 }];
  if (size < 3 || size > 8) return [];
  const pairs: [number, number][] = [];
  for (let a = 1; a <= size; a++) for (let b = a + 1; b <= size; b++) pairs.push([a, b]);
  // Order: no team plays two in a row, trying the most-rested pairs first (a short search).
  const order: [number, number][] = [];
  const used = new Set<number>();
  let steps = 0;
  const shares = (p: [number, number], q?: [number, number]) => !!q && (p[0] === q[0] || p[0] === q[1] || p[1] === q[0] || p[1] === q[1]);
  const lastAt = (t: number) => { for (let k = order.length - 1; k >= 0; k--) if (order[k][0] === t || order[k][1] === t) return k; return -size; };
  const search = (): boolean => {
    if (order.length === pairs.length) return true;
    if (++steps > 20000) return false;
    const next = pairs.map((p, i) => ({ p, i })).filter(({ p, i }) => !used.has(i) && !shares(p, order.at(-1)))
      .sort((x, y) => Math.max(lastAt(x.p[0]), lastAt(x.p[1])) - Math.max(lastAt(y.p[0]), lastAt(y.p[1])) || x.i - y.i);
    for (const { p, i } of next) {
      used.add(i); order.push(p);
      if (search()) return true;
      used.delete(i); order.pop();
    }
    return false;
  };
  if (!search()) { order.length = 0; order.push(...pairs); }
  // Work: a team sitting out, with the least work so far, preferring one that didn't just play and doesn't play next.
  const worked = new Map<number, number>();
  return order.map(([a, b], k) => {
    const near = (x: number) => Number(shares([x, x], order[k - 1])) + Number(shares([x, x], order[k + 1]));
    const w = Array.from({ length: size }, (_, i) => i + 1).filter((x) => x !== a && x !== b)
      .sort((x, y) => (worked.get(x) ?? 0) - (worked.get(y) ?? 0) || near(x) - near(y) || x - y)[0];
    worked.set(w, (worked.get(w) ?? 0) + 1);
    return { a, b, w };
  });
}

/** The round after this one in a bracket ("Quarterfinal" → "Semifinal"). */
export const ROUNDS = ["First round", "Crossover", "Quarterfinal", "Semifinal", "Final"] as const;
export function nextRound(round: string): string {
  const i = ROUNDS.findIndex((r) => r.toLowerCase() === round.trim().toLowerCase());
  if (i === ROUNDS.length - 1) return "";
  return i < 0 ? "Next round" : i < 2 ? "Quarterfinal" : ROUNDS[i + 1];
}

/** "M2", or "P7 · M2" when the day has more than one pool; "" without a number. */
export function matchLabel(x: Numbered, showPool = false): string {
  const no = (x.matchNo ?? "").trim();
  if (!no) return "";
  const pool = (x.pool ?? "").trim();
  return showPool && pool ? `P${pool} · M${no}` : `M${no}`;
}

/** The day uses more than one pool, so labels carry the pool. */
export function poolsOn(doc: MatchDoc | undefined, date: string): string[] {
  const all = [...Object.values(doc?.matches ?? {}), ...Object.values(doc?.work ?? {})].filter((m) => m.date === date && m.pool?.trim());
  return [...new Set(all.map((m) => m.pool!.trim()))];
}

/** Rows (match ids and work ids) that share a pool and number with another row that day: almost always a typo. */
export function duplicateNumbers(doc: MatchDoc | undefined, date: string): Set<string> {
  const seen = new Map<string, string[]>();
  const add = (id: string, x: Numbered & { date: string }) => {
    const no = (x.matchNo ?? "").trim().toLowerCase();
    if (x.date !== date || !no) return;
    const k = `${(x.pool ?? "").trim().toLowerCase()}#${no}`;
    seen.set(k, [...(seen.get(k) ?? []), id]);
  };
  for (const [id, m] of Object.entries(doc?.matches ?? {})) add(id, m);
  for (const w of Object.values(doc?.work ?? {})) add(w.id, w);
  return new Set([...seen.values()].filter((ids) => ids.length > 1).flat());
}

/** Sort key for a match number: numbers in number order ("2" before "10"), anything else after. */
export function numberKey(no?: string): number {
  const n = parseInt((no ?? "").replace(/\D+/g, ""), 10);
  return Number.isFinite(n) ? n : 1e6;
}

/**
 * "P7 M2", "7-2", "7 · 2" (pool and number) or "M2", "2", "154" (number only) as typed into the table.
 * pool is undefined when only a number was typed.
 */
export function readMatchNo(input: string): { matchNo: string; pool?: string } {
  const t = input.trim();
  const both = /^p(?:ool)?\s*([\w]+)\s*[-·.,/\s]\s*m?\s*([\w-]+)$/i.exec(t) ?? /^(\d+)\s*[-·./]\s*m?\s*(\d+)$/i.exec(t);
  if (both) return { pool: both[1], matchNo: both[2] };
  return { matchNo: t.replace(/^m(?:atch)?\s*#?\s*(?=\w)/i, "") };
}
