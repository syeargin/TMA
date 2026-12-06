import { setByPhone } from "../lib/sms/outbox.js";
import { usPhone } from "../api/routes/sms.js";

/**
 * Replies to the Teem Hub number (template.yaml SmsInboundFunction), through the SNS topic the
 * number's two-way setting points at. AWS and the carriers answer STOP, HELP and UNSTOP themselves
 * and stop texts to a number that sent STOP; this keeps the site in step, so the Account page shows
 * texts as off after STOP and on again after UNSTOP (or START). Anything else is ignored.
 */
const STOP = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "OPTOUT", "OPT-OUT", "REVOKE"]);
const START = new Set(["UNSTOP", "START", "YES", "UNSUBSCRIBE-STOP"]);

type SnsEvent = { Records?: { Sns?: { Message?: string } }[] };

export function keywordOf(body: string): "stop" | "start" | null {
  const word = body.trim().split(/\s+/)[0]?.toUpperCase().replace(/[^A-Z-]/g, "") ?? "";
  if (STOP.has(word)) return "stop";
  if (START.has(word)) return "start";
  return null;
}

export const handler = async (event: SnsEvent) => {
  let handled = 0;
  for (const r of event.Records ?? []) {
    let m: { originationNumber?: string; messageBody?: string } = {};
    try { m = JSON.parse(r.Sns?.Message ?? "{}"); } catch { continue; }
    const phone = usPhone(String(m.originationNumber ?? ""));
    const k = keywordOf(String(m.messageBody ?? ""));
    if (!phone || !k) continue;
    handled += await setByPhone(phone, k === "stop" ? "off" : "on", k === "stop" ? "reply STOP" : "reply UNSTOP");
  }
  return { handled };
};
