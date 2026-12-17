// Simple accounts: username + password. An account owns one player code (uid), so purchases,
// upgrades and leaderboard score follow the player to any device. Also records which devices signed in.
import crypto from "node:crypto";
import { promisify } from "node:util";
import { getStore } from "@netlify/blobs";
import { cleanUid, applyPending } from "../lib/grant.mjs";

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

// ---- email codes (password reset and email linking) ----
const sha = (x) => crypto.createHash("sha256").update(x).digest("hex");
const mkCode = () => String(crypto.randomInt(0, 1000000)).padStart(6, "0");
const okEmail = (e) => e.length <= 100 && /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/.test(e);
const mask = (e) => { const [a, d] = e.split("@"); return a[0] + "***@" + d; };
const cleanEmail = (e) => String(e || "").trim().toLowerCase();

// Sends through Resend (https://resend.com). Needs RESEND_API_KEY and MAIL_FROM in Netlify.
async function sendMail(to, subject, text) {
  const key = process.env.RESEND_API_KEY, from = process.env.MAIL_FROM;
  if (!key || !from) return false;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: "Bearer " + key, "content-type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject, text }),
  });
  return r.ok;
}
// At most 3 emails per address per hour.
async function throttle(codes, eh) {
  const k = "s_" + eh, now = Date.now();
  const list = ((await codes.get(k, { type: "json" })) || []).filter((t) => now - t < 3600e3);
  if (list.length >= 3) return false;
  list.push(now); await codes.setJSON(k, list);
  return true;
}
async function newCode(codes, key, extra) {
  const code = mkCode(), salt = crypto.randomBytes(8).toString("hex");
  await codes.setJSON(key, { ...extra, salt, hash: sha(code + salt), exp: Date.now() + 15 * 60 * 1000, tries: 0 });
  return code;
}
// Returns the saved record when the code is right, otherwise null. 5 wrong tries kills the code.
async function checkCode(codes, key, code) {
  const rec = await codes.get(key, { type: "json" });
  if (!rec || rec.exp < Date.now() || rec.tries >= 5) return null;
  rec.tries++; await codes.setJSON(key, rec);
  const a = Buffer.from(sha(String(code || "").trim() + rec.salt)), b = Buffer.from(rec.hash);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  await codes.delete(key);
  return rec;
}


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
    acct.fails = 0; addDevice(acct, b.device); await save(acct);
    return json({ ok: true, name: acct.name, uid: acct.uid, devices: publicDevices(acct) });
  }

  // ---- forgot password (no sign-in needed) ----
  if (act === "reset_start") {
    const email = cleanEmail(b.email);
    if (!okEmail(email)) return json({ error: "Enter a valid email address" }, 400);
    if (!process.env.RESEND_API_KEY || !process.env.MAIL_FROM) return json({ error: "Email is not set up on this site yet" }, 503);
    const eh = sha(email), codes = getStore("dino-codes");
    const name = await store.get("m_" + eh);
    // Same answer whether or not the email exists, so nobody can check who has an account.
    if (!name) return json({ ok: true });
    if (!(await throttle(codes, eh))) return json({ ok: true });
    const code = await newCode(codes, "r_" + eh, { name });
    await sendMail(email, "Dino Island password reset code",
      "Your Dino Island password reset code is " + code + ".\nIt works for 15 minutes. If you did not ask for this, ignore this email.");
    return json({ ok: true });
  }
  if (act === "reset_finish") {
    const email = cleanEmail(b.email), pw = String(b.password || "");
    if (pw.length < 8 || pw.length > 64) return json({ error: "Password must be 8 to 64 characters" }, 400);
    if (!okEmail(email)) return json({ error: "Enter a valid email address" }, 400);
    const rec = await checkCode(getStore("dino-codes"), "r_" + sha(email), b.code);
    if (!rec) return json({ error: "That code is wrong or has expired" }, 400);
    const acct = await load(rec.name);
    if (!acct) return json({ error: "Account not found" }, 404);
    acct.salt = crypto.randomBytes(16).toString("hex");
    acct.hash = await hashPw(pw, acct.salt);
    acct.fails = 0; acct.lock = 0;
    addDevice(acct, b.device); await save(acct);
    return json({ ok: true, name: acct.name, uid: acct.uid, devices: publicDevices(acct) });
  }

  // The remaining actions use the player code as the credential.
  const uid = cleanUid(b.uid);
  if (uid.length < 8) return json({ error: "bad uid" }, 400);
  const acct = await byUid(uid);
  if (!acct) return json({ error: "no account" }, 404);
  if (act === "seen") { addDevice(acct, b.device); await save(acct); return json({ ok: true }); }
  if (act === "devices") return json({ ok: true, name: acct.name, email: acct.email ? mask(acct.email) : null, devices: publicDevices(acct) });
  // ---- link an email to the signed-in account ----
  if (act === "email_start") {
    const email = cleanEmail(b.email);
    if (!okEmail(email)) return json({ error: "Enter a valid email address" }, 400);
    if (!process.env.RESEND_API_KEY || !process.env.MAIL_FROM) return json({ error: "Email is not set up on this site yet" }, 503);
    const eh = sha(email), codes = getStore("dino-codes");
    const owner = await store.get("m_" + eh);
    if (owner && owner !== acct.name) return json({ error: "That email is already linked to another account" }, 409);
    if (!(await throttle(codes, eh))) return json({ error: "Too many emails. Try again in an hour." }, 429);
    const code = await newCode(codes, "v_" + uid, { email });
    const sent = await sendMail(email, "Confirm your Dino Island email",
      "Your Dino Island confirmation code is " + code + ".\nIt works for 15 minutes.");
    return sent ? json({ ok: true }) : json({ error: "Could not send the email" }, 502);
  }
  if (act === "email_confirm") {
    const rec = await checkCode(getStore("dino-codes"), "v_" + uid, b.code);
    if (!rec) return json({ error: "That code is wrong or has expired" }, 400);
    const eh = sha(rec.email), owner = await store.get("m_" + eh);
    if (owner && owner !== acct.name) return json({ error: "That email is already linked to another account" }, 409);
    if (acct.email && sha(acct.email) !== eh) await store.delete("m_" + sha(acct.email));
    acct.email = rec.email; await save(acct); await store.set("m_" + eh, acct.name);
    return json({ ok: true, email: mask(rec.email) });
  }
  return json({ error: "unknown action" }, 400);
};

export const config = { path: "/api/account" };
