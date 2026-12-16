/**
 * Tournament match tracker (shared/matches.ts). Coaches, coordinators and team admins (the `scores`
 * permission) enter scores, change how many match rows a day has and choose a scorekeeper: one
 * parent per tournament who can also enter and fix scores, for that tournament only.
 *
 * Each match is saved on its own (`matches.<date>-<n>`), so two people entering different matches
 * at once don't overwrite each other.
 */
import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";
import { ddb, TABLE } from "../../lib/db.js";
import { keys } from "../../lib/keys.js";
import { dayAnswer } from "../../shared/attendance.js";
import { ordinal, readTime, type Placement } from "../../shared/matches.js";
import { MATCH_ID, MAX_SLOTS, REF_JOBS, matchId, matchProblem, minutesOfDay, nextGroup, onDuty, poolKey, poolPaths, rotateJobs, slotsFor, suggestedResult, tournamentDays, workList, type Match, type MatchDoc, type RefAssign, type WorkGroup, type WorkMatch } from "../../shared/matches.js";
import { loadAccess, type TeamAccess } from "../context.js";
import { badRequest, conflict, forbidden, json, notFound, parseBody } from "../http.js";
import type { Router } from "../router.js";
import { checkId, getItem, newId, now, optStr, queryAll, str } from "../util.js";

const score = z.number().int().min(0).max(99);
const matchSchema = z.object({
  time: optStr(20), court: optStr(40), opponent: optStr(80),
  format: z.union([z.literal(2), z.literal(3), z.literal(5)]).default(3),
  sets: z.array(z.object({ us: score, them: score })).max(5).default([]),
  result: z.enum(["W", "L", ""]).default("")
}).strict();
const planned = {
  round: optStr(40),
  ifWe: z.enum(["win", "lose"]).optional(),
  /** The match it waits on: "<date>-<n>", or in a bulk add "#<i>" for the i-th match being added. */
  after: z.string().regex(/^(\d{4}-\d{2}-\d{2}-\d{1,2}|#\d{1,2})$/).optional(),
  pool: optStr(20),
  /** After pool play: only if we finish this place (1 = 1st) in this pool. */
  ifPlace: z.number().int().min(1).max(8).optional(),
  afterPool: optStr(20),
  /** In a bulk add, a row on another day of the tournament (day 2 after a crossover). */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()
};
/** Time, court, opponent and sets format only: the score is left as it is. */
const scheduleSchema = z.object({ time: z.string().max(20).optional(), court: z.string().max(40).optional(), opponent: z.string().max(80).optional(), matchNo: z.string().max(20).optional(), pool: z.string().max(20).optional(), format: z.union([z.literal(2), z.literal(3), z.literal(5)]).optional() }).strict();
const bulkSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  play: z.array(z.object({ time: optStr(20), court: optStr(40), opponent: optStr(80), matchNo: optStr(20), format: z.union([z.literal(2), z.literal(3), z.literal(5)]).default(3), ...planned }).strict()).max(MAX_SLOTS).default([]),
  work: z.array(z.object({ time: optStr(20), court: optStr(40), matchNo: optStr(20), teams: z.tuple([str(80), str(80)]).default(["", ""]), ...planned }).strict()).max(20).default([])
}).strict().refine((b) => b.play.length + b.work.length > 0, "Nothing to add.");
const finishSchema = z.object({ pool: str(20), place: z.number().int().min(1).max(8).nullable() }).strict();
const timeText = z.string().trim().max(12).refine((t) => !t || !!readTime(t), "Use a time like 8:00 AM.");
/** A later day's plan, or null to clear it. */
const dayPlanSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  plan: z.object({ what: z.string().trim().max(80).optional(), from: timeText.optional(), to: timeText.optional() }).strict().nullable()
}).strict();
/** Where we finished the tournament, or null to clear it. */
const placementSchema = z.object({
  placement: z.object({
    place: z.number().int().min(1).max(200), bracket: z.string().trim().max(30).optional(),
    division: z.string().trim().max(30).optional(), of: z.number().int().min(2).max(300).optional()
  }).strict().nullable()
}).strict();
const slotsSchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), slots: z.number().int().min(1).max(MAX_SLOTS) }).strict();
const workSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: optStr(20), court: optStr(40), matchNo: optStr(20),
  /** Left out: kept as it was. */
  pool: z.string().max(20).optional(),
  teams: z.tuple([str(80), str(80)]),
  /** Leave out (or null) to pick the group automatically. */
  group: z.enum(["A", "B", "all"]).nullable().optional()
}).strict();
const jobsSchema = z.object({ jobs: z.record(z.string().max(64), z.object({ s1: z.enum(["", ...REF_JOBS] as [string, ...string[]]).optional(), s2: z.enum(["", ...REF_JOBS] as [string, ...string[]]).optional(), s3: z.enum(["", ...REF_JOBS] as [string, ...string[]]).optional() })) }).strict();
const keeperSchema = z.object({ sub: z.string().max(64).nullable() }).strict();

async function tournament(a: TeamAccess, eid: string) {
  const e = await getItem(keys.event(a.teamId, eid));
  if (!e || e.kind !== "tournament") throw notFound("That tournament isn't on the schedule.");
  return { e, days: tournamentDays(String(e.date), e.endDate ? String(e.endDate) : undefined) };
}

/** Staff, or this tournament's scorekeeper. */
function canScore(a: TeamAccess, doc: MatchDoc | undefined) {
  return a.can("scores") || (!!doc?.scorekeeper && doc.scorekeeper === a.caller.sub && a.member?.status === "active");
}

/** Creates the record with empty maps, so the nested SETs below have somewhere to go. */
async function ensure(teamId: string, eid: string) {
  await ddb.send(new UpdateCommand({
    TableName: TABLE, Key: keys.matches(teamId, eid),
    UpdateExpression: "SET #t = if_not_exists(#t, :type), matches = if_not_exists(matches, :e), slots = if_not_exists(slots, :e)",
    ExpressionAttributeNames: { "#t": "type" }, ExpressionAttributeValues: { ":type": "Matches", ":e": {} }
  }));
}

/** The bracket label and "if we win" link a match keeps when its score or details are saved. */
const plannedOf = (x?: { round?: string; ifWe?: "win" | "lose"; after?: string; pool?: string; ifPlace?: number; afterPool?: string }) => ({
  ...(x?.round ? { round: x.round } : {}), ...(x?.ifWe ? { ifWe: x.ifWe } : {}), ...(x?.after ? { after: x.after } : {}), ...(x?.pool?.trim() ? { pool: x.pool.trim() } : {}),
  ...(x?.ifPlace && x.afterPool?.trim() ? { ifPlace: x.ifPlace, afterPool: x.afterPool.trim() } : {})
});

/** Who can add the matches the team works and set their ref jobs: anyone who enters scores (staff) or assigns ref jobs. */
function canWork(a: TeamAccess) { return a.can("scores") || a.can("refjobs"); }

async function roster(teamId: string) {
  const rows = await queryAll({ KeyConditionExpression: "PK = :p AND begins_with(SK, :s)", ExpressionAttributeValues: { ":p": `TEAM#${teamId}`, ":s": "PLAYER#" } });
  return rows.filter((r) => !String(r.SK).endsWith("#CONTACTS")).map((r) => ({ pid: String(r.SK).slice(7), refTeam: r.refTeam as string | undefined, order: Number(r.order ?? 999), first: String(r.first ?? "") }))
    .sort((a, b) => a.order - b.order || a.first.localeCompare(b.first));
}

/** Jobs for the players on duty, rotated on from the group's earlier work matches. Players out that day get none. */
function jobsFor(players: { pid: string; refTeam?: string }[], group: WorkGroup, doc: MatchDoc | undefined, id: string, out?: Set<string>): RefAssign {
  const earlier = workList(doc).filter((w) => w.group === group && w.id !== id).length;
  return rotateJobs(onDuty(players, group).map((p) => p.pid).filter((pid) => !out?.has(pid)), earlier);
}

/** Who answered Out for a day of the tournament (that day's own answer, else the whole tournament's). */
async function outOn(teamId: string, eid: string): Promise<(date: string) => Set<string>> {
  const fams = await queryAll({ KeyConditionExpression: "PK = :p AND begins_with(SK, :s)", ExpressionAttributeValues: { ":p": `TEAM#${teamId}`, ":s": "FAMILY#" }, ProjectionExpression: "SK, rsvp" });
  return (date) => new Set(fams.filter((f) => dayAnswer(f.rsvp as Record<string, { v?: string }> | undefined, eid, date) === "no").map((f) => String(f.SK).slice(7)));
}

export function matchRoutes(r: Router) {
  /**
   * A match the team works: create (new id) or change. Without a group, it goes to the group with fewer
   * work matches so far. The on-duty group's jobs are filled by rotation when it's created or its group changes.
   */
  r.on("PUT", "/teams/{teamId}/events/{eid}/work/{wid}", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.requireFeature("matches");
    if (!canWork(a)) throw forbidden("Only coaches, coordinators and team admins can add the matches the team works.");
    const eid = checkId(params.eid, "event");
    const wid = params.wid === "new" ? newId("w") : checkId(params.wid, "match");
    const b = parseBody(workSchema, body);
    const { days } = await tournament(a, eid);
    if (!days.includes(b.date)) throw badRequest("That day isn't part of the tournament.");
    const doc = (await getItem(keys.matches(a.teamId, eid))) as MatchDoc | undefined;
    const old = doc?.work?.[wid];
    // A bracket row ("work the other semifinal if we lose") can wait for its teams.
    if (!b.teams[0] && !b.teams[1] && !old?.round && !old?.ifWe) throw badRequest("Enter the teams playing (or at least one).");
    if (params.wid !== "new" && !old) throw notFound("That match isn't on the list any more.");
    if (!old && Object.keys(doc?.work ?? {}).length >= 40) throw badRequest("That's a lot of work matches. Remove one first.");
    const players = await roster(a.teamId);
    const hasB = players.some((p) => p.refTeam === "B");
    // Left out: keep the group (new: pick one). null: pick one again ("auto"). A group: that one.
    const group: WorkGroup = b.group === undefined ? (old?.group ?? nextGroup(doc, hasB, wid)) : b.group ?? nextGroup(doc, hasB, wid);
    const auto = b.group === undefined ? (old?.auto ?? true) : b.group === null;
    const w: WorkMatch = {
      id: wid, date: b.date, teams: b.teams, group, auto, ...(old?.shift ? { shift: old.shift } : {}),
      ...(b.time ? { time: b.time } : {}), ...(b.court ? { court: b.court } : {}), ...(b.matchNo ? { matchNo: b.matchNo } : {}),
      ...plannedOf({ ...old, pool: b.pool === undefined ? old?.pool : b.pool }),
      jobs: old && old.group === group && old.jobs ? old.jobs : jobsFor(players, group, doc, wid, (await outOn(a.teamId, eid))(b.date)),
      updatedAt: now(), updatedBy: caller.sub
    };
    await ensure(a.teamId, eid);
    await ddb.send(new UpdateCommand({
      TableName: TABLE, Key: keys.matches(a.teamId, eid),
      UpdateExpression: "SET #w = if_not_exists(#w, :e), updatedAt = :at", ExpressionAttributeNames: { "#w": "work" }, ExpressionAttributeValues: { ":e": {}, ":at": now() }
    }));
    await ddb.send(new UpdateCommand({
      TableName: TABLE, Key: keys.matches(a.teamId, eid),
      UpdateExpression: "SET #w.#id = :m", ExpressionAttributeNames: { "#w": "work", "#id": wid }, ExpressionAttributeValues: { ":m": w }
    }));
    return json(200, { work: w });
  });

  r.on("DELETE", "/teams/{teamId}/events/{eid}/work/{wid}", async ({ caller, params }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.requireFeature("matches");
    if (!canWork(a)) throw forbidden();
    const eid = checkId(params.eid, "event");
    const wid = checkId(params.wid, "match");
    const doc = (await getItem(keys.matches(a.teamId, eid))) as MatchDoc | undefined;
    if (doc?.work?.[wid]) {
      await ddb.send(new UpdateCommand({ TableName: TABLE, Key: keys.matches(a.teamId, eid), UpdateExpression: "REMOVE #w.#id SET updatedAt = :at", ExpressionAttributeNames: { "#w": "work", "#id": wid }, ExpressionAttributeValues: { ":at": now() } }));
    }
    return json(204, undefined);
  });

  /** A work match's jobs: set them, or (rotate: true) fill them again by rotation. */
  r.on("PUT", "/teams/{teamId}/events/{eid}/work/{wid}/jobs", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.requireFeature("matches");
    if (!canWork(a)) throw forbidden("Only coaches, coordinators and team admins can change ref jobs.");
    const eid = checkId(params.eid, "event");
    const wid = checkId(params.wid, "match");
    const doc = (await getItem(keys.matches(a.teamId, eid))) as MatchDoc | undefined;
    const w = doc?.work?.[wid];
    if (!w) throw notFound("That match isn't on the list any more.");
    let jobs: RefAssign;
    const b = parseBody(z.union([z.object({ rotate: z.literal(true) }).strict(), jobsSchema]), body);
    if ("rotate" in b) {
      // Shift one place from what it is now, so "Rotate again" always changes something.
      const out = (await outOn(a.teamId, eid))(w.date);
      const players = onDuty(await roster(a.teamId), w.group).map((p) => p.pid).filter((pid) => !out.has(pid));
      w.shift = (w.shift ?? 0) + 1;
      jobs = rotateJobs(players, workList(doc).filter((x) => x.group === w.group && x.id !== wid).length + w.shift);
    } else {
      jobs = Object.fromEntries(Object.entries(b.jobs).map(([pid, j]) => [pid, Object.fromEntries(Object.entries(j).filter(([, v]) => v))]));
    }
    const next = { ...w, jobs, updatedAt: now(), updatedBy: caller.sub };
    await ddb.send(new UpdateCommand({ TableName: TABLE, Key: keys.matches(a.teamId, eid), UpdateExpression: "SET #w.#id = :m, updatedAt = :at", ExpressionAttributeNames: { "#w": "work", "#id": wid }, ExpressionAttributeValues: { ":m": next, ":at": now() } }));
    return json(200, { work: next });
  });

  /**
   * Adds several matches to a day at once (fill from the pool, the next round, quick add). Matches we
   * play take the day's first empty rows; matches we work get their group and jobs as if added one by one.
   * A match can wait on another being added ("after": "#0") or already there ("<date>-<n>").
   */
  r.on("POST", "/teams/{teamId}/events/{eid}/matches/bulk", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.requireFeature("matches");
    const eid = checkId(params.eid, "event");
    const b = parseBody(bulkSchema, body);
    if (b.play.length ? !a.can("scores") : !canWork(a)) throw forbidden("Only coaches, coordinators and team admins can add matches.");
    const { days } = await tournament(a, eid);
    const dayOf = (x: { date?: string }) => x.date ?? b.date;
    for (const x of [b, ...b.play, ...b.work]) if (!days.includes(dayOf(x))) throw badRequest("That day isn't part of the tournament.");
    for (const t of [...b.play, ...b.work]) if (t.time && minutesOfDay(t.time) === null) throw badRequest(`Use a time like 8:00 AM (not "${t.time}").`);
    for (const t of [...b.play, ...b.work]) if ((t.ifWe || t.after) && (t.ifPlace || t.afterPool)) throw badRequest("A match can wait on a result or on a pool finish, not both.");
    const doc = ((await getItem(keys.matches(a.teamId, eid))) ?? {}) as MatchDoc;
    // Each day's empty rows, first to last, then new ones after.
    const takenOn = new Map<string, Set<number>>();
    const taken = (d: string) => { if (!takenOn.has(d)) takenOn.set(d, new Set(Object.values(doc.matches ?? {}).filter((m) => m.date === d).map((m) => m.n))); return takenOn.get(d)!; };
    const free: number[] = b.play.map((p) => {
      const t = taken(dayOf(p));
      for (let n = 1; n <= MAX_SLOTS; n++) if (!t.has(n)) { t.add(n); return n; }
      throw badRequest(`A day has at most ${MAX_SLOTS} matches we play.`);
    });
    const ids = free.map((n, i) => matchId(dayOf(b.play[i]), n));
    const link = (after?: string) => {
      if (!after) return undefined;
      if (!after.startsWith("#")) { if (!doc.matches?.[after]) throw badRequest("The match it depends on isn't on the list."); return after; }
      const id = ids[Number(after.slice(1))];
      if (!id) throw badRequest("The match it depends on isn't one being added.");
      return id;
    };
    const stamp = { updatedAt: now(), updatedBy: caller.sub };
    const plays: Match[] = b.play.map((p, i) => {
      if (p.after === `#${i}`) throw badRequest("A match can't depend on itself.");
      return { date: dayOf(p), n: free[i], format: p.format, sets: [], result: "", ...(p.time ? { time: p.time } : {}), ...(p.court ? { court: p.court } : {}), ...(p.opponent ? { opponent: p.opponent } : {}), ...(p.matchNo ? { matchNo: p.matchNo } : {}), ...plannedOf({ ...p, after: link(p.after) }), ...stamp };
    });
    if (Object.keys(doc.work ?? {}).length + b.work.length > 40) throw badRequest("That's a lot of work matches. Remove some first.");
    const players = b.work.length ? await roster(a.teamId) : [];
    const hasB = players.some((p) => p.refTeam === "B");
    const outs = b.work.length ? await outOn(a.teamId, eid) : () => new Set<string>();
    const running: MatchDoc = { ...doc, work: { ...(doc.work ?? {}) } };
    const works: WorkMatch[] = b.work.map((w) => {
      if (!w.teams[0] && !w.teams[1] && !w.round && !w.ifWe) throw badRequest("Enter the teams playing (or at least one).");
      const id = newId("w");
      const group = nextGroup(running, hasB, id);
      const x: WorkMatch = { id, date: dayOf(w), teams: w.teams, group, auto: true, ...(w.time ? { time: w.time } : {}), ...(w.court ? { court: w.court } : {}), ...(w.matchNo ? { matchNo: w.matchNo } : {}), ...plannedOf({ ...w, after: link(w.after) }), jobs: jobsFor(players, group, running, id, outs(dayOf(w))), ...stamp };
      running.work![id] = x;
      return x;
    });
    await ensure(a.teamId, eid);
    if (works.length) await ddb.send(new UpdateCommand({ TableName: TABLE, Key: keys.matches(a.teamId, eid), UpdateExpression: "SET #w = if_not_exists(#w, :e)", ExpressionAttributeNames: { "#w": "work" }, ExpressionAttributeValues: { ":e": {} } }));
    const names: Record<string, string> = { "#w": "work" };
    const values: Record<string, unknown> = { ":at": now() };
    const sets = ["updatedAt = :at"];
    plays.forEach((m, i) => { names[`#m${i}`] = matchId(m.date, m.n); values[`:m${i}`] = m; sets.push(`matches.#m${i} = :m${i}`); });
    works.forEach((w, i) => { names[`#x${i}`] = w.id; values[`:x${i}`] = w; sets.push(`#w.#x${i} = :x${i}`); });
    // Rows shown on each day: enough for what was added. A day nobody has touched yet loses its 3 empty starter rows.
    [...new Set(plays.map((m) => m.date))].forEach((d, j) => {
      const before = new Set(Object.values(doc.matches ?? {}).filter((m) => m.date === d).map((m) => m.n));
      const top = Math.max(0, ...plays.filter((m) => m.date === d).map((m) => m.n), ...before);
      const untouched = doc.slots?.[d] === undefined && !before.size;
      if (top > slotsFor(doc, d) || untouched) { names[`#d${j}`] = d; values[`:n${j}`] = Math.max(top, 1); sets.push(`slots.#d${j} = :n${j}`); }
    });
    if (!works.length) delete names["#w"];
    await ddb.send(new UpdateCommand({ TableName: TABLE, Key: keys.matches(a.teamId, eid), UpdateExpression: `SET ${sets.join(", ")}`, ExpressionAttributeNames: names, ExpressionAttributeValues: values }));
    return json(200, { matches: plays, work: works });
  });

  /**
   * Where we finished a pool (staff confirm it from the posted standings), or null to clear it. The
   * "if we finish" rows for other places drop off everywhere; clearing brings them back.
   */
  r.on("PUT", "/teams/{teamId}/events/{eid}/matches/finish", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.requireFeature("matches");
    if (!a.can("scores")) throw forbidden("Only coaches, coordinators and team admins can set where we finished.");
    const eid = checkId(params.eid, "event");
    const b = parseBody(finishSchema, body);
    await tournament(a, eid);
    const doc = (await getItem(keys.matches(a.teamId, eid))) as MatchDoc | undefined;
    const pool = poolKey(b.pool);
    const path = poolPaths(doc).find((p) => p.pool === pool);
    if (!path) throw notFound("There's nothing after that pool that depends on where we finish.");
    await ensure(a.teamId, eid);
    await ddb.send(new UpdateCommand({ TableName: TABLE, Key: keys.matches(a.teamId, eid), UpdateExpression: "SET finishes = if_not_exists(finishes, :e)", ExpressionAttributeValues: { ":e": {} } }));
    await ddb.send(new UpdateCommand({
      TableName: TABLE, Key: keys.matches(a.teamId, eid),
      UpdateExpression: b.place === null ? "REMOVE finishes.#p SET updatedAt = :at" : "SET finishes.#p = :f, updatedAt = :at",
      ExpressionAttributeNames: { "#p": pool }, ExpressionAttributeValues: { ":at": now(), ...(b.place === null ? {} : { ":f": b.place }) }
    }));
    console.log(JSON.stringify({ msg: "pool finish", teamId: a.teamId, eid, pool, place: b.place, by: caller.sub }));
    return json(200, { pool, place: b.place });
  });

  /** A later day whose matches aren't out yet: what it'll be ("Gold or Silver") and the first-match window. */
  r.on("PUT", "/teams/{teamId}/events/{eid}/matches/dayplan", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.requireFeature("matches");
    if (!a.can("scores")) throw forbidden("Only coaches, coordinators and team admins can set the plan for a day.");
    const eid = checkId(params.eid, "event");
    const b = parseBody(dayPlanSchema, body);
    const { days } = await tournament(a, eid);
    if (!days.includes(b.date) || b.date === days[0]) throw badRequest("A day plan is for a later day of the tournament.");
    const plan = b.plan ? Object.fromEntries(Object.entries({ what: b.plan.what, from: b.plan.from && readTime(b.plan.from), to: b.plan.to && readTime(b.plan.to) }).filter(([, v]) => v)) : null;
    if (plan?.from && plan.to && minutesOfDay(plan.to)! < minutesOfDay(plan.from)!) throw badRequest("The window ends before it starts.");
    await ensure(a.teamId, eid);
    await ddb.send(new UpdateCommand({ TableName: TABLE, Key: keys.matches(a.teamId, eid), UpdateExpression: "SET dayPlans = if_not_exists(dayPlans, :e)", ExpressionAttributeValues: { ":e": {} } }));
    const clear = !plan || !Object.keys(plan).length;
    await ddb.send(new UpdateCommand({
      TableName: TABLE, Key: keys.matches(a.teamId, eid),
      UpdateExpression: clear ? "REMOVE dayPlans.#d SET updatedAt = :at" : "SET dayPlans.#d = :p, updatedAt = :at",
      ExpressionAttributeNames: { "#d": b.date }, ExpressionAttributeValues: { ":at": now(), ...(clear ? {} : { ":p": plan }) }
    }));
    return json(200, { date: b.date, plan: clear ? null : plan });
  });

  /** Where we finished the whole tournament: "3rd in Gold (13 Power)". */
  r.on("PUT", "/teams/{teamId}/events/{eid}/matches/placement", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.requireFeature("matches");
    if (!a.can("scores")) throw forbidden("Only coaches, coordinators and team admins can set where we finished.");
    const eid = checkId(params.eid, "event");
    const b = parseBody(placementSchema, body);
    await tournament(a, eid);
    const p = b.placement ? Object.fromEntries(Object.entries(b.placement).filter(([, v]) => v !== undefined && v !== "")) as Placement : null;
    if (p?.of && p.place > p.of) throw badRequest(`${ordinal(p.place)} can't be out of ${p.of} teams.`);
    await ensure(a.teamId, eid);
    await ddb.send(new UpdateCommand({
      TableName: TABLE, Key: keys.matches(a.teamId, eid),
      UpdateExpression: p ? "SET placement = :p, updatedAt = :at" : "REMOVE placement SET updatedAt = :at",
      ExpressionAttributeValues: { ":at": now(), ...(p ? { ":p": p } : {}) }
    }));
    console.log(JSON.stringify({ msg: "placement", teamId: a.teamId, eid, place: p?.place ?? null, by: caller.sub }));
    return json(200, { placement: p });
  });

  /**
   * A match's schedule (time, court, opponent, sets format) typed straight into the table. Only the
   * fields sent change ("" clears one); a score already entered stays. An empty row becomes a match.
   */
  r.on("PUT", "/teams/{teamId}/events/{eid}/matches/{mid}/schedule", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.requireFeature("matches");
    const eid = checkId(params.eid, "event");
    const id = MATCH_ID.exec(params.mid ?? "");
    if (!id) throw badRequest("Invalid match.");
    const [, date, nText] = id;
    const n = Number(nText);
    const { days } = await tournament(a, eid);
    if (!days.includes(date)) throw badRequest("That day isn't part of the tournament.");
    if (n < 1 || n > MAX_SLOTS) throw badRequest(`A day has at most ${MAX_SLOTS} matches.`);
    const doc = (await getItem(keys.matches(a.teamId, eid))) as MatchDoc | undefined;
    if (!canScore(a, doc)) throw forbidden("Only coaches, coordinators, team admins and this tournament's scorekeeper can change matches.");
    const b = parseBody(scheduleSchema, body);
    if (b.time?.trim() && minutesOfDay(b.time) === null) throw badRequest("Use a time like 8:00 AM.");
    const old = doc?.matches?.[params.mid!];
    if (b.format && old?.sets.length && old.sets.length > b.format) throw badRequest("That match already has more sets than that. Change the score first.");
    const m: Match = { ...(old ?? { date, n, format: 3, sets: [], result: "" }), updatedAt: now(), updatedBy: caller.sub };
    for (const k of ["time", "court", "opponent", "matchNo", "pool"] as const) {
      if (b[k] === undefined) continue;
      const v = b[k]!.trim();
      if (v) m[k] = v; else delete m[k];
    }
    if (b.format) m.format = b.format;
    await ensure(a.teamId, eid);
    await ddb.send(new UpdateCommand({
      TableName: TABLE, Key: keys.matches(a.teamId, eid),
      UpdateExpression: "SET matches.#m = :m, updatedAt = :at",
      ExpressionAttributeNames: { "#m": params.mid! }, ExpressionAttributeValues: { ":m": m, ":at": now() }
    }));
    return json(200, { match: m });
  });

  /** Saves one match: `mid` is `<date>-<n>`, the day and its row. */
  r.on("PUT", "/teams/{teamId}/events/{eid}/matches/{mid}", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.requireFeature("matches");
    const eid = checkId(params.eid, "event");
    const id = MATCH_ID.exec(params.mid ?? "");
    if (!id) throw badRequest("Invalid match.");
    const [, date, nText] = id;
    const n = Number(nText);
    const { days } = await tournament(a, eid);
    if (!days.includes(date)) throw badRequest("That day isn't part of the tournament.");
    if (n < 1 || n > MAX_SLOTS) throw badRequest(`A day has at most ${MAX_SLOTS} matches.`);
    const doc = (await getItem(keys.matches(a.teamId, eid))) as MatchDoc | undefined;
    if (!canScore(a, doc)) throw forbidden("Only coaches, coordinators, team admins and this tournament's scorekeeper can enter scores.");
    const b = parseBody(matchSchema, body);
    // Sets after the last one with a score are left off, so "25–20, 25–18, (blank)" is 2 sets.
    while (b.sets.length && !b.sets.at(-1)!.us && !b.sets.at(-1)!.them) b.sets.pop();
    const result = b.result || suggestedResult(b);
    const problem = matchProblem({ ...b, result });
    if (!problem && !result && b.format === 2 && b.sets.length === 2) throw badRequest("The sets are 1–1: pick Win or Loss.");
    if (problem) throw badRequest(problem);
    const m: Match = { date, n, format: b.format, sets: b.sets, result, ...(b.time ? { time: b.time } : {}), ...(b.court ? { court: b.court } : {}), ...(b.opponent ? { opponent: b.opponent } : {}), ...(doc?.matches?.[params.mid!]?.matchNo ? { matchNo: doc.matches[params.mid!].matchNo } : {}), ...plannedOf(doc?.matches?.[params.mid!]), updatedAt: now(), updatedBy: caller.sub };
    await ensure(a.teamId, eid);
    await ddb.send(new UpdateCommand({
      TableName: TABLE, Key: keys.matches(a.teamId, eid),
      UpdateExpression: "SET matches.#m = :m, updatedAt = :at",
      ExpressionAttributeNames: { "#m": params.mid! }, ExpressionAttributeValues: { ":m": m, ":at": now() }
    }));
    return json(200, { match: m });
  });

  /**
   * Deletes a match we play and its row (staff). Later rows that day move up, so no empty row is left
   * behind; links to them ("if we win") follow. Rows waiting on the deleted match are deleted too
   * (dependents: "delete") or kept as plain rows (dependents: "keep", the default).
   */
  r.on("POST", "/teams/{teamId}/events/{eid}/matches/{mid}/delete", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.requireFeature("matches");
    a.require("scores");
    const eid = checkId(params.eid, "event");
    if (!MATCH_ID.test(params.mid ?? "")) throw badRequest("Invalid match.");
    const { dependents } = parseBody(z.object({ dependents: z.enum(["delete", "keep"]).default("keep") }).strict(), body || "{}");
    const doc = (await getItem(keys.matches(a.teamId, eid))) as (MatchDoc & { updatedAt?: string }) | undefined;
    if (!doc?.matches?.[params.mid!]) throw notFound("That match isn't on the list any more.");
    const matches = { ...doc.matches };
    const work = { ...(doc.work ?? {}) };
    // What goes: the match, and with "delete" anything waiting on something that goes.
    const gone = new Set([params.mid!]);
    const goneWork = new Set<string>();
    for (let grew = true; grew && dependents === "delete";) {
      grew = false;
      for (const [id, m] of Object.entries(matches)) if (!gone.has(id) && m.after && gone.has(m.after)) { gone.add(id); grew = true; }
    }
    if (dependents === "delete") for (const w of Object.values(work)) if (w.after && gone.has(w.after)) goneWork.add(w.id);
    const days = new Set([...gone].map((id) => matches[id].date));
    for (const id of gone) delete matches[id];
    for (const id of goneWork) delete work[id];
    // Close up each day's rows and note where every match moved.
    const moved = new Map<string, string>();
    const slots = { ...(doc.slots ?? {}) };
    for (const date of days) {
      const before = slotsFor(doc, date);
      const left = Object.entries(matches).filter(([, m]) => m.date === date).sort(([, x], [, y]) => x.n - y.n);
      for (const [id] of left) delete matches[id];
      left.forEach(([id, m], i) => { const n = i + 1; const nid = matchId(date, n); moved.set(id, nid); matches[nid] = { ...m, n }; });
      const removed = [...gone].filter((id) => doc.matches![id].date === date).length;
      slots[date] = Math.max(before - removed, left.length);
    }
    const relink = <T extends { ifWe?: "win" | "lose"; after?: string }>(x: T): T => {
      if (!x.after) return x;
      if (gone.has(x.after)) { const { ifWe: _i, after: _a, ...rest } = x; return rest as T; }
      return moved.has(x.after) ? { ...x, after: moved.get(x.after)! } : x;
    };
    for (const [id, m] of Object.entries(matches)) matches[id] = relink(m);
    for (const [id, w] of Object.entries(work)) work[id] = relink(w);
    try {
      await ddb.send(new UpdateCommand({
        TableName: TABLE, Key: keys.matches(a.teamId, eid),
        UpdateExpression: "SET matches = :m, #w = :w, slots = :s, updatedAt = :at",
        ConditionExpression: doc.updatedAt ? "updatedAt = :was" : "attribute_not_exists(updatedAt)",
        ExpressionAttributeNames: { "#w": "work" },
        ExpressionAttributeValues: { ":m": matches, ":w": work, ":s": slots, ":at": now(), ...(doc.updatedAt ? { ":was": doc.updatedAt } : {}) }
      }));
    } catch (err) {
      if ((err as { name?: string }).name === "ConditionalCheckFailedException") throw conflict("Someone just changed this tournament's matches. Try again.");
      throw err;
    }
    return json(200, { deleted: gone.size, deletedWork: goneWork.size });
  });

  /** Clears one match back to an empty row. */
  r.on("DELETE", "/teams/{teamId}/events/{eid}/matches/{mid}", async ({ caller, params }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.requireFeature("matches");
    const eid = checkId(params.eid, "event");
    if (!MATCH_ID.test(params.mid ?? "")) throw badRequest("Invalid match.");
    const doc = (await getItem(keys.matches(a.teamId, eid))) as MatchDoc | undefined;
    if (!canScore(a, doc)) throw forbidden();
    if (doc?.matches?.[params.mid!]) {
      await ddb.send(new UpdateCommand({ TableName: TABLE, Key: keys.matches(a.teamId, eid), UpdateExpression: "REMOVE matches.#m SET updatedAt = :at", ExpressionAttributeNames: { "#m": params.mid! }, ExpressionAttributeValues: { ":at": now() } }));
    }
    return json(204, undefined);
  });

  /**
   * How many match rows a day shows (3 to start). Anyone who can enter scores can add a row; only
   * staff take one away, and never below the matches already entered that day.
   */
  r.on("PUT", "/teams/{teamId}/events/{eid}/matchslots", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.requireFeature("matches");
    const eid = checkId(params.eid, "event");
    const b = parseBody(slotsSchema, body);
    const { days } = await tournament(a, eid);
    if (!days.includes(b.date)) throw badRequest("That day isn't part of the tournament.");
    const doc = (await getItem(keys.matches(a.teamId, eid))) as MatchDoc | undefined;
    if (!canScore(a, doc)) throw forbidden();
    const shown = slotsFor(doc, b.date);
    if (b.slots < shown && !a.can("scores")) throw forbidden("Only coaches, coordinators and team admins can remove a match row.");
    const entered = Object.values(doc?.matches ?? {}).filter((m) => m.date === b.date).reduce((n, m) => Math.max(n, m.n), 0);
    if (b.slots < entered) throw badRequest("Clear the last match's score before removing its row.");
    await ensure(a.teamId, eid);
    await ddb.send(new UpdateCommand({
      TableName: TABLE, Key: keys.matches(a.teamId, eid),
      UpdateExpression: "SET slots.#d = :n, updatedAt = :at",
      ExpressionAttributeNames: { "#d": b.date }, ExpressionAttributeValues: { ":n": b.slots, ":at": now() }
    }));
    return json(200, { date: b.date, slots: b.slots });
  });

  /** Chooses the tournament's scorekeeper (a parent on the team), or none. */
  r.on("PUT", "/teams/{teamId}/events/{eid}/scorekeeper", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.require("scores");
    a.requireFeature("matches");
    const eid = checkId(params.eid, "event");
    await tournament(a, eid);
    const { sub } = parseBody(keeperSchema, body);
    if (sub) {
      const m = await getItem(keys.member(a.teamId, checkId(sub, "member")));
      if (!m || m.status !== "active" || !((m.roles as string[]) ?? []).includes("parent")) throw badRequest("The scorekeeper has to be a parent on the team.");
    }
    await ensure(a.teamId, eid);
    await ddb.send(new UpdateCommand({
      TableName: TABLE, Key: keys.matches(a.teamId, eid),
      UpdateExpression: sub ? "SET scorekeeper = :s, updatedAt = :at" : "REMOVE scorekeeper SET updatedAt = :at",
      ExpressionAttributeValues: { ...(sub ? { ":s": sub } : {}), ":at": now() }
    }));
    return json(200, { scorekeeper: sub });
  });
}

