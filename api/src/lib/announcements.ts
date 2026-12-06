import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE } from "./db.js";
import { keys } from "./keys.js";
import { clubOfTeam } from "./clubs.js";
import { sendUrgentText } from "./sms/alerts.js";
import { notifyAnnouncement } from "./comms/events.js";
import { deleteItem, getItem, putItem, queryAll } from "../api/util.js";

/**
 * Scheduled announcements. A post can carry `publishAt` (it goes up then) and `downAt` (it comes down
 * then, to Past posts). Times are UTC ISO strings; the API turns the team's local time into them.
 *
 * Who sees what is decided by the times alone, so a page load is always exact. Timers (one item per
 * pending change under ANNTIMER) let the planner, every 15 minutes, send a scheduled post's email
 * once and nudge open pages to refresh when it goes up or comes down.
 */

type Ann = Record<string, unknown>;
const ms = (iso: unknown) => (typeof iso === "string" ? Date.parse(iso) : NaN);

/** Up: its go-up time has come (or it has none) and it hasn't been taken down. */
export function annIsUp(a: Ann, now = Date.now()): boolean {
  const up = ms(a.publishAt), down = ms(a.downAt);
  return !(up > now) && !(down <= now);
}
export const annIsScheduled = (a: Ann, now = Date.now()) => ms(a.publishAt) > now;
export const annIsPast = (a: Ann, now = Date.now()) => !annIsScheduled(a, now) && ms(a.downAt) <= now;

const PK = "ANNTIMER";
const timerKey = (iso: string, teamId: string, aid: string, kind: "up" | "down") => ({ PK, SK: `${iso}#${teamId}#${aid}#${kind}` });

/** Keeps a post's timers in step with its times: removes the old ones, adds one for each time still ahead. */
export async function syncAnnTimers(teamId: string, aid: string, before: Ann | undefined, after: Ann | undefined, now = Date.now()) {
  for (const kind of ["up", "down"] as const) {
    const field = kind === "up" ? "publishAt" : "downAt";
    const was = before?.[field], next = after?.[field];
    if (typeof was === "string" && was !== next) await deleteItem(timerKey(was, teamId, aid, kind)).catch(() => {});
    if (typeof next === "string" && ms(next) > now) await putItem({ ...timerKey(next, teamId, aid, kind), type: "AnnTimer", teamId, aid, kind, at: next });
  }
}

/**
 * Runs the timers that are due: a post that goes up gets `liveAt` (which refreshes open pages through the
 * live-updates stream) and, if it was set to email, its email, once. A post that comes down gets `downDone`.
 * A timer whose post changed or was deleted since is dropped.
 */
export async function runAnnTimers(now = new Date()): Promise<{ up: number; down: number; emailed: number }> {
  const due = await queryAll({ KeyConditionExpression: "PK = :p AND SK <= :end", ExpressionAttributeValues: { ":p": PK, ":end": `${now.toISOString()}#￿` } });
  const out = { up: 0, down: 0, emailed: 0 };
  for (const t of due) {
    const teamId = String(t.teamId), aid = String(t.aid), kind = t.kind === "down" ? "down" : "up";
    try {
      const a = await getItem(keys.announcement(teamId, aid));
      const field = kind === "up" ? "publishAt" : "downAt";
      if (a && a[field] === t.at) {
        const mark = kind === "up" ? "liveAt" : "downDone";
        await ddb.send(new UpdateCommand({ TableName: TABLE, Key: keys.announcement(teamId, aid), UpdateExpression: "SET #m = :now", ExpressionAttributeNames: { "#m": mark }, ExpressionAttributeValues: { ":now": now.toISOString() } }));
        if (kind === "up") {
          out.up++;
          if (a.emailOnPublish && !a.emailedAt) {
            const r = await notifyAnnouncement(teamId, await clubOfTeam(teamId), aid, String(a.by ?? ""));
            out.emailed += r.emailed;
          }
          // "Urgent: text families": texted once, now that it's up (sendUrgentText checks textedAt).
          if (a.urgent && !a.textedAt) await sendUrgentText(teamId, await clubOfTeam(teamId), aid, String(a.by ?? ""));
        } else out.down++;
      }
      await deleteItem({ PK: String(t.PK), SK: String(t.SK) });
    } catch (err) {
      // Left in place, so the next run tries again (the email is sent at most once: notifyAnnouncement checks emailedAt).
      console.error(JSON.stringify({ msg: "announcement timer failed", teamId, aid, kind, error: String(err) }));
    }
  }
  return out;
}
