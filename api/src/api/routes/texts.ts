/**
 * Texting from the site (Messaging M4): the "Text families" step after cancelling or changing a date,
 * the reach shown before ticking "Urgent: text families", and short links (lib/links.ts).
 */
import { z } from "zod";
import { loadAccess } from "../context.js";
import { badRequest, json, notFound, parseBody } from "../http.js";
import type { Router } from "../router.js";
import { checkId } from "../util.js";
import { resolveLink } from "../../lib/links.js";
import { previewScheduleText, previewUrgentText, sendScheduleText } from "../../lib/sms/alerts.js";

const scheduleSchema = z.object({
  /** The schedule row: an event id, "<eid>-<date>" for a date of a series, or a practice's "pr-…" key. */
  key: z.string().min(1).max(120).regex(/^[\w-]+$/),
  change: z.enum(["cancelled", "changed"]),
  /** A few words of their own, like "The gym lost power." */
  note: z.string().max(120).default("")
}).strict();

export function textRoutes(r: Router) {
  r.on("POST", "/teams/{teamId}/texts/schedule/preview", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.require("schedule");
    const b = parseBody(scheduleSchema, body);
    const p = await previewScheduleText(a.teamId, a.clubId, b.key, b.change, b.note, caller.sub);
    if (!p) throw notFound("That date isn't on the schedule.");
    return json(200, p);
  });

  r.on("POST", "/teams/{teamId}/texts/schedule", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.require("schedule");
    const b = parseBody(scheduleSchema, body);
    const res = await sendScheduleText(a.teamId, a.clubId, b.key, b.change, b.note, caller.sub);
    if (!res) throw notFound("That date isn't on the schedule.");
    if (res.reason === "past") throw badRequest("Texts are for dates in the next two weeks.");
    return json(200, res);
  });

  r.on("POST", "/teams/{teamId}/texts/urgent/preview", async ({ caller, params, body }) => {
    const a = await loadAccess(caller, checkId(params.teamId, "team"));
    a.require("announce");
    const b = parseBody(z.object({ title: z.string().max(80).default(""), text: z.string().max(4000).default("") }).strict(), body);
    return json(200, await previewUrgentText(a.teamId, a.clubId, b.title, b.text, caller.sub));
  });

  /** Where a short link in a text goes. Signed in: the page it opens checks access as usual. */
  r.on("GET", "/links/{code}", async ({ params }) => {
    const path = await resolveLink(params.code ?? "");
    if (!path) throw notFound("That link has expired. Open Teem Hub to see what's new.");
    return json(200, { path });
  });
}
