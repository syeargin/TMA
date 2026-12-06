import { runPlanner } from "../lib/comms/planner.js";
import { runAnnTimers } from "../lib/announcements.js";
import { releaseHeld } from "../lib/sms/outbox.js";

/** Every 15 minutes (template.yaml PlannerFunction): queues the scheduled emails that are due on each team. */
export const handler = async () => {
  // Scheduled announcements first: one that goes up now can be in this run's weekly email.
  const ann = await runAnnTimers().catch((err) => { console.error(JSON.stringify({ msg: "announcement timers failed", error: String(err) })); return null; });
  // Texts held overnight go at 6:01 AM where each team is (this job runs at :01, :16, :31 and :46).
  const texts = await releaseHeld().catch((err) => { console.error(JSON.stringify({ msg: "held texts failed", error: String(err) })); return null; });
  const result = await runPlanner();
  console.log(JSON.stringify({ msg: "planner run", teams: result.teams, sends: result.sends, announcements: ann, texts }));
  return { teams: result.teams, sends: result.sends.length };
};
