// Simple accounts: username + password. An account owns one player code (uid), so purchases,
// upgrades and leaderboard score follow the player to any device. Also records which devices signed in.
import crypto from "node:crypto";
import { promisify } from "node:util";
import { getStore } from "@netlify/blobs";
import { cleanUid, applyPending } from "../lib/grant.mjs";
import { hasBlocked, isBanned } from "../lib/config.mjs";

const scrypt = promisify(crypto.scrypt);
const HEAD = { "content-type": "application/json", "cache-control": "no-store" };
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: HEAD });
const okName = (n) => /^[A-Za-z0-9_]{3,16}$/.test(n);
const hashPw = async (pw, salt) => (await scrypt(pw, salt, 32)).toString("hex");

function addDevice(acct, d) {
  const id = String((d && d.id) || "").replace(/[^\w-]/g, "").slice(0, 40);
  if (!id) return;
  const label = String((d && d.label) || "Unknown device").replace(/[<>&"']/g, "").slice(0, 40);
  const now = Date.now();
  const e = acct.devices.find((q) => q.id === id);
  if (e) { e.last = now; e.label = label; } else acct.devices.push({ id, label, first: now, last: now });
  acct.devices.sort((a, b) => b.last - a.last);
  acct.devices = acct.devices.slice(0, 10);
}
const publicDevices = (a) => a.devices.map(({ id, label, last }) => ({ id, label, last }));

export default async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let b;
  try { b = await req.json(); } catch { return json({ error: "bad request" }, 400); }
  const store = getStore("dino-accounts");
  const act = String(b.action || "");
  const key = (n) => "a_" + String(n).toLowerCase();
  const load = async (n) => await store.get(key(n), { type: "json" });
  const save = (a) => store.set(key(a.name), JSON.stringify(a));
  const byUid = async (uid) => { const n = await store.get("u_" + uid); return n ? await load(n) : null; };

  if (act === "register") {
    const name = String(b.name || "").trim(), pw = String(b.password || "");
    if (!okName(name)) return json({ error: "Username must be 3-16 letters, numbers or underscores" }, 400);
    if (pw.length < 8 || pw.length > 64) return json({ error: "Password must be 8 to 64 characters" }, 400);
    if (await hasBlocked(name)) return json({ error: "That username is not allowed" }, 400);
    let uid = cleanUid(b.uid);
    if (uid.length < 8) uid = crypto.randomUUID(); // keeps this device's purchases when a code was supplied
    if (await store.get("u_" + uid)) return json({ error: "This device is already linked to an account. Sign in instead." }, 409);
    const salt = crypto.randomBytes(16).toString("hex");
    const acct = { name, uid, salt, hash: await hashPw(pw, salt), devices: [], fails: 0, lock: 0, created: Date.now() };
    addDevice(acct, b.device);
    const w = await store.set(key(name), JSON.stringify(acct), { onlyIfNew: true });
    if (w && w.modified === false) return json({ error: "That username is taken" }, 409);
    await store.set("u_" + uid, name);
    await applyPending(uid); // any payment made before the account existed is applied now
    return json({ ok: true, name, uid, devices: publicDevices(acct) });
  }

  if (act === "login") {
    const name = String(b.name || "").trim(), pw = String(b.password || "");
    const acct = okName(name) ? await load(name) : null;
    if (!acct) return json({ error: "Wrong username or password" }, 401);
    if (acct.lock > Date.now()) return json({ error: "Too many tries. Try again in a few minutes." }, 429);
    const got = Buffer.from(await hashPw(pw, acct.salt)), want = Buffer.from(acct.hash);
    if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) {
      acct.fails = (acct.fails || 0) + 1;
      if (acct.fails >= 8) { acct.lock = Date.now() + 15 * 60 * 1000; acct.fails = 0; }
      await save(acct);
      return json({ error: "Wrong username or password" }, 401);
    }
    const ban = await isBanned(acct.uid);
    if (ban) return json({ error: "This account is banned" + (ban.reason ? ": " + ban.reason : "") }, 403);
    acct.fails = 0; addDevice(acct, b.device); await save(acct);
    return json({ ok: true, name: acct.name, uid: acct.uid, devices: publicDevices(acct) });
  }

  // The remaining actions use the player code as the credential.
  const uid = cleanUid(b.uid);
  if (uid.length < 8) return json({ error: "bad uid" }, 400);
  const acct = await byUid(uid);
  if (!acct) return json({ error: "no account" }, 404);
  if (act === "seen") { addDevice(acct, b.device); await save(acct); return json({ ok: true }); }
  if (act === "devices") return json({ ok: true, name: acct.name, devices: publicDevices(acct) });
  return json({ error: "unknown action" }, 400);
};

export const config = { path: "/api/account" };
