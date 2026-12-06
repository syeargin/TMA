/**
 * Short links for texts (teemhub.net/l/7Kq2xD): a full address would take a third of a text. Each
 * code points at a page on the site and expires with the text's delivery record (90 days). Opening one
 * still needs signing in, like any other page, so a code alone shows nothing private.
 */
import { randomBytes } from "node:crypto";
import { ddb, TABLE } from "./db.js";
import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { getItem } from "../api/util.js";
import { siteUrl } from "./mail/invite-mail.js";
import { RETENTION } from "../shared/privacy.js";

const ABC = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"; // no 0/O, 1/l/I
export const linkKey = (code: string) => ({ PK: `LINK#${code}`, SK: "META" });
export const LINK_CODE = /^[A-Za-z0-9]{6}$/;

function code(): string {
  const b = randomBytes(6);
  return [...b].map((x) => ABC[x % ABC.length]).join("");
}

/** A short link to `path` (a page on the site, like /teams/t13/schedule). Returns it without https://. */
export async function shortLink(path: string): Promise<string> {
  if (!path.startsWith("/")) throw new Error("Short links point at a page on the site.");
  for (let i = 0; i < 5; i++) {
    const c = code();
    try {
      await ddb.send(new PutCommand({
        TableName: TABLE, ConditionExpression: "attribute_not_exists(PK)",
        Item: { ...linkKey(c), type: "Link", path, createdAt: new Date().toISOString(), ttl: Math.floor(Date.now() / 1000) + RETENTION.deliveryDays * 86400 }
      }));
      return `${siteUrl().replace(/^https?:\/\//, "")}/l/${c}`;
    } catch (e) {
      if ((e as { name?: string }).name !== "ConditionalCheckFailedException") throw e;
    }
  }
  throw new Error("Couldn't make a short link.");
}

/** Where a code points, or null when it's unknown or expired. */
export async function resolveLink(c: string): Promise<string | null> {
  if (!LINK_CODE.test(c)) return null;
  const item = await getItem(linkKey(c));
  if (!item || (typeof item.ttl === "number" && item.ttl * 1000 < Date.now())) return null;
  return typeof item.path === "string" ? item.path : null;
}
