/**
 * Sending texts (Messaging M4). Like email (lib/mail/outbox.ts): a route queues one record per text per
 * person, whose id comes from a dedupe key, so the same text is only queued once; the sender (a separate
 * Lambda in AWS, inline in tests and the local preview) sends it through AWS End User Messaging.
 *
 * - Records live in TEXT#<id> and DynamoDB deletes them after 90 days (privacy notice).
 * - A text due in quiet hours waits in TEXTQ (sorted by when it may go); the 15-minute job and the
 *   sender hand it over at 6:01 AM.
 * - The sender checks, just before each text, that the person still has texts on at that number.
 * - The toll-free number sends about 3 texts a second, so the sender paces itself and retries when
 *   it's throttled.
 * - A weekly cap per club keeps one busy week from using up the month's spending limit.
 */
import { createHash } from "node:crypto";
import { BatchGetCommand, PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { PinpointSMSVoiceV2Client, SendTextMessageCommand } from "@aws-sdk/client-pinpoint-sms-voice-v2";
import { ddb, TABLE } from "../db.js";
import { keys } from "../keys.js";
import { deleteMany, getItem, queryAll } from "../../api/util.js";
import { RETENTION } from "../../shared/privacy.js";
import { localParts } from "../comms/zoned.js";

export type TextKind = "confirm" | "cancelled" | "changed" | "urgent";
export type TextStatus = "queued" | "held" | "sending" | "sent" | "failed" | "skipped";

/** Texting is live once the stack names the toll-free number (SMS_ORIGINATION, its phone-… id). */
export const smsLive = () => !!process.env.SMS_ORIGINATION || process.env.SMS_TRANSPORT === "memory";
export const textKey = (id: string) => ({ PK: `TEXT#${id}`, SK: "META" });
export const heldKey = (at: string, id: string) => ({ PK: "TEXTQ", SK: `${at}#${id}` });
/** Who has a number, so a STOP or UNSTOP reply finds them. */
export const phoneKey = (phone: string, sub: string) => ({ PK: `SMSPHONE#${phone}`, SK: `USER#${sub}` });
export const weekKey = (clubId: string, sunday: string) => ({ PK: `RUN#CLUB#${clubId}`, SK: `texts-week#${sunday}` });

/** Texts a club can send in a week (Sunday to Saturday). */
export const weeklyCap = () => Number(process.env.SMS_WEEKLY_CAP) || 250;

const textId = (dedupe: string) => createHash("sha256").update(dedupe).digest("hex").slice(0, 32);
const isConditional = (e: unknown) => (e as { name?: string })?.name === "ConditionalCheckFailedException";
const ttl = () => Math.floor(Date.now() / 1000) + RETENTION.deliveryDays * 86400;

export type QueueText = {
  kind: TextKind; to: string; sub: string; body: string;
  /** Same key, same text: queuing twice sends once. */
  dedupe: string;
  teamId?: string; clubId?: string; by?: string;
  /** What it's about: an event's date key, an announcement id. */
  about?: string;
  /** Not before then (quiet hours). */
  sendAfter?: Date;
};

/** Records the text. Returns its id and whether it was new; a text for later waits in TEXTQ. */
export async function queueText(q: QueueText): Promise<{ id: string; queued: boolean; held: boolean }> {
  const id = textId(q.dedupe);
  const at = new Date();
  const later = !!q.sendAfter && q.sendAfter.getTime() > at.getTime() + 30_000;
  const sendAfter = (later ? q.sendAfter! : at).toISOString();
  try {
    await ddb.send(new PutCommand({
      TableName: TABLE, ConditionExpression: "attribute_not_exists(PK)",
      Item: {
        ...textKey(id), type: "Text", id, kind: q.kind, to: q.to, sub: q.sub, body: q.body, status: later ? "held" : "queued",
        teamId: q.teamId, clubId: q.clubId, by: q.by, about: q.about, sendAfter, createdAt: at.toISOString(), ttl: ttl()
      }
    }));
  } catch (e) {
    if (isConditional(e)) return { id, queued: false, held: false };
    throw e;
  }
  if (later) await ddb.send(new PutCommand({ TableName: TABLE, Item: { ...heldKey(sendAfter, id), type: "HeldText", id, ttl: ttl() } }));
  return { id, queued: true, held: later };
}

// ---------- the weekly cap ----------

function sundayOf(zone: string, at = new Date()): string {
  const t = localParts(at, zone);
  return new Date(Date.parse(`${t.date}T12:00:00Z`) - t.dow * 86400_000).toISOString().slice(0, 10);
}

/** Texts the club has left this week. */
export async function textsLeft(clubId: string, zone: string): Promise<number> {
  const row = await getItem(weekKey(clubId, sundayOf(zone)));
  return Math.max(0, weeklyCap() - Number(row?.n ?? 0));
}

/** Takes `n` texts from this week's allowance, all or none. False when there aren't that many left. */
export async function reserveTexts(clubId: string, zone: string, n: number): Promise<boolean> {
  if (n <= 0) return true;
  try {
    await ddb.send(new UpdateCommand({
      TableName: TABLE, Key: weekKey(clubId, sundayOf(zone)),
      UpdateExpression: "ADD n :n SET #ttl = :ttl", ConditionExpression: "attribute_not_exists(n) OR n <= :left",
      ExpressionAttributeNames: { "#ttl": "ttl" },
      ExpressionAttributeValues: { ":n": n, ":left": weeklyCap() - n, ":ttl": Math.floor(Date.now() / 1000) + 21 * 86400 }
    }));
    return true;
  } catch (e) {
    if (isConditional(e)) return false;
    throw e;
  }
}

/** Gives back texts reserved but not queued (they'd already gone). */
export async function releaseTexts(clubId: string, zone: string, n: number): Promise<void> {
  if (n <= 0) return;
  await ddb.send(new UpdateCommand({ TableName: TABLE, Key: weekKey(clubId, sundayOf(zone)), UpdateExpression: "ADD n :n", ExpressionAttributeValues: { ":n": -n } }));
}

// ---------- who gets texts ----------

export type SmsState = { phone?: string; status?: string; consent?: { at?: string }; offAt?: string; offBy?: string };

/** Each person's text settings, by sub. */
export async function smsOf(subs: string[]): Promise<Map<string, SmsState>> {
  const out = new Map<string, SmsState>();
  const unique = [...new Set(subs)];
  for (let i = 0; i < unique.length; i += 100) {
    const res = await ddb.send(new BatchGetCommand({ RequestItems: { [TABLE]: { Keys: unique.slice(i, i + 100).map(keys.profile), ProjectionExpression: "PK, sms" } } }));
    for (const p of res.Responses?.[TABLE] ?? []) out.set(String(p.PK).slice(5), (p.sms ?? {}) as SmsState);
  }
  return out;
}

/** People among `subs` with texts on, one per number. */
export async function textable(subs: string[]): Promise<{ sub: string; phone: string }[]> {
  const sms = await smsOf(subs);
  const seen = new Set<string>();
  const out: { sub: string; phone: string }[] = [];
  for (const sub of subs) {
    const s = sms.get(sub);
    if (s?.status !== "on" || !s.phone || seen.has(s.phone)) continue;
    seen.add(s.phone);
    out.push({ sub, phone: s.phone });
  }
  return out;
}

/** Turns someone's texts on or off by their number (a STOP or UNSTOP reply, or the carrier saying they opted out). */
export async function setByPhone(phone: string, status: "on" | "off", by: string): Promise<number> {
  const rows = await queryAll({ KeyConditionExpression: "PK = :p", ExpressionAttributeValues: { ":p": `SMSPHONE#${phone}` } });
  let changed = 0;
  for (const r of rows) {
    const sub = String(r.SK).slice(5);
    const at = new Date().toISOString();
    try {
      await ddb.send(new UpdateCommand({
        TableName: TABLE, Key: keys.profile(sub),
        // Only for the number they still have, and back on only if they agreed to texts before.
        ConditionExpression: status === "on" ? "sms.phone = :ph AND attribute_exists(sms.consent)" : "sms.phone = :ph",
        UpdateExpression: status === "on" ? "SET sms.#s = :s, sms.onAt = :a, sms.onBy = :b REMOVE sms.offAt, sms.offBy" : "SET sms.#s = :s, sms.offAt = :a, sms.offBy = :b",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: { ":ph": phone, ":s": status, ":a": at, ":b": by }
      }));
      changed++;
    } catch (e) {
      if (!isConditional(e)) throw e;
    }
  }
  console.log(JSON.stringify({ msg: `sms ${status}`, by, people: changed }));
  return changed;
}

// ---------- handing texts to the sender ----------

let lambda: LambdaClient | undefined;

/** Starts sending. In AWS that's the sender function, called without waiting; elsewhere, right here. */
export async function dispatchTexts(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const fn = process.env.SMS_SENDER_FUNCTION;
  if (!fn) { await sendTexts(ids); return; }
  lambda ??= new LambdaClient({});
  // One call for up to 300 texts: about 2 minutes at 3 a second, well inside the sender's 5.
  for (let i = 0; i < ids.length; i += 300) {
    const chunk = ids.slice(i, i + 300);
    try {
      await lambda.send(new InvokeCommand({ FunctionName: fn, InvocationType: "Event", Payload: Buffer.from(JSON.stringify({ ids: chunk })) }));
    } catch (e) {
      console.error(JSON.stringify({ msg: "text dispatch failed", ids: chunk.length, error: String(e) }));
      for (const id of chunk) await setStatus(id, "failed", "Couldn't start sending.");
    }
  }
}

/** Texts held overnight whose time has come: back to queued, then sent. */
export async function releaseHeld(now = new Date()): Promise<number> {
  const rows = await queryAll({ KeyConditionExpression: "PK = :p AND SK <= :s", ExpressionAttributeValues: { ":p": "TEXTQ", ":s": `${now.toISOString()}~` } });
  if (!rows.length) return 0;
  const ids: string[] = [];
  for (const r of rows) {
    try {
      await ddb.send(new UpdateCommand({ TableName: TABLE, Key: textKey(String(r.id)), ConditionExpression: "#s = :h", UpdateExpression: "SET #s = :q", ExpressionAttributeNames: { "#s": "status" }, ExpressionAttributeValues: { ":h": "held", ":q": "queued" } }));
      ids.push(String(r.id));
    } catch (e) {
      if (!isConditional(e)) throw e;
    }
  }
  await deleteMany(rows.map((r) => ({ PK: String(r.PK), SK: String(r.SK) })));
  await dispatchTexts(ids);
  return ids.length;
}

// ---------- the sender ----------

export type Sms = { to: string; body: string; kind: TextKind };
export interface SmsTransport { send(m: Sms): Promise<string>; paced: boolean }

/** Tests and the local preview (SMS_TRANSPORT=memory) collect texts here instead of sending them. */
export const memoryTexts: Sms[] = [];
const memory: SmsTransport = { paced: false, async send(m) { memoryTexts.push(m); return `mem-${memoryTexts.length}`; } };

let client: PinpointSMSVoiceV2Client | undefined;
const awsTransport = (origination: string): SmsTransport => ({
  paced: true,
  async send(m) {
    client ??= new PinpointSMSVoiceV2Client({});
    const res = await client.send(new SendTextMessageCommand({
      DestinationPhoneNumber: m.to, OriginationIdentity: origination, MessageBody: m.body, MessageType: "TRANSACTIONAL",
      ConfigurationSetName: process.env.SMS_CONFIG_SET || undefined,
      Context: { kind: m.kind, env: process.env.APP_ENV ?? "" }
    }));
    return res.MessageId ?? "";
  }
});

function transport(): SmsTransport | null {
  if (process.env.SMS_TRANSPORT === "memory") return memory;
  const o = process.env.SMS_ORIGINATION;
  return o ? awsTransport(o) : null;
}

async function setStatus(id: string, status: TextStatus, detail = "", extra: Record<string, unknown> = {}) {
  const names: Record<string, string> = { "#s": "status" };
  const values: Record<string, unknown> = { ":s": status, ":d": detail, ":a": new Date().toISOString() };
  const sets = ["#s = :s", "detail = :d", "statusAt = :a"];
  Object.entries(extra).forEach(([k, v], i) => { names[`#x${i}`] = k; values[`:x${i}`] = v; sets.push(`#x${i} = :x${i}`); });
  await ddb.send(new UpdateCommand({ TableName: TABLE, Key: textKey(id), UpdateExpression: `SET ${sets.join(", ")}`, ExpressionAttributeNames: names, ExpressionAttributeValues: values }));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const errName = (e: unknown) => String((e as { name?: string })?.name ?? "");
const errReason = (e: unknown) => String((e as { Reason?: string; reason?: string })?.Reason ?? (e as { reason?: string })?.reason ?? "");

/** Sends queued texts, each once. Returns how many went. */
export async function sendTexts(ids: string[]): Promise<number> {
  const tx = transport();
  let sent = 0;
  for (const id of ids) {
    const r = await getItem(textKey(id));
    if (!r || r.status !== "queued") continue;
    if (!tx) { await setStatus(id, "failed", "Texting isn't set up."); continue; }
    const to = String(r.to), sub = String(r.sub), kind = r.kind as TextKind;
    // Still on at this number? (The confirmation goes to someone who has just agreed.)
    const sms = (await smsOf([sub])).get(sub);
    const ok = sms?.phone === to && (kind === "confirm" ? sms.status === "pending" || sms.status === "on" : sms.status === "on");
    if (!ok) { await setStatus(id, "skipped", "Texts are off for this person."); continue; }
    // Claim it, so a retried or doubled call can't send the same text twice.
    try {
      await ddb.send(new UpdateCommand({ TableName: TABLE, Key: textKey(id), ConditionExpression: "#s = :q", UpdateExpression: "SET #s = :x", ExpressionAttributeNames: { "#s": "status" }, ExpressionAttributeValues: { ":q": "queued", ":x": "sending" } }));
    } catch (e) {
      if (isConditional(e)) continue;
      throw e;
    }
    let tries = 0;
    for (;;) {
      try {
        const messageId = await tx.send({ to, body: String(r.body), kind });
        await setStatus(id, "sent", "", { messageId, sentAt: new Date().toISOString() });
        sent++;
        if (kind === "confirm") await confirmOn(sub, to);
        break;
      } catch (e) {
        const name = errName(e), reason = errReason(e);
        if ((name === "ThrottlingException" || name === "TooManyRequestsException") && tries < 4) { tries++; await sleep(500 * 2 ** tries); continue; }
        if (reason === "DESTINATION_PHONE_NUMBER_OPTED_OUT") {
          // They replied STOP at some point: the site shows texts as off too.
          await setStatus(id, "skipped", "This number replied STOP.");
          await setByPhone(to, "off", "carrier");
        } else {
          console.error(JSON.stringify({ msg: "text failed", id, kind, name, reason, error: String(e) }));
          await setStatus(id, "failed", reason || name || "Couldn't send.");
        }
        break;
      }
    }
    if (tx.paced) await sleep(340);
  }
  return sent;
}

/** The confirmation went out: texts are on. */
async function confirmOn(sub: string, phone: string) {
  try {
    await ddb.send(new UpdateCommand({
      TableName: TABLE, Key: keys.profile(sub), ConditionExpression: "sms.phone = :ph AND sms.#s = :p",
      UpdateExpression: "SET sms.#s = :on, sms.onAt = :a", ExpressionAttributeNames: { "#s": "status" },
      ExpressionAttributeValues: { ":ph": phone, ":p": "pending", ":on": "on", ":a": new Date().toISOString() }
    }));
  } catch (e) {
    if (!isConditional(e)) throw e;
  }
}
