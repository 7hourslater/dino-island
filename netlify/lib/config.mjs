// Shared settings and moderation helpers (used by the game's functions and the admin panel).
import { getStore } from "@netlify/blobs";

export const getCfg = async () => (await getStore("dino-config").get("cfg", { type: "json" })) || {};
export const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");

// True if the text contains a word from the owner's blocked-words list.
export async function hasBlocked(text) {
  const words = ((await getCfg()).words || []).map(norm).filter(Boolean);
  const t = norm(text);
  return words.some((w) => t.includes(w));
}
export const isBanned = async (uid) => await getStore("dino-bans").get("b_" + uid, { type: "json" });

// Lists every key with a prefix, however many there are.
export async function listKeys(store, prefix) {
  const out = [];
  const r = store.list({ prefix, paginate: true });
  if (r && typeof r[Symbol.asyncIterator] === "function") {
    for await (const page of r) for (const b of page.blobs) out.push(b.key);
  } else {
    const x = await r;
    for (const b of x.blobs) out.push(b.key);
  }
  return out;
}
