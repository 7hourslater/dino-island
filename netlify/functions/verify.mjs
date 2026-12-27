// The game asks this what a player owns. It also confirms a purchase when the player comes back
// from Stripe (a backup for the webhook). The redirect check needs STRIPE_SECRET_KEY.
import { getEnt, saveEnt, grant, parseRef, cleanUid } from "../lib/grant.mjs";
import { getStore } from "@netlify/blobs";
import { isBanned, publicCfg } from "../lib/config.mjs";

const HEAD = { "content-type": "application/json", "cache-control": "no-store" };
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: HEAD });

export default async (req) => {
  const url = new URL(req.url);
  const uid = cleanUid(url.searchParams.get("uid"));
  if (uid.length < 8 || uid.length > 80) return json({ error: "bad uid" }, 400);

  // The game tells us a Second Chance was used.
  if (req.method === "POST" && url.searchParams.get("action") === "use_revive") {
    const ent = await getEnt(uid);
    if (ent.rev > 0) { ent.rev--; await saveEnt(uid, ent); }
    return json({ ok: true, ent });
  }

  const sid = url.searchParams.get("session_id");
  if (!sid) { const ban = await isBanned(uid); const top = (await getStore("dino-leaderboard").get("top", { type: "json" })) || [], me = top.find((e) => e.id === uid); return json({ ent: await getEnt(uid), banned: ban ? (ban.reason || "Banned") : undefined, cfg: await publicCfg(), rb: (me && me.rb) || 0 }); } // what this player owns

  if (!/^cs_[A-Za-z0-9_]+$/.test(sid)) return json({ paid: false, error: "bad session" }, 400);
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) return json({ paid: false, error: "not configured", ent: await getEnt(uid) }, 500);
  const r = await fetch("https://api.stripe.com/v1/checkout/sessions/" + sid, { headers: { Authorization: "Bearer " + secret } });
  if (!r.ok) return json({ paid: false }, 404);
  const s = await r.json();
  if (s.payment_status !== "paid") return json({ paid: false });

  // A receipt only counts for the player whose code was in the payment, so links cannot be shared.
  const ref = parseRef(s.client_reference_id);
  if (ref.uid !== uid) return json({ paid: true, mismatch: true, ent: await getEnt(uid) });
  const g = await grant(sid, s.client_reference_id);
  return json({ paid: true, pending: !!g.pending, item: ref.item, ent: await getEnt(uid) });
};

export const config = { path: "/api/verify" };
