// Practice attendance, shared by the API and the site. Staff mark each player at (or after) a
// practice: Present, Late, Excused or Absent. Availability (In, Maybe, Out) is what families answer
// ahead of time; it only fills in the starting marks.

export const MARKS = ["present", "late", "excused", "absent"] as const;
export type Mark = (typeof MARKS)[number];
export const MARK_LABELS: Record<Mark, string> = { present: "Present", late: "Late", excused: "Excused", absent: "Absent" };
/** One letter for the small squares, so marks never depend on color alone. */
export const MARK_LETTERS: Record<Mark, string> = { present: "P", late: "L", excused: "E", absent: "A" };

export type PlayerMark = { s: Mark; note?: string };
/** One practice date's attendance (TEAM#t / ATT#<practice key>). */
export type AttendanceRecord = { key: string; date: string; marks: Record<string, PlayerMark>; takenBy?: string; takenAt?: string; updatedBy?: string; updatedAt?: string };

/** The starting mark from the family's availability answer: In → Present, Out → Excused, else none. */
export function suggestedMark(rsvp: string | undefined): Mark | undefined {
  if (rsvp === "yes") return "present";
  if (rsvp === "no") return "excused";
  return undefined;
}

export type PlayerSummary = {
  pid: string; present: number; late: number; excused: number; absent: number;
  /** Practices this player was marked at. */
  marked: number;
  /** Present or late. */
  attended: number;
  /** What the percentage divides by: every marked practice, or without excused ones when the team chose that. */
  counted: number;
  /** 0–100, rounded; null when nothing counts yet. */
  rate: number | null;
  /** The newest marks last, at most `recent` of them. */
  last: { key: string; date: string; s: Mark; note?: string }[];
};

export type Summary = {
  /** Practice dates with at least one mark, cancelled ones left out. */
  taken: number;
  players: PlayerSummary[];
  /** The whole team: attended over counted, 0–100; null when nothing counts. */
  teamRate: number | null;
  attended: number; counted: number;
};

/**
 * Totals per player over the given records. `practices` are the practice keys that still count
 * (cancelled dates left out); records for other keys are ignored. `from`/`to` limit by date.
 */
export function summarize(records: AttendanceRecord[], pids: string[], opts: { practices: Set<string>; excusedCount?: boolean; from?: string; to?: string; recent?: number }): Summary {
  const excusedCount = opts.excusedCount !== false;
  const recent = opts.recent ?? 8;
  const kept = records
    .filter((r) => opts.practices.has(r.key) && Object.keys(r.marks ?? {}).length && (!opts.from || r.date >= opts.from) && (!opts.to || r.date <= opts.to))
    .sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key));
  let attended = 0, counted = 0;
  const players = pids.map((pid) => {
    const s: PlayerSummary = { pid, present: 0, late: 0, excused: 0, absent: 0, marked: 0, attended: 0, counted: 0, rate: null, last: [] };
    for (const r of kept) {
      const m = r.marks[pid];
      if (!m || !MARKS.includes(m.s)) continue;
      s[m.s]++;
      s.marked++;
      s.last.push({ key: r.key, date: r.date, s: m.s, ...(m.note ? { note: m.note } : {}) });
    }
    s.attended = s.present + s.late;
    s.counted = excusedCount ? s.marked : s.marked - s.excused;
    s.rate = s.counted ? Math.round((100 * s.attended) / s.counted) : null;
    s.last = s.last.slice(-recent);
    attended += s.attended;
    counted += s.counted;
    return s;
  });
  return { taken: kept.length, players, attended, counted, teamRate: counted ? Math.round((100 * attended) / counted) : null };
}

// ----- Availability for each day of a multi-day tournament -----
// A family answers once for the whole tournament (the event's own key, as for anything else), or
// splits and answers each day. A day's own answer is saved under `${eid}-${date}` (the same shape as a
// repeating event's dates, so removing the event clears them too) and wins over the whole-event answer.

type Answers = Record<string, { v?: string } | undefined> | undefined;
const DATE_TAIL = /-\d{4}-\d{2}-\d{2}$/;

/** The key a day's own answer is saved under. */
export const dayKey = (key: string, date: string) => `${key}-${date}`;
/** The answer for one day: that day's own answer, else the whole-event answer. */
export function dayAnswer(r: Answers, key: string, date: string): string {
  return r?.[dayKey(key, date)]?.v || r?.[key]?.v || "";
}
/** Whether the family answered at least one day on its own. */
export function isSplit(r: Answers, key: string, days: string[]): boolean {
  return days.length > 1 && days.some((d) => !!r?.[dayKey(key, d)]?.v);
}
/** Whether the family gave any answer at all: for the whole event or for a day of it. */
export function answeredAny(r: Answers, key: string): boolean {
  if (r?.[key]?.v) return true;
  const pre = `${key}-`;
  return Object.keys(r ?? {}).some((k) => k.startsWith(pre) && DATE_TAIL.test(k) && k.length === pre.length + 10 && !!r?.[k]?.v);
}
/** The day keys a family has answered for an event (to clear them when it answers for both days again). */
export function dayKeysOf(r: Answers, key: string): string[] {
  const pre = `${key}-`;
  return Object.keys(r ?? {}).filter((k) => k.startsWith(pre) && k.length === pre.length + 10 && DATE_TAIL.test(k));
}
/**
 * The changes for "Same answer for both days": the days' common answer becomes the whole-event
 * answer; when the days differ, nothing is picked (the family chooses again). Day answers are cleared.
 */
export function joinDays(r: Answers, key: string, days: string[]): Record<string, string> {
  const vals = new Set(days.map((d) => dayAnswer(r, key, d)));
  const out: Record<string, string> = { [key]: vals.size === 1 ? [...vals][0] : "" };
  for (const k of dayKeysOf(r, key)) out[k] = "";
  return out;
}
/** The changes for "Answer each day separately": each day starts from the whole-event answer. */
export function splitDays(r: Answers, key: string, days: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of days) { const v = dayAnswer(r, key, d); if (v) out[dayKey(key, d)] = v; }
  return out;
}
