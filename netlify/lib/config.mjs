// Shared settings and moderation helpers (used by the game's functions and the admin panel).
import { getStore } from "@netlify/blobs";

export const getCfg = async () => (await getStore("dino-config").get("cfg", { type: "json" })) || {};
export const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");

// What the game is allowed to see. Used by /api/config and also sent inside /api/verify,
// so the game still gets it even if only one of the two routes is deployed.
export async function publicCfg() {
  const c = await getCfg(), n = Date.now(), out = {};
  if (c.ann && c.ann.text && c.ann.until > n) out.ann = { text: c.ann.text, left: c.ann.until - n };
  if (c.xp && c.xp.mult > 1 && c.xp.until > n) out.xp = { mult: c.xp.mult, left: c.xp.until - n };
  out.off = !!c.off;
  out.offMsg = c.offMsg || "";
  out.chat = !c.chatOff;
  out.words = (c.words || []).slice(0, 300);
  return out;
}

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
