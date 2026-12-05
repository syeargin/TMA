import { runPlanner } from "../lib/comms/planner.js";
import { runAnnTimers } from "../lib/announcements.js";

/** Every 15 minutes (template.yaml PlannerFunction): queues the scheduled emails that are due on each team. */
export const handler = async () => {
  // Scheduled announcements first: one that goes up now can be in this run's weekly email.
  const ann = await runAnnTimers().catch((err) => { console.error(JSON.stringify({ msg: "announcement timers failed", error: String(err) })); return null; });
  const result = await runPlanner();
  console.log(JSON.stringify({ msg: "planner run", teams: result.teams, sends: result.sends, announcements: ann }));
  return { teams: result.teams, sends: result.sends.length };
};
