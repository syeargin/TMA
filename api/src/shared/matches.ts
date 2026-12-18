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
export type Planned = {
  round?: string; ifWe?: "win" | "lose"; after?: string; pool?: string;
  /**
   * After pool play: a row that only happens if we finish this place (1 = 1st) in a pool. The
   * tournament's "Future" table: finish 2nd → play R1X3M1 at 11:30 on Ct 9. Once staff confirm the
   * finish, the other places' rows drop off.
   */
  ifPlace?: number; afterPool?: string;
};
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
export type MatchDoc = {
  matches?: Record<string, Match>; slots?: Record<string, number>; scorekeeper?: string; work?: Record<string, WorkMatch>;
  /** Where we finished each pool, as staff confirmed it (pool → place, 1 = 1st). */
  finishes?: Record<string, number>;
  /** A later day whose matches aren't known yet: "Gold or Silver, placed after Saturday", with a first-match window (by date). */
  dayPlans?: Record<string, DayPlan>;
  /** Where we finished the whole tournament, as staff entered it. */
  placement?: Placement;
};
export type DayPlan = { what?: string; from?: string; to?: string };
/** "3rd of 6 in Gold (13 Power)": place 1 = 1st; `of` = teams in the bracket or division, when known. */
export type Placement = { place: number; bracket?: string; division?: string; of?: number };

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

/**
 * A row that won't happen: it waits on a match ("if we win") whose result went the other way, or on a
 * pool finish ("if we finish 1st") when we finished somewhere else, or on a row that itself won't happen
 * (1st's crossover drops, so does the Gold match after it).
 */
export function dropped(doc: MatchDoc | undefined, x: Planned | null | undefined, depth = 0): boolean {
  if (!x || depth > 12) return false;
  if (x.ifPlace && x.afterPool) {
    const f = doc?.finishes?.[poolKey(x.afterPool)];
    if (f && f !== x.ifPlace) return true;
  }
  if (x.after) {
    const before = doc?.matches?.[x.after];
    if (x.ifWe) {
      const r = before?.result;
      if ((x.ifWe === "win" && r === "L") || (x.ifWe === "lose" && r === "W")) return true;
    }
    if (before && dropped(doc, before, depth + 1)) return true;
  }
  return false;
}

/** How a pool is keyed for its finish: "R1P1", "1" (from "Pool 1"), as typed, without case. */
export const poolKey = (pool: string) => pool.trim().replace(/^pool\s*/i, "").toUpperCase();
/** "Pool 1", or the tournament's own name for it ("R1P1"). */
export const poolName = (pool: string) => { const k = pool.trim().replace(/^pool\s*/i, ""); return /^\d+$/.test(k) ? `Pool ${k}` : k; };
export const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;

/** "If we win M3", "If we lose", "If we finish 2nd in R1P1": what a planned row waits on, or "". */
export function ifText(doc: MatchDoc | undefined, x: Planned): string {
  if (x.ifPlace && x.afterPool) return `If we finish ${ordinal(x.ifPlace)} in ${poolName(x.afterPool)}`;
  if (!x.ifWe) return "";
  const before = x.after ? doc?.matches?.[x.after] : undefined;
  const what = before ? matchLabel(before) || before.round || (before.opponent ? `vs ${before.opponent}` : "") : "";
  return `If we ${x.ifWe}${what ? ` ${what}` : ""}`;
}

/** The pools we have "if we finish" rows for, with the places they cover and the finish if confirmed. */
export function poolPaths(doc: MatchDoc | undefined): { pool: string; name: string; places: number[]; finish?: number; date: string }[] {
  const rows = [...Object.values(doc?.matches ?? {}), ...Object.values(doc?.work ?? {})].filter((x) => x.ifPlace && x.afterPool);
  const by = new Map<string, { pool: string; places: Set<number>; date: string }>();
  for (const x of rows) {
    const k = poolKey(x.afterPool!);
    const cur = by.get(k) ?? { pool: x.afterPool!.trim(), places: new Set<number>(), date: x.date };
    cur.places.add(x.ifPlace!);
    if (x.date < cur.date) cur.date = x.date;
    by.set(k, cur);
  }
  return [...by.entries()].map(([k, v]) => ({
    pool: k, name: poolName(v.pool), places: [...v.places].sort((a, b) => a - b), date: v.date,
    ...(doc?.finishes?.[k] ? { finish: doc.finishes[k] } : {})
  }));
}

/**
 * Where our scores alone say we finished a pool: 1st if we won every match in it, last if we lost
 * every one. Otherwise it takes the other teams' results too (wins, then set %, then point ratio), so
 * staff pick it from the posted standings.
 */
/** The pool matches we play in a pool (not the ones that depend on how we do), by pool or by code (R1P1M3). */
export function poolMatches(doc: MatchDoc | undefined, pool: string): Match[] {
  const k = poolKey(pool);
  return Object.values(doc?.matches ?? {}).filter((m) => !m.ifPlace && !m.ifWe && (m.pool ? poolKey(m.pool) : (m.matchNo ? readCode(m.matchNo)?.pool ?? '' : '')) === k);
}

export function finishFromScores(doc: MatchDoc | undefined, pool: string, teams: number): number | null {
  const ms = poolMatches(doc, pool);
  if (!ms.length || ms.some((m) => !m.result)) return null;
  if (ms.every((m) => m.result === "W")) return 1;
  if (ms.every((m) => m.result === "L")) return teams;
  return null;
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

/**
 * A tournament's own match code: round, then pool (P), crossover (X) or bracket (letters), then the
 * match: "R1P1M3" (round 1, pool 1, match 3), "R1X3M1" (crossover 3), "R2GM5" (round 2, Gold, match 5).
 */
export const MATCH_CODE = /^R(\d{1,2})([A-Z]{1,3})(\d{0,3})M(\d{1,3})$/i;
export type MatchCode = { round: number; kind: string; group: number; match: number; pool: string };
export function readCode(no?: string): MatchCode | null {
  const m = MATCH_CODE.exec((no ?? "").trim());
  if (!m) return null;
  return { round: +m[1], kind: m[2].toUpperCase(), group: +(m[3] || 0), match: +m[4], pool: `R${m[1]}${m[2]}${m[3]}`.toUpperCase() };
}
/**
 * Short forms typed after a pool: "X3" → "R1X3M1" (the crossover, from pool R1P1's round), "G5" →
 * "R1GM5"; anything else as typed.
 */
export function expandCode(input: string, pool?: string): string {
  const t = input.trim();
  const r = /^R(\d{1,2})/i.exec(pool ?? "")?.[1];
  if (!r) return t;
  const x = /^X(\d{1,2})$/i.exec(t);
  if (x) return `R${r}X${x[1]}M1`;
  const b = /^([A-Z]{1,3})M?(\d{1,3})$/i.exec(t);
  if (b && !/^(P|M)$/i.test(b[1])) return `R${r}${b[1].toUpperCase()}M${b[2]}`;
  return t;
}

/** "M2", or "P7 · M2" when the day has more than one pool; a tournament code as it is ("R1X3M1"); "" without a number. */
export function matchLabel(x: Numbered, showPool = false): string {
  const no = (x.matchNo ?? "").trim();
  if (!no) return "";
  if (readCode(no)) return no.toUpperCase();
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

/**
 * Sort key for a match number: numbers in number order ("2" before "10"), tournament codes by round,
 * then pools before crossovers before brackets, then match ("R1P1M3" < "R1X3M1" < "R2GM1"); anything
 * else after.
 */
export function numberKey(no?: string): number {
  const c = readCode(no);
  if (c) return 2e5 + c.round * 1e4 + (c.kind === "P" ? 0 : c.kind === "X" ? 1 : 2) * 3000 + c.group * 100 + c.match;
  const n = parseInt((no ?? "").replace(/\D+/g, ""), 10);
  return Number.isFinite(n) ? Math.min(n, 1e5) : 1e6;
}

/**
 * "P7 M2", "7-2", "7 · 2" (pool and number) or "M2", "2", "154" (number only) as typed into the table.
 * pool is undefined when only a number was typed.
 */
export function readMatchNo(input: string): { matchNo: string; pool?: string } {
  const t = input.trim();
  // A tournament code carries its pool: "R1P1M3" is in pool R1P1.
  const code = readCode(t);
  if (code) return { matchNo: t.toUpperCase(), ...(code.kind === "P" ? { pool: code.pool } : {}) };
  const both = /^p(?:ool)?\s*([\w]+)\s*[-·.,/\s]\s*m?\s*([\w-]+)$/i.exec(t) ?? /^(\d+)\s*[-·./]\s*m?\s*(\d+)$/i.exec(t);
  if (both) return { pool: both[1], matchNo: both[2] };
  return { matchNo: t.replace(/^m(?:atch)?\s*#?\s*(?=\w)/i, "") };
}

/** One line of a pool's "Future" table: finish this place → play (or work) this match. */
export type FutureLine = { place: number; work: boolean; code: string; time: string; court: string; weekday: string };
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/**
 * Reads the "Future" table copied from a tournament site's pool page, where each cell comes out on
 * its own line:
 *
 *   1st / (team name / plays) / R1X1M1 / Sat 12:30 pm / Ct 9 A5 Sportsplex
 *   1st / Work[: team] / R1X2M1 / Sat 11:30 am / Ct 7 A5 Sportsplex
 *
 * Anything before "Future" (standings, the pool's own schedule) is skipped. Lines it can't place go
 * back in `skipped`, so nothing is lost silently.
 */
export function readFuture(text: string): { lines: FutureLine[]; skipped: string[] } {
  const all = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const start = all.findIndex((l) => /^future$/i.test(l));
  const rows = start >= 0 ? all.slice(start + 1) : all;
  const lines: FutureLine[] = [];
  const skipped: string[] = [];
  let cur: FutureLine | null = null;
  const done = () => { if (cur && (cur.code || cur.time)) lines.push(cur); else if (cur) skipped.push(`${ordinal(cur.place)}`); cur = null; };
  for (const l of rows) {
    const place = /^(\d)(?:st|nd|rd|th)\b/i.exec(l);
    if (place) { done(); cur = { place: +place[1], work: false, code: "", time: "", court: "", weekday: "" }; continue; }
    if (!cur) { skipped.push(l); continue; }
    if (/^work\b/i.test(l)) { cur.work = true; continue; }
    if (/^plays?$/i.test(l)) continue;
    const code = /^[A-Z]\d*[A-Z]*\d*M\d+$/i.exec(l);
    if (code && !cur.code) { cur.code = l.toUpperCase(); continue; }
    const when = /^(?:(sun|mon|tue|wed|thu|fri|sat)\w*\.?\s+)?(\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?)$/i.exec(l);
    if (when) { cur.time = readTime(when[2]) || when[2]; cur.weekday = when[1]?.toLowerCase().slice(0, 3) ?? ""; continue; }
    const court = /^(?:ct|court)\.?\s*([\w-]+)/i.exec(l);
    if (court) { cur.court = court[1]; continue; }
    // A team name (once the pool's done the site shows who goes where): not needed.
  }
  done();
  return { lines, skipped };
}

/** The tournament day a weekday ("sat") falls on, or "" if none does. */
export function dayOfWeek(days: readonly string[], weekday: string): string {
  const i = WEEKDAYS.indexOf(weekday);
  return i < 0 ? "" : days.find((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === i) ?? "";
}


// ----- Round headings: Pool 1 · Crossover · Gold bracket -----

const BRACKETS: Record<string, string> = { G: "Gold", S: "Silver", B: "Bronze", C: "Copper", P: "Platinum", D: "Diamond", E: "Emerald", R: "Ruby" };
const BRACKET_WORDS = ["Gold", "Silver", "Bronze", "Copper", "Platinum", "Diamond", "Emerald", "Ruby", "Challenge", "Championship", "Consolation", "Flight"];
/** The bracket a code or round label names: "R2GM5" → Gold, "Silver Quarterfinal" → Silver. */
export function bracketOf(x: { matchNo?: string; round?: string } | null | undefined): string {
  const c = readCode(x?.matchNo);
  if (c && c.kind !== "P" && c.kind !== "X") return BRACKETS[c.kind[0]] ?? `Bracket ${c.kind}`;
  const w = (x?.round ?? "").trim().split(/\s+/)[0] ?? "";
  return BRACKET_WORDS.find((b) => b.toLowerCase() === w.toLowerCase()) ?? "";
}
/**
 * The heading a match sits under on its day: its pool, the crossovers, or its bracket. From the match
 * code first (R1P1M3, R1X3M1, R2GM5), then the pool, then the round label; "" when nothing says.
 */
export function phaseOf(x: { matchNo?: string; round?: string; pool?: string } | null | undefined): string {
  const c = readCode(x?.matchNo);
  if (c?.kind === "P") return `Pool ${c.group || ""}`.trim();
  if (c?.kind === "X" || /crossover/i.test(x?.round ?? "")) return "Crossover";
  const b = bracketOf(x);
  if (b) return /bracket|flight/i.test(b) ? b : `${b} bracket`;
  if (x?.pool) return poolName(x.pool);
  const r = (x?.round ?? "").trim();
  return /^pool\b/i.test(r) ? r : "";
}

// ----- Final placement -----

/** "3rd in Gold (13 Power)", "1st of 12 (13 Open)", "5th". */
export function placementText(p: Placement | undefined | null): string {
  if (!p?.place) return "";
  return `${ordinal(p.place)}${p.of ? ` of ${p.of}` : ""}${p.bracket ? ` in ${p.bracket}` : ""}${p.division ? ` (${p.division})` : ""}`;
}
/** The bracket we ended in: from the last match we played (by day, then time), if its code or round names one. */
export function lastBracket(doc: MatchDoc | undefined): string {
  const ms = Object.values(doc?.matches ?? {}).filter((m) => m.result && !dropped(doc, m))
    .sort((a, b) => a.date.localeCompare(b.date) || (minutesOfDay(a.time) ?? 0) - (minutesOfDay(b.time) ?? 0) || a.n - b.n);
  return bracketOf(ms.at(-1));
}
/** A day with nothing entered yet (no match, no work match): where the day 2 plan shows. */
export function dayIsOpen(doc: MatchDoc | undefined, date: string): boolean {
  return !Object.values(doc?.matches ?? {}).some((m) => m.date === date && (m.opponent || m.time || m.matchNo || m.round || m.result))
    && !Object.values(doc?.work ?? {}).some((w) => w.date === date);
}
/** "First match 8:00–9:00 AM", "First match from 8:00 AM", "" when no window. */
export function windowText(p: DayPlan | undefined | null): string {
  if (!p?.from && !p?.to) return "";
  if (p.from && p.to) {
    const [a, b] = [p.from, p.to].map((t) => /^(.+) (AM|PM)$/.exec(t));
    return a && b && a[2] === b[2] ? `First match ${a[1]}–${p.to}` : `First match ${p.from}–${p.to}`;
  }
  return p.from ? `First match from ${p.from}` : `First match by ${p.to}`;
}
/**
 * Rows already in time order, grouped under their headings (each group where its first row comes),
 * with `head` set on the first row of each group. No headings when nothing names a pool, crossover or bracket.
 */
export function groupByPhase<T>(rows: readonly T[], phase: (r: T) => string): (T & { head: string })[] {
  const ph = (r: T) => phase(r) || "Other matches";
  if (!rows.some((r) => phase(r))) return rows.map((r) => ({ ...r, head: "" }));
  const first = new Map<string, number>();
  rows.forEach((r, i) => { if (!first.has(ph(r))) first.set(ph(r), i); });
  const out = rows.map((r, i) => ({ r, i })).sort((a, b) => first.get(ph(a.r))! - first.get(ph(b.r))! || a.i - b.i).map((x) => x.r);
  return out.map((r, i) => ({ ...r, head: i === 0 || ph(out[i - 1]) !== ph(r) ? ph(r) : "" }));
}
