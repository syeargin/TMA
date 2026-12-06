/**
 * Text alerts (Messaging M4): what a text says and when it may go.
 *
 * - Texts use the plain GSM alphabet only. One curly quote or emoji switches a whole text to Unicode,
 *   which cuts a segment from 160 characters to 70 and triples the cost, so they're swapped out.
 * - A text is one segment (160 characters) where it can be; urgent posts may use two (306).
 * - Quiet hours: none between 9 PM and 6 AM in the team's time zone. Anything due then goes at 6:01 AM.
 */
import { localParts, zonedInstant } from "../comms/zoned.js";

export const QUIET = { from: "21:00", to: "06:00", sendAt: "06:01" } as const;
export const ONE_SEGMENT = 160;
export const TWO_SEGMENTS = 306;

/** The GSM 03.38 characters a text can use without becoming Unicode (the basic set and the extension table). */
const GSM = new Set(
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà" + "^{}\\[~]|€"
);
const EXTENDED = new Set("^{}\\[~]|€");
const SWAP: Record<string, string> = {
  "‘": "'", "’": "'", "‚": "'", "‛": "'", "′": "'", "“": '"', "”": '"', "„": '"', "″": '"',
  "–": "-", "—": "-", "‒": "-", "‐": "-", "‑": "-", "…": "...", "·": "-", "•": "-",
  " ": " ", " ": " ", " ": " ", "\t": " ", "á": "a", "í": "i", "ó": "o", "ú": "u", "ç": "c", "â": "a", "ê": "e", "ô": "o"
};

/** The text as plain GSM characters: curly quotes and dashes straightened, emoji and the like dropped, spaces tidied. */
export function plain(s: string): string {
  let out = "";
  for (const ch of s.normalize("NFC")) {
    const c = SWAP[ch] ?? ch;
    for (const x of c) if (GSM.has(x)) out += x;
  }
  return out.replace(/[ ]{2,}/g, " ").replace(/\s*\n\s*/g, " ").trim();
}

/** Characters a text uses (the extension characters count twice). */
export const gsmLength = (s: string) => [...s].reduce((n, c) => n + (EXTENDED.has(c) ? 2 : 1), 0);
export const segments = (s: string) => (gsmLength(s) <= ONE_SEGMENT ? 1 : Math.ceil(gsmLength(s) / 153));

/**
 * Prefix + body + link, cutting the body (at a word, with "...") so the whole fits `max`.
 * The prefix and link are never cut.
 */
export function fit(prefix: string, body: string, link: string, max = ONE_SEGMENT): string {
  const p = plain(prefix) + (/\s$/.test(prefix) ? " " : ""), l = link ? ` ${plain(link)}` : "";
  let b = plain(body);
  const room = max - gsmLength(p) - gsmLength(l);
  if (gsmLength(b) > room) {
    let cut = b.slice(0, Math.max(0, room - 3));
    const space = cut.lastIndexOf(" ");
    if (space > room / 2) cut = cut.slice(0, space);
    b = `${cut.replace(/[\s,.;:-]+$/, "")}...`;
  }
  return `${p}${b}${l}`;
}

/** Quiet hours where the team is: 9 PM to 6 AM. */
export function isQuiet(at: Date, zone: string): boolean {
  const hhmm = localParts(at, zone).hhmm;
  return hhmm >= QUIET.from || hhmm < QUIET.to;
}

/** When a text due at `at` may go: now, or 6:01 AM the next morning (or this morning, before 6). */
export function sendAfter(at: Date, zone: string): Date {
  if (!isQuiet(at, zone)) return at;
  const { date, hhmm } = localParts(at, zone);
  const day = hhmm < QUIET.to ? date : new Date(Date.parse(`${date}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);
  return zonedInstant(day, QUIET.sendAt, zone);
}

/** "TODAY's", "TOMORROW's" or "Thu Dec 10" for a date, as the team sees it. */
export function whenWord(date: string, zone: string, now = new Date()): string {
  const today = localParts(now, zone).date;
  const tomorrow = new Date(Date.parse(`${today}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);
  if (date === today) return "TODAY";
  if (date === tomorrow) return "TOMORROW";
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).replace(",", "");
}
