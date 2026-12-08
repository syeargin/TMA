/**
 * Sharing a tournament outside the team (lib/share.ts): staff turn links on and off; anyone with a link
 * opens it at /public/share?k=<code> with no sign-in. The code rides in the query string, which the
 * API's access log doesn't record (like calendar links).
 */
import { z } from "zod";
import { keys } from "../../lib/keys.js";
import { GROUP_LABELS, noteOpen, publicView, setShare, shareEnds, sharesFor, type ShareRecord } from "../../lib/share.js";
import { onDuty, workList, type MatchDoc, type WorkGroup } from "../../shared/matches.js";
import { loadAccess, type TeamAccess } from "../context.js";
import { badRequest, forbidden, json, notFound, parseBody } from "../http.js";
import type { Router } from "../router.js";
import { checkId, getItem, queryAll } from "../util.js";

const str = (v: unknown) => (typeof v === "string" ? v : "");

const GROUPS = ["A", "B", "all"] as const;
const tournamentBody = z.object({
  on: z.boolean().optional(),
  reset: z.boolean().optional(),
  works: z.boolean().optional(),
  results: z.boolean().optional(),
  roster: z.boolean().optional()
}).strict();
const refBody = z.object({
  on: z.boolean().optional(),
  reset: z.boolean().optional(),
  /** The picture or text was just shared (for "jobs changed since you shared"). */
  shared: z.boolean().optional()
}).strict();

async function tournamentOf(a: TeamAccess, eid: string) {
  const ev = await getItem(keys.event(a.teamId, checkId(eid, "event")));
  if (!ev || ev.kind !== "tournament") throw notFound("That tournament isn't on the schedule.");
  return ev;
}

const view = (s: ShareRecord | undefined) => s ? {
  code: s.code, on: s.on, path: `/s/${s.code}`, opens: s.opens, createdAt: s.createdAt,
  ...(s.options ? { options: s.options } : {}), ...(s.sharedAt ? { sharedAt: s.sharedAt } : {})
} : null;

export function shareRoutes(r: Router) {
  /** The tournament's links, and for ref jobs: each group's size, work matches and when its jobs last changed. */
  r.on("GET", "/teams/{teamId}/events/{eid}/share", async ({ caller, params }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    if (!a.can("schedule") && !a.can("refjobs")) throw forbidden("Only coaches, coordinators and team admins can share a tournament.");
    const ev = await tournamentOf(a, params.eid!);
    const [shares, doc, players] = await Promise.all([
      sharesFor(a.teamId, String(ev.eid ?? params.eid)),
      getItem({ PK: `TEAM#${a.teamId}`, SK: `EVENT#${params.eid}#MATCHES` }) as Promise<(MatchDoc & { updatedAt?: string }) | undefined>,
      queryAll({ KeyConditionExpression: "PK = :p AND begins_with(SK, :s)", ExpressionAttributeValues: { ":p": `TEAM#${a.teamId}`, ":s": "PLAYER#" } })
    ]);
    const roster = players.filter((p) => !String(p.SK).endsWith("#CONTACTS") && p.active !== false).map((p) => ({ pid: String(p.SK).slice(7), refTeam: str(p.refTeam) || undefined }));
    const works = workList(doc);
    const refOn = a.has("refjobs") && a.can("refjobs");
    return json(200, {
      endsOn: shareEnds(str(ev.endDate) || str(ev.date)),
      canTournament: a.can("schedule"),
      tournament: view(shares.find((s) => s.kind === "tournament")),
      ref: refOn ? GROUPS.map((g) => ({
        group: g, label: GROUP_LABELS[g], players: onDuty(roster, g).length,
        works: works.filter((w) => g === "all" || w.group === g).length,
        jobsChangedAt: doc?.updatedAt ?? null,
        link: view(shares.find((s) => s.kind === "ref" && s.group === g))
      })) : []
    });
  });

  r.on("PUT", "/teams/{teamId}/events/{eid}/share/tournament", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.require("schedule");
    await tournamentOf(a, params.eid!);
    const b = parseBody(tournamentBody, body);
    const options = Object.fromEntries((["works", "results", "roster"] as const).filter((k) => b[k] !== undefined).map((k) => [k, b[k]]));
    const s = await setShare(a.teamId, a.clubId, params.eid!, "tournament", undefined, caller.sub, { on: b.on, reset: b.reset, options });
    return json(200, view(s));
  });

  r.on("PUT", "/teams/{teamId}/events/{eid}/share/ref/{group}", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.require("refjobs");
    a.requireFeature("refjobs");
    await tournamentOf(a, params.eid!);
    const group = params.group as WorkGroup;
    if (!(GROUPS as readonly string[]).includes(group)) throw badRequest("Pick Group A, Group B or the whole team.");
    const b = parseBody(refBody, body);
    const s = await setShare(a.teamId, a.clubId, params.eid!, "ref", group, caller.sub, b);
    return json(200, view(s));
  });
}

export function sharePublicRoutes(r: Router) {
  r.on("GET", "/public/share", async ({ event }) => {
    const code = String(event.queryStringParameters?.k ?? "");
    const v = await publicView(code);
    if (!v) return { statusCode: 404, headers: { "content-type": "application/json", "cache-control": "no-store", "x-robots-tag": "noindex" }, body: JSON.stringify({ error: "not_found", message: "This link was turned off or replaced. Ask the team for a new one." }) };
    if (v.kind === "tournament") await noteOpen(code);
    return { statusCode: 200, headers: { "content-type": "application/json", "cache-control": "no-store", "x-robots-tag": "noindex" }, body: JSON.stringify(v) };
  });
}
