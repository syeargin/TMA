import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
process.env.TABLE_NAME = "TeamHub-test-texts";
process.env.SMS_TRANSPORT = "memory";
delete process.env.SMS_ORIGINATION;
const { event, freshTable } = await import("./harness.js");
const { handler } = await import("../../src/api/handler.js");
const { ddb, TABLE } = await import("../../src/lib/db.js");
const { keys } = await import("../../src/lib/keys.js");
const { SMS } = await import("../../src/shared/privacy.js");
const O = await import("../../src/lib/sms/outbox.js");
const T = await import("../../src/lib/sms/text.js");
const { handler: inbound, keywordOf } = await import("../../src/jobs/sms-inbound.js");
const { runAnnTimers } = await import("../../src/lib/announcements.js");
const { GetCommand, PutCommand, QueryCommand } = await import("@aws-sdk/lib-dynamodb");

type Res = { status: number; body: any };
async function call(method: string, path: string, sub: string, body?: unknown, email?: string): Promise<Res> {
  const r = await handler(event(method, path, sub, body, email));
  return { status: r.statusCode ?? 0, body: r.body ? JSON.parse(r.body) : undefined };
}
const owner = (m: string, p: string, b?: unknown) => call(m, p, "u-owner", b, "owner@example.com");
const as = (sub: string) => (m: string, p: string, b?: unknown) => call(m, p, sub, b, `${sub}@example.com`);
const profile = async (sub: string) => (await ddb.send(new GetCommand({ TableName: TABLE, Key: keys.profile(sub) }))).Item!;
const put = (Item: Record<string, unknown>) => ddb.send(new PutCommand({ TableName: TABLE, Item }));
const TEAM = "tx-1";
const ET = (iso: string) => new Date(iso); // times below are written in UTC; New York is UTC-5 in December
const texts = () => O.memoryTexts.map((t) => ({ to: t.to, body: t.body, kind: t.kind }));

async function member(sub: string, roles: string[], phone?: string, status = "on") {
  await put({ ...keys.member(TEAM, sub), ...keys.memberGsi(TEAM, sub), type: "Membership", status: "active", sub, roles, email: `${sub}@example.com` });
  await put({ ...keys.profile(sub), type: "Profile", sub, email: `${sub}@example.com`, firstName: sub.slice(2), ...(phone ? { sms: { phone, status, consent: { at: "2026-12-01T00:00:00Z", version: SMS.consentVersion } } } : {}) });
  if (phone) await put({ ...O.phoneKey(phone, sub), type: "SmsPhone", sub });
}

beforeAll(async () => {
  await freshTable();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(ET("2026-12-07T15:00:00Z")); // Monday 10:00 AM in New York
  expect((await owner("GET", "/me")).body.platformAdmin).toBe(true);
  expect((await owner("POST", "/clubs", { clubId: "txc", name: "Text Club" })).status).toBe(201);
  expect((await owner("POST", "/teams", { clubId: "txc", teamId: TEAM, name: "13 Navy" })).status).toBe(201);
  await member("u-p1", ["parent"], "+16145550101");
  await member("u-p2", ["parent"], "+16145550102");
  await member("u-p3", ["parent"], "+16145550102"); // shares a number with p2: one text
  await member("u-p4", ["parent"], "+16145550104", "off");
  await member("u-p5", ["parent"]);
  await member("u-coach", ["coach"], "+16145550105");
  await put({ ...keys.event(TEAM, "prac1"), type: "Event", eid: "prac1", kind: "practice", title: "Practice", date: "2026-12-07", time: "6:00 PM", endTime: "8:00 PM", location: "Main gym" });
  await put({ ...keys.event(TEAM, "far"), type: "Event", eid: "far", kind: "event", title: "Banquet", date: "2027-02-01", time: "6:00 PM" });
});
afterAll(() => { vi.useRealTimers(); delete process.env.SMS_TRANSPORT; delete process.env.SMS_WEEKLY_CAP; });
beforeEach(() => { O.memoryTexts.length = 0; });

describe("what a text says", () => {
  it("uses plain characters, fits one text, and knows quiet hours", () => {
    expect(T.plain("Coach’s “big” news — 6–8 PM… 🎉")).toBe(`Coach's "big" news - 6-8 PM...`);
    const long = T.fit("Teem Hub - 13 Navy: ", "x ".repeat(200), "teemhub.net/l/AbCdEf");
    expect(T.gsmLength(long)).toBeLessThanOrEqual(160);
    expect(long.endsWith("... teemhub.net/l/AbCdEf")).toBe(true);
    const z = "America/New_York";
    expect(T.isQuiet(ET("2026-12-08T02:30:00Z"), z)).toBe(true); // 9:30 PM
    expect(T.isQuiet(ET("2026-12-08T10:59:00Z"), z)).toBe(true); // 5:59 AM
    expect(T.isQuiet(ET("2026-12-08T11:00:00Z"), z)).toBe(false); // 6:00 AM
    expect(T.sendAfter(ET("2026-12-08T02:30:00Z"), z).toISOString()).toBe("2026-12-08T11:01:00.000Z");
    expect(T.sendAfter(ET("2026-12-08T09:00:00Z"), z).toISOString()).toBe("2026-12-08T11:01:00.000Z");
    expect(keywordOf("stop")).toBe("stop");
    expect(keywordOf("Unstop please")).toBe("start");
    expect(keywordOf("thanks!")).toBeNull();
  });
});

describe("opting in, STOP and UNSTOP", () => {
  it("texts a confirmation, which turns texts on", async () => {
    const r = await as("u-p5")("PUT", "/me/sms", { phone: "(614) 555-0199", agree: true, consentVersion: SMS.consentVersion });
    expect(r.body).toMatchObject({ live: true, status: "on", phone: "(614) 555-0199" });
    expect(texts()).toEqual([{ to: "+16145550199", body: SMS.replies.confirm, kind: "confirm" }]);
    // Saving the same number again sends nothing more.
    await as("u-p5")("PUT", "/me/sms", { phone: "614-555-0199", agree: true, consentVersion: SMS.consentVersion });
    expect(texts()).toHaveLength(1);
  });

  it("follows STOP and UNSTOP replies to the number", async () => {
    const reply = (body: string) => inbound({ Records: [{ Sns: { Message: JSON.stringify({ originationNumber: "+16145550199", messageBody: body }) } }] });
    expect((await reply("STOP")).handled).toBe(1);
    expect((await profile("u-p5")).sms).toMatchObject({ status: "off", offBy: "reply STOP", phone: "+16145550199" });
    expect((await as("u-p5")("GET", "/me/sms")).body).toMatchObject({ status: "off", phone: "(614) 555-0199" });
    expect((await reply("hello")).handled).toBe(0);
    expect((await reply("UNSTOP")).handled).toBe(1);
    expect((await profile("u-p5")).sms.status).toBe("on");
  });

  it("forgets the number's lookup when texts are turned off on the site", async () => {
    await as("u-p5")("DELETE", "/me/sms");
    const rows = await ddb.send(new QueryCommand({ TableName: TABLE, KeyConditionExpression: "PK = :p", ExpressionAttributeValues: { ":p": "SMSPHONE#+16145550199" } }));
    expect(rows.Items).toHaveLength(0);
  });
});

describe("texting families about a cancelled or changed date", () => {
  it("shows the text and who it reaches, then sends it once per number with a short link", async () => {
    const p = await owner("POST", `/teams/${TEAM}/texts/schedule/preview`, { key: "prac1", change: "cancelled", note: "The gym lost power." });
    expect(p.body).toMatchObject({ live: true, allowed: true, reach: 3, quiet: false, left: 250 });
    expect(p.body.text).toBe("Teem Hub - 13 Navy: TODAY's practice (6:00 PM-8:00 PM) is CANCELLED. The gym lost power. teemhub.net/l/xxxxxx");
    const r = await owner("POST", `/teams/${TEAM}/texts/schedule`, { key: "prac1", change: "cancelled", note: "The gym lost power." });
    expect(r.body).toEqual({ texted: 3, held: false });
    expect(texts().map((t) => t.to).sort()).toEqual(["+16145550101", "+16145550102", "+16145550105"]);
    const body = texts()[0].body;
    expect(body).toMatch(/^Teem Hub - 13 Navy: TODAY's practice \(6:00 PM-8:00 PM\) is CANCELLED\. The gym lost power\. localhost:4200\/l\/[A-Za-z0-9]{6}$/);
    const code = body.slice(-6);
    expect((await as("u-p1")("GET", `/links/${code}`)).body).toEqual({ path: `/teams/${TEAM}/schedule` });
    expect((await as("u-p1")("GET", "/links/ZZZZZZ")).status).toBe(404);
    // The same text again goes nowhere and doesn't use up the week.
    expect((await owner("POST", `/teams/${TEAM}/texts/schedule`, { key: "prac1", change: "cancelled", note: "The gym lost power." })).body).toMatchObject({ texted: 0, reason: "already" });
    expect((await owner("POST", `/teams/${TEAM}/texts/schedule/preview`, { key: "prac1", change: "changed" })).body.left).toBe(247);
  });

  it("is for staff, and for dates in the next two weeks", async () => {
    expect((await as("u-p1")("POST", `/teams/${TEAM}/texts/schedule`, { key: "prac1", change: "cancelled" })).status).toBe(403);
    expect((await owner("POST", `/teams/${TEAM}/texts/schedule`, { key: "far", change: "changed" })).status).toBe(400);
    expect((await owner("POST", `/teams/${TEAM}/texts/schedule`, { key: "nope", change: "changed" })).status).toBe(404);
  });

  it("waits for 6:01 AM in quiet hours, and skips anyone who turned texts off meanwhile", async () => {
    vi.setSystemTime(ET("2026-12-08T03:00:00Z")); // Monday 10:00 PM
    await put({ ...keys.event(TEAM, "prac2"), type: "Event", eid: "prac2", kind: "practice", title: "Practice", date: "2026-12-08", time: "6:00 PM", location: "Westside gym" });
    const p = await owner("POST", `/teams/${TEAM}/texts/schedule/preview`, { key: "prac2", change: "changed" });
    expect(p.body).toMatchObject({ quiet: true, sendsAt: "6:01 AM" });
    expect(p.body.text).toMatch(/^Teem Hub - 13 Navy: TOMORROW's practice CHANGED: now 6:00 PM, Westside gym\. /);
    expect((await owner("POST", `/teams/${TEAM}/texts/schedule`, { key: "prac2", change: "changed" })).body).toEqual({ texted: 3, held: true });
    expect(texts()).toHaveLength(0);
    await as("u-coach")("DELETE", "/me/sms");
    vi.setSystemTime(ET("2026-12-08T11:00:30Z")); // 6:00 AM: not yet
    expect(await O.releaseHeld()).toBe(0);
    vi.setSystemTime(ET("2026-12-08T11:01:30Z")); // 6:01 AM
    expect(await O.releaseHeld()).toBe(3);
    expect(texts().map((t) => t.to).sort()).toEqual(["+16145550101", "+16145550102"]);
    vi.setSystemTime(ET("2026-12-08T15:00:00Z"));
  });

  it("stops at the club's weekly allowance", async () => {
    // 6 used so far this week (3 cancelled, 3 changed); 7 allowed leaves 1, and this needs 2.
    process.env.SMS_WEEKLY_CAP = "7";
    const p = await owner("POST", `/teams/${TEAM}/texts/schedule/preview`, { key: "prac2", change: "cancelled" });
    expect(p.body).toMatchObject({ reach: 2, left: 1, reason: "cap" });
    expect((await owner("POST", `/teams/${TEAM}/texts/schedule`, { key: "prac2", change: "cancelled" })).body).toMatchObject({ texted: 0, reason: "cap" });
    delete process.env.SMS_WEEKLY_CAP;
  });
});

describe("urgent announcements", () => {
  it("texts the post once when it goes up, now or at its time", async () => {
    const r = await owner("PUT", `/teams/${TEAM}/announcements/a1`, { title: "Gym closed", text: "The gym lost power. Practice moves to Westside, same time.", urgent: true });
    expect(r.body).toMatchObject({ texted: 2, textHeld: false });
    expect(texts()[0].body).toMatch(/^Teem Hub - 13 Navy URGENT from your coach: Gym closed: The gym lost power\. Practice moves to Westside, same time\. localhost:4200\/l\/\w{6}$/);
    // Pinning it later doesn't text again.
    await owner("PUT", `/teams/${TEAM}/announcements/a1`, { text: "The gym lost power. Practice moves to Westside, same time.", pinned: true });
    expect(texts()).toHaveLength(2);
    // Scheduled: texted when it goes up.
    O.memoryTexts.length = 0;
    expect((await owner("PUT", `/teams/${TEAM}/announcements/a2`, { title: "Pictures", text: "Team pictures moved to 5 PM.", urgent: true, publishAt: "2026-12-08T12:00" })).body).toMatchObject({ scheduled: true });
    expect(texts()).toHaveLength(0);
    vi.setSystemTime(ET("2026-12-08T17:01:00Z"));
    await runAnnTimers();
    expect(texts()).toHaveLength(2);
    expect((await owner("GET", `/teams/${TEAM}`)).body.announcements.find((a: any) => a.aid === "a2")).toMatchObject({ urgent: true, textedCount: 2 });
    expect((await owner("GET", `/teams/${TEAM}`)).body.textsOn).toBe(true);
  });

  it("isn't offered when the club leaves text alerts out", async () => {
    expect((await owner("PUT", "/admin/clubs/txc", { features: { texts: false } })).status).toBe(200);
    expect((await owner("GET", `/teams/${TEAM}`)).body.textsOn).toBe(false);
    expect((await owner("POST", `/teams/${TEAM}/texts/urgent/preview`, { title: "x", text: "y" })).body).toMatchObject({ allowed: false, reason: "club" });
  });
});
