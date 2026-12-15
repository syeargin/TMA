import { beforeAll, describe, expect, it } from "vitest";
process.env.TABLE_NAME = "TeamHub-test-tournament-attendance";
const { event, freshTable } = await import("./harness.js");
const { handler } = await import("../../src/api/handler.js");
const { ddb, TABLE } = await import("../../src/lib/db.js");
const { keys } = await import("../../src/lib/keys.js");
const A = await import("../../src/shared/attendance.js");
const { signAnswer } = await import("../../src/lib/comms/tokens.js");
const { loadTeam } = await import("../../src/lib/comms/content.js");
const { availabilityContent } = await import("../../src/lib/comms/reminders.js");
const { availability } = await import("../../src/lib/mail/reminder-mail.js");
const { PutCommand, GetCommand } = await import("@aws-sdk/lib-dynamodb");

type Res = { status: number; body: any };
async function call(method: string, path: string, sub: string | null, body?: unknown, email?: string): Promise<Res> {
  const r = await handler(event(method, path, sub, body, email));
  return { status: r.statusCode ?? 0, body: r.body ? JSON.parse(r.body) : undefined };
}
const OWNER = "u-owner", COACH = "u-coach", JO = "u-jo";
const owner = (m: string, p: string, b?: unknown) => call(m, p, OWNER, b, "owner@example.com");
const put = (Item: Record<string, unknown>) => ddb.send(new PutCommand({ TableName: TABLE, Item }));
const T = "ta13";
const member = (sub: string, roles: string[], pid = "") => put({ ...keys.member(T, sub), ...keys.memberGsi(T, sub), type: "Membership", status: "active", sub, roles, pid, email: `${sub}@example.com` });
const answer = (who: string, pid: string, rsvp: Record<string, string>) => call("PUT", `/teams/${T}/family/${pid}`, who, { rsvp });
const family = async (pid: string) => ((await ddb.send(new GetCommand({ TableName: TABLE, Key: keys.family(T, pid) }))).Item?.rsvp ?? {}) as Record<string, { v: string }>;
const take = (key: string, marks: Record<string, unknown>) => call("PUT", `/teams/${T}/attendance/${key}`, COACH, { marks });

const day = (n: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// A tournament that's over (two days), and one coming up (two days).
const PAST1 = "2026-10-10", PAST2 = "2026-10-11";
const NEXT1 = day(20), NEXT2 = day(21);

beforeAll(async () => {
  await freshTable();
  expect((await owner("GET", "/me")).body.platformAdmin).toBe(true);
  expect((await owner("POST", "/clubs", { clubId: "tc", name: "T Club" })).status).toBe(201);
  expect((await owner("POST", "/teams", { clubId: "tc", teamId: T, name: "Tourney 13" })).status).toBe(201);
  await put({ ...keys.event(T, "fall"), type: "Event", eid: "fall", kind: "tournament", title: "Fall Classic", date: PAST1, endDate: PAST2 });
  await put({ ...keys.event(T, "winter"), type: "Event", eid: "winter", kind: "tournament", title: "Winter Classic", date: NEXT1, endDate: NEXT2 });
  for (const [pid, first] of [["p1", "Maya"], ["p2", "Ella"], ["p3", "Ava"]]) await put({ ...keys.player(T, pid), type: "Player", first, last: "X" });
  await member(COACH, ["coach"]); await member(JO, ["parent"], "p1");
});

describe("answers for each day (shared)", () => {
  const r = { w: { v: "yes" }, "w-2026-12-12": { v: "maybe" } };
  it("a day's own answer wins; otherwise the whole tournament's", () => {
    expect(A.dayAnswer(r, "w", "2026-12-12")).toBe("maybe");
    expect(A.dayAnswer(r, "w", "2026-12-13")).toBe("yes");
    expect(A.dayAnswer(undefined, "w", "2026-12-13")).toBe("");
    expect(A.isSplit(r, "w", ["2026-12-12", "2026-12-13"])).toBe(true);
    expect(A.isSplit({ w: { v: "yes" } }, "w", ["2026-12-12", "2026-12-13"])).toBe(false);
  });
  it("splitting starts each day from the answer for both; joining keeps a shared answer and clears a mixed one", () => {
    expect(A.splitDays({ w: { v: "yes" } }, "w", ["2026-12-12", "2026-12-13"])).toEqual({ "w-2026-12-12": "yes", "w-2026-12-13": "yes" });
    expect(A.splitDays({}, "w", ["2026-12-12", "2026-12-13"])).toEqual({});
    expect(A.joinDays(r, "w", ["2026-12-12", "2026-12-13"])).toEqual({ w: "", "w-2026-12-12": "" });
    expect(A.joinDays({ w: { v: "maybe" }, "w-2026-12-12": { v: "no" }, "w-2026-12-13": { v: "no" } }, "w", ["2026-12-12", "2026-12-13"])).toEqual({ w: "no", "w-2026-12-12": "", "w-2026-12-13": "" });
  });
  it("any answer, for the whole event or a day, counts as answered; other events' keys don't", () => {
    expect(A.answeredAny({ "w-2026-12-13": { v: "no" } }, "w")).toBe(true);
    expect(A.answeredAny({ "w2": { v: "no" }, "w-x": { v: "no" } }, "w")).toBe(false);
    expect(A.dayKeysOf({ w: { v: "yes" }, "w-2026-12-12": { v: "no" }, "w-2026-12-12-x": { v: "no" } }, "w")).toEqual(["w-2026-12-12"]);
  });
});

describe("families answering each day", () => {
  it("saves a day's answer next to the answer for both days", async () => {
    expect((await answer(JO, "p1", { winter: "yes" })).status).toBe(200);
    expect((await answer(JO, "p1", { [`winter-${NEXT1}`]: "maybe", [`winter-${NEXT2}`]: "yes" })).status).toBe(200);
    expect(await family("p1")).toMatchObject({ winter: { v: "yes" }, [`winter-${NEXT1}`]: { v: "maybe" }, [`winter-${NEXT2}`]: { v: "yes" } });
    expect((await answer(JO, "p2", { [`winter-${NEXT1}`]: "yes" })).status).toBe(403);
  });

  it("the reminder email asks once for both days, links to answer each day, and skips families who answered a day", async () => {
    const t = await loadTeam(T, "tc");
    const m = { sub: JO, roles: ["parent"], pid: "p2", email: "jo@example.com", firstName: "Jo", notifyOff: [] };
    const c = await availabilityContent(t, m, ["winter"], "https://teamhub.example");
    expect(c.items).toHaveLength(1);
    expect(c.items[0]).toMatchObject({ title: "Winter Classic", through: expect.any(String), eachDay: "/tournaments/winter" });
    const mail = availability({ content: c, teamId: T, teamName: "Tourney 13", siteUrl: "https://teamhub.example" } as never);
    expect(mail.html).toContain("Different for each day?");
    expect(mail.html).toContain("https://teamhub.example/teams/ta13/tournaments/winter");
    expect(mail.text).toMatch(/One answer for every day/);
    expect((await availabilityContent(t, { ...m, pid: "p1" }, ["winter"], "https://teamhub.example")).items).toHaveLength(0);
  });

  it("answering from the email is one answer for every day again", async () => {
    const exp = Math.floor(Date.now() / 1000) + 86400 * 30;
    const tok = await signAnswer({ sub: JO, teamId: T, pid: "p1", key: "winter", v: "no", exp });
    const r = await call("POST", "/public/answer", null, { t: tok });
    expect(r.status).toBe(200);
    const after = await family("p1");
    expect(after.winter.v).toBe("no");
    expect(Object.keys(after).filter((k) => k.startsWith("winter-"))).toEqual([]);
  });
});

describe("check-in on each tournament day", () => {
  it("takes marks for a day of the tournament, once it's here", async () => {
    const r = await take(`fall-${PAST2}`, { p1: { s: "present" }, p2: { s: "excused" } });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ key: `fall-${PAST2}`, date: PAST2, marks: { p1: { s: "present" }, p2: { s: "excused" } } });
    const rec = (await ddb.send(new GetCommand({ TableName: TABLE, Key: keys.attendance(T, `fall-${PAST2}`) }))).Item!;
    expect(rec).toMatchObject({ kind: "tournament", eid: "fall", date: PAST2 });
    expect((await take("fall-2026-10-12", { p1: { s: "present" } })).status).toBe(404);
    expect((await take(`winter-${NEXT1}`, { p1: { s: "present" } })).body.message).toMatch(/tournament day, not before/);
    expect((await call("PUT", `/teams/${T}/attendance/fall-${PAST1}`, JO, { marks: { p1: { s: "present" } } })).status).toBe(403);
  });

  it("only counts toward attendance for the keys it's asked to count", () => {
    const recs = [{ key: `fall-${PAST2}`, date: PAST2, marks: { p1: { s: "present" as const } } }, { key: "pr-1", date: PAST1, marks: { p1: { s: "absent" as const } } }];
    expect(A.summarize(recs, ["p1"], { practices: new Set(["pr-1"]) }).players[0].rate).toBe(0);
    expect(A.summarize(recs, ["p1"], { practices: new Set(["pr-1", `fall-${PAST2}`]) }).players[0].rate).toBe(50);
  });

  it("a team can count tournament days in the percentage (off by default)", async () => {
    const s = await call("PUT", `/teams/${T}/settings`, OWNER, { teamName: "Tourney 13", attendanceTournamentDays: true });
    expect(s.status).toBe(200);
    expect((await call("GET", `/teams/${T}`, COACH)).body.settings.attendanceTournamentDays).toBe(true);
  });
});

describe("ref jobs skip players who are out that day", () => {
  it("fills jobs without them", async () => {
    await answer(COACH, "p3", { [`winter-${NEXT2}`]: "no", winter: "yes" });
    const sun = await call("PUT", `/teams/${T}/events/winter/work/new`, COACH, { date: NEXT2, teams: ["Aces", "Bolts"] });
    expect(sun.status).toBe(200);
    // p1 answered Out from the email (every day); p3 is out Sunday only.
    expect(Object.keys(sun.body.work.jobs).sort()).toEqual(["p2"]);
    const sat = await call("PUT", `/teams/${T}/events/winter/work/new`, COACH, { date: NEXT1, teams: ["Aces", "Bolts"] });
    expect(Object.keys(sat.body.work.jobs).sort()).toEqual(["p2", "p3"]);
  });
});
