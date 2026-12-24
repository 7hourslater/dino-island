// Public, read-only: what the game needs to know (announcement, XP event, online and chat switches).
import { publicCfg } from "../lib/config.mjs";

export default async () =>
  new Response(JSON.stringify(await publicCfg()), { headers: { "content-type": "application/json", "cache-control": "no-store" } });

export const config = { path: "/api/config" };
