import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
process.env.TABLE_NAME = "TeamHub-test-share";
process.env.MAIL_TRANSPORT = "memory";
const { event, freshTable } = await import("./harness.js");
const { handler } = await import("../../src/api/handler.js");
const { ddb, TABLE } = await import("../../src/lib/db.js");
const { keys } = await import("../../src/lib/keys.js");
const { PutCommand } = await import("@aws-sdk/lib-dynamodb");

type Res = { status: number; body: any };
async function call(method: string, path: string, sub: string | null, body?: unknown, email?: string): Promise<Res> {
  const r = await handler(event(method, path, sub, body, email));
  return { status: r.statusCode ?? 0, body: r.body ? JSON.parse(r.body) : undefined };
}
async function open(code: string): Promise<Res> {
  const e = event("GET", "/public/share", null);
  (e as any).queryStringParameters = { k: code };
  const r = await handler(e);
  return { status: r.statusCode ?? 0, body: r.body ? JSON.parse(r.body) : undefined };
}
const OWNER = "u-owner";
const owner = (m: string, p: string, b?: unknown) => call(m, p, OWNER, b, "owner@example.com");
const put = (Item: Record<string, unknown>) => ddb.send(new PutCommand({ TableName: TABLE, Item }));
const T = "sh13";
const codeOf = (path: string) => path.split("/").pop()!;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-12T14:30:00Z")); // Saturday morning, Eastern
  await freshTable();
  await owner("GET", "/me");
  expect((await owner("POST", "/clubs", { clubId: "shc", name: "Share Club" })).status).toBe(201);
  expect((await owner("POST", "/teams", { clubId: "shc", teamId: T, name: "13 Navy" })).status).toBe(201);
  await put({ ...keys.event(T, "wc"), type: "Event", eid: "wc", kind: "tournament", title: "Winter Classic", date: "2026-12-12", endDate: "2026-12-13", location: "Eastside Sports Center", address: "1200 Morse Rd", city: "Columbus" });
  for (const [pid, first, jersey, refTeam] of [["p1", "Maya", "7", "A"], ["p2", "Ella", "3", "A"], ["p3", "Zoe", "12", "A"], ["p4", "Nora", "5", "B"]]) {
    await put({ ...keys.player(T, pid), type: "Player", first, last: "Secret", jersey, refTeam });
    await put({ ...keys.player(T, pid), SK: `PLAYER#${pid}#CONTACTS`, type: "PlayerContacts", phone: "555-0100" });
  }
  await put({ PK: `TEAM#${T}`, SK: "EVENT#wc#MATCHES", type: "Matches", updatedAt: "2026-12-12T13:00:00.000Z", matches: {
    "2026-12-12-1": { date: "2026-12-12", n: 1, format: 3, time: "9:00 AM", court: "6", opponent: "Spikes 13", matchNo: "2", sets: [{ us: 25, them: 20 }, { us: 25, them: 18 }], result: "W" },
    "2026-12-12-2": { date: "2026-12-12", n: 2, format: 3, time: "11:00 AM", court: "6", opponent: "Rockets 13", matchNo: "5", sets: [] },
    "2026-12-13-1": { date: "2026-12-13", n: 1, format: 3, round: "Gold Semifinal", ifWe: "win", after: "2026-12-12-2", sets: [] }
  }, work: {
    w1: { id: "w1", date: "2026-12-12", time: "8:00 AM", court: "6", matchNo: "1", teams: ["Aces", "Bolts"], group: "A", jobs: { p1: { s1: "Lines", s2: "Book" }, p2: { s1: "Book", s2: "Lines" }, p3: { s1: "Off", s2: "Off" } } },
    w2: { id: "w2", date: "2026-12-12", time: "12:00 PM", court: "6", matchNo: "7", teams: ["Spikes", "Rockets"], group: "B", jobs: { p4: { s1: "Score", s2: "Score" } } }
  } });
});
afterAll(() => { vi.useRealTimers(); });

describe("friends and family page", () => {
  let code = "";
  it("is off until staff turn it on, then shows the schedule, scores and the matches the team works", async () => {
    const before = await owner("GET", `/teams/${T}/events/wc/share`);
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({ tournament: null, endsOn: "2026-12-16" });
    expect(before.body.ref.map((g: any) => [g.group, g.players, g.works])).toEqual([["A", 3, 1], ["B", 1, 1], ["all", 4, 2]]);
    const on = await owner("PUT", `/teams/${T}/events/wc/share/tournament`, {});
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ on: true, options: { works: true, results: true, roster: false } });
    code = codeOf(on.body.path);
    expect(code.length).toBeGreaterThanOrEqual(20);
    const v = await open(code);
    expect(v.status).toBe(200);
    expect(v.body).toMatchObject({ kind: "tournament", over: false, team: "13 Navy", title: "Winter Classic", record: { won: 1, lost: 0 }, roster: [] });
    expect(v.body.place.map).toContain("google.com/maps");
    const sat = v.body.days[0];
    expect(sat.rows.map((r: any) => [r.time, r.work, r.text, r.result ?? ""])).toEqual([
      ["8:00 AM", true, "Aces v Bolts", ""], ["9:00 AM", false, "vs Spikes 13", "W"], ["11:00 AM", false, "vs Rockets 13", ""], ["12:00 PM", true, "Spikes v Rockets", ""]
    ]);
    expect(sat.rows[1].score).toBe("25–20, 25–18");
    expect(v.body.next).toBe("2026-12-12-2");
    expect(v.body.days[1].rows[0]).toMatchObject({ text: "Gold Semifinal", ifWe: "win" });
    expect(JSON.stringify(v.body)).not.toMatch(/Secret|555-0100|Maya/);
  });

  it("hides the matches the team works and shows the roster as chosen, and counts opens", async () => {
    await owner("PUT", `/teams/${T}/events/wc/share/tournament`, { works: false, roster: true });
    const v = await open(code);
    expect(v.body.days[0].rows.every((r: any) => !r.work)).toBe(true);
    expect(v.body.roster).toEqual([{ first: "Ella", jersey: "3" }, { first: "Nora", jersey: "5" }, { first: "Maya", jersey: "7" }, { first: "Zoe", jersey: "12" }]);
    expect((await owner("GET", `/teams/${T}/events/wc/share`)).body.tournament.opens).toBe(2);
  });

  it("stops working when turned off or replaced", async () => {
    await owner("PUT", `/teams/${T}/events/wc/share/tournament`, { on: false });
    expect((await open(code)).status).toBe(404);
    const again = await owner("PUT", `/teams/${T}/events/wc/share/tournament`, { on: true, reset: true });
    expect(codeOf(again.body.path)).not.toBe(code);
    expect((await open(code)).status).toBe(404);
    expect((await open(codeOf(again.body.path))).status).toBe(200);
    expect((await open("nonsense")).status).toBe(404);
  });

  it("shows only how it went once the tournament is 3 days past", async () => {
    const s = (await owner("GET", `/teams/${T}/events/wc/share`)).body.tournament;
    vi.setSystemTime(new Date("2026-12-17T15:00:00Z"));
    const v = await open(codeOf(s.path));
    expect(v.body).toMatchObject({ over: true, days: [], record: { won: 1, lost: 0 } });
    vi.setSystemTime(new Date("2026-12-12T14:30:00Z"));
  });
});

describe("ref jobs for a group", () => {
  it("lists Group A's jobs by match and by player, first names only", async () => {
    const r = await owner("PUT", `/teams/${T}/events/wc/share/ref/A`, {});
    expect(r.status).toBe(200);
    const v = await open(codeOf(r.body.path));
    expect(v.body).toMatchObject({ kind: "ref", group: "A", groupLabel: "Group A" });
    expect(v.body.matches).toHaveLength(1);
    expect(v.body.matches[0]).toMatchObject({ label: "M1", time: "8:00 AM", court: "6", teams: "Aces v Bolts" });
    expect(v.body.matches[0].jobs).toEqual([
      { job: "Scorebook", who: "Ella (set 1), Maya (set 2)" },
      { job: "Line judges", who: "Maya (set 1), Ella (set 2)" }
    ]);
    expect(v.body.players).toEqual([
      { first: "Ella", items: [{ what: "Scorebook, set 1 · Line judge, set 2", where: "M1 · 8:00 AM · Ct 6 · Sat" }] },
      { first: "Maya", items: [{ what: "Line judge, set 1 · Scorebook, set 2", where: "M1 · 8:00 AM · Ct 6 · Sat" }] }
    ]);
    expect(v.body.off).toEqual(["Zoe"]);
    expect(JSON.stringify(v.body)).not.toMatch(/Nora|Secret/);
  });

  it("notes when the picture or text was shared; Group B and the whole team get their own links", async () => {
    const r = await owner("PUT", `/teams/${T}/events/wc/share/ref/A`, { shared: true });
    expect(r.body.sharedAt).toBe("2026-12-12T14:30:00.000Z");
    const b = await owner("PUT", `/teams/${T}/events/wc/share/ref/B`, {});
    const vb = await open(codeOf(b.body.path));
    expect(vb.body.players).toEqual([{ first: "Nora", items: [{ what: "Scoreboard", where: "M7 · 12:00 PM · Ct 6 · Sat" }] }]);
    const all = await owner("PUT", `/teams/${T}/events/wc/share/ref/all`, {});
    expect((await open(codeOf(all.body.path))).body.matches).toHaveLength(2);
    expect((await owner("PUT", `/teams/${T}/events/wc/share/ref/C`, {})).status).toBe(400);
  });

  it("is for staff only", async () => {
    await put({ ...keys.member(T, "u-par"), ...keys.memberGsi(T, "u-par"), type: "Membership", status: "active", sub: "u-par", roles: ["parent"], pid: "p1", email: "par@example.com" });
    expect((await call("GET", `/teams/${T}/events/wc/share`, "u-par", undefined, "par@example.com")).status).toBe(403);
    expect((await call("PUT", `/teams/${T}/events/wc/share/tournament`, "u-par", {}, "par@example.com")).status).toBe(403);
  });
});
