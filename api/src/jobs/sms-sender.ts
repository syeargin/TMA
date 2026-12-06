import { releaseHeld, sendTexts } from "../lib/sms/outbox.js";

/**
 * Sends queued texts (template.yaml SmsSenderFunction). The API and the 15-minute job call it without
 * waiting, with the ids they queued. Each text is sent at most once (lib/sms/outbox.ts claims it first).
 * Called with no ids, it sends texts held overnight whose time has come.
 */
export const handler = async (event: { ids?: unknown }) => {
  const ids = Array.isArray(event.ids) ? event.ids.filter((i): i is string => typeof i === "string" && /^[0-9a-f]{32}$/.test(i)) : [];
  if (!ids.length) { const released = await releaseHeld(); console.log(JSON.stringify({ msg: "held texts released", released })); return { released }; }
  const sent = await sendTexts(ids);
  console.log(JSON.stringify({ msg: "texts sent", asked: ids.length, sent }));
  return { sent };
};
