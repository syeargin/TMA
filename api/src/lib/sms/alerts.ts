/**
 * The texts the site sends (Messaging M4, first round):
 *
 * - Confirmation: when someone turns text alerts on. Their status is "pending" until it goes.
 * - Cancelled or changed: staff tick "Text families" after cancelling or changing one date (a practice,
 *   a date of a series, a one-time event), up to two weeks out.
 * - Urgent: staff tick "Urgent: text families" on an announcement; it goes when the post goes up.
 *
 * Every text goes to the team's members who have texts on (families and staff, not whoever sent it),
 * once per number, only if the club includes text alerts, and never in quiet hours (9 PM to 6 AM in
 * the team's time zone; those go at 6:01 AM). Each counts against the club's weekly allowance.
 */
import { createHash } from "node:crypto";
import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE } from "../db.js";
import { keys } from "../keys.js";
import { getItem } from "../../api/util.js";
import { allows, getControls, isActive } from "../club-controls.js";
import { loadTeam, type Team } from "../comms/content.js";
import { getComms, zoneOf } from "../comms/planner.js";
import { buildItems, type Item } from "../comms/schedule.js";
import { localParts } from "../comms/zoned.js";
import { shortLink } from "../links.js";
import { SMS } from "../../shared/privacy.js";
import { dispatchTexts, queueText, releaseTexts, reserveTexts, smsLive, textable, textsLeft } from "./outbox.js";
import { TWO_SEGMENTS, fit, isQuiet, plain, sendAfter, whenWord } from "./text.js";

export type Change = "cancelled" | "changed";
export type TextReason = "not-live" | "club" | "nobody" | "cap" | "already" | "past";
export type TextPlan = { live: boolean; allowed: boolean; text: string; reach: number; left: number; quiet: boolean; sendsAt?: string; reason?: TextReason };
export type TextResult = { texted: number; held: boolean; reason?: TextReason };

const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 12);

export async function clubTexts(clubId: string): Promise<boolean> {
  const c = await getControls(clubId);
  return isActive(c) && allows(c, "texts");
}

/** "6:01 AM" for an instant, where the team is. */
const clock = (at: Date, zone: string) => at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: zone });

async function people(t: Team, by: string) {
  return textable(t.members.filter((m) => m.sub !== by).map((m) => m.sub));
}

/** Everything staff see before sending: the text, how many it reaches, what's left this week, and when it goes. */
async function plan(t: Team, zone: string, text: string, by: string, extra: { reason?: TextReason } = {}): Promise<TextPlan & { to: { sub: string; phone: string }[] }> {
  const live = smsLive();
  const allowed = live && (await clubTexts(t.clubId));
  const to = allowed ? await people(t, by) : [];
  const left = allowed ? await textsLeft(t.clubId, zone) : 0;
  const now = new Date();
  const quiet = isQuiet(now, zone);
  const reason: TextReason | undefined = extra.reason ?? (!live ? "not-live" : !allowed ? "club" : !to.length ? "nobody" : to.length > left ? "cap" : undefined);
  return { live, allowed, text, reach: to.length, left, quiet, ...(quiet ? { sendsAt: clock(sendAfter(now, zone), zone) } : {}), ...(reason ? { reason } : {}), to };
}

async function send(t: Team, zone: string, p: Awaited<ReturnType<typeof plan>>, kind: "cancelled" | "changed" | "urgent", dedupe: string, about: string, by: string): Promise<TextResult> {
  if (p.reason) return { texted: 0, held: false, reason: p.reason };
  if (!(await reserveTexts(t.clubId, zone, p.to.length))) return { texted: 0, held: false, reason: "cap" };
  const after = sendAfter(new Date(), zone);
  const ids: string[] = [];
  let held = false, queued = 0;
  for (const x of p.to) {
    const q = await queueText({ kind, to: x.phone, sub: x.sub, body: p.text, dedupe: `${dedupe}:${x.phone}`, teamId: t.teamId, clubId: t.clubId, by, about, sendAfter: after });
    if (q.queued) queued++;
    if (q.queued && !q.held) ids.push(q.id);
    held ||= q.held;
  }
  await releaseTexts(t.clubId, zone, p.to.length - queued);
  await dispatchTexts(ids);
  console.log(JSON.stringify({ msg: "texts queued", kind, teamId: t.teamId, people: queued, held }));
  if (!queued) return { texted: 0, held: false, reason: "already" };
  return { texted: queued, held };
}

// ---------- cancelled or changed ----------

function scheduleText(t: Team, it: Item, change: Change, zone: string, note: string): { prefix: string; body: string } {
  const when = whenWord(it.date, zone);
  const named = /^(TODAY|TOMORROW)$/.test(when) ? `${when}'s` : when;
  const what = it.kind === "practice" ? "practice" : plain(it.title).slice(0, 50) || "event";
  const time = it.time && it.time !== "Time TBD" ? it.time.replace(/ – /g, "-") : "";
  const extra = note.trim() ? ` ${note.trim()}` : "";
  const body = change === "cancelled"
    ? `${named} ${what}${time ? ` (${time})` : ""} is CANCELLED.${extra}`
    : `${named} ${what} CHANGED: now ${[time, it.location].filter(Boolean).join(", ") || "see the schedule"}.${extra}`;
  return { prefix: `Teem Hub - ${plain(t.teamName)}: `, body };
}

async function scheduleItem(t: Team, key: string, zone: string): Promise<Item | { reason: "past" } | null> {
  const it = buildItems(t.events, t.settings).find((x) => x.key === key);
  if (!it) return null;
  const today = localParts(new Date(), zone).date;
  const last = new Date(Date.parse(`${today}T12:00:00Z`) + 14 * 86400000).toISOString().slice(0, 10);
  if (it.end < today || it.date > last) return { reason: "past" };
  return it;
}

/** The text a cancelled or changed date would send, with its reach. */
export async function previewScheduleText(teamId: string, clubId: string, key: string, change: Change, note: string, by: string): Promise<TextPlan | null> {
  const zone = zoneOf(await getComms(teamId));
  const t = await loadTeam(teamId, clubId);
  const it = await scheduleItem(t, key, zone);
  if (!it) return null;
  if ("reason" in it) { const { to: _to, ...p } = await plan(t, zone, "", by, { reason: "past" }); return p; }
  const s = scheduleText(t, it, change, zone, note);
  const { to: _to, ...p } = await plan(t, zone, fit(s.prefix, s.body, "teemhub.net/l/xxxxxx"), by);
  return p;
}

/** Texts the team about one cancelled or changed date. */
export async function sendScheduleText(teamId: string, clubId: string, key: string, change: Change, note: string, by: string): Promise<TextResult | null> {
  const zone = zoneOf(await getComms(teamId));
  const t = await loadTeam(teamId, clubId);
  const it = await scheduleItem(t, key, zone);
  if (!it) return null;
  if ("reason" in it) return { texted: 0, held: false, reason: "past" };
  const s = scheduleText(t, it, change, zone, note);
  const draft = await plan(t, zone, fit(s.prefix, s.body, "teemhub.net/l/xxxxxx"), by);
  if (draft.reason) return { texted: 0, held: false, reason: draft.reason };
  const link = await shortLink(`/teams/${teamId}/schedule`);
  const text = fit(s.prefix, s.body, link);
  // The same words about the same date go once; a later change with new details sends again.
  return send(t, zone, { ...draft, text }, change, `sched:${teamId}:${key}:${change}:${hash(s.body)}`, key, by);
}

// ---------- urgent announcements ----------

async function authorName(sub: string) {
  const p = await getItem(keys.profile(sub));
  return [p?.firstName, p?.lastName].filter((x) => typeof x === "string" && x).join(" ") || "your coach";
}

function urgentText(t: Team, author: string, title: string, text: string, link: string) {
  return fit(`Teem Hub - ${plain(t.teamName)} URGENT from ${plain(author)}: `, [title.trim(), text.trim()].filter(Boolean).join(": "), link, TWO_SEGMENTS);
}

/** What an urgent text would say and reach, before posting. */
export async function previewUrgentText(teamId: string, clubId: string, title: string, text: string, by: string): Promise<TextPlan> {
  const zone = zoneOf(await getComms(teamId));
  const t = await loadTeam(teamId, clubId);
  const { to: _to, ...p } = await plan(t, zone, urgentText(t, await authorName(by), title, text, "teemhub.net/l/xxxxxx"), by);
  return p;
}

/** Texts an announcement that's up and was marked urgent. Once per post. */
export async function sendUrgentText(teamId: string, clubId: string, aid: string, by: string): Promise<TextResult> {
  const ann = await getItem(keys.announcement(teamId, aid));
  if (!ann) return { texted: 0, held: false };
  if (ann.textedAt) return { texted: 0, held: false, reason: "already" };
  const zone = zoneOf(await getComms(teamId));
  const t = await loadTeam(teamId, clubId);
  const author = await authorName(String(ann.by ?? by));
  const draft = await plan(t, zone, urgentText(t, author, String(ann.title ?? ""), String(ann.text ?? ""), "teemhub.net/l/xxxxxx"), String(ann.by ?? by));
  if (draft.reason) {
    await ddb.send(new UpdateCommand({ TableName: TABLE, Key: keys.announcement(teamId, aid), UpdateExpression: "SET textResult = :r", ExpressionAttributeValues: { ":r": draft.reason } }));
    return { texted: 0, held: false, reason: draft.reason };
  }
  await ddb.send(new UpdateCommand({ TableName: TABLE, Key: keys.announcement(teamId, aid), UpdateExpression: "SET textedAt = :a", ConditionExpression: "attribute_not_exists(textedAt)", ExpressionAttributeValues: { ":a": new Date().toISOString() } }));
  const link = await shortLink(`/teams/${teamId}`);
  const text = urgentText(t, author, String(ann.title ?? ""), String(ann.text ?? ""), link);
  const r = await send(t, zone, { ...draft, text }, "urgent", `urgent:${teamId}:${aid}`, aid, String(ann.by ?? by));
  await ddb.send(new UpdateCommand({ TableName: TABLE, Key: keys.announcement(teamId, aid), UpdateExpression: "SET textedCount = :n", ExpressionAttributeValues: { ":n": r.texted } }));
  return r;
}

// ---------- confirmation ----------

/** The confirmation text after someone turns texts on. Not held for quiet hours: they just asked for it. */
export async function sendConfirmation(sub: string, phone: string, consentAt: string): Promise<void> {
  const q = await queueText({ kind: "confirm", to: phone, sub, body: SMS.replies.confirm, dedupe: `confirm:${sub}:${phone}:${consentAt}` });
  if (q.queued) await dispatchTexts([q.id]);
}
