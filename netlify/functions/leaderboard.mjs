import { getStore } from "@netlify/blobs";
import { hasBlocked, isBanned } from "../lib/config.mjs";

const HEAD = { "content-type": "application/json", "cache-control": "no-store" };
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: HEAD });

// Same XP curve as the game: XP needed to reach level l.
const LX = (l) => Math.round(15 * Math.pow(l - 1, 1.85));
const levelOf = (xp) => { let l = 1; while (l < 100 && xp >= LX(l + 1)) l++; return l; };

export default async (req) => {
  const store = getStore("dino-leaderboard");
  const list = (await store.get("top", { type: "json" })) || [];

  if (req.method === "POST") {
    let b;
    try { b = await req.json(); } catch { return json({ error: "bad json" }, 400); }
    const id = String(b.id || "").slice(0, 60);
    if (id.length < 8) return json({ error: "bad id" }, 400);
    if (await isBanned(id)) return json({ error: "banned" }, 403);
    let name = String(b.name || "Dino").replace(/[^\w .\-]/g, "").trim().slice(0, 14) || "Dino";
    if (await hasBlocked(name)) name = "Player";
    // The game caps XP at level 100, so any score above that is fake and is rejected.
    const xp = Math.max(0, Math.floor(+b.xp || 0));
    if (xp > LX(100)) return json({ error: "bad score" }, 400);
    const lv = levelOf(xp); // level is worked out from XP here, never trusted from the browser
    const now = Date.now();
    const i = list.findIndex((e) => e.id === id);
    if (i >= 0) {
      if (now - list[i].ts < 5000) return json({ ok: true, skipped: true }); // slow down spammers
      if (xp > list[i].xp) list[i] = { id, name, lv, xp, ts: now };
      else { list[i].name = name; list[i].ts = now; }
    } else {
      list.push({ id, name, lv, xp, ts: now });
    }
    list.sort((a, c) => c.xp - a.xp);
    await store.setJSON("top", list.slice(0, 200));
    return json({ ok: true });
  }

  // Never send player ids back to the browser.
  return json(list.slice(0, 50).map(({ name, lv, xp }) => ({ name, lv, xp })));
};

export const config = { path: "/api/leaderboard" };
