const WORKER_ORIGIN = "https://minhub2.mintube.workers.dev";
const COMMUNITY_ORIGIN = "https://dogulsoon-inside.mintube.workers.dev";
const encoder = new TextEncoder();

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }
});
const hex = (buffer) => [...new Uint8Array(buffer)].map(v => v.toString(16).padStart(2, "0")).join("");
const sha256 = async (value) => hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
const randomToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const base64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100000 }, key, 256);
  return `pbkdf2$100000$${base64(salt)}$${base64(bits)}`;
}
async function isAdmin(user, env) {
  if (!user) return false;
  return !!await env.DB.prepare("SELECT 1 AS ok FROM admin_users WHERE user_id=?").bind(user.id).first();
}
async function handleAdmin(request, env, url) {
  const user = await currentUser(request, env);
  if (url.pathname === "/api/admin/status" && request.method === "GET") {
    const admin = await isAdmin(user, env);
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM admin_users").first();
    const bootstrap = await env.DB.prepare("SELECT COUNT(*) AS n FROM admin_bootstrap").first();
    return json({ isAdmin: admin, bootstrapAvailable: !admin && count.n === 0 && bootstrap.n > 0 });
  }
  if (url.pathname === "/api/admin/bootstrap" && request.method === "POST") {
    if (!user) return json({ error: "로그인이 필요합니다." }, 401);
    const body = await request.json().catch(() => null);
    const key = String(body?.key || "");
    if (key.length < 32 || key.length > 128) return json({ error: "관리자 등록 키가 올바르지 않습니다." }, 400);
    const claimed = await env.DB.prepare("DELETE FROM admin_bootstrap WHERE token_hash=? AND NOT EXISTS (SELECT 1 FROM admin_users) RETURNING token_hash")
      .bind(await sha256(key)).first();
    if (!claimed) return json({ error: "등록 키가 올바르지 않거나 이미 사용되었습니다." }, 403);
    await env.DB.prepare("INSERT INTO admin_users(user_id,created_at) VALUES(?,?)").bind(user.id, Date.now()).run();
    return json({ ok: true });
  }
  if (url.pathname.startsWith("/api/admin/")) {
    if (!await isAdmin(user, env)) return json({ error: "관리자 권한이 필요합니다." }, 403);
    if (url.pathname === "/api/admin/users" && request.method === "GET") {
      const result = await env.DB.prepare("SELECT u.id,u.username,u.nickname,u.created_at,EXISTS(SELECT 1 FROM admin_users a WHERE a.user_id=u.id) AS is_admin FROM users u ORDER BY u.id ASC").all();
      return json({ users: result.results });
    }
    if (url.pathname === "/api/admin/reset-password" && request.method === "POST") {
      const body = await request.json().catch(() => null);
      const userId = Number(body?.userId);
      const password = String(body?.newPassword || "");
      if (!Number.isSafeInteger(userId) || userId < 1) return json({ error: "계정 정보가 올바르지 않습니다." }, 400);
      if (password.length < 8 || password.length > 72) return json({ error: "새 비밀번호는 8~72자여야 합니다." }, 400);
      if (userId === user.id) return json({ error: "현재 관리자 계정은 이 화면에서 변경할 수 없습니다." }, 400);
      const target = await env.DB.prepare("SELECT id FROM users WHERE id=?").bind(userId).first();
      if (!target) return json({ error: "계정을 찾을 수 없습니다." }, 404);
      const passHash = await hashPassword(password);
      await env.DB.batch([
        env.DB.prepare("UPDATE users SET pass_hash=? WHERE id=?").bind(passHash, userId),
        env.DB.prepare("DELETE FROM sessions WHERE user_id=?").bind(userId),
        env.DB.prepare("DELETE FROM hub_sessions WHERE user_id=?").bind(userId),
        env.DB.prepare("DELETE FROM service_sessions WHERE user_id=?").bind(userId)
      ]);
      return json({ ok: true });
    }
    return json({ error: "관리자 API를 찾을 수 없습니다." }, 404);
  }
  return null;
}

function readSession(request) {
  const item = (request.headers.get("Cookie") || "").split(";").map(v => v.trim()).find(v => v.startsWith("mh_sid="));
  return item ? decodeURIComponent(item.slice(7)) : "";
}
function sessionCookie(token, maxAge) {
  return `mh_sid=${token}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${maxAge}`;
}
async function currentUser(request, env) {
  const token = readSession(request);
  if (!token) return null;
  return env.DB.prepare("SELECT u.id, u.username, u.nickname FROM hub_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?")
    .bind(await sha256(token), Date.now()).first();
}
async function verifyPassword(password, stored) {
  try {
    const [scheme, iterations, saltBase64, hashBase64] = stored.split("$");
    if (scheme !== "pbkdf2") return false;
    const salt = Uint8Array.from(atob(saltBase64), c => c.charCodeAt(0));
    const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
    const actual = new Uint8Array(await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt, iterations: Number(iterations) }, key, 256
    ));
    const expected = Uint8Array.from(atob(hashBase64), c => c.charCodeAt(0));
    if (actual.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
    return diff === 0;
  } catch { return false; }
}

async function handleAuth(request, env, url) {
  if (url.pathname === "/api/signup" && request.method === "POST") {
    const body = await request.json().catch(() => null);
    const username = String(body?.username || "").trim().toLowerCase();
    const nickname = String(body?.nickname || "").trim();
    const password = String(body?.password || "");
    if (!/^[a-z0-9_]{4,20}$/.test(username)) return json({ error: "아이디는 영문 소문자·숫자·_ 조합 4~20자여야 합니다." }, 400);
    if (nickname.length < 2 || nickname.length > 12) return json({ error: "닉네임은 2~12자여야 합니다." }, 400);
    if (password.length < 8 || password.length > 72) return json({ error: "비밀번호는 8~72자여야 합니다." }, 400);

    const upstream = await fetch(COMMUNITY_ORIGIN + "/api/signup", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, nickname, password })
    });
    const result = await upstream.json().catch(() => ({}));
    if (!upstream.ok) return json({ error: result.error || "회원가입에 실패했습니다." }, upstream.status);
    const userId = result.user?.id;
    if (!userId) return json({ error: "계정은 생성됐지만 사용자 정보를 확인하지 못했습니다. 로그인해 주세요." }, 502);

    const now = Date.now(), maxAge = 30 * 24 * 60 * 60, token = randomToken();
    await env.DB.prepare("INSERT INTO hub_sessions(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)")
      .bind(await sha256(token), userId, now + maxAge * 1000, now).run();
    return json({ ok: true, user: result.user }, 201, { "set-cookie": sessionCookie(token, maxAge) });
  }

  if (url.pathname === "/api/login" && request.method === "POST") {
    const body = await request.json().catch(() => null);
    const username = String(body?.username || "").trim().toLowerCase();
    const password = String(body?.password || "");
    if (!username || !password || username.length > 20 || password.length > 72) return json({ error: "아이디와 비밀번호를 확인하세요." }, 400);
    const user = await env.DB.prepare("SELECT id, username, nickname, pass_hash FROM users WHERE username=?").bind(username).first();
    if (!user || !await verifyPassword(password, user.pass_hash)) {
      await new Promise(resolve => setTimeout(resolve, 250));
      return json({ error: "아이디 또는 비밀번호가 올바르지 않습니다." }, 401);
    }
    const token = randomToken(), now = Date.now(), maxAge = 30 * 24 * 60 * 60;
    await env.DB.prepare("DELETE FROM hub_sessions WHERE expires_at<?").bind(now).run();
    await env.DB.prepare("INSERT INTO hub_sessions(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)")
      .bind(await sha256(token), user.id, now + maxAge * 1000, now).run();
    return json({ ok: true, user: { id: user.id, username: user.username, nickname: user.nickname } }, 200, {
      "set-cookie": sessionCookie(token, maxAge)
    });
  }

  if (url.pathname === "/api/me" && request.method === "GET") {
    const user = await currentUser(request, env);
    return json({ user: user ? { id: user.id, username: user.username, nickname: user.nickname } : null });
  }

  if (url.pathname === "/api/logout" && request.method === "POST") {
    const token = readSession(request);
    if (token) await env.DB.prepare("DELETE FROM hub_sessions WHERE token_hash=?").bind(await sha256(token)).run();
    return json({ ok: true }, 200, { "set-cookie": sessionCookie("", 0) });
  }

  return null;
}

async function proxyToWorker(request, url) {
  const upstream = new URL(url.pathname + url.search, WORKER_ORIGIN);
  const headers = new Headers(request.headers);
  headers.delete("host");
  const forwarded = new Request(upstream, {
    method: request.method, headers,
    body: ["GET", "HEAD"].includes(request.method) ? undefined : request.body,
    redirect: "manual"
  });
  const response = await fetch(forwarded);
  const location = response.headers.get("Location");
  if (response.status >= 300 && response.status < 400 && location) {
    const redirect = new URL(location);
    if (redirect.origin === WORKER_ORIGIN && redirect.searchParams.get("login") === "required") {
      const responseHeaders = new Headers(response.headers);
      responseHeaders.set("Location", redirect.pathname + redirect.search);
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers: responseHeaders });
    }
  }
  return response;
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/admin/")) {
    const response = await handleAdmin(request, env, url);
    if (response) return response;
  }
  if (url.pathname.startsWith("/api/")) {
    const response = await handleAuth(request, env, url);
    if (response) return response;
    return proxyToWorker(request, url);
  }
  if (url.pathname.startsWith("/go/")) return proxyToWorker(request, url);
  return context.next();
}
