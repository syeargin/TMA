import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";
import { sendUrgentText } from "../../lib/sms/alerts.js";
import { ddb, TABLE } from "../../lib/db.js";
import { notifyAnnouncement } from "../../lib/comms/events.js";
import { getComms, zoneOf } from "../../lib/comms/planner.js";
import { zonedInstant } from "../../lib/comms/zoned.js";
import { annIsScheduled, syncAnnTimers } from "../../lib/announcements.js";
import { keys } from "../../lib/keys.js";
import { loadAccess } from "../context.js";
import { feedActive } from "../../lib/feed/sync.js";
import { FEED_OWNED, OVERRIDABLE } from "../../shared/feed-rules.js";
import { badRequest, conflict, forbidden, json, mapDbError, notFound, parseBody } from "../http.js";
import type { Router } from "../router.js";
import { cents, checkId, date, deleteItem, deleteMany, getItem, newId, now, optStr, putItem, queryAll, str } from "../util.js";
import { MEAL_STYLES } from "../../shared/dayplans.js";
import { attachedTo, removeEvent } from "../../lib/remove-event.js";

const parent = z.object({ name: str(120), cell: optStr(40), email: z.string().trim().max(200).optional() });
const playerSchema = z.object({
  first: str(60).min(1), last: optStr(60), jersey: optStr(10), shirt: optStr(20), town: optStr(120),
  allergies: optStr(200), refTeam: z.enum(["A", "B"]).optional(), order: z.number().int().min(0).max(999).optional(),
  parents: z.array(parent).max(4).default([])
});

/** One date of a series changed on its own ("Edit this date"). Blank fields fall back to the series. */
const occurrenceSchema = z.object({
  title: optStr(160), time: optStr(40), endTime: optStr(40), location: optStr(200), address: optStr(300), court: optStr(40), uniformColor: optStr(40), notes: optStr(2000)
});

const eventSchema = z.object({
  kind: z.enum(["tournament", "event", "deadline", "practice"]),
  title: str(160).min(1),
  date,
  endDate: date.optional(),
  time: optStr(40), location: optStr(200), city: optStr(120), division: optStr(60), website: optStr(500),
  // Street address; the site turns it (or the venue name and city) into a map link.
  address: optStr(300),
  // Practices: when it ends, which court, and which practice uniform (from the team's list).
  endTime: optStr(40), court: optStr(40), uniformColor: optStr(40),
  // Which family brings the ball cart and the volleyballs: a player id, "na" (not needed), or empty. dutyPid is the older single field.
  travel: z.boolean().default(false), dutyPid: optStr(64), cartPid: optStr(64), ballsPid: optStr(64),
  parking: optStr(500), waves: optStr(200), arrival: optStr(100), start: optStr(100), meet: optStr(300),
  uniforms: optStr(500), admissions: optStr(500), teamCode: optStr(60), scheduleLink: optStr(500), ticketHelp: optStr(500),
  foodPlan: optStr(2000), reservations: optStr(1000), notes: optStr(2000),
  hotel: optStr(200), hotelLink: optStr(500), hotelCode: optStr(100), hotelBy: optStr(60), hotelAddress: optStr(300),
  checklist: z.array(str(200)).max(60).optional(),
  // Repeating events (not tournaments): every N weeks on these weekdays (0 = Sunday) until a date.
  repeat: z.object({
    every: z.number().int().min(1).max(4).default(1),
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7).transform((d) => [...new Set(d)].sort()),
    until: date,
    skipTournaments: z.boolean().default(true)
  }).optional(),
  cancelled: z.array(date).max(400).optional(), // occurrences shown as cancelled
  skip: z.array(date).max(400).optional(),      // occurrences left out entirely
  overrides: z.record(date, occurrenceSchema).optional() // single dates edited on their own
}).refine((e) => !e.repeat || e.kind !== "tournament", "Tournaments can't repeat.")
  .refine((e) => !e.repeat || e.repeat.until >= e.date, "The series ends before it starts.")
  .refine((e) => Object.keys(e.overrides ?? {}).length <= 400, "Too many dates edited on their own.");

/** "This and following dates": the series ends the day before `from`, and `event` carries on from there. */
const splitSchema = z.object({ from: date, event: eventSchema });

const dayBefore = (d: string) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10); };

/** Turn separate events that follow a weekly pattern into one repeating event. */
const combineSchema = z.object({
  eids: z.array(z.string()).min(2).max(150),
  repeat: z.object({
    every: z.number().int().min(1).max(4),
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    until: date,
    skipTournaments: z.boolean().default(true)
  }),
  skip: z.array(date).max(400).default([])
});

const refGroupsSchema = z.object({ groups: z.record(z.string(), z.enum(["A", "B"])) });
const refjobsSchema = z.object({
  assign: z.record(z.string(), z.object({ s1: optStr(20), s2: optStr(20), s3: optStr(20) }))
});
const agendaSchema = z.object({
  note: optStr(1000),
  days: z.array(z.object({ label: str(100), items: z.array(z.object({ what: str(300), where: optStr(500), who: optStr(200) })).max(60) })).max(10)
});
const mealSchema = z.object({
  day: date.optional(), meal: str(60).min(1), time: optStr(40), plan: optStr(1000), costCents: cents.default(0),
  claimedBy: z.string().max(64).nullable().optional(),
  // Day plans (shared/dayplans.ts): how the meal happens, and the details for a delivered or court meal.
  style: z.enum(MEAL_STYLES).optional(), vendor: optStr(80), orderLink: optStr(500), orderBy: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/).optional(),
  address: optStr(300), headcount: z.number().int().min(0).max(200).optional(), familyOrders: z.boolean().optional(),
  optional: z.boolean().optional(), fromPlan: z.boolean().optional()
}).refine((m) => !m.orderLink || /^https:\/\//i.test(m.orderLink), "The group order link needs to start with https://.");
const claimSchema = z.object({ pid: str(64).min(1) });
/** Local date and time in the team's time zone, "2026-12-08T07:00". */
const localTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Use a date and time.");
/**
 * An announcement. Leaving out title, pinned, publishAt or downAt keeps what's saved (a pin toggle sends
 * only text and pinned); null clears publishAt or downAt. email: on a post that goes up now, email it now;
 * on a scheduled one, email it when it goes up.
 */
const announcementSchema = z.object({
  title: optStr(80),
  text: str(4000).min(1),
  pinned: z.boolean().optional(),
  /** "Also email the team" (Messaging M2b). */
  email: z.boolean().default(false),
  /** "Urgent: text families" (Messaging M4): texts the post when it goes up. Left out keeps what was chosen. */
  urgent: z.boolean().optional(),
  /** Goes up then. Left out keeps the saved time; null (or a time already passed) goes up now. */
  publishAt: localTime.nullable().optional(),
  /** Comes down then, to Past posts. null: stays up. */
  downAt: localTime.nullable().optional()
});
const taskSchema = z.object({ title: str(200).min(1), desc: optStr(1000), owner: optStr(120), status: z.enum(["To do", "In progress", "Done", "N/A"]).default("To do"), order: z.number().int().min(0).max(9999).optional() });

export function contentRoutes(r: Router) {
  // ---------- roster ----------
  r.on("PUT", "/teams/{teamId}/players/{pid}", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.require("roster");
    const pid = checkId(params.pid, "player");
    const { parents, ...player } = parseBody(playerSchema, body);
    const at = now();
    await putItem({ ...keys.player(a.teamId, pid), type: "Player", ...player, updatedAt: at, updatedBy: caller.sub });
    await putItem({ ...keys.contacts(a.teamId, pid), type: "Contacts", parents, updatedAt: at });
    return json(200, { pid });
  });

  r.on("DELETE", "/teams/{teamId}/players/{pid}", async ({ caller, params }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.require("roster");
    const pid = checkId(params.pid, "player");
    await deleteMany([keys.player(a.teamId, pid), keys.contacts(a.teamId, pid), keys.family(a.teamId, pid)]);
    // Their practice attendance goes with them.
    const att = await queryAll({ KeyConditionExpression: "PK = :p AND begins_with(SK, :a)", ExpressionAttributeValues: { ":p": `TEAM#${a.teamId}`, ":a": "ATT#" }, ProjectionExpression: "PK, SK, marks" });
    for (const r of att.filter((x) => (x.marks as Record<string, unknown> | undefined)?.[pid])) {
      await ddb.send(new UpdateCommand({ TableName: TABLE, Key: { PK: String(r.PK), SK: String(r.SK) }, UpdateExpression: "REMOVE marks.#p", ExpressionAttributeNames: { "#p": pid } }));
    }
    return json(204, undefined);
  });

  // ---------- events ----------
  r.on("PUT", "/teams/{teamId}/events/{eid}", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.require("schedule");
    const eid = checkId(params.eid, "event");
    const ev = parseBody(eventSchema, body) as z.infer<typeof eventSchema> & Record<string, unknown>;
    if (!ev.repeat) delete ev.overrides; // only a series has dates of its own
    // From the club's calendar (calendar feed sync): the feed's fields stay as the feed has them while
    // it syncs; the team's own fields change as usual. Picking another type sticks.
    const old = await getItem(keys.event(a.teamId, eid));
    const fromFeed: Record<string, unknown> = {};
    if (old?.src) {
      if (ev.repeat) throw badRequest("Events from the club's calendar can't repeat. Each date comes from the calendar on its own.");
      const s = { ...(old.src as Record<string, unknown>) };
      if (ev.kind !== old.kind) s.kindSet = true;
      if (await feedActive(a.teamId, a.features)) {
        for (const k of FEED_OWNED) { if (old[k] !== undefined) (ev as Record<string, unknown>)[k] = old[k]; else delete ev[k]; }
      } else {
        // Syncing is off: time, place and court edits are kept as overrides, so turning it back on doesn't undo them.
        const ov = { ...((s.ov ?? {}) as Record<string, string>) }, base = { ...((s.ovBase ?? {}) as Record<string, string>) };
        for (const k of OVERRIDABLE) {
          const now = String(ev[k] ?? ""), was = String(old[k] ?? "");
          if (now === was) continue;
          if (!(k in ov)) base[k] = was;
          if (now === base[k]) { delete ov[k]; delete base[k]; } else ov[k] = now;
        }
        if (Object.keys(ov).length) { s.ov = ov; s.ovBase = base; } else { delete s.ov; delete s.ovBase; }
      }
      // The editor has no way to cancel a one-time event: the calendar's cancellation stays.
      if (old.cancelled) ev.cancelled = old.cancelled as string[]; else delete ev.cancelled;
      fromFeed.src = s;
    }
    await putItem({
      ...keys.event(a.teamId, eid), type: "Event", ...ev, ...fromFeed,
      GSI2PK: `TEAM#${a.teamId}#CAL`, GSI2SK: `${ev.date}#${eid}`,
      updatedAt: now(), updatedBy: caller.sub
    });
    return json(200, { eid });
  });

  r.on("POST", "/teams/{teamId}/events/combine", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.require("schedule");
    const b = parseBody(combineSchema, body);
    const eids = [...new Set(b.eids.map((e) => checkId(e, "event")))];
    const events = await Promise.all(eids.map((eid) => getItem(keys.event(a.teamId, eid))));
    if (events.some((e) => !e)) throw notFound("One of those events no longer exists. Refresh and try again.");
    const evs = (events as Record<string, unknown>[]).map((e, i): Record<string, unknown> & { eid: string } => ({ ...e, eid: eids[i] }))
      .sort((x, y) => String(x.date).localeCompare(String(y.date)));
    if (evs.some((e) => e.kind === "tournament" || e.repeat)) throw badRequest("Only separate one-time events can be combined.");
    if (evs.some((e) => e.src)) throw badRequest("Events from the club's calendar can't be combined: each date comes from the calendar on its own.");
    const first = evs[0];
    const seriesId = first.eid;
    const { PK: _pk, SK: _sk, eid: _e, GSI2PK: _g1, GSI2SK: _g2, updatedAt: _u, updatedBy: _ub, ...base } = first;
    const days = [...new Set(b.repeat.days)].sort();
    await putItem({
      ...keys.event(a.teamId, seriesId), ...base, type: "Event",
      repeat: { ...b.repeat, days }, skip: b.skip, cancelled: [],
      GSI2PK: `TEAM#${a.teamId}#CAL`, GSI2SK: `${first.date}#${seriesId}`,
      updatedAt: now(), updatedBy: caller.sub
    });
    // Move families' availability answers onto the series dates, then remove the old one-time events.
    const moves = evs.map((e) => [e.eid, `${seriesId}-${e.date}`] as const);
    const families = await queryAll({
      KeyConditionExpression: "PK = :p AND begins_with(SK, :f)",
      ExpressionAttributeValues: { ":p": `TEAM#${a.teamId}`, ":f": "FAMILY#" }
    });
    let moved = 0;
    for (const f of families) {
      const rsvp = (f.rsvp ?? {}) as Record<string, unknown>;
      if (!moves.some(([from]) => rsvp[from])) continue;
      const next = { ...rsvp };
      for (const [from, to] of moves) if (next[from]) { next[to] = next[from]; delete next[from]; moved++; }
      await ddb.send(new UpdateCommand({ TableName: TABLE, Key: { PK: String(f.PK), SK: String(f.SK) },
        UpdateExpression: "SET rsvp = :r", ExpressionAttributeValues: { ":r": next } }));
    }
    await deleteMany(evs.slice(1).map((e) => keys.event(a.teamId, e.eid)));
    return json(200, { eid: seriesId, combined: evs.length, answersMoved: moved });
  });

  /**
   * "This and following dates": the series stops the day before `from`, and a new series (with whatever changed)
   * carries on. Cancelled dates, dates edited on their own, and families' answers from `from` on move to the new one.
   */
  r.on("POST", "/teams/{teamId}/events/{eid}/split", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.require("schedule");
    const eid = checkId(params.eid, "event");
    const { from, event: next } = parseBody(splitSchema, body);
    const old = await getItem(keys.event(a.teamId, eid));
    if (!old) throw notFound("That event no longer exists. Refresh and try again.");
    const rep = old.repeat as { every: number; days: number[]; until: string; skipTournaments?: boolean } | undefined;
    if (!rep) throw badRequest("Only a repeating event can be split.");
    if (from <= String(old.date)) throw badRequest("That's the first date of the series. Edit the whole series instead.");
    if (from > rep.until) throw badRequest("That date is after the series ends.");
    if (next.date < from) throw badRequest("The new series can't start before the date you're changing from.");

    const newEid = newId("e");
    const later = (d: string) => d >= from;
    const pick = (list: unknown) => ((list as string[] | undefined) ?? []);
    const oldOverrides = (old.overrides ?? {}) as Record<string, unknown>;
    const at = now();
    const { PK: _pk, SK: _sk, GSI2PK: _g1, GSI2SK: _g2, updatedAt: _u, updatedBy: _ub, ...oldRest } = old;
    const first: Record<string, unknown> = {
      ...oldRest, repeat: { ...rep, until: dayBefore(from) },
      cancelled: pick(old.cancelled).filter((d) => !later(d)), skip: pick(old.skip).filter((d) => !later(d)),
      overrides: Object.fromEntries(Object.entries(oldOverrides).filter(([d]) => !later(d)))
    };
    const second: Record<string, unknown> = {
      ...next,
      cancelled: [...new Set([...pick(next.cancelled), ...pick(old.cancelled).filter(later)])],
      skip: [...new Set([...pick(next.skip), ...pick(old.skip).filter(later)])],
      overrides: { ...Object.fromEntries(Object.entries(oldOverrides).filter(([d]) => later(d))), ...(next.overrides ?? {}) }
    };
    if (!next.repeat) { delete second.overrides; delete second.cancelled; delete second.skip; }
    await putItem({ ...keys.event(a.teamId, eid), ...first, type: "Event", GSI2PK: `TEAM#${a.teamId}#CAL`, GSI2SK: `${first.date}#${eid}`, updatedAt: at, updatedBy: caller.sub });
    await putItem({ ...keys.event(a.teamId, newEid), ...second, type: "Event", GSI2PK: `TEAM#${a.teamId}#CAL`, GSI2SK: `${next.date}#${newEid}`, updatedAt: at, updatedBy: caller.sub });

    // Answers are keyed "<eid>-<date>" (or the bare new id when the rest is a single date).
    const families = await queryAll({ KeyConditionExpression: "PK = :p AND begins_with(SK, :f)", ExpressionAttributeValues: { ":p": `TEAM#${a.teamId}`, ":f": "FAMILY#" } });
    const keyRe = new RegExp(`^${eid.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-(\\d{4}-\\d{2}-\\d{2})$`);
    let moved = 0;
    for (const f of families) {
      const rsvp = (f.rsvp ?? {}) as Record<string, unknown>;
      const moves = Object.keys(rsvp).map((k) => [k, keyRe.exec(k)?.[1]] as const).filter(([, d]) => d && later(d) && (next.repeat || d === next.date));
      if (!moves.length) continue;
      const out = { ...rsvp };
      for (const [k, d] of moves) { out[next.repeat ? `${newEid}-${d}` : newEid] = out[k]; delete out[k]; moved++; }
      await ddb.send(new UpdateCommand({ TableName: TABLE, Key: { PK: String(f.PK), SK: String(f.SK) }, UpdateExpression: "SET rsvp = :r", ExpressionAttributeValues: { ":r": out } }));
    }
    return json(200, { eid: newEid, answersMoved: moved });
  });

  r.on("DELETE", "/teams/{teamId}/events/{eid}", async ({ caller, params }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.require("schedule");
    const eid = checkId(params.eid, "event");
    const ev = await getItem(keys.event(a.teamId, eid));
    // From the club's calendar: only once an admin has cancelled it as gone from there (the review list).
    if (ev?.src && !(ev.src as { gone?: boolean }).gone && (await feedActive(a.teamId, a.features))) throw conflict("This event comes from the club's calendar, so it can't be deleted here. If it's gone from the club's schedule, Teem Hub asks an admin what to do; to stop importing events like it, change the feed's rules.", "feed_event");
    await removeEvent(a.teamId, eid);
    console.log(JSON.stringify({ msg: "event removed", teamId: a.teamId, eid, by: caller.sub, fromFeed: !!ev?.src }));
    return json(204, undefined);
  });

  /** What removing an event would take with it: answers, meals, matches, ref jobs, day plan, attendance. */
  r.on("GET", "/teams/{teamId}/events/{eid}/attached", async ({ caller, params }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.require("schedule");
    return json(200, await attachedTo(a.teamId, checkId(params.eid, "event")));
  });

  /** Split the roster into ref job groups A and B. Only touches each player's refTeam. */
  r.on("PUT", "/teams/{teamId}/refgroups", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.require("refjobs");
    a.requireFeature("refjobs");
    const { groups } = parseBody(refGroupsSchema, body);
    const entries = Object.entries(groups);
    if (entries.length > 40) throw badRequest("Too many players.");
    for (const [pid, group] of entries) {
      checkId(pid, "player");
      try {
        await ddb.send(new UpdateCommand({
          TableName: TABLE, Key: keys.player(a.teamId, pid),
          UpdateExpression: "SET refTeam = :g, updatedAt = :at, updatedBy = :by",
          ConditionExpression: "attribute_exists(PK)",
          ExpressionAttributeValues: { ":g": group, ":at": now(), ":by": caller.sub }
        }));
      } catch (e) { mapDbError(e, `Player ${pid} isn't on this team.`); }
    }
    return json(200, { groups });
  });

  r.on("PUT", "/teams/{teamId}/events/{eid}/refjobs", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.require("refjobs");
    a.requireFeature("refjobs");
    const eid = checkId(params.eid, "event");
    const b = parseBody(refjobsSchema, body);
    await putItem({ ...keys.refjobs(a.teamId, eid), type: "RefJobs", ...b, updatedAt: now(), updatedBy: caller.sub });
    return json(200, { eid });
  });

  r.on("PUT", "/teams/{teamId}/events/{eid}/agenda", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    if (!a.can("schedule") && !a.can("meals")) throw forbidden();
    a.requireFeature("travel");
    const eid = checkId(params.eid, "event");
    const b = parseBody(agendaSchema, body);
    await putItem({ ...keys.agenda(a.teamId, eid), type: "Agenda", ...b, updatedAt: now(), updatedBy: caller.sub });
    return json(200, { eid });
  });

  // ---------- meals ----------
  r.on("PUT", "/teams/{teamId}/events/{eid}/meals/{mid}", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.require("meals");
    a.requireFeature("meals");
    const eid = checkId(params.eid, "event"), mid = checkId(params.mid, "meal");
    const m = parseBody(mealSchema, body);
    const existing = await getItem(keys.meal(a.teamId, eid, mid));
    const claimedBy = m.claimedBy === undefined ? (existing?.claimedBy ?? null) : m.claimedBy || null;
    // Kept across edits: families' "I've added my order" marks, and when the group order link went up.
    const keep = existing ? Object.fromEntries(["orders", "linkAt", "claimedAt", "claimedBySub", "planDay"].filter((k) => existing[k] !== undefined).map((k) => [k, existing[k]])) : {};
    const linkAt = m.orderLink && m.orderLink !== existing?.orderLink ? now() : keep.linkAt;
    await putItem({ ...keys.meal(a.teamId, eid, mid), type: "Meal", ...keep, ...m, claimedBy, ...(linkAt && m.orderLink ? { linkAt } : {}), updatedAt: now(), updatedBy: caller.sub });
    return json(200, { mid });
  });

  r.on("DELETE", "/teams/{teamId}/events/{eid}/meals/{mid}", async ({ caller, params }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.require("meals");
    a.requireFeature("meals");
    await deleteItem(keys.meal(a.teamId, checkId(params.eid, "event"), checkId(params.mid, "meal")));
    return json(204, undefined);
  });

  r.on("POST", "/teams/{teamId}/events/{eid}/meals/{mid}/claim", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.requireFeature("meals");
    const { pid } = parseBody(claimSchema, body);
    if (!a.isParentOf(pid) && !a.can("meals")) throw forbidden("You can only sign up your own family.");
    const key = keys.meal(a.teamId, checkId(params.eid, "event"), checkId(params.mid, "meal"));
    try {
      await ddb.send(new UpdateCommand({
        TableName: TABLE, Key: key,
        UpdateExpression: "SET claimedBy = :pid, claimedAt = :at, claimedBySub = :sub",
        ConditionExpression: "attribute_exists(PK) AND (attribute_not_exists(claimedBy) OR claimedBy = :null)",
        ExpressionAttributeValues: { ":pid": pid, ":at": now(), ":sub": caller.sub, ":null": null }
      }));
    } catch (e) { mapDbError(e, "Another family already took this meal."); }
    return json(200, { claimedBy: pid });
  });

  r.on("DELETE", "/teams/{teamId}/events/{eid}/meals/{mid}/claim", async ({ caller, params }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.requireFeature("meals");
    const key = keys.meal(a.teamId, checkId(params.eid, "event"), checkId(params.mid, "meal"));
    const meal = await getItem(key);
    if (!meal) throw notFound("That meal doesn't exist.");
    if (!meal.claimedBy) throw conflict("Nobody has claimed this meal.");
    if (!a.isParentOf(String(meal.claimedBy)) && !a.can("meals")) throw forbidden("Only that family or a food coordinator can release this meal.");
    await ddb.send(new UpdateCommand({ TableName: TABLE, Key: key, UpdateExpression: "SET claimedBy = :null REMOVE claimedAt, claimedBySub", ExpressionAttributeValues: { ":null": null } }));
    return json(200, { claimedBy: null });
  });

  // ---------- announcements & tasks ----------
  r.on("PUT", "/teams/{teamId}/announcements/{aid}", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.require("announce");
    const aid = checkId(params.aid, "announcement");
    const { email, urgent, publishAt, downAt, ...b } = parseBody(announcementSchema, body);
    const existing = await getItem(keys.announcement(a.teamId, aid));
    const tz = zoneOf(await getComms(a.teamId));
    const toUtc = (local: string) => zonedInstant(local.slice(0, 10), local.slice(11), tz).toISOString();
    const nowMs = Date.now();
    const wasScheduled = !!existing && annIsScheduled(existing, nowMs);
    // Only a post that isn't up yet can be (re)scheduled; once up, its go-up time stays as it was.
    let up = existing && !wasScheduled ? (existing.publishAt as string | undefined) : publishAt === undefined ? (existing?.publishAt as string | undefined) : publishAt === null ? undefined : toUtc(publishAt);
    if (up && Date.parse(up) <= nowMs + 30_000 && (!existing || wasScheduled)) up = undefined; // already passed: up now
    const scheduled = !!up && Date.parse(up) > nowMs;
    const down = downAt === undefined ? (existing?.downAt as string | undefined) : downAt === null ? undefined : toUtc(downAt);
    if (down && Date.parse(down) <= Math.max(nowMs, up ? Date.parse(up) : 0)) throw badRequest("The take-down time needs to be after it goes up.");
    // Its date is when it goes up: a scheduled post's, or now for one that goes up now.
    const at = scheduled ? up! : existing && !wasScheduled ? String(existing.at ?? now()) : now();
    const keep = {
      ...(existing?.emailedAt ? { emailedAt: existing.emailedAt, emailedBy: existing.emailedBy } : {}),
      ...(existing?.textedAt ? { textedAt: existing.textedAt, textedCount: existing.textedCount } : {})
    };
    const textIt = urgent ?? !!existing?.urgent;
    const item = { ...keys.announcement(a.teamId, aid), type: "Announcement", text: b.text,
      title: b.title !== undefined ? b.title || undefined : existing?.title, pinned: b.pinned ?? !!existing?.pinned,
      publishAt: up, downAt: down, emailOnPublish: scheduled ? email : undefined, urgent: textIt || undefined,
      ...keep, by: existing?.by ?? caller.sub, at, GSI2PK: `TEAM#${a.teamId}#ANN`, GSI2SK: `${at}#${aid}`, updatedAt: now() };
    await putItem(item);
    await syncAnnTimers(a.teamId, aid, existing, item, nowMs);
    // Texted once, when it goes up: now, or at its time (lib/announcements.ts).
    const texts = textIt && !scheduled && !existing?.textedAt ? await sendUrgentText(a.teamId, a.clubId, aid, caller.sub) : undefined;
    const textOut = texts ? { texted: texts.texted, textHeld: texts.held, ...(texts.reason ? { textReason: texts.reason } : {}) } : {};
    if (!email || scheduled) return json(200, { aid, scheduled, ...textOut });
    const sent = await notifyAnnouncement(a.teamId, a.clubId, aid, caller.sub);
    return json(200, { aid, scheduled, ...sent, ...textOut });
  });

  r.on("DELETE", "/teams/{teamId}/announcements/{aid}", async ({ caller, params }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.require("announce");
    const aid = checkId(params.aid, "announcement");
    const existing = await getItem(keys.announcement(a.teamId, aid));
    await deleteItem(keys.announcement(a.teamId, aid));
    await syncAnnTimers(a.teamId, aid, existing, undefined);
    return json(204, undefined);
  });

  r.on("PUT", "/teams/{teamId}/tasks/{kid}", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.require("tasks");
    a.requireFeature("tasks");
    const kid = checkId(params.kid, "task");
    await putItem({ ...keys.task(a.teamId, kid), type: "Task", ...parseBody(taskSchema, body), updatedAt: now(), updatedBy: caller.sub });
    return json(200, { kid });
  });

  r.on("DELETE", "/teams/{teamId}/tasks/{kid}", async ({ caller, params }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.require("tasks");
    a.requireFeature("tasks");
    await deleteItem(keys.task(a.teamId, checkId(params.kid, "task")));
    return json(204, undefined);
  });
}
