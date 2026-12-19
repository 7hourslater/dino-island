// Public, read-only: what the game needs to know (announcement, XP event, online switch).
import { getCfg } from "../lib/config.mjs";

export default async () => {
  const c = await getCfg(), n = Date.now(), out = {};
  if (c.ann && c.ann.text && c.ann.until > n) out.ann = { text: c.ann.text, left: c.ann.until - n };
  if (c.xp && c.xp.mult > 1 && c.xp.until > n) out.xp = { mult: c.xp.mult, left: c.xp.until - n };
  out.off = !!c.off;
  out.offMsg = c.offMsg || "";
  return new Response(JSON.stringify(out), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
};
export const config = { path: "/api/config" };
