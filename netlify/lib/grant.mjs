// Shared purchase logic: what each product gives, and how it is recorded for a player.
import { getStore } from "@netlify/blobs";

const H = 3600e3, D = 864e5;

// Keys here are the item ids the game puts in the payment link (before the "__" and player code).
// Upgrades: every paid purchase adds ONE tier (max 3). Boosts add time or uses.
export const PRODUCTS = {
  gro: { upn: ["gro", 3] },
  hide: { upn: ["hide", 3] },
  spd: { upn: ["spd", 3] },
  start: { upn: ["start", 3] },
  xp2_1h: { xp: H }, xp2_24h: { xp: 24 * H },
  vip_30d: { vip: 30 * D }, revive3: { rev: 3 },
};

export const cleanUid = (u) => String(u || "").replace(/[^A-Za-z0-9_-]/g, "");

// The game sets client_reference_id to  "<item>__<playerCode>"
export const parseRef = (ref) => {
  const s = String(ref || "");
  const i = s.lastIndexOf("__");
  if (i < 1) return { item: s, uid: "" };
  return { item: s.slice(0, i), uid: cleanUid(s.slice(i + 2)) };
};

const blank = () => ({ own: [], xp: 0, vip: 0, rev: 0, up: {} });
export const getEnt = async (uid) =>
  (await getStore("dino-entitlements").get("u_" + uid, { type: "json" })) || blank();
export const saveEnt = (uid, ent) => getStore("dino-entitlements").setJSON("u_" + uid, ent);

async function logPurchase(uid, item, sid) {
  const st = getStore("dino-log"), list = (await st.get("purchases", { type: "json" })) || [];
  list.unshift({ t: Date.now(), uid, item, sid });
  await st.setJSON("purchases", list.slice(0, 300));
}

// A payment that arrives for a player with no account (someone skipped the game's own checks)
// is never lost. It waits here and is applied the moment that player creates an account.
async function addPending(uid, sid, ref) {
  const st = getStore("dino-pending"), k = "p_" + uid;
  const list = (await st.get(k, { type: "json" })) || [];
  if (!list.some((x) => x.sid === sid)) { list.push({ sid, ref }); await st.setJSON(k, list.slice(-50)); }
}
export async function applyPending(uid) {
  const st = getStore("dino-pending"), k = "p_" + uid;
  const list = await st.get(k, { type: "json" });
  if (!list || !list.length) return 0;
  await st.delete(k);
  for (const x of list) await grant(x.sid, x.ref, true);
  return list.length;
}

// Records one paid Stripe session for a player. Safe to call twice for the same session.
// Only players with an account receive items straight away.
export async function grant(sid, ref, force) {
  const { item, uid } = parseRef(ref);
  const p = PRODUCTS[item];
  if (!p || uid.length < 8 || uid.length > 80) return { ok: false, reason: "unknown item or player" };
  if (!force && !(await getStore("dino-accounts").get("u_" + uid))) {
    await addPending(uid, sid, ref);
    return { ok: true, pending: true, item, uid };
  }

  const used = getStore("dino-sessions");
  if (await used.get(sid)) return { ok: true, already: true, item, uid };
  // onlyIfNew makes the first caller win if the webhook and the redirect arrive together.
  const w = await used.set(sid, "1", { onlyIfNew: true });
  if (w && w.modified === false) return { ok: true, already: true, item, uid };

  const ent = await getEnt(uid);
  const now = Date.now();
  if (p.upn) { const k = p.upn[0]; ent.up = ent.up || {}; ent.up[k] = Math.min(p.upn[1], (ent.up[k] || 0) + 1); }
  if (p.xp) ent.xp = Math.max(now, ent.xp) + p.xp;
  if (p.vip) ent.vip = Math.max(now, ent.vip) + p.vip;
  if (p.rev) ent.rev += p.rev;
  await saveEnt(uid, ent);
  await logPurchase(uid, item, sid);
  return { ok: true, item, uid, ent };
}
