/**
 * Send now: an admin sends any scheduled message right away, to everyone it would go to, each with their
 * own content, just as the planner would. Also the "Recently sent" log that scheduled sends write too.
 */
import { GetCommand, PutCommand, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE } from "../db.js";
import { effective, MESSAGES, type TeamComms } from "../../shared/messages.js";
import { recipients, type Member, type Team } from "./content.js";
import { emailOf, occurrences, sends, send, zoneOf, type Planned } from "./planner.js";
import { audienceFor, targets, type Target } from "./reminders.js";
import { localParts } from "./zoned.js";

/** One manual send per message and target per hour. */
export const SEND_NOW_GAP_MS = 60 * 60_000;
const LOG_DAYS = 30;
const RUN_DAYS = 45;
const runKey = (key: string) => key.replace(":", "#");

export type ManualTarget = { key: string; label: string; date: string; target?: Target; scheduledAt?: string; scheduledKey?: string };

/** What an admin can send now for a message: the week, an upcoming tournament, the next dates, a due date. */
export function manualTargets(t: Team, c: TeamComms | null, msg: Planned, now = new Date()): ManualTarget[] {
  const today = localParts(now, zoneOf(c)).date;
  // As if it were on, so a message that's off can still be sent once.
  const on = { ...c, messages: { ...c?.messages, [msg]: { ...c?.messages?.[msg], on: true } } } as TeamComms;
  const e = effective(msg, on)!;
  if (msg === "weekly" || msg === "staffDigest") {
    const next = sends(msg, c) ? occurrences(c, now, 8).find((o) => o.msg === msg && o.sendAt > now) : undefined;
    return [{
      key: next?.key ?? `${msg}:${today}`, label: msg === "weekly" ? "This week" : "This week's digest", date: today,
      ...(next ? { scheduledAt: next.sendAt.toISOString(), scheduledKey: next.key } : {})
    }];
  }
  const itemEnd = (eid?: string) => t.items.find((i) => i.eid === eid)?.end ?? "";
  const scheduled = new Map(occurrences(c, now, 120, t).filter((o) => o.msg === msg).map((o) => [o.key, o]));
  return targets(t, msg, e)
    .filter((x) => (msg === "packet" ? itemEnd(x.eid) >= today : msg === "availability" ? x.sendDate >= today || (x.itemKeys ?? []).some((k) => (t.items.find((i) => i.key === k)?.date ?? "") >= today) : (x.due ?? "") >= addDaysIso(today, -30)))
    .slice(0, 8)
    .map((x) => {
      const s = scheduled.get(x.key);
      return { key: x.key, label: x.label, date: today, target: { ...x, sendDate: today }, ...(s && s.sendAt > now ? { scheduledAt: s.sendAt.toISOString(), scheduledKey: s.key } : {}) };
    });
}
const addDaysIso = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

/** Everyone the message is for by role, before each person's own choices. */
function byRole(t: Team, msg: Planned, audience: Record<string, boolean>): Member[] {
  const open = { ...t, members: t.members.map((m) => ({ ...m, notifyOff: [] })) };
  if (msg === "weekly" || msg === "staffDigest") return recipients(open, msg, audience);
  if (msg === "packet") return audienceFor(open, msg, audience);
  return audienceFor(open, msg, { parent: audience.parent });
}

export const nameOf = (t: Team, m: Member) => {
  const player = m.pid ? String(t.players.find((p) => p.pid === m.pid)?.first ?? "") : "";
  if (m.firstName && player) return `${m.firstName} (${player}'s family)`;
  return m.firstName || (player ? `${player}'s family` : "A staff member");
};

/** Who got this send already (scheduled or by hand). */
export async function sentTo(teamId: string, key: string): Promise<Set<string>> {
  const got = await ddb.send(new GetCommand({ TableName: TABLE, Key: { PK: `RUN#${teamId}`, SK: `sent#${runKey(key)}` } }));
  return new Set((got.Item?.subs as Set<string> | string[] | undefined) ?? []);
}

/** Who it would go to, who's left out and why, and who already has it. */
export async function plan(t: Team, c: TeamComms | null, msg: Planned, target: ManualTarget) {
  const e = effective(msg, { ...c, messages: { ...c?.messages, [msg]: { ...c?.messages?.[msg], on: true } } } as TeamComms)!;
  const all = byRole(t, msg, e.audience);
  const already = await sentTo(t.teamId, target.key);
  const going: Member[] = [], off: string[] = [], noEmail: string[] = [];
  for (const m of all) {
    const real = t.members.find((x) => x.sub === m.sub)!;
    if (real.notifyOff.includes(msg) || real.notifyOff.includes("all")) off.push(nameOf(t, m));
    else if (!(await emailOf(real))) noEmail.push(nameOf(t, m));
    else going.push(real);
  }
  return {
    reach: going.length, already: going.filter((m) => already.has(m.sub)).length,
    leftOut: { off, noEmail },
    scheduledAt: target.scheduledAt ?? null, scheduledKey: target.scheduledKey ?? null,
    sentBefore: already.size > 0
  };
}

/** Holds the hour: false if this message and target were sent by hand in the past hour. */
async function hold(teamId: string, key: string): Promise<boolean> {
  try {
    await ddb.send(new PutCommand({
      TableName: TABLE, ConditionExpression: "attribute_not_exists(PK) OR #at < :cut", ExpressionAttributeNames: { "#at": "at" },
      ExpressionAttributeValues: { ":cut": new Date(Date.now() - SEND_NOW_GAP_MS).toISOString() },
      Item: { PK: `RUN#${teamId}`, SK: `manual#${runKey(key)}`, type: "CommsRun", at: new Date().toISOString(), ttl: Math.floor(Date.now() / 1000) + 2 * 86400 }
    }));
    return true;
  } catch (err) {
    if ((err as { name?: string }).name === "ConditionalCheckFailedException") return false;
    throw err;
  }
}

/** Records who a send reached, for "already sent" and Only people who haven't had it. */
export async function recordSent(teamId: string, key: string, subs: string[]) {
  if (!subs.length) return;
  await ddb.send(new UpdateCommand({
    TableName: TABLE, Key: { PK: `RUN#${teamId}`, SK: `sent#${runKey(key)}` },
    UpdateExpression: "ADD subs :s SET #t = :type, #ttl = :ttl", ExpressionAttributeNames: { "#t": "type", "#ttl": "ttl" },
    ExpressionAttributeValues: { ":s": new Set(subs), ":type": "CommsSent", ":ttl": Math.floor(Date.now() / 1000) + RUN_DAYS * 86400 }
  }));
}

export type LogEntry = { at: string; msg: string; label: string; queued: number; manual: boolean; by?: string; byName?: string; note?: string };

/** One line in "Recently sent". */
export async function logSend(teamId: string, entry: Omit<LogEntry, "at">) {
  const at = new Date().toISOString();
  await ddb.send(new PutCommand({
    TableName: TABLE,
    Item: { PK: `TEAM#${teamId}`, SK: `COMMSLOG#${at}#${Math.random().toString(36).slice(2, 6)}`, type: "CommsLog", at, ...entry, ttl: Math.floor(Date.now() / 1000) + LOG_DAYS * 86400 }
  }));
}

export async function recentSends(teamId: string, limit = 15): Promise<LogEntry[]> {
  const r = await ddb.send(new QueryCommand({
    TableName: TABLE, KeyConditionExpression: "PK = :p AND begins_with(SK, :s)", ScanIndexForward: false, Limit: limit,
    ExpressionAttributeValues: { ":p": `TEAM#${teamId}`, ":s": "COMMSLOG#" }
  }));
  return (r.Items ?? []).map((i) => ({
    at: String(i.at), msg: String(i.msg), label: String(i.label), queued: Number(i.queued ?? 0), manual: !!i.manual,
    ...(i.byName ? { byName: String(i.byName) } : {}), ...(i.note ? { note: String(i.note) } : {})
  }));
}

export class TooSoon extends Error {}

/** Sends it now. Returns how many emails went. */
export async function sendNow(
  t: Team, c: TeamComms | null, msg: Planned, target: ManualTarget,
  opts: { onlyNew: boolean; updated: boolean; skipNext: boolean; by: string; byName: string }
): Promise<{ queued: number; empty: number }> {
  if (!(await hold(t.teamId, target.key))) throw new TooSoon();
  // As if it were on, so it can be sent once even while off or paused.
  const on = { ...c, messages: { ...c?.messages, [msg]: { ...c?.messages?.[msg], on: true } } } as TeamComms;
  const skipSubs = opts.onlyNew ? await sentTo(t.teamId, target.key) : undefined;
  // A packet sent early stands in for the scheduled one: claim it so it isn't sent again.
  if (msg === "packet" || (opts.skipNext && target.scheduledKey)) {
    await ddb.send(new PutCommand({
      TableName: TABLE, ConditionExpression: "attribute_not_exists(PK)",
      Item: { PK: `RUN#${t.teamId}`, SK: runKey(target.scheduledKey ?? target.key), type: "CommsRun", at: new Date().toISOString(), manual: true, ttl: Math.floor(Date.now() / 1000) + RUN_DAYS * 86400 }
    })).catch((err) => { if ((err as { name?: string }).name !== "ConditionalCheckFailedException") throw err; });
  }
  const stamp = new Date().toISOString().slice(0, 13);
  const o = { msg, date: target.date, key: `manual-${stamp}:${target.key}`, target: target.target };
  const r = await send(t.teamId, t.clubId, o, on, t, { ...(opts.updated ? { subjectPrefix: "Updated: " } : {}), ...(skipSubs ? { skipSubs } : {}) });
  await recordSent(t.teamId, target.key, r.subs);
  await logSend(t.teamId, { msg, label: `${MESSAGES[msg].label}${target.label && msg !== "weekly" && msg !== "staffDigest" ? ` · ${target.label.replace(/^[^:]+: /, "")}` : ""}`, queued: r.queued, manual: true, by: opts.by, byName: opts.byName });
  return { queued: r.queued, empty: r.empty };
}
