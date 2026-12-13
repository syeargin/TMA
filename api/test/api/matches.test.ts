import { beforeAll, describe, expect, it } from "vitest";
process.env.TABLE_NAME = "TeamHub-test-matches";
process.env.MAIL_TRANSPORT = "memory";
const { event, freshTable } = await import("./harness.js");
const { handler } = await import("../../src/api/handler.js");
const { ddb, TABLE } = await import("../../src/lib/db.js");
const { keys } = await import("../../src/lib/keys.js");
const { describeChange } = await import("../../src/realtime/changes.js");
const M = await import("../../src/shared/matches.js");
type MatchDoc = import("../../src/shared/matches.js").MatchDoc;
type Result = import("../../src/shared/matches.js").Result;
const { PutCommand } = await import("@aws-sdk/lib-dynamodb");

type Res = { status: number; body: any };
async function call(method: string, path: string, sub: string, body?: unknown, email?: string): Promise<Res> {
  const r = await handler(event(method, path, sub, body, email));
  return { status: r.statusCode ?? 0, body: r.body ? JSON.parse(r.body) : undefined };
}
const OWNER = "u-owner", COACH = "u-coach", MIA = "u-mia", DAN = "u-dan", FOOD = "u-food";
const owner = (m: string, p: string, b?: unknown) => call(m, p, OWNER, b, "owner@example.com");
const put = (Item: Record<string, unknown>) => ddb.send(new PutCommand({ TableName: TABLE, Item }));
const T = "m13";
const member = (sub: string, roles: string[], pid = "") => put({ ...keys.member(T, sub), ...keys.memberGsi(T, sub), type: "Membership", status: "active", sub, roles, pid });
const save = (who: string, mid: string, b: Record<string, unknown>, eid = "fc") => call("PUT", `/teams/${T}/events/${eid}/matches/${mid}`, who, b);
const bundle = async (who: string) => (await call("GET", `/teams/${T}`, who)).body;

beforeAll(async () => {
  await freshTable();
  expect((await owner("GET", "/me")).body.platformAdmin).toBe(true);
  expect((await owner("POST", "/clubs", { clubId: "mc", name: "Match Club" })).status).toBe(201);
  expect((await owner("POST", "/teams", { clubId: "mc", teamId: T, name: "Match 13" })).status).toBe(201);
  await put({ ...keys.event(T, "fc"), type: "Event", eid: "fc", kind: "tournament", title: "Fall Classic", date: "2026-11-14", endDate: "2026-11-15" });
  await put({ ...keys.event(T, "hb"), type: "Event", eid: "hb", kind: "tournament", title: "Halloween Bash", date: "2026-10-31" });
  await put({ ...keys.event(T, "pr"), type: "Event", eid: "pr", kind: "practice", title: "Practice", date: "2026-11-10" });
  await put({ ...keys.player(T, "p1"), type: "Player", first: "Ava" });
  await put({ ...keys.player(T, "p2"), type: "Player", first: "Bea" });
  await member(COACH, ["coach"]); await member(MIA, ["parent"], "p1"); await member(DAN, ["parent"], "p2"); await member(FOOD, ["food"]);
});

describe("match rules (shared)", () => {
  it("works out the result from the sets, leaving a 2-set split to staff", () => {
    expect(M.suggestedResult({ format: 3, sets: [{ us: 25, them: 21 }, { us: 23, them: 25 }, { us: 15, them: 11 }] })).toBe("W");
    expect(M.suggestedResult({ format: 3, sets: [{ us: 19, them: 25 }, { us: 22, them: 25 }] })).toBe("L");
    expect(M.suggestedResult({ format: 3, sets: [{ us: 25, them: 19 }] })).toBe("");
    expect(M.suggestedResult({ format: 2, sets: [{ us: 25, them: 19 }, { us: 20, them: 25 }] })).toBe("");
    expect(M.suggestedResult({ format: 2, sets: [{ us: 25, them: 19 }, { us: 25, them: 23 }] })).toBe("W");
    expect(M.suggestedResult({ format: 5, sets: [{ us: 25, them: 19 }, { us: 25, them: 23 }, { us: 20, them: 25 }, { us: 25, them: 22 }] })).toBe("W");
  });
  it("finds sets that can't happen", () => {
    expect(M.matchProblem({ format: 3, sets: [{ us: 25, them: 25 }], result: "" })).toMatch(/tied/);
    expect(M.matchProblem({ format: 3, sets: [{ us: 25, them: 20 }, { us: 25, them: 20 }, { us: 15, them: 10 }], result: "W" })).toMatch(/already won/);
    expect(M.matchProblem({ format: 2, sets: [{ us: 25, them: 20 }, { us: 25, them: 20 }, { us: 15, them: 10 }], result: "W" })).toMatch(/at most 2/);
    expect(M.matchProblem({ format: 3, sets: [{ us: 25, them: 20 }, { us: 25, them: 20 }], result: "L" })).toMatch(/sets say win/);
    expect(M.matchProblem({ format: 2, sets: [{ us: 25, them: 20 }, { us: 20, them: 25 }], result: "L" })).toBe("");
  });
  it("lists a tournament's days, 3 rows each unless changed, and adds them up", () => {
    expect(M.tournamentDays("2026-11-14", "2026-11-15")).toEqual(["2026-11-14", "2026-11-15"]);
    expect(M.tournamentDays("2026-10-31")).toEqual(["2026-10-31"]);
    const doc = {
      slots: { "2026-11-14": 4 },
      matches: {
        "2026-11-14-1": { date: "2026-11-14", n: 1, format: 3, sets: [{ us: 25, them: 21 }, { us: 23, them: 25 }, { us: 15, them: 11 }], result: "W" },
        "2026-11-14-2": { date: "2026-11-14", n: 2, format: 3, sets: [{ us: 19, them: 25 }, { us: 22, them: 25 }], result: "L" },
        "2026-11-15-5": { date: "2026-11-15", n: 5, format: 3, sets: [], result: "" }
      }
    } as MatchDoc;
    const v = M.tournamentView(doc, ["2026-11-14", "2026-11-15"]);
    expect(v.days.map((d) => d.rows.length)).toEqual([4, 5]);
    expect(v.days[0].totals).toMatchObject({ played: 2, won: 1, lost: 1, setsWon: 2, setsLost: 3, pointsFor: 104, pointsAgainst: 107, toPlay: 2 });
    expect(v.totals).toMatchObject({ played: 2, toPlay: 7 });
    expect(M.pointDiff(v.totals)).toBe("−3");
  });
  it("puts the season together: last 10, each set's record and opponents met twice", () => {
    const m = (date: string, n: number, opponent: string, result: Result, sets: [number, number][]) => ({ date, n, opponent, result, format: 3 as const, sets: sets.map(([us, them]) => ({ us, them })) });
    const docs = {
      a: { matches: { x: m("2026-09-06", 1, "Lakeside 13 Gold", "W", [[25, 20], [25, 18]]), y: m("2026-09-06", 2, "River City", "L", [[20, 25], [25, 23], [10, 15]]) } },
      b: { matches: { z: m("2026-10-31", 1, " lakeside 13  gold", "W", [[25, 22], [21, 25], [15, 9]]), w: { date: "2026-10-31", n: 2, format: 3 as const, sets: [], result: "" as const } } }
    };
    const all = M.seasonMatches([{ eid: "a", title: "Labor Day" }, { eid: "b", title: "Halloween" }], docs);
    expect(all.map((x) => x.opponent?.trim())).toEqual(["Lakeside 13 Gold", "River City", "lakeside 13  gold"]);
    const s = M.seasonStats(all);
    expect(M.record(s.totals)).toBe("2–1");
    expect(s.last).toEqual(["W", "L", "W"]);
    expect(s.bySet).toEqual([{ set: 1, won: 2, lost: 1 }, { set: 2, won: 2, lost: 1 }, { set: 3, won: 1, lost: 1 }]);
    expect(s.opponents).toEqual([{ name: "Lakeside 13 Gold", won: 2, lost: 0, setsWon: 4, setsLost: 1 }]);
    expect(s.latest?.title).toBe("Halloween");
  });
});

describe("entering scores", () => {
  it("lets staff save a match, filling in the result and dropping empty trailing sets", async () => {
    const r = await save(COACH, "2026-11-14-1", { time: "8:00 AM", court: "6", opponent: "Lakeside 13 Gold", format: 3, sets: [{ us: 25, them: 18 }, { us: 25, them: 20 }, { us: 0, them: 0 }] });
    expect(r.status).toBe(200);
    expect(r.body.match).toMatchObject({ date: "2026-11-14", n: 1, result: "W", sets: [{ us: 25, them: 18 }, { us: 25, them: 20 }] });
    const b = await bundle(MIA);
    expect(b.matches.fc.matches["2026-11-14-1"]).toMatchObject({ opponent: "Lakeside 13 Gold", result: "W" });
  });

  it("refuses scores that don't add up, days outside the tournament and events that aren't tournaments", async () => {
    expect((await save(COACH, "2026-11-14-2", { format: 3, sets: [{ us: 25, them: 20 }, { us: 25, them: 20 }], result: "L" })).body.message).toMatch(/sets say win/);
    expect((await save(COACH, "2026-11-14-2", { format: 2, sets: [{ us: 25, them: 20 }, { us: 20, them: 25 }] })).body.message).toMatch(/pick Win or Loss/);
    expect((await save(COACH, "2026-11-14-2", { format: 2, sets: [{ us: 25, them: 20 }, { us: 20, them: 25 }], result: "L" })).status).toBe(200);
    expect((await save(COACH, "2026-11-16-1", { format: 3 })).body.message).toMatch(/isn't part of the tournament/);
    expect((await save(COACH, "2026-11-14-13", { format: 3 })).status).toBe(400);
    expect((await save(COACH, "2026-11-10-1", { format: 3 }, "pr")).status).toBe(404);
    expect((await save(COACH, "2026-11-14-3", { format: 4 })).status).toBe(400);
    expect((await save(COACH, "2026-11-14-3", { format: 3, extra: 1 })).status).toBe(400);
  });

  it("is staff only until a parent is made the tournament's scorekeeper, then just for that tournament", async () => {
    expect((await save(MIA, "2026-11-14-3", { format: 3 })).status).toBe(403);
    expect((await save(FOOD, "2026-11-14-3", { format: 3 })).status).toBe(403);
    expect((await call("PUT", `/teams/${T}/events/fc/scorekeeper`, MIA, { sub: MIA })).status).toBe(403);
    expect((await call("PUT", `/teams/${T}/events/fc/scorekeeper`, COACH, { sub: FOOD })).body.message).toMatch(/has to be a parent/);
    expect((await call("PUT", `/teams/${T}/events/fc/scorekeeper`, COACH, { sub: MIA })).status).toBe(200);
    expect((await save(MIA, "2026-11-14-3", { opponent: "Northside", format: 3, sets: [{ us: 19, them: 25 }, { us: 22, them: 25 }] })).body.match.result).toBe("L");
    expect((await save(DAN, "2026-11-14-4", { format: 3 })).status).toBe(403);
    expect((await save(MIA, "2026-10-31-1", { format: 3 }, "hb")).status).toBe(403);
    expect((await bundle(DAN)).matches.fc.scorekeeper).toBe(MIA);
    // Taking it away ends it.
    expect((await call("PUT", `/teams/${T}/events/fc/scorekeeper`, COACH, { sub: null })).status).toBe(200);
    expect((await save(MIA, "2026-11-14-3", { format: 3 })).status).toBe(403);
    expect((await bundle(DAN)).matches.fc.scorekeeper).toBeUndefined();
  });

  it("adds and removes rows, never below what's entered", async () => {
    const slots = (who: string, date: string, n: number) => call("PUT", `/teams/${T}/events/fc/matchslots`, who, { date, slots: n });
    expect((await slots(COACH, "2026-11-14", 4)).status).toBe(200);
    expect((await save(COACH, "2026-11-14-4", { opponent: "Metro", format: 3, sets: [{ us: 25, them: 23 }, { us: 25, them: 22 }] })).status).toBe(200);
    expect((await slots(COACH, "2026-11-14", 3)).body.message).toMatch(/Clear the last match/);
    expect((await slots(COACH, "2026-11-15", 2)).status).toBe(200);
    expect((await slots(MIA, "2026-11-15", 5)).status).toBe(403);
    await call("PUT", `/teams/${T}/events/fc/scorekeeper`, COACH, { sub: MIA });
    expect((await slots(MIA, "2026-11-15", 3)).status).toBe(200);
    expect((await slots(MIA, "2026-11-15", 2)).body.message).toMatch(/Only coaches/);
    expect((await slots(COACH, "2026-11-20", 3)).status).toBe(400);
    const doc = (await bundle(COACH)).matches.fc;
    expect(M.tournamentView(doc, ["2026-11-14", "2026-11-15"]).days.map((d) => d.rows.length)).toEqual([4, 3]);
    expect(M.record(M.tournamentView(doc, ["2026-11-14", "2026-11-15"]).totals)).toBe("2–2");
    // Clearing a match empties its row.
    expect((await call("DELETE", `/teams/${T}/events/fc/matches/2026-11-14-4`, COACH)).status).toBe(204);
    expect((await bundle(COACH)).matches.fc.matches["2026-11-14-4"]).toBeUndefined();
  });

  it("is hidden and locked when the team turns the feature off", async () => {
    expect((await owner("PUT", `/teams/${T}/features`, { features: { matches: false } })).status).toBe(200);
    expect((await bundle(MIA)).matches).toEqual({});
    expect((await save(COACH, "2026-11-14-5", { format: 3 })).status).toBe(409);
    expect((await owner("PUT", `/teams/${T}/features`, { features: { matches: true } })).status).toBe(200);
    expect((await bundle(MIA)).matches.fc).toBeTruthy();
  });

  it("tells live pages that the matches changed", () => {
    expect(describeChange(`TEAM#${T}`, "EVENT#fc#MATCHES")).toEqual({ teamId: T, collection: "matches" });
  });
});

describe("work matches (the team refs)", () => {
  const wurl = (wid: string) => `/teams/${T}/events/fc/work/${wid}`;
  it("rotates jobs inside the group, starting somewhere new each time", () => {
    const one = M.rotateJobs(["a", "b", "c", "d", "e"]);
    expect(one).toMatchObject({ a: { s1: "Book", s2: "Libero", s3: "Lines" }, b: { s1: "Score", s2: "Lines", s3: "Book" } });
    expect(M.rotateJobs(["a", "b", "c", "d", "e"], 1).a.s1).toBe("Score");
    expect(M.onDuty([{ pid: "a" }, { pid: "b", refTeam: "B" }], "B").map((p) => p.pid)).toEqual(["b"]);
    expect(M.minutesOfDay("1:00 PM")).toBe(780);
  });

  it("adds a work match with the group picked to keep the work even, and its jobs filled", async () => {
    await put({ ...keys.player(T, "p3"), type: "Player", first: "Cam", refTeam: "B" });
    await put({ ...keys.player(T, "p4"), type: "Player", first: "Dee", refTeam: "B" });
    const one = await call("PUT", wurl("new"), COACH, { date: "2026-11-14", time: "8:00 AM", court: "6", matchNo: "1", teams: ["Lakeside 13 Gold", "Coastal 13 Red"] });
    expect(one.status).toBe(200);
    expect(one.body.work).toMatchObject({ group: "A", auto: true, teams: ["Lakeside 13 Gold", "Coastal 13 Red"] });
    expect(Object.keys(one.body.work.jobs).sort()).toEqual(["p1", "p2"]);
    const two = await call("PUT", wurl("new"), COACH, { date: "2026-11-15", time: "10:00 AM", teams: ["Riverside", "Harbor"] });
    expect(two.body.work.group).toBe("B");
    expect(Object.keys(two.body.work.jobs).sort()).toEqual(["p3", "p4"]);
    // Picked by hand: the whole team, everyone gets a job.
    const three = await call("PUT", wurl(two.body.work.id), COACH, { date: "2026-11-15", time: "10:00 AM", teams: ["Riverside", "Harbor"], group: "all" });
    expect(three.body.work).toMatchObject({ group: "all", auto: false });
    expect(Object.keys(three.body.work.jobs).length).toBe(4);
    const doc = (await bundle(MIA)).matches.fc as MatchDoc;
    expect(Object.keys(doc.work!).length).toBe(2);
  });

  it("changes and rotates jobs, and only staff manage work matches", async () => {
    const doc = (await bundle(COACH)).matches.fc as MatchDoc;
    const w = M.workList(doc)[0];
    expect((await call("PUT", wurl(w.id), MIA, { date: w.date, teams: w.teams })).status).toBe(403);
    const set = await call("PUT", `${wurl(w.id)}/jobs`, COACH, { jobs: { p1: { s1: "Lines", s2: "" } } });
    expect(set.body.work.jobs).toEqual({ p1: { s1: "Lines" } });
    expect((await call("PUT", `${wurl(w.id)}/jobs`, COACH, { jobs: { p1: { s1: "Juggling" } } })).status).toBe(400);
    const rot = await call("PUT", `${wurl(w.id)}/jobs`, COACH, { rotate: true });
    expect(Object.keys(rot.body.work.jobs).sort()).toEqual(["p1", "p2"]);
    expect((await call("PUT", wurl("new"), COACH, { date: "2026-11-20", teams: ["X", "Y"] })).status).toBe(400);
    expect((await call("DELETE", wurl(w.id), COACH)).status).toBe(204);
    expect(Object.keys(((await bundle(COACH)).matches.fc as MatchDoc).work!).length).toBe(1);
  });
});

describe("fast match entry", () => {
  const E = "wc", D1 = "2026-12-12", D2 = "2026-12-13";
  const url = (p: string) => `/teams/${T}/events/${E}/${p}`;
  const doc = async () => (await bundle(COACH)).matches[E] as MatchDoc;
  beforeAll(async () => {
    await put({ ...keys.event(T, E), type: "Event", eid: E, kind: "tournament", title: "Winter Classic", date: D1, endDate: D2 });
  });

  it("reads hurried times and orders pools so nobody plays twice in a row", () => {
    expect(["8", "830", "8:30", "2p", "2:15 pm", "14:00", "12", "13a", "x"].map(M.readTime))
      .toEqual(["8:00 AM", "8:30 AM", "8:30 AM", "2:00 PM", "2:15 PM", "2:00 PM", "12:00 PM", "", ""]);
    expect(M.poolOrder(4).map((m) => `${m.a}v${m.b}w${m.w}`)).toEqual(["1v3w2", "2v4w1", "1v4w3", "2v3w4", "3v4w1", "1v2w4"]);
    for (const size of [3, 5, 6]) {
      const o = M.poolOrder(size);
      expect(o.length).toBe((size * (size - 1)) / 2);
      for (const m of o) expect([m.a, m.b]).not.toContain(m.w);
      if (size > 3) o.forEach((m, i) => { if (i) expect([o[i - 1].a, o[i - 1].b].some((t) => t === m.a || t === m.b)).toBe(false); });
    }
    expect(M.nextRound("Quarterfinal")).toBe("Semifinal");
    expect(M.nextRound("Final")).toBe("");
  });

  it("adds a pool's matches at once: ours to play in the first empty rows, ours to work with groups and jobs", async () => {
    // Row 2 already has something typed in it.
    expect((await call("PUT", url(`matches/${D1}-2/schedule`), COACH, { opponent: "Placeholder" })).status).toBe(200);
    const r = await call("POST", url("matches/bulk"), COACH, {
      date: D1,
      play: [{ time: "9:00 AM", court: "6", opponent: "Metro 13 Black", format: 2 }, { time: "11:00 AM", court: "6", opponent: "Coastal 13 Red", format: 2 }, { time: "1:00 PM", court: "6", opponent: "Lakeside 13 Gold", format: 2 }],
      work: [{ time: "8:00 AM", court: "6", matchNo: "1", teams: ["Lakeside 13 Gold", "Coastal 13 Red"] }]
    });
    expect(r.status).toBe(200);
    expect(r.body.matches.map((m: { n: number }) => m.n)).toEqual([1, 3, 4]);
    const d = await doc();
    expect(d.slots?.[D1]).toBe(4);
    expect(d.matches![`${D1}-4`]).toMatchObject({ opponent: "Lakeside 13 Gold", format: 2, sets: [], result: "" });
    expect(M.workList(d)).toHaveLength(1);
    expect(M.workList(d)[0]).toMatchObject({ matchNo: "1", auto: true });
    expect(Object.keys(M.workList(d)[0].jobs ?? {}).length).toBeGreaterThan(0);
    // Parents and bad input are turned away.
    expect((await call("POST", url("matches/bulk"), MIA, { date: D1, play: [{ opponent: "X" }] })).status).toBe(403);
    expect((await call("POST", url("matches/bulk"), COACH, { date: "2026-12-20", play: [{ opponent: "X" }] })).status).toBe(400);
    expect((await call("POST", url("matches/bulk"), COACH, { date: D1, play: [{ time: "soonish" }] })).status).toBe(400);
    expect((await call("POST", url("matches/bulk"), COACH, { date: D1 })).status).toBe(400);
  });

  it("changes a match's time, court and opponent without touching its score, and keeps bracket labels on a score save", async () => {
    await save(COACH, `${D1}-1`, { time: "9:00 AM", court: "6", opponent: "Metro 13 Black", format: 2, sets: [{ us: 25, them: 20 }, { us: 25, them: 18 }] }, E);
    const r = await call("PUT", url(`matches/${D1}-1/schedule`), COACH, { time: "9:30 AM", court: "" });
    expect(r.status).toBe(200);
    expect(r.body.match).toMatchObject({ time: "9:30 AM", opponent: "Metro 13 Black", result: "W", sets: [{ us: 25, them: 20 }, { us: 25, them: 18 }] });
    expect(r.body.match.court).toBeUndefined();
    expect((await call("PUT", url(`matches/${D1}-1/schedule`), COACH, { time: "later" })).status).toBe(400);
    expect((await call("PUT", url(`matches/${D1}-1/schedule`), MIA, { time: "10:00 AM" })).status).toBe(403);
    // The tournament's scorekeeper can fix a time too.
    await call("PUT", url("scorekeeper"), OWNER, { sub: DAN });
    expect((await call("PUT", url(`matches/${D1}-3/schedule`), DAN, { court: "7" })).status).toBe(200);
  });

  it("adds the next round: rows that wait on a result, and the one that didn't happen drops off", async () => {
    const r = await call("POST", url("matches/bulk"), COACH, {
      date: D2,
      play: [{ time: "9:00 AM", court: "3", round: "Gold Quarterfinal" }, { time: "10:00 AM", court: "3", round: "Gold Semifinal", ifWe: "win", after: "#0" }],
      work: [{ time: "10:00 AM", court: "3", round: "Gold Quarterfinal", ifWe: "lose", after: "#0" }]
    });
    expect(r.status).toBe(200);
    const [qf, sf] = r.body.matches;
    expect(sf).toMatchObject({ ifWe: "win", after: `${D2}-${qf.n}`, round: "Gold Semifinal" });
    expect(r.body.work[0]).toMatchObject({ ifWe: "lose", after: `${D2}-${qf.n}`, teams: ["", ""] });
    // Before the quarterfinal is played, both could happen.
    let d = await doc();
    expect(M.dropped(d, sf)).toBe(false);
    // A day nobody had touched keeps just the rows added (no empty starter rows).
    expect(M.tournamentView(d, [D2]).days[0].rows).toHaveLength(2);
    expect(M.tournamentView(d, [D2]).days[0].totals.toPlay).toBe(2);
    // A win: the semifinal stays, the work match drops off; the label survives the score save.
    await save(COACH, `${D2}-${qf.n}`, { opponent: "Harbor 13", format: 3, sets: [{ us: 25, them: 20 }, { us: 25, them: 22 }] }, E);
    d = await doc();
    expect(d.matches![`${D2}-${qf.n}`].round).toBe("Gold Quarterfinal");
    expect(M.dropped(d, d.matches![`${D2}-${sf.n}`])).toBe(false);
    expect(M.dropped(d, M.workList(d).find((w) => w.date === D2))).toBe(true);
    // A loss instead: the semifinal row drops off and isn't counted as still to play.
    await save(COACH, `${D2}-${qf.n}`, { format: 3, sets: [{ us: 20, them: 25 }, { us: 22, them: 25 }] }, E);
    d = await doc();
    const day = M.tournamentView(d, [D2]).days[0];
    expect(day.rows.find((x) => x.n === sf.n)?.dropped).toBe(true);
    expect(day.totals).toMatchObject({ played: 1, lost: 1, toPlay: 0 });
    // A work row waiting for its teams can be saved with them later.
    const w = M.workList(d).find((x) => x.date === D2)!;
    const fixed = await call("PUT", url(`work/${w.id}`), COACH, { date: D2, time: "10:00 AM", court: "3", teams: ["Harbor 13", "Summit 13"] });
    expect(fixed.body.work).toMatchObject({ ifWe: "lose", round: "Gold Quarterfinal", teams: ["Harbor 13", "Summit 13"] });
    expect((await call("POST", url("matches/bulk"), COACH, { date: D2, play: [{ ifWe: "win", after: "#3" }] })).status).toBe(400);
  });
});

describe("match numbers and deleting a match", () => {
  const E = "nb", D = "2027-01-09";
  const url = (p: string) => `/teams/${T}/events/${E}/${p}`;
  const doc = async () => (await bundle(COACH)).matches[E] as MatchDoc;
  beforeAll(async () => {
    await put({ ...keys.event(T, E), type: "Event", eid: E, kind: "tournament", title: "New Year Bash", date: D });
  });

  it("reads numbers as typed, labels them, and spots duplicates", () => {
    expect(M.readMatchNo("P7 M2")).toEqual({ pool: "7", matchNo: "2" });
    expect(M.readMatchNo("7-2")).toEqual({ pool: "7", matchNo: "2" });
    expect(M.readMatchNo("Match 154")).toEqual({ matchNo: "154" });
    expect(M.readMatchNo("G2")).toEqual({ matchNo: "G2" });
    expect(M.matchLabel({ matchNo: "2", pool: "7" })).toBe("M2");
    expect(M.matchLabel({ matchNo: "2", pool: "7" }, true)).toBe("P7 · M2");
    expect(M.matchLabel({})).toBe("");
    const d = { matches: { a: { date: D, n: 1, matchNo: "2", pool: "7", format: 2, sets: [] }, b: { date: D, n: 2, matchNo: "2", pool: "8", format: 2, sets: [] } }, work: { w: { id: "w", date: D, matchNo: "2", pool: "7", teams: ["x", "y"], group: "A" } } } as unknown as MatchDoc;
    expect([...M.duplicateNumbers(d, D)].sort()).toEqual(["a", "w"]);
    expect(M.poolsOn(d, D)).toEqual(["7", "8"]);
  });

  it("keeps numbers and pools through the pool fill, schedule edits and score saves", async () => {
    const r = await call("POST", url("matches/bulk"), COACH, {
      date: D,
      play: [{ time: "9:00 AM", opponent: "Metro", matchNo: "2", pool: "7", format: 2 }, { time: "11:00 AM", opponent: "Coastal", matchNo: "4", pool: "7", format: 2 }, { time: "1:00 PM", opponent: "Lakeside", matchNo: "6", pool: "7", format: 2 }],
      work: [{ time: "8:00 AM", matchNo: "1", pool: "7", teams: ["Lakeside", "Coastal"] }]
    });
    expect(r.status).toBe(200);
    expect(r.body.matches[0]).toMatchObject({ matchNo: "2", pool: "7" });
    expect(r.body.work[0]).toMatchObject({ matchNo: "1", pool: "7" });
    expect((await call("PUT", url(`matches/${D}-1/schedule`), COACH, { matchNo: "3" })).body.match).toMatchObject({ matchNo: "3", pool: "7" });
    await save(COACH, `${D}-1`, { opponent: "Metro", format: 2, sets: [{ us: 25, them: 20 }, { us: 25, them: 19 }] }, E);
    let d = await doc();
    expect(d.matches![`${D}-1`]).toMatchObject({ matchNo: "3", pool: "7", result: "W" });
    // A work match saved without its pool (as the Ref jobs page does) keeps it.
    const w = M.workList(d)[0];
    await call("PUT", url(`work/${w.id}`), COACH, { date: D, teams: w.teams, matchNo: "1", group: "B" });
    d = await doc();
    expect(M.workList(d)[0]).toMatchObject({ pool: "7", matchNo: "1" });
  });

  it("deletes a match and its row, moving later rows up and keeping their links", async () => {
    // Row 3 waits on row 2.
    const r = await call("POST", url("matches/bulk"), COACH, { date: D, play: [{ time: "3:00 PM", round: "Gold Semifinal", ifWe: "win", after: `${D}-2` }] });
    expect(r.body.matches[0].n).toBe(4);
    expect((await call("POST", url(`matches/${D}-1/delete`), MIA)).status).toBe(403);
    expect((await call("POST", url(`matches/${D}-1/delete`), COACH)).status).toBe(200);
    let d = await doc();
    expect(Object.keys(d.matches!).sort()).toEqual([`${D}-1`, `${D}-2`, `${D}-3`]);
    expect(d.matches![`${D}-1`]).toMatchObject({ opponent: "Coastal", matchNo: "4" });
    expect(d.matches![`${D}-3`]).toMatchObject({ round: "Gold Semifinal", after: `${D}-1` });
    expect(d.slots![D]).toBe(3);
    // Keep: the waiting row stays as a plain row.
    await call("POST", url(`matches/${D}-1/delete`), COACH, { dependents: "keep" });
    d = await doc();
    expect(d.matches![`${D}-2`]).toMatchObject({ round: "Gold Semifinal" });
    expect(d.matches![`${D}-2`].after).toBeUndefined();
    // Delete: rows waiting on it go too, including a work match.
    await call("POST", url("matches/bulk"), COACH, { date: D, play: [{ round: "Gold Final", ifWe: "win", after: `${D}-2` }], work: [{ round: "Gold Semifinal", ifWe: "lose", after: `${D}-2` }] });
    const del = await call("POST", url(`matches/${D}-2/delete`), COACH, { dependents: "delete" });
    expect(del.body).toEqual({ deleted: 2, deletedWork: 1 });
    d = await doc();
    expect(Object.values(d.matches!).map((m) => m.opponent)).toEqual(["Lakeside"]);
    expect(M.workList(d)).toHaveLength(1);
    expect((await call("POST", url(`matches/${D}-9/delete`), COACH)).status).toBe(404);
  });
});

describe("tournament match codes (shared)", () => {
  it("reads codes, their pools and the short forms typed after a pool", () => {
    expect(M.readCode("R1P1M3")).toMatchObject({ round: 1, kind: "P", group: 1, match: 3, pool: "R1P1" });
    expect(M.readCode("r1x3m1")).toMatchObject({ round: 1, kind: "X", group: 3, match: 1 });
    expect(M.readCode("R2GM5")).toMatchObject({ round: 2, kind: "G", group: 0, match: 5 });
    expect(M.readCode("154")).toBeNull();
    expect(M.readMatchNo("R1P1M3")).toEqual({ matchNo: "R1P1M3", pool: "R1P1" });
    expect(M.readMatchNo("r1x3m1")).toEqual({ matchNo: "R1X3M1" });
    expect(M.expandCode("X3", "R1P1")).toBe("R1X3M1");
    expect(M.expandCode("G5", "R2P1")).toBe("R2GM5");
    expect(M.expandCode("X3", "1")).toBe("X3");
    expect(M.matchLabel({ matchNo: "R1X3M1", pool: "R1P1" }, true)).toBe("R1X3M1");
    expect(M.matchLabel({ matchNo: "2", pool: "7" }, true)).toBe("P7 · M2");
  });
  it("sorts codes by round, then pools, crossovers and brackets, then match", () => {
    const order = ["R2GM1", "R1X3M1", "R1P1M3", "R1P1M1", "R1X1M1", "R2GM5"].sort((a, b) => M.numberKey(a) - M.numberKey(b));
    expect(order).toEqual(["R1P1M1", "R1P1M3", "R1X1M1", "R1X3M1", "R2GM1", "R2GM5"]);
    expect(M.numberKey("2")).toBeLessThan(M.numberKey("10"));
    expect(M.numberKey("154")).toBeLessThan(M.numberKey("R1P1M1"));
  });
});

describe("after pool play: paths by finish, and day 2 after a match", () => {
  const E = "xo", D1 = "2026-12-12", D2 = "2026-12-13";
  const url = (p: string) => `/teams/${T}/events/${E}/${p}`;
  const doc = async () => (await bundle(COACH)).matches[E] as MatchDoc;
  beforeAll(async () => {
    await put({ ...keys.event(T, E), type: "Event", eid: E, kind: "tournament", title: "Winter Classic", date: D1, endDate: D2 });
  });

  it("adds the pool, the paths for each finish, and drops the others once the finish is confirmed", async () => {
    // Pool R1P1: we play M1 and M3, work M2.
    let r = await call("POST", url("matches/bulk"), COACH, {
      date: D1,
      play: [{ time: "8:00 AM", court: "7", opponent: "NGV 13", matchNo: "R1P1M1", pool: "R1P1" }, { time: "10:00 AM", court: "7", opponent: "GRIT 13", matchNo: "R1P1M3", pool: "R1P1" }],
      work: [{ time: "9:00 AM", court: "7", matchNo: "R1P1M2", pool: "R1P1", teams: ["GRIT 13", "NGV 13"] }]
    });
    expect(r.status).toBe(200);
    // The Future table: 1st works X2 then plays X1; 2nd plays X3; 3rd plays X2.
    r = await call("POST", url("matches/bulk"), COACH, {
      date: D1,
      play: [
        { time: "12:30 PM", court: "9", matchNo: "R1X1M1", round: "Crossover", ifPlace: 1, afterPool: "R1P1" },
        { time: "11:30 AM", court: "9", matchNo: "R1X3M1", round: "Crossover", ifPlace: 2, afterPool: "R1P1" },
        { time: "11:30 AM", court: "7", matchNo: "R1X2M1", round: "Crossover", ifPlace: 3, afterPool: "R1P1" }
      ],
      work: [{ time: "11:30 AM", court: "7", matchNo: "R1X2M1", round: "Crossover", ifPlace: 1, afterPool: "R1P1" }]
    });
    expect(r.status).toBe(200);
    const [x1, x3, x2] = r.body.matches;
    expect(x3).toMatchObject({ ifPlace: 2, afterPool: "R1P1", n: 4 });
    let d = await doc();
    expect(M.poolPaths(d)).toEqual([{ pool: "R1P1", name: "R1P1", places: [1, 2, 3], date: D1 }]);
    expect(M.ifText(d, x3)).toBe("If we finish 2nd in R1P1");
    // Nothing drops before the finish is known; all three paths count as possible, not as "to play".
    expect([x1, x2, x3].some((x) => M.dropped(d, x))).toBe(false);
    // Scores alone: 1–1 doesn't settle it.
    await save(COACH, `${D1}-1`, { format: 3, sets: [{ us: 16, them: 25 }, { us: 24, them: 26 }] }, E);
    await save(COACH, `${D1}-2`, { format: 3, sets: [{ us: 25, them: 23 }, { us: 25, them: 12 }] }, E);
    d = await doc();
    expect(M.finishFromScores(d, "R1P1", 3)).toBeNull();
    // Only staff confirm it; a parent can't.
    expect((await call("PUT", url("matches/finish"), MIA, { pool: "R1P1", place: 2 })).status).toBe(403);
    expect((await call("PUT", url("matches/finish"), COACH, { pool: "R9P9", place: 2 })).status).toBe(404);
    expect((await call("PUT", url("matches/finish"), COACH, { pool: "r1p1", place: 2 })).body).toEqual({ pool: "R1P1", place: 2 });
    d = await doc();
    expect(d.finishes).toEqual({ R1P1: 2 });
    expect(M.dropped(d, d.matches![`${D1}-${x3.n}`])).toBe(false);
    expect(M.dropped(d, d.matches![`${D1}-${x1.n}`])).toBe(true);
    expect(M.dropped(d, d.matches![`${D1}-${x2.n}`])).toBe(true);
    expect(M.dropped(d, M.workList(d).find((w) => w.ifPlace === 1))).toBe(true);
    const day = M.tournamentView(d, [D1]).days[0];
    expect(day.totals.toPlay).toBe(1);
    // Cleared: every path is possible again.
    await call("PUT", url("matches/finish"), COACH, { pool: "R1P1", place: null });
    d = await doc();
    expect(d.finishes).toEqual({});
    expect(M.dropped(d, d.matches![`${D1}-${x1.n}`])).toBe(false);
    await call("PUT", url("matches/finish"), COACH, { pool: "R1P1", place: 2 });
  });

  it("hangs day 2 off the crossover: if we win, Gold on Sunday; if we lose, Silver; chains drop with their path", async () => {
    let d = await doc();
    const x3 = Object.entries(d.matches!).find(([, m]) => m.matchNo === "R1X3M1")!;
    const x1 = Object.entries(d.matches!).find(([, m]) => m.matchNo === "R1X1M1")!;
    const r = await call("POST", url("matches/bulk"), COACH, {
      date: D1,
      play: [
        { date: D2, time: "8:00 AM", court: "4", matchNo: "R2GM1", round: "Gold Quarterfinal", ifWe: "win", after: x3[0] },
        { date: D2, time: "9:00 AM", court: "3", matchNo: "R2SM1", round: "Silver Quarterfinal", ifWe: "lose", after: x3[0] },
        { date: D2, time: "8:00 AM", court: "6", round: "Gold Semifinal", ifWe: "win", after: x1[0] }
      ]
    });
    expect(r.status).toBe(200);
    const [gold, silver, fromX1] = r.body.matches;
    expect(gold).toMatchObject({ date: D2, n: 1 });
    expect(silver).toMatchObject({ date: D2, n: 2 });
    d = await doc();
    expect(d.slots![D2]).toBe(3);
    // 1st's crossover didn't happen (we finished 2nd), so neither does what hangs off it.
    expect(M.dropped(d, d.matches![`${D2}-${fromX1.n}`])).toBe(true);
    expect(M.ifText(d, gold)).toBe("If we win R1X3M1");
    // Win the crossover: Gold stays, Silver drops.
    await save(COACH, x3[0], { opponent: "Prolink 13", format: 3, sets: [{ us: 25, them: 18 }, { us: 25, them: 20 }] }, E);
    d = await doc();
    expect(M.dropped(d, d.matches![`${D2}-1`])).toBe(false);
    expect(M.dropped(d, d.matches![`${D2}-2`])).toBe(true);
    // A row can't wait on both a result and a finish; a day outside the tournament is refused.
    expect((await call("POST", url("matches/bulk"), COACH, { date: D1, play: [{ ifWe: "win", after: x3[0], ifPlace: 1, afterPool: "R1P1" }] })).status).toBe(400);
    expect((await call("POST", url("matches/bulk"), COACH, { date: D1, play: [{ date: "2026-12-20", opponent: "X" }] })).status).toBe(400);
  });
});

describe("reading the Future table pasted from the tournament site", () => {
  it("reads finishes, work, codes, times and courts; skips what comes before Future", () => {
    const text = `Standings
1st
NGV 13 Nikki Natl
Future
1st

R1X1M1

Sat 12:30 pm
Ct 9 A5 Sportsplex
1st

Work: NGV 13 Nikki Natl
R1X2M1

Sat 11:30 am
Ct 7 A5 Sportsplex
2nd

A5 13-2 Tom
plays
R1X3M1

Sat 11:30 am
Ct 9 A5 Sportsplex
3rd

GRIT 13 Premier
plays
R1X2M1

Sat 11:30 am
Ct 7 A5 Sportsplex`;
    const { lines, skipped } = M.readFuture(text);
    expect(skipped).toEqual([]);
    expect(lines).toEqual([
      { place: 1, work: false, code: "R1X1M1", time: "12:30 PM", court: "9", weekday: "sat" },
      { place: 1, work: true, code: "R1X2M1", time: "11:30 AM", court: "7", weekday: "sat" },
      { place: 2, work: false, code: "R1X3M1", time: "11:30 AM", court: "9", weekday: "sat" },
      { place: 3, work: false, code: "R1X2M1", time: "11:30 AM", court: "7", weekday: "sat" }
    ]);
    expect(M.dayOfWeek(["2026-12-12", "2026-12-13"], "sat")).toBe("2026-12-12");
    expect(M.dayOfWeek(["2026-12-12", "2026-12-13"], "mon")).toBe("");
  });
});
