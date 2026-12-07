var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/lib.js
var SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "SAMEORIGIN"
};
var HttpError = class extends Error {
  static {
    __name(this, "HttpError");
  }
  constructor(status, message) {
    super(message);
    this.status = status;
  }
};
function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...SECURITY_HEADERS,
      ...extraHeaders
    }
  });
}
__name(json, "json");
async function readJson(request) {
  const type = request.headers.get("Content-Type") || "";
  if (!type.includes("application/json")) throw new HttpError(415, "JSON \uD615\uC2DD\uC73C\uB85C \uBCF4\uB0B4 \uC8FC\uC138\uC694.");
  try {
    const data = await request.json();
    if (data === null || typeof data !== "object") throw new Error("bad");
    return data;
  } catch {
    throw new HttpError(400, "\uC694\uCCAD \uD615\uC2DD\uC774 \uC62C\uBC14\uB974\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4.");
  }
}
__name(readJson, "readJson");
function parseCookies(header) {
  const out = {};
  for (const part of (header || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
__name(parseCookies, "parseCookies");
function cookie(name, value, { maxAge, secure }) {
  let c = `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
  if (secure) c += "; Secure";
  return c;
}
__name(cookie, "cookie");
function maskIp(ip) {
  if (!ip) return "";
  if (ip.includes(".")) return ip.split(".").slice(0, 2).join(".");
  return ip.split(":").slice(0, 2).join(":");
}
__name(maskIp, "maskIp");
function clientIp(request) {
  return request.headers.get("CF-Connecting-IP") || "";
}
__name(clientIp, "clientIp");
var enc = new TextEncoder();
function toB64(buf) {
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s);
}
__name(toB64, "toB64");
function fromB64(str2) {
  const bin = atob(str2);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
__name(fromB64, "fromB64");
function toHex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(toHex, "toHex");
async function sha256Hex(text) {
  return toHex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}
__name(sha256Hex, "sha256Hex");
function randomToken(bytes = 32) {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)));
}
__name(randomToken, "randomToken");
async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
}
__name(pbkdf2, "pbkdf2");
async function hashPassword(password, iterations) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const bits = await pbkdf2(password, salt, iterations);
  return `pbkdf2$${iterations}$${toB64(salt)}$${toB64(bits)}`;
}
__name(hashPassword, "hashPassword");
async function verifyPassword(password, stored) {
  if (!stored) return false;
  const [scheme, iter, saltB64, hashB64] = stored.split("$");
  if (scheme !== "pbkdf2") return false;
  const bits = await pbkdf2(password, fromB64(saltB64), parseInt(iter, 10));
  const a = new Uint8Array(bits);
  const b = fromB64(hashB64);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
__name(verifyPassword, "verifyPassword");
function str(value, { min = 0, max, name }) {
  const v = typeof value === "string" ? value.trim() : "";
  if (v.length < min) throw new HttpError(400, `${name}\uC744(\uB97C) \uC785\uB825\uD574 \uC8FC\uC138\uC694.`);
  if (v.length > max) throw new HttpError(400, `${name}\uC740(\uB294) ${max}\uC790\uAE4C\uC9C0 \uC4F8 \uC218 \uC788\uC5B4\uC694.`);
  return v;
}
__name(str, "str");

// src/index.js
var SESSION_DAYS = 30;
var PBKDF2_USER = 1e5;
var PBKDF2_ANON = 1e4;
var PER_PAGE = 20;
var CONCEPT_UP = 3;
var BEST_WINDOW_MS = 24 * 36e5;
var BEST_LIMIT = 30;
var VIEW_WINDOW_MS = 24 * 36e5;
var now = /* @__PURE__ */ __name(() => Date.now(), "now");
var PAGES = [
  [/^\/galleries\/?$/, "/galleries"],
  [/^\/g\/\d+\/?$/, "/gallery"],
  [/^\/p\/\d+\/?$/, "/post"],
  [/^\/write\/?$/, "/write"],
  [/^\/login\/?$/, "/login"]
];
async function currentUser(request, env) {
  const sid = parseCookies(request.headers.get("Cookie")).sid;
  if (!sid) return null;
  const row = await env.DB.prepare(
    `SELECT u.id, u.username, u.nickname FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`
  ).bind(await sha256Hex(sid), now()).first();
  return row || null;
}
__name(currentUser, "currentUser");
async function startSession(env, userId, secure) {
  const token = randomToken();
  const maxAge = SESSION_DAYS * 86400;
  await env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now()).run();
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").bind(await sha256Hex(token), userId, now() + maxAge * 1e3).run();
  return cookie("sid", token, { maxAge, secure });
}
__name(startSession, "startSession");
function requireUser(user) {
  if (!user) throw new HttpError(401, "\uB85C\uADF8\uC778\uC774 \uD544\uC694\uD569\uB2C8\uB2E4.");
  return user;
}
__name(requireUser, "requireUser");
var authorOf = /* @__PURE__ */ __name((r) => ({ author: r.nick, is_user: !!r.user_id, ip: r.user_id ? "" : r.ip_mask }), "authorOf");
function listItem(r) {
  return {
    id: r.id,
    title: r.title,
    ...authorOf(r),
    created_at: r.created_at,
    views: r.views,
    up: r.up,
    comment_count: r.comment_count,
    gallery_id: r.gallery_id,
    gallery_name: r.gallery_name
  };
}
__name(listItem, "listItem");
async function assertOwner(row, user, body) {
  if (row.user_id) {
    if (user && user.id === row.user_id) return;
    throw new HttpError(403, "\uBCF8\uC778\uC774 \uC4F4 \uAE00\uB9CC \uC218\uC815\xB7\uC0AD\uC81C\uD560 \uC218 \uC788\uC5B4\uC694.");
  }
  const pw = typeof body.password === "string" ? body.password : "";
  if (!pw || !await verifyPassword(pw, row.pass_hash)) {
    throw new HttpError(403, "\uBE44\uBC00\uBC88\uD638\uAC00 \uC77C\uCE58\uD558\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4.");
  }
}
__name(assertOwner, "assertOwner");
async function authorFields(user, body, request) {
  if (user) return { user_id: user.id, nick: user.nickname, ip_mask: maskIp(clientIp(request)), pass_hash: "" };
  const nick = str(body.nick || "\u3147\u3147", { min: 1, max: 12, name: "\uB2C9\uB124\uC784" });
  const pw = str(body.password, { min: 4, max: 40, name: "\uBE44\uBC00\uBC88\uD638(4\uC790 \uC774\uC0C1)" });
  return {
    user_id: null,
    nick,
    ip_mask: maskIp(clientIp(request)) || "0.0",
    pass_hash: await hashPassword(pw, PBKDF2_ANON)
  };
}
__name(authorFields, "authorFields");
async function api(request, env, url) {
  const method = request.method;
  const path = url.pathname.replace(/\/+$/, "");
  const secure = url.protocol === "https:";
  const user = await currentUser(request, env);
  const db = env.DB;
  let m;
  if (method !== "GET" && method !== "HEAD") {
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) throw new HttpError(403, "\uD5C8\uC6A9\uB418\uC9C0 \uC54A\uC740 \uC694\uCCAD\uC785\uB2C8\uB2E4.");
  }
  if (path === "/api/me" && method === "GET") {
    return json({ ip: maskIp(clientIp(request)) || "0.0", user });
  }
  if (path === "/api/recovery-code" && method === "POST") {
    const account = requireUser(user);
    const recoveryCode = randomToken(12);
    await db.prepare("DELETE FROM hub_recovery_codes WHERE user_id = ?").bind(account.id).run();
    await db.prepare("INSERT INTO hub_recovery_codes (code_hash, user_id, created_at) VALUES (?, ?, ?)").bind(await sha256Hex(recoveryCode), account.id, now()).run();
    return json({ recoveryCode });
  }
  if (path === "/api/reset-password" && method === "POST") {
    const b = await readJson(request);
    const username = str(b.username, { min: 4, max: 20, name: "아이디" }).toLowerCase();
    const recoveryCode = str(b.recoveryCode, { min: 12, max: 64, name: "복구 코드" });
    const password = str(b.newPassword, { min: 8, max: 72, name: "새 비밀번호(8자 이상)" });
    const account = await db.prepare("SELECT id FROM users WHERE username = ?").bind(username).first();
    if (!account) throw new HttpError(400, "계정 또는 복구 코드가 올바르지 않습니다.");
    const consumed = await db.prepare("DELETE FROM hub_recovery_codes WHERE code_hash = ? AND user_id = ? RETURNING user_id").bind(await sha256Hex(recoveryCode), account.id).first();
    if (!consumed) throw new HttpError(400, "계정 또는 복구 코드가 올바르지 않습니다.");
    const hash = await hashPassword(password, PBKDF2_USER);
    await db.prepare("UPDATE users SET pass_hash = ? WHERE id = ?").bind(hash, account.id).run();
    await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(account.id).run();
    await db.prepare("DELETE FROM hub_sessions WHERE user_id = ?").bind(account.id).run();
    await db.prepare("DELETE FROM service_sessions WHERE user_id = ?").bind(account.id).run();
    return json({ ok: true });
  }
  if (path === "/api/signup" && method === "POST") {
    const b = await readJson(request);
    const username = str(b.username, { min: 4, max: 20, name: "\uC544\uC774\uB514" }).toLowerCase();
    if (!/^[a-z0-9_]+$/.test(username)) throw new HttpError(400, "\uC544\uC774\uB514\uB294 \uC601\uBB38, \uC22B\uC790, _ \uB9CC \uC4F8 \uC218 \uC788\uC5B4\uC694.");
    const password = str(b.password, { min: 8, max: 72, name: "\uBE44\uBC00\uBC88\uD638(8\uC790 \uC774\uC0C1)" });
    const nickname = str(b.nickname, { min: 2, max: 12, name: "\uB2C9\uB124\uC784" });
    const hash = await hashPassword(password, PBKDF2_USER);
    let id;
    try {
      const r = await db.prepare("INSERT INTO users (username, nickname, pass_hash, created_at) VALUES (?, ?, ?, ?)").bind(username, nickname, hash, now()).run();
      id = r.meta.last_row_id;
    } catch (e) {
      if (/UNIQUE/i.test(String(e.message))) throw new HttpError(409, "\uC774\uBBF8 \uC0AC\uC6A9 \uC911\uC778 \uC544\uC774\uB514\uC785\uB2C8\uB2E4.");
      throw e;
    }
    return json({ user: { id, username, nickname } }, 201, { "Set-Cookie": await startSession(env, id, secure) });
  }
  if (path === "/api/login" && method === "POST") {
    const b = await readJson(request);
    const username = str(b.username, { min: 1, max: 20, name: "\uC544\uC774\uB514" }).toLowerCase();
    const password = str(b.password, { min: 1, max: 72, name: "\uBE44\uBC00\uBC88\uD638" });
    const row = await db.prepare("SELECT id, username, nickname, pass_hash FROM users WHERE username = ?").bind(username).first();
    if (!row || !await verifyPassword(password, row.pass_hash)) {
      throw new HttpError(401, "\uC544\uC774\uB514 \uB610\uB294 \uBE44\uBC00\uBC88\uD638\uAC00 \uC62C\uBC14\uB974\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4.");
    }
    return json(
      { user: { id: row.id, username: row.username, nickname: row.nickname } },
      200,
      { "Set-Cookie": await startSession(env, row.id, secure) }
    );
  }
  if (path === "/api/logout" && method === "POST") {
    const sid = parseCookies(request.headers.get("Cookie")).sid;
    if (sid) await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(sid)).run();
    return json({ ok: true }, 200, { "Set-Cookie": cookie("sid", "", { maxAge: 0, secure }) });
  }
  if (path === "/api/best" && method === "GET") {
    const { results } = await db.prepare(
      `SELECT p.*, g.name AS gallery_name FROM posts p
       JOIN galleries g ON g.id = p.gallery_id
       WHERE p.created_at > ?
       ORDER BY (p.up * 3 + p.comment_count * 2 + p.views * 0.2 - p.down) DESC, p.id DESC
       LIMIT ?`
    ).bind(now() - BEST_WINDOW_MS, BEST_LIMIT).all();
    return json({ items: results.map(listItem) });
  }
  if (path === "/api/galleries" && method === "GET") {
    const q = (url.searchParams.get("q") || "").trim().slice(0, 30);
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    const { results } = await db.prepare(
      `SELECT g.id, g.name, g.description,
              (SELECT COUNT(*) FROM posts WHERE gallery_id = g.id) AS post_count
       FROM galleries g WHERE g.name LIKE ? ESCAPE '\\'
       ORDER BY post_count DESC, g.id ASC LIMIT 200`
    ).bind(like).all();
    return json({ items: results });
  }
  if (path === "/api/galleries" && method === "POST") {
    requireUser(user);
    const b = await readJson(request);
    const name = str(b.name, { min: 2, max: 20, name: "\uAC24\uB7EC\uB9AC \uC774\uB984" });
    const description = str(b.description || "", { max: 100, name: "\uC18C\uAC1C" });
    try {
      const r = await db.prepare("INSERT INTO galleries (name, description, creator_id, created_at) VALUES (?, ?, ?, ?)").bind(name, description, user.id, now()).run();
      return json({ id: r.meta.last_row_id, name, description }, 201);
    } catch (e) {
      if (/UNIQUE/i.test(String(e.message))) throw new HttpError(409, "\uC774\uBBF8 \uC788\uB294 \uAC24\uB7EC\uB9AC \uC774\uB984\uC785\uB2C8\uB2E4.");
      throw e;
    }
  }
  if ((m = path.match(/^\/api\/galleries\/(\d+)$/)) && method === "GET") {
    const g = await db.prepare("SELECT id, name, description FROM galleries WHERE id = ?").bind(+m[1]).first();
    if (!g) throw new HttpError(404, "\uC5C6\uB294 \uAC24\uB7EC\uB9AC\uC785\uB2C8\uB2E4.");
    return json(g);
  }
  if ((m = path.match(/^\/api\/galleries\/(\d+)\/posts$/)) && method === "GET") {
    const gid = +m[1];
    const tab = url.searchParams.get("tab") === "concept" ? "concept" : "all";
    const q = (url.searchParams.get("q") || "").trim().slice(0, 50);
    const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10) || 1);
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    const where = `p.gallery_id = ? AND p.title LIKE ? ESCAPE '\\'` + (tab === "concept" ? " AND p.up >= ?" : "");
    const args = tab === "concept" ? [gid, like, CONCEPT_UP] : [gid, like];
    const total = (await db.prepare(`SELECT COUNT(*) AS n FROM posts p WHERE ${where}`).bind(...args).first()).n;
    const { results } = await db.prepare(
      `SELECT p.*, g.name AS gallery_name FROM posts p JOIN galleries g ON g.id = p.gallery_id
       WHERE ${where} ORDER BY p.id DESC LIMIT ? OFFSET ?`
    ).bind(...args, PER_PAGE, (page - 1) * PER_PAGE).all();
    return json({ items: results.map(listItem), total, page, pages: Math.max(1, Math.ceil(total / PER_PAGE)) });
  }
  if ((m = path.match(/^\/api\/galleries\/(\d+)\/posts$/)) && method === "POST") {
    const gid = +m[1];
    if (!await db.prepare("SELECT 1 AS x FROM galleries WHERE id = ?").bind(gid).first()) throw new HttpError(404, "\uC5C6\uB294 \uAC24\uB7EC\uB9AC\uC785\uB2C8\uB2E4.");
    const b = await readJson(request);
    const title = str(b.title, { min: 1, max: 100, name: "\uC81C\uBAA9" });
    const body = str(b.body, { min: 1, max: 2e4, name: "\uB0B4\uC6A9" });
    const a = await authorFields(user, b, request);
    const r = await db.prepare(
      `INSERT INTO posts (gallery_id, user_id, nick, ip_mask, pass_hash, title, body, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(gid, a.user_id, a.nick, a.ip_mask, a.pass_hash, title, body, now()).run();
    return json({ id: r.meta.last_row_id }, 201);
  }
  if (m = path.match(/^\/api\/posts\/(\d+)$/)) {
    const pid = +m[1];
    const row = await db.prepare(
      "SELECT p.*, g.name AS gallery_name FROM posts p JOIN galleries g ON g.id = p.gallery_id WHERE p.id = ?"
    ).bind(pid).first();
    if (!row) throw new HttpError(404, "\uC5C6\uB294 \uAE00\uC774\uAC70\uB098 \uC0AD\uC81C\uB418\uC5C8\uC2B5\uB2C8\uB2E4.");
    if (method === "GET") {
      const voter = await voterKey(user, request, env);
      let views = row.views;
      const seen = await db.prepare("SELECT viewed_at FROM post_views WHERE post_id = ? AND viewer = ?").bind(pid, voter).first();
      if (!seen || seen.viewed_at < now() - VIEW_WINDOW_MS) {
        await db.batch([
          db.prepare("INSERT INTO post_views (post_id, viewer, viewed_at) VALUES (?, ?, ?) ON CONFLICT(post_id, viewer) DO UPDATE SET viewed_at = excluded.viewed_at").bind(pid, voter, now()),
          db.prepare("UPDATE posts SET views = views + 1 WHERE id = ?").bind(pid)
        ]);
        views += 1;
        if (Math.random() < 0.01) {
          await db.prepare("DELETE FROM post_views WHERE viewed_at < ?").bind(now() - 2 * VIEW_WINDOW_MS).run();
        }
      }
      const v = await db.prepare("SELECT value FROM votes WHERE post_id = ? AND voter = ?").bind(pid, voter).first();
      return json({
        id: row.id,
        gallery_id: row.gallery_id,
        gallery_name: row.gallery_name,
        title: row.title,
        body: row.body,
        ...authorOf(row),
        created_at: row.created_at,
        views,
        up: row.up,
        down: row.down,
        comment_count: row.comment_count,
        my_vote: v ? v.value : 0,
        mine: !!(user && row.user_id === user.id)
      });
    }
    if (method === "PUT") {
      const b = await readJson(request);
      await assertOwner(row, user, b);
      const title = str(b.title, { min: 1, max: 100, name: "\uC81C\uBAA9" });
      const body = str(b.body, { min: 1, max: 2e4, name: "\uB0B4\uC6A9" });
      await db.prepare("UPDATE posts SET title = ?, body = ? WHERE id = ?").bind(title, body, pid).run();
      return json({ id: pid });
    }
    if (method === "DELETE") {
      const b = request.headers.get("Content-Type")?.includes("json") ? await readJson(request) : {};
      await assertOwner(row, user, b);
      await db.batch([
        db.prepare("DELETE FROM comments WHERE post_id = ?").bind(pid),
        db.prepare("DELETE FROM votes WHERE post_id = ?").bind(pid),
        db.prepare("DELETE FROM post_views WHERE post_id = ?").bind(pid),
        db.prepare("DELETE FROM posts WHERE id = ?").bind(pid)
      ]);
      return json({ ok: true, gallery_id: row.gallery_id });
    }
  }
  if ((m = path.match(/^\/api\/posts\/(\d+)\/vote$/)) && method === "POST") {
    const pid = +m[1];
    const post = await db.prepare("SELECT id, up, down FROM posts WHERE id = ?").bind(pid).first();
    if (!post) throw new HttpError(404, "\uC5C6\uB294 \uAE00\uC785\uB2C8\uB2E4.");
    const b = await readJson(request);
    const value = b.value === 1 ? 1 : b.value === -1 ? -1 : 0;
    const voter = await voterKey(user, request, env);
    const old = (await db.prepare("SELECT value FROM votes WHERE post_id = ? AND voter = ?").bind(pid, voter).first())?.value || 0;
    if (old !== value) {
      const dUp = (value === 1 ? 1 : 0) - (old === 1 ? 1 : 0);
      const dDown = (value === -1 ? 1 : 0) - (old === -1 ? 1 : 0);
      await db.batch([
        value === 0 ? db.prepare("DELETE FROM votes WHERE post_id = ? AND voter = ?").bind(pid, voter) : db.prepare("INSERT INTO votes (post_id, voter, value) VALUES (?, ?, ?) ON CONFLICT(post_id, voter) DO UPDATE SET value = excluded.value").bind(pid, voter, value),
        db.prepare("UPDATE posts SET up = up + ?, down = down + ? WHERE id = ?").bind(dUp, dDown, pid)
      ]);
      post.up += dUp;
      post.down += dDown;
    }
    return json({ up: post.up, down: post.down, my_vote: value });
  }
  if ((m = path.match(/^\/api\/posts\/(\d+)\/comments$/)) && method === "GET") {
    const { results } = await db.prepare("SELECT * FROM comments WHERE post_id = ? ORDER BY id ASC").bind(+m[1]).all();
    return json({
      items: results.map((c) => ({
        id: c.id,
        parent_id: c.parent_id,
        ...authorOf(c),
        body: c.body,
        created_at: c.created_at,
        mine: !!(user && c.user_id === user.id)
      }))
    });
  }
  if ((m = path.match(/^\/api\/posts\/(\d+)\/comments$/)) && method === "POST") {
    const pid = +m[1];
    if (!await db.prepare("SELECT 1 AS x FROM posts WHERE id = ?").bind(pid).first()) throw new HttpError(404, "\uC5C6\uB294 \uAE00\uC785\uB2C8\uB2E4.");
    const b = await readJson(request);
    const body = str(b.body, { min: 1, max: 1e3, name: "\uB313\uAE00" });
    let parentId = null;
    if (b.parent_id) {
      const parent = await db.prepare("SELECT id, parent_id FROM comments WHERE id = ? AND post_id = ?").bind(+b.parent_id, pid).first();
      if (!parent) throw new HttpError(400, "\uB2F5\uAE00\uC744 \uB2EC \uB313\uAE00\uC774 \uC5C6\uC2B5\uB2C8\uB2E4.");
      parentId = parent.parent_id || parent.id;
    }
    const a = await authorFields(user, b, request);
    const res = await db.batch([
      db.prepare(
        `INSERT INTO comments (post_id, parent_id, user_id, nick, ip_mask, pass_hash, body, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(pid, parentId, a.user_id, a.nick, a.ip_mask, a.pass_hash, body, now()),
      db.prepare("UPDATE posts SET comment_count = comment_count + 1 WHERE id = ?").bind(pid)
    ]);
    return json({ id: res[0].meta.last_row_id }, 201);
  }
  if ((m = path.match(/^\/api\/comments\/(\d+)$/)) && method === "DELETE") {
    const cid = +m[1];
    const row = await db.prepare("SELECT * FROM comments WHERE id = ?").bind(cid).first();
    if (!row) throw new HttpError(404, "\uC5C6\uB294 \uB313\uAE00\uC785\uB2C8\uB2E4.");
    const b = request.headers.get("Content-Type")?.includes("json") ? await readJson(request) : {};
    await assertOwner(row, user, b);
    const n = (await db.prepare("SELECT COUNT(*) AS n FROM comments WHERE id = ? OR parent_id = ?").bind(cid, cid).first()).n;
    await db.batch([
      db.prepare("DELETE FROM comments WHERE id = ? OR parent_id = ?").bind(cid, cid),
      db.prepare("UPDATE posts SET comment_count = MAX(0, comment_count - ?) WHERE id = ?").bind(n, row.post_id)
    ]);
    return json({ ok: true });
  }
  throw new HttpError(404, "\uC5C6\uB294 \uC8FC\uC18C\uC785\uB2C8\uB2E4.");
}
__name(api, "api");
async function voterKey(user, request, env) {
  if (user) return "u" + user.id;
  return "i" + (await sha256Hex(clientIp(request) + (env.IP_SALT || "community"))).slice(0, 24);
}
__name(voterKey, "voterKey");
async function communityConsumeHubCode(env,code){if(!/^[a-f0-9]{64}$/.test(code||''))return null;const h=await sha256Hex(code),now=Date.now();const row=await env.DB.prepare("SELECT user_id FROM hub_codes WHERE code_hash=? AND app='community' AND expires_at>?").bind(h,now).first();if(!row)return null;return await env.DB.prepare("DELETE FROM hub_codes WHERE code_hash=? AND app='community' AND expires_at>? RETURNING user_id").bind(h,now).first()}
var index_default = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if(url.pathname === "/recovery") return new Response("<!doctype html><html lang=\"ko\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>계정 복구 코드</title><style>body{font:16px system-ui;background:#111827;color:#eef2ff;max-width:600px;margin:40px auto;padding:20px}.box{background:#1f2937;padding:22px;border-radius:14px}button{padding:12px 16px;border:0;border-radius:8px;background:#a9c9ff;font-weight:bold}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#111827;padding:14px;border-radius:8px}</style><div class=\"box\"><h1>MinCommunity 계정 복구</h1><p>현재 로그인된 계정의 복구 코드를 발급합니다. 코드는 한 번만 표시되므로 안전한 곳에 저장하세요.</p><button id=\"issue\">복구 코드 발급</button><p id=\"msg\"></p><pre id=\"code\" hidden></pre><script>document.getElementById('issue').onclick=async()=>{const r=await fetch('/api/recovery-code',{method:'POST'});const j=await r.json();document.getElementById('msg').textContent=r.ok?'복구 코드를 발급했습니다.':'로그인 상태를 확인하세요. '+(j.error||'');if(r.ok)document.getElementById('code').textContent=j.recoveryCode,document.getElementById('code').hidden=false};</script></div></html>",{headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store"}});
    if(url.searchParams.has("sso")){try{const row=await communityConsumeHubCode(env,url.searchParams.get("sso"));if(!row)return new Response("인증 코드가 만료되었거나 이미 사용되었습니다.",{status:401});const sid=await startSession(env,row.user_id,url.protocol==="https:");return new Response(null,{status:302,headers:{Location:"/","Set-Cookie":sid,"Cache-Control":"no-store"}})}catch(e){console.error(e);return new Response("인증 처리에 실패했습니다.",{status:500})}}
    if (url.pathname.startsWith("/api/")) {
      try {
        return await api(request, env, url);
      } catch (e) {
        if (e instanceof HttpError) return json({ error: e.message }, e.status);
        console.error(e);
        return json({ error: "\uC11C\uBC84 \uC624\uB958\uAC00 \uBC1C\uC0DD\uD588\uC2B5\uB2C8\uB2E4." }, 500);
      }
    }
    let target = request;
    for (const [re, file] of PAGES) {
      if (re.test(url.pathname)) {
        target = new Request(new URL(file, url), request);
        break;
      }
    }
    const res = await env.ASSETS.fetch(target);
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
    return out;
  }
};
export {
  index_default as default
};
//# sourceMappingURL=index.js.map
