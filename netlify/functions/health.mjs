// Open https://YOURSITE.netlify.app/api/health to see what is working.
// It only reports yes/no, never any secret values.
import { getStore } from "@netlify/blobs";

export default async () => {
  const out = {
    functions: true, // if you can read this, the functions folder was deployed
    storage: false,
    adminConfigured: !!(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.length >= 12),
    stripeWebhookSecret: !!process.env.STRIPE_WEBHOOK_SECRET,
    stripeSecretKey: !!process.env.STRIPE_SECRET_KEY,
  };
  try {
    const s = getStore("dino-health");
    await s.set("ping", String(Date.now()));
    out.storage = !!(await s.get("ping"));
  } catch (e) {
    out.storageError = String((e && e.message) || e).slice(0, 160);
  }
  return new Response(JSON.stringify(out, null, 2), {
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
};

export const config = { path: "/api/health" };
