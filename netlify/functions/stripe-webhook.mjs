// Stripe calls this by itself when a payment completes, so the game gets the purchase
// even if the player closes the tab before the redirect.
// Needs the environment variable STRIPE_WEBHOOK_SECRET (starts with whsec_).
import crypto from "node:crypto";
import { grant } from "../lib/grant.mjs";

const signatureOk = (raw, header, secret) => {
  const parts = {};
  for (const kv of String(header || "").split(",")) { const [k, v] = kv.split("="); if (k && v && !parts[k]) parts[k] = v; }
  if (!parts.t || !parts.v1) return false;
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return false; // reject old replays
  const expected = crypto.createHmac("sha256", secret).update(parts.t + "." + raw).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(parts.v1);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

export default async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return new Response("not configured", { status: 500 });
  const raw = await req.text();
  if (!signatureOk(raw, req.headers.get("stripe-signature"), secret)) return new Response("bad signature", { status: 400 });
  let ev;
  try { ev = JSON.parse(raw); } catch { return new Response("bad json", { status: 400 }); }
  if (ev.type === "checkout.session.completed" || ev.type === "checkout.session.async_payment_succeeded") {
    const s = ev.data && ev.data.object;
    if (s && s.payment_status === "paid") await grant(s.id, s.client_reference_id);
  }
  return new Response("ok");
};

export const config = { path: "/api/stripe-webhook" };
