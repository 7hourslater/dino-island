// Owner-only admin API. Everything except "login" needs a token that only the correct
// ADMIN_PASSWORD can create. The password lives in Netlify settings, never in the code.
import crypto from "node:crypto";
import { getStore } from "@netlify/blobs";
import { PRODUCTS, getEnt, saveEnt } from "../lib/grant.mjs";
import { getCfg, listKeys, isBanned } from "../lib/config.mjs";

const HEAD = { "content-type": "application/json", "cache-control": "no-store" };
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: HEAD });
const H = 3600e3, D = 864e5, TOKEN_LIFE = 2 * H;

// ---- sign-in: password -> short-lived signed token ----
const sha = (x) => crypto.createHash("sha256").update(x).digest();
const sigKey = () => sha("dino-admin-v1|" + process.env.ADMIN_PASSWORD);
function mint() {
  const p = Buffer.from(JSON.stringify({ exp: Date.now() + TOKEN_LIFE })).toString("base64url");
  return p + "." + crypto.createHmac("sha256", sigKey()).update(p).digest("base64url");
}
function tokenOk(tok) {
  const [p, s] = String(tok || "").split(".");
  if (!p || !s) return false;
  const want = Buffer.from(crypto.createHmac("sha256", sigKey()).update(p).digest("base64url")), got = Buffer.from(s);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return false;
  try { return JSON.parse(Buffer.from(p, "base64url").toString()).exp > Date.now(); } catch { return false; }
}

const clean = (s, n) => String(s || "").replace(/[<>]/g, "").trim().slice(0, n);
const lname = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 16);
const int = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.floor(+v || 0)));

export default async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD.length < 12)
    return json({ error: "Admin is not set up. Add ADMIN_PASSWORD (12+ characters) in Netlify." }, 503);
  let b;
  try { b = await req.json(); } catch { return json({ error: "bad request" }, 400); }
  const act = String(b.action || "");

  const meta = getStore("dino-admin"), accs = getStore("dino-accounts"), bans = getStore("dino-bans");
  const lbs = getStore("dino-leaderboard"), logs = getStore("dino-log"), cfgs = getStore("dino-config");
  const audit = async (what, target, detail) => {
    const l = (await meta.get("audit", { type: "json" })) || [];
    l.unshift({ t: Date.now(), what, target: target || "", detail: detail || "" });
    await meta.setJSON("audit", l.slice(0, 200));
  };

  if (act === "login") {
    const st = (await meta.get("fails", { type: "json" })) || { n: 0, lock: 0 };
    if (st.lock > Date.now()) return json({ error: "Too many wrong passwords. Try again in 15 minutes." }, 429);
    const ok = crypto.timingSafeEqual(sha(String(b.password || "")), sha(process.env.ADMIN_PASSWORD));
    if (!ok) {
      st.n++; if (st.n >= 5) { st.lock = Date.now() + 15 * 60 * 1000; st.n = 0; }
      await meta.setJSON("fails", st);
      return json({ error: "Wrong password" }, 401);
    }
    await meta.setJSON("fails", { n: 0, lock: 0 });
    await audit("login", "", "");
    return json({ ok: true, token: mint(), expiresInMinutes: TOKEN_LIFE / 60000 });
  }
  if (!tokenOk(req.headers.get("x-admin-token"))) return json({ error: "Not signed in" }, 401);

  const loadAcct = async (name) => await accs.get("a_" + lname(name), { type: "json" });
  const saveCfg = (c) => cfgs.setJSON("cfg", c);
  const lbList = async () => (await lbs.get("top", { type: "json" })) || [];

  // ---------- overview ----------
  if (act === "stats") {
    const [a, bn, top, log] = [(await listKeys(accs, "a_")).length, (await listKeys(bans, "b_")).length, await lbList(), (await logs.get("purchases", { type: "json" })) || []];
    return json({ accounts: a, banned: bn, leaderboard: top.length, purchases: log.length, purchases24h: log.filter((x) => Date.now() - x.t < D).length,
      flags: { stripeWebhook: !!process.env.STRIPE_WEBHOOK_SECRET, stripeKey: !!process.env.STRIPE_SECRET_KEY } });
  }

  // ---------- accounts ----------
  if (act === "accounts") {
    const keys = (await listKeys(accs, "a_" + lname(b.q))).slice(0, 50);
    const rows = await Promise.all(keys.map(async (k) => {
      const a = await accs.get(k, { type: "json" });
      if (!a) return null;
      return { name: a.name, created: a.created, devices: a.devices.length, last: Math.max(0, ...a.devices.map((d) => d.last)), banned: !!(await isBanned(a.uid)) };
    }));
    return json({ rows: rows.filter(Boolean) });
  }
  if (act === "account") {
    const a = await loadAcct(b.name);
    if (!a) return json({ error: "No such account" }, 404);
    const ent = await getEnt(a.uid), ban = await isBanned(a.uid), top = await lbList();
    const i = top.findIndex((e) => e.id === a.uid);
    return json({ name: a.name, created: a.created, devices: a.devices.map(({ label, first, last }) => ({ label, first, last })),
      ent: { up: ent.up || {}, xpLeftHours: Math.max(0, (ent.xp - Date.now()) / H), vipLeftDays: Math.max(0, (ent.vip - Date.now()) / D), rev: ent.rev || 0 },
      ban: ban ? { reason: ban.reason || "", at: ban.at } : null, lb: i < 0 ? null : { rank: i + 1, xp: top[i].xp, lv: top[i].lv, rb: top[i].rb || 0 } });
  }
  if (act === "ban" || act === "unban") {
    const a = await loadAcct(b.name);
    if (!a) return json({ error: "No such account" }, 404);
    if (act === "ban") {
      const reason = clean(b.reason, 200);
      await bans.setJSON("b_" + a.uid, { reason, at: Date.now(), name: a.name });
      const top = (await lbList()).filter((e) => e.id !== a.uid);
      await lbs.setJSON("top", top);
      await audit("ban", a.name, reason);
    } else { await bans.delete("b_" + a.uid); await audit("unban", a.name, ""); }
    return json({ ok: true });
  }
  if (act === "ent_set") {
    const a = await loadAcct(b.name);
    if (!a) return json({ error: "No such account" }, 404);
    const ent = await getEnt(a.uid), now = Date.now(), notes = [];
    if (b.up && typeof b.up === "object") {
      ent.up = ent.up || {};
      for (const k of ["gro", "hide", "spd", "start"]) if (k in b.up) { ent.up[k] = int(b.up[k], 0, 3); notes.push(k + "=" + ent.up[k]); }
    }
    if ("xpHours" in b) { const h = Math.max(0, Math.min(24 * 90, +b.xpHours || 0)); ent.xp = h ? now + h * H : 0; notes.push("2xXP=" + h + "h"); }
    if ("vipDays" in b) { const d = Math.max(0, Math.min(365, +b.vipDays || 0)); ent.vip = d ? now + d * D : 0; notes.push("VIP=" + d + "d"); }
    if ("rev" in b) { ent.rev = int(b.rev, 0, 99); notes.push("revives=" + ent.rev); }
    await saveEnt(a.uid, ent);
    await audit("items", a.name, notes.join(" "));
    return json({ ok: true });
  }

  // ---------- leaderboard ----------
  if (act === "lb_list") return json({ rows: (await lbList()).map((e, i) => ({ i, name: e.name, lv: e.lv, xp: e.xp, rb: e.rb || 0 })) });
  if (act === "lb_remove" || act === "lb_rename") {
    const top = await lbList(), i = int(b.i, 0, 1e6), e = top[i];
    if (!e || e.name !== b.name) return json({ error: "That entry changed. Refresh the list." }, 409);
    if (act === "lb_remove") top.splice(i, 1); else e.name = clean(b.newName, 14).replace(/[^\w .\-]/g, "") || "Player";
    await lbs.setJSON("top", top);
    await audit(act, b.name, act === "lb_rename" ? e.name : "");
    return json({ ok: true });
  }
  if (act === "lb_reset") {
    if (b.confirm !== "RESET") return json({ error: 'Type RESET to confirm' }, 400);
    await lbs.setJSON("top", []); await audit("lb_reset", "", "");
    return json({ ok: true });
  }

  // ---------- purchases ----------
  if (act === "purchases") {
    const log = ((await logs.get("purchases", { type: "json" })) || []).slice(0, 100);
    const rows = await Promise.all(log.map(async (x) => ({ t: x.t, sid: x.sid, item: x.item, undone: !!x.undone, name: (await accs.get("u_" + x.uid)) || "(unknown)" })));
    return json({ rows });
  }
  if (act === "undo_purchase") {
    const log = (await logs.get("purchases", { type: "json" })) || [], x = log.find((q) => q.sid === b.sid);
    if (!x) return json({ error: "Purchase not found" }, 404);
    if (x.undone) return json({ error: "Already undone" }, 409);
    const p = PRODUCTS[x.item], ent = await getEnt(x.uid), now = Date.now();
    if (!p) return json({ error: "Unknown item" }, 400);
    if (p.upn) { ent.up = ent.up || {}; ent.up[p.upn[0]] = Math.max(0, (ent.up[p.upn[0]] || 0) - 1); }
    if (p.xp) ent.xp = Math.max(0, ent.xp - p.xp) > now ? ent.xp - p.xp : 0;
    if (p.vip) ent.vip = Math.max(0, ent.vip - p.vip) > now ? ent.vip - p.vip : 0;
    if (p.rev) ent.rev = Math.max(0, (ent.rev || 0) - p.rev);
    await saveEnt(x.uid, ent);
    x.undone = true; await logs.setJSON("purchases", log);
    await audit("undo_purchase", (await accs.get("u_" + x.uid)) || "", x.item);
    return json({ ok: true });
  }

  // ---------- game settings ----------
  if (act === "cfg_get") {
    const c = await getCfg(), n = Date.now();
    return json({ ann: c.ann && c.ann.until > n ? { text: c.ann.text, minutesLeft: Math.ceil((c.ann.until - n) / 60000) } : null,
      xp: c.xp && c.xp.until > n ? { mult: c.xp.mult, minutesLeft: Math.ceil((c.xp.until - n) / 60000) } : null,
      off: !!c.off, offMsg: c.offMsg || "", chatOff: !!c.chatOff, words: c.words || [] });
  }
  if (act === "cfg_set") {
    const c = await getCfg(), n = Date.now(), notes = [];
    if (b.ann) { const text = clean(b.ann.text, 200), m = int(b.ann.minutes, 0, 60 * 24 * 30);
      c.ann = text && m ? { text, until: n + m * 60000 } : null; notes.push("announcement " + (c.ann ? "set" : "cleared")); }
    if (b.xp) { const mult = Math.min(5, Math.max(0, +b.xp.mult || 0)), m = int(b.xp.minutes, 0, 60 * 24 * 14);
      c.xp = mult > 1 && m ? { mult, until: n + m * 60000 } : null; notes.push("xp event " + (c.xp ? "x" + mult : "cleared")); }
    if (b.online) { c.off = !!b.online.off; c.offMsg = clean(b.online.msg, 120); notes.push("online " + (c.off ? "off" : "on")); }
    if (b.chat) { c.chatOff = !!b.chat.off; notes.push("chat " + (c.chatOff ? "off" : "on")); }
    if (Array.isArray(b.words)) { c.words = b.words.map((w) => clean(w, 30).toLowerCase()).filter(Boolean).slice(0, 300); notes.push("blocked words " + c.words.length); }
    await saveCfg(c); await audit("settings", "", notes.join(", "));
    return json({ ok: true });
  }

  if (act === "audit") return json({ rows: (await meta.get("audit", { type: "json" })) || [] });
  return json({ error: "unknown action" }, 400);
};

export const config = { path: "/api/admin" };
