import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
process.env.TABLE_NAME = "TeamHub-test-send-now";
process.env.MAIL_TRANSPORT = "memory";
process.env.SITE_URL = "https://dev.teemhub.net";
process.env.API_URL = "https://api-dev.teemhub.net";
process.env.APP_ENV = "dev";
const { event, freshTable } = await import("../api/harness.js");
const { handler } = await import("../../src/api/handler.js");
const { ddb, TABLE } = await import("../../src/lib/db.js");
const { keys } = await import("../../src/lib/keys.js");
const { memoryOutbox } = await import("../../src/lib/mail/outbox.js");
const { runPlanner } = await import("../../src/lib/comms/planner.js");
const { forgetKey } = await import("../../src/lib/comms/tokens.js");
const { PutCommand, GetCommand, UpdateCommand } = await import("@aws-sdk/lib-dynamodb");

type Res = { status: number; body: any };
async function call(method: string, path: string, sub: string | null, body?: unknown, email?: string): Promise<Res> {
  const r = await handler(event(method, path, sub, body, email));
  return { status: r.statusCode ?? 0, body: r.body ? JSON.parse(r.body) : undefined };
}
const OWNER = "u-owner";
const owner = (m: string, p: string, b?: unknown) => call(m, p, OWNER, b, "owner@example.com");
const put = (Item: Record<string, unknown>) => ddb.send(new PutCommand({ TableName: TABLE, Item }));
const get = async (key: { PK: string; SK: string }) => (await ddb.send(new GetCommand({ TableName: TABLE, Key: key }))).Item;
const T = "s13";
const member = (sub: string, roles: string[], email: string, firstName: string, pid = "", extra: Record<string, unknown> = {}) =>
  put({ ...keys.member(T, sub), ...keys.memberGsi(T, sub), type: "Membership", status: "active", sub, roles, pid, email, firstName, ...extra });
const to = (addr: string) => memoryOutbox.filter((m) => m.to === addr);
const at = (iso: string) => vi.setSystemTime(new Date(iso));

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at("2026-10-27T14:00:00Z"); // Tuesday Oct 27, 10 AM Eastern
  await freshTable();
  forgetKey();
  await owner("GET", "/me");
  await owner("PUT", "/me", { firstName: "Sam", lastName: "Owner" });
  expect((await owner("POST", "/clubs", { clubId: "sc", name: "Send Club" })).status).toBe(201);
  expect((await owner("POST", "/teams", { clubId: "sc", teamId: T, name: "Send 13" })).status).toBe(201);
  await put({ ...keys.event(T, "t1"), type: "Event", eid: "t1", kind: "tournament", title: "Fall Classic", date: "2026-11-07", endDate: "2026-11-08",
    location: "Eastside Sports Center", city: "Columbus", arrival: "7:15 AM", uniforms: "Red jerseys", parking: "Lot B, $10", checklist: ["Knee pads"] });
  await put({ ...keys.event(T, "t0"), type: "Event", eid: "t0", kind: "tournament", title: "Opener", date: "2026-10-24", endDate: "2026-10-25", location: "North Gym" });
  await put({ ...keys.player(T, "p1"), type: "Player", first: "Maya", last: "Parker" });
  await put({ ...keys.player(T, "p2"), type: "Player", first: "Ella", last: "Moss" });
  await put({ ...keys.matches(T, "t0"), type: "Matches", matches: {
    "2026-10-24-1": { date: "2026-10-24", n: 1, format: 3, sets: [{ us: 25, them: 20 }, { us: 25, them: 18 }], result: "W" },
    "2026-10-24-2": { date: "2026-10-24", n: 2, format: 3, sets: [{ us: 20, them: 25 }, { us: 18, them: 25 }], result: "L" },
    "2026-10-25-1": { date: "2026-10-25", n: 1, format: 3, sets: [{ us: 25, them: 10 }, { us: 25, them: 12 }], result: "W" }
  } });
  await member("u-jo", ["parent"], "jo@example.com", "Jo", "p1");
  await member("u-el", ["parent"], "el@example.com", "Eli", "p2");
  await member("u-off", ["parent"], "off@example.com", "Ollie", "p2", { notifyOff: ["packet", "weekly"] });
  await member("u-coach", ["coach"], "coach@example.com", "Pat");
});
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => { memoryOutbox.length = 0; });

describe("what's included", () => {
  it("keeps only the sections and fields the catalog knows, and a note only where there's one", async () => {
    expect((await owner("PUT", `/teams/${T}/comms`, { messages: {
      weekly: { on: true, sections: { note: true, results: true, money: false, week: false, bogus: true }, note: "  Bring a jacket!  " },
      packet: { on: true, sections: { where: false }, fields: { parking: false, nope: true } },
      staffDigest: { on: false, note: "no note here" }
    } })).status).toBe(200);
    const c = (await get({ PK: `TEAM#${T}`, SK: "META#COMMS" }))!;
    expect(c.messages.weekly.sections).toEqual({ note: true, results: true, money: false });
    expect(c.messages.weekly.note).toBe("Bring a jacket!");
    expect(c.messages.packet.fields).toEqual({ parking: false });
    expect(c.messages.staffDigest.note).toBeUndefined();
    const page = (await owner("GET", `/teams/${T}/comms`)).body;
    const weekly = page.messages.find((m: any) => m.id === "weekly");
    expect(weekly.settings.sections).toMatchObject({ note: true, results: true, money: false, week: true, needs: true });
    expect(weekly.config.sections.map((s: any) => s.key)).toEqual(["note", "needs", "week", "next", "jobs", "signups", "results", "money", "pinned"]);
  });

  it("lays out the weekly with the note, the next tournament and last weekend's results", async () => {
    const r = await owner("GET", `/teams/${T}/comms/weekly/preview`);
    expect(r.status).toBe(200);
    expect(r.body.text).toContain("FROM THE COACHES: Bring a jacket!");
    expect(r.body.text).toContain("NEXT TOURNAMENT: Fall Classic, Sat, Nov 7 – Sun, Nov 8. Arrive 7:15 AM");
    expect(r.body.text).toContain("LAST WEEKEND'S RESULTS\n- Opener: 2-1"); // Sunday's email: the Opener ended a week before
    // Draft settings preview without saving: results off, next off.
    const d = await owner("POST", `/teams/${T}/comms/weekly/preview`, { settings: { on: true, sections: { next: false, note: false } } });
    expect(d.body.text).not.toContain("NEXT TOURNAMENT");
    expect(d.body.text).not.toContain("FROM THE COACHES");
    expect((await get({ PK: `TEAM#${T}`, SK: "META#COMMS" }))!.messages.weekly.note).toBe("Bring a jacket!");
    // As staff: no family name.
    const s = await owner("POST", `/teams/${T}/comms/weekly/preview`, { as: "staff" });
    expect(s.status).toBe(200);
    expect(s.body.family).toBe("");
  });

  it("leaves out packet sections and game-day rows that are turned off, and lists matches and ref jobs", async () => {
    await put({ ...keys.matches(T, "t1"), type: "Matches", matches: {
      "2026-11-07-1": { date: "2026-11-07", n: 1, format: 3, sets: [], time: "9:00 AM", court: "6", opponent: "Spikes 13", matchNo: "2", pool: "A" }
    }, work: {
      w1: { id: "w1", date: "2026-11-07", time: "8:00 AM", court: "6", matchNo: "1", pool: "A", teams: ["Aces", "Bolts"], group: "all", jobs: { p1: { s1: "Lines", s2: "Book" } } }
    }, updatedAt: "2026-10-27T13:00:00.000Z" });
    const r = await owner("GET", `/teams/${T}/comms/packet/preview`);
    expect(r.status).toBe(200);
    const text: string = r.body.text;
    expect(text).toContain("Wear: Red jerseys");
    expect(text).not.toContain("Lot B"); // parking is off
    expect(text).not.toContain("Map:"); // "where" is off
    expect(text).toContain("First match: 9:00 AM");
    expect(text).toMatch(/MATCHES Sat, Nov 7, POOL A/);
    expect(text).toContain("vs Spikes 13, Court 6");
    expect(text).toContain("We work: Aces v Bolts");
    expect(text).toContain("Maya: line judge (set 1), scorebook (set 2)");
  });
});

describe("send now", () => {
  it("plans a packet: who gets it, who's left out and why", async () => {
    const r = await owner("GET", `/teams/${T}/comms/packet/send-now`);
    expect(r.status).toBe(200);
    expect(r.body.targets.map((x: any) => x.key)).toEqual(["packet:t1"]);
    expect(r.body.plan).toMatchObject({ reach: 2, already: 0, leftOut: { off: ["Ollie (Ella's family)"], noEmail: [] } });
    expect(r.body.plan.scheduledAt).toBe("2026-10-31T13:00:00.000Z");
  });

  it("sends each family their own packet, stands in for the scheduled one, and once an hour", async () => {
    const r = await owner("POST", `/teams/${T}/comms/packet/send-now`, { target: "packet:t1", updated: true });
    expect(r.status).toBe(202);
    expect(r.body.queued).toBe(2);
    expect(memoryOutbox.map((m) => m.to).sort()).toEqual(["el@example.com", "jo@example.com"]);
    expect(to("jo@example.com")[0].subject).toBe("Updated: Fall Classic packet · Sat, Nov 7 – Sun, Nov 8");
    expect(to("jo@example.com")[0].text).toContain("Maya: line judge");
    expect(to("el@example.com")[0].text).not.toContain("line judge");
    // Again within the hour: refused.
    expect((await owner("POST", `/teams/${T}/comms/packet/send-now`, { target: "packet:t1" })).status).toBe(400);
    // The plan now knows who has it, and the scheduled packet won't go.
    expect((await owner("GET", `/teams/${T}/comms/packet/send-now`)).body.plan).toMatchObject({ already: 2, sentBefore: true });
    memoryOutbox.length = 0;
    at("2026-10-31T13:05:00Z");
    expect((await runPlanner(new Date())).sends.filter((s) => s.key === "packet:t1")).toEqual([]);
    expect(memoryOutbox.filter((m) => m.subject.includes("Fall Classic"))).toEqual([]);
    // Only people who haven't had it: a new family joins.
    await member("u-new", ["parent"], "new@example.com", "Nia", "p1");
    const again = await owner("POST", `/teams/${T}/comms/packet/send-now`, { target: "packet:t1", onlyNew: true });
    expect(again.body.queued).toBe(1);
    expect(memoryOutbox.map((m) => m.to)).toEqual(["new@example.com"]);
    // Recently sent, with who sent it.
    const recent = (await owner("GET", `/teams/${T}/comms`)).body.recent;
    expect(recent[0]).toMatchObject({ msg: "packet", manual: true, queued: 1, byName: "Sam Owner" });
  });

  it("sends a short update once matches and jobs are entered after the packet went out, after edits settle", async () => {
    await ddb.send(new UpdateCommand({ TableName: TABLE, Key: keys.matches(T, "t1"), UpdateExpression: "SET updatedAt = :u", ExpressionAttributeValues: { ":u": "2026-11-01T15:00:00.000Z" } }));
    at("2026-11-01T15:30:00Z"); // 30 minutes after the edit: not yet
    expect((await runPlanner(new Date())).sends.filter((s) => s.key.startsWith("packet-update"))).toEqual([]);
    at("2026-11-01T16:05:00Z");
    memoryOutbox.length = 0;
    const r = await runPlanner(new Date());
    expect(r.sends.find((s) => s.key === "packet-update:t1")).toMatchObject({ queued: 3 });
    // Everyone who gets the packet: Jo, Eli and Nia (Ollie turned packets off).
    expect(memoryOutbox.map((m) => m.to).sort()).toEqual(["el@example.com", "jo@example.com", "new@example.com"]);
    const jo = to("jo@example.com")[0];
    expect(jo.subject).toBe("Fall Classic: your matches and jobs are in");
    expect(jo.text).toContain("vs Spikes 13");
    expect((await runPlanner(new Date("2026-11-01T16:20:00Z"))).sends.filter((s) => s.key.startsWith("packet-update"))).toEqual([]);
  });

  it("sends the weekly now, skips Sunday's, and clears the note", async () => {
    at("2026-11-03T14:00:00Z"); // Tuesday
    const plan = (await owner("GET", `/teams/${T}/comms/weekly/send-now`)).body;
    expect(plan.targets[0].key).toBe("weekly:2026-11-08");
    expect(plan.plan.leftOut.off).toEqual(["Ollie (Ella's family)"]);
    memoryOutbox.length = 0;
    const r = await owner("POST", `/teams/${T}/comms/weekly/send-now`, { skipNext: true });
    expect(r.status).toBe(202);
    expect(r.body.skipped).toBe("weekly:2026-11-08");
    expect(to("jo@example.com")[0].text).toContain("FROM THE COACHES: Bring a jacket!");
    expect((await get({ PK: `TEAM#${T}`, SK: "META#COMMS" }))!.messages.weekly.note).toBeUndefined();
    const page = (await owner("GET", `/teams/${T}/comms`)).body;
    expect(page.upcoming.find((o: any) => o.key === "weekly:2026-11-08")).toMatchObject({ skipped: true });
  });

  it("is only for scheduled emails and admins", async () => {
    expect((await owner("GET", `/teams/${T}/comms/payment/send-now`)).status).toBe(404);
    expect((await call("POST", `/teams/${T}/comms/weekly/send-now`, "u-jo", {}, "jo@example.com")).status).toBe(403);
  });
});
