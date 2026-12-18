import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
process.env.TABLE_NAME = "TeamHub-test-rounds-placement";
process.env.MAIL_TRANSPORT = "memory";
const { event, freshTable } = await import("./harness.js");
const { handler } = await import("../../src/api/handler.js");
const { ddb, TABLE } = await import("../../src/lib/db.js");
const { keys } = await import("../../src/lib/keys.js");
const M = await import("../../src/shared/matches.js");
const { loadTeam } = await import("../../src/lib/comms/content.js");
const { matchDays, resultOf } = await import("../../src/lib/comms/tournament.js");
const { weekly } = await import("../../src/lib/mail/digests.js");
const { PutCommand, GetCommand } = await import("@aws-sdk/lib-dynamodb");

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
const OWNER = "u-owner", PARENT = "u-parent";
const owner = (m: string, p: string, b?: unknown) => call(m, p, OWNER, b, "owner@example.com");
const put = (Item: Record<string, unknown>) => ddb.send(new PutCommand({ TableName: TABLE, Item }));
const doc = async () => (await ddb.send(new GetCommand({ TableName: TABLE, Key: keys.matches(T, "wc") }))).Item as any;
const T = "rp13";
const SAT = "2026-12-12", SUN = "2026-12-13";
const m = (n: number, time: string, no: string, opponent: string, extra: Record<string, unknown> = {}) =>
  ({ date: SAT, n, format: 3, time, court: "9", opponent, matchNo: no, sets: [], ...extra });

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-12T14:30:00Z"));
  await freshTable();
  await owner("GET", "/me");
  expect((await owner("POST", "/clubs", { clubId: "rpc", name: "RP Club" })).status).toBe(201);
  expect((await owner("POST", "/teams", { clubId: "rpc", teamId: T, name: "13 Navy" })).status).toBe(201);
  await put({ ...keys.event(T, "wc"), type: "Event", eid: "wc", kind: "tournament", title: "Winter Classic", date: SAT, endDate: SUN, division: "13 Power" });
  await put({ ...keys.member(T, PARENT), ...keys.memberGsi(T, PARENT), type: "Membership", status: "active", sub: PARENT, roles: ["parent"], pid: "p1", email: "p@example.com" });
  await put({ PK: `TEAM#${T}`, SK: "EVENT#wc#MATCHES", type: "Matches", updatedAt: "2026-12-12T13:00:00.000Z", matches: {
    [`${SAT}-1`]: m(1, "8:00 AM", "R1P1M1", "NGV 13", { sets: [{ us: 25, them: 20 }, { us: 25, them: 18 }], result: "W" }),
    [`${SAT}-2`]: m(2, "10:00 AM", "R1P1M3", "GRIT 13", { sets: [{ us: 20, them: 25 }, { us: 18, them: 25 }], result: "L" }),
    [`${SAT}-3`]: m(3, "11:30 AM", "R1X3M1", "", { round: "Crossover" })
  }, work: { w1: { id: "w1", date: SAT, time: "9:00 AM", court: "9", matchNo: "R1P1M2", teams: ["NGV 13", "GRIT 13"], group: "A", jobs: {} } } });
});
afterAll(() => { vi.useRealTimers(); });

describe("round headings (shared)", () => {
  it("names the pool, crossover or bracket from the code, the pool or the round", () => {
    expect(M.phaseOf({ matchNo: "R1P1M3" })).toBe("Pool 1");
    expect(M.phaseOf({ matchNo: "R1X3M1" })).toBe("Crossover");
    expect(M.phaseOf({ matchNo: "R2GM5" })).toBe("Gold bracket");
    expect(M.phaseOf({ matchNo: "R2SM2" })).toBe("Silver bracket");
    expect(M.phaseOf({ round: "Silver Quarterfinal" })).toBe("Silver bracket");
    expect(M.phaseOf({ round: "Crossover" })).toBe("Crossover");
    expect(M.phaseOf({ matchNo: "4", pool: "7" })).toBe("Pool 7");
    expect(M.phaseOf({ matchNo: "4", round: "Quarterfinal" })).toBe("");
  });
  it("groups rows in time order under each heading, where the group's first row comes", () => {
    const rows = [{ id: "a", p: "Pool 1" }, { id: "b", p: "" }, { id: "c", p: "Crossover" }, { id: "d", p: "Pool 1" }];
    expect(M.groupByPhase(rows, (r) => r.p).map((r) => [r.id, r.head])).toEqual([["a", "Pool 1"], ["d", ""], ["b", "Other matches"], ["c", "Crossover"]]);
    expect(M.groupByPhase([{ p: "" }, { p: "" }], (r) => r.p).map((r) => r.head)).toEqual(["", ""]);
  });
  it("words the placement and the first-match window", () => {
    expect(M.placementText({ place: 3, bracket: "Gold", division: "13 Power" })).toBe("3rd in Gold (13 Power)");
    expect(M.placementText({ place: 1, of: 12 })).toBe("1st of 12");
    expect(M.placementText({ place: 2, bracket: "Silver", of: 6 })).toBe("2nd of 6 in Silver");
    expect(M.windowText({ from: "8:00 AM", to: "9:00 AM" })).toBe("First match 8:00–9:00 AM");
    expect(M.windowText({ from: "11:00 AM", to: "1:00 PM" })).toBe("First match 11:00 AM–1:00 PM");
    expect(M.windowText({ from: "8:00 AM" })).toBe("First match from 8:00 AM");
    expect(M.bracketOf({ matchNo: "R2GM5" })).toBe("Gold");
  });
});

describe("day 2 plan", () => {
  it("staff set what day 2 will be and a first-match window; families see it until matches are in", async () => {
    expect((await call("PUT", `/teams/${T}/events/wc/matches/dayplan`, PARENT, { date: SUN, plan: { what: "Gold or Silver" } })).status).toBe(403);
    expect((await owner("PUT", `/teams/${T}/events/wc/matches/dayplan`, { date: SAT, plan: { what: "Gold" } })).status).toBe(400);
    expect((await owner("PUT", `/teams/${T}/events/wc/matches/dayplan`, { date: SUN, plan: { from: "9 am", to: "8 am" } })).body.message).toMatch(/ends before/);
    expect((await owner("PUT", `/teams/${T}/events/wc/matches/dayplan`, { date: SUN, plan: { from: "soon" } })).status).toBe(400);
    const r = await owner("PUT", `/teams/${T}/events/wc/matches/dayplan`, { date: SUN, plan: { what: "Gold or Silver", from: "8 am", to: "9:00 AM" } });
    expect(r.status).toBe(200);
    expect((await doc()).dayPlans).toEqual({ [SUN]: { what: "Gold or Silver", from: "8:00 AM", to: "9:00 AM" } });

    const t = await loadTeam(T, "rpc");
    const days = matchDays(t, "wc");
    expect(days.map((d) => d.plan ?? "")).toEqual(["", "Gold or Silver, placed after Saturday's results. First match 8:00–9:00 AM."]);

    const on = await owner("PUT", `/teams/${T}/events/wc/share/tournament`, {});
    const v = await open(on.body.path.split("/").pop());
    expect(v.body.plans).toEqual({ [SUN]: { what: "Gold or Silver", window: "First match 8:00–9:00 AM" } });
    expect(v.body.days[0].rows.map((r: any) => [r.text, r.head ?? ""])).toEqual([
      ["vs NGV 13", "Pool 1"], ["NGV 13 v GRIT 13", ""], ["vs GRIT 13", ""], ["Crossover", "Crossover"]
    ]);
    expect(v.body.days[0].pool).toBe("");

    expect((await owner("PUT", `/teams/${T}/events/wc/matches/dayplan`, { date: SUN, plan: null })).status).toBe(200);
    expect((await doc()).dayPlans).toEqual({});
  });
});

describe("final placement", () => {
  it("staff enter where we finished; it shows on the share page and in the weekly results", async () => {
    expect((await call("PUT", `/teams/${T}/events/wc/matches/placement`, PARENT, { placement: { place: 3 } })).status).toBe(403);
    expect((await owner("PUT", `/teams/${T}/events/wc/matches/placement`, { placement: { place: 7, of: 6 } })).body.message).toMatch(/out of 6/);
    const r = await owner("PUT", `/teams/${T}/events/wc/matches/placement`, { placement: { place: 3, bracket: "Gold", division: "13 Power", of: 6 } });
    expect(r.status).toBe(200);
    expect((await doc()).placement).toEqual({ place: 3, bracket: "Gold", division: "13 Power", of: 6 });

    const t = await loadTeam(T, "rpc");
    expect(resultOf(t, "wc")).toEqual({ won: 1, lost: 1, placement: "3rd of 6 in Gold (13 Power)" });
    const mail = weekly({ teamId: T, teamName: "13 Navy", siteUrl: "https://teamhub.example", hideEmpty: true, sections: { results: true },
      content: { week: "Dec 14–20", items: [], needs: [], meals: [], dues: [], pinned: [], playerFirst: "", next: null, jobs: [], results: [{ eid: "wc", title: "Winter Classic", ...resultOf(t, "wc")! }] } } as never);
    expect(mail.html).toContain("<strong>3rd of 6 in Gold (13 Power)</strong>, <strong>1–1</strong>");
    expect(mail.text).toContain("Winter Classic: 3rd of 6 in Gold (13 Power), 1-1");

    const on = await owner("GET", `/teams/${T}/events/wc/share`);
    const v = await open(on.body.tournament.path.split("/").pop());
    expect(v.body.placement).toBe("3rd of 6 in Gold (13 Power)");

    expect((await owner("PUT", `/teams/${T}/events/wc/matches/placement`, { placement: null })).status).toBe(200);
    expect((await doc()).placement).toBeUndefined();
  });
});
