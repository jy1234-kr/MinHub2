var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/index.js
import { DurableObject } from "cloudflare:workers";
var USER_COOKIE = "chat_user";
var ADMIN_COOKIE = "chat_admin";
var MAX_MESSAGE_LENGTH = 2e3;
var MAX_IMAGE_DATA_LENGTH = 7e5;
var MAX_NICKNAME_LENGTH = 24;
var MAX_POLL_OPTIONS = 8;
var MAX_NOTICE_LENGTH = 1200;
function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }
  });
}
__name(json, "json");
function cookieValue(request, name) {
  const cookies = request.headers.get("Cookie") || "";
  for (const part of cookies.split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return value.join("=");
  }
  return null;
}
__name(cookieValue, "cookieValue");
function b64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
__name(b64url, "b64url");
function decodeB64url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}
__name(decodeB64url, "decodeB64url");
async function signToken(payload, secret) {
  const body = b64url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return `${body}.${b64url(new Uint8Array(signature))}`;
}
__name(signToken, "signToken");
async function verifyToken(token, secret) {
  if (!token || !secret) return null;
  try {
    const [body, signature] = token.split(".");
    if (!body || !signature) return null;
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const valid = await crypto.subtle.verify("HMAC", key, decodeB64url(signature), new TextEncoder().encode(body));
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(decodeB64url(body)));
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}
__name(verifyToken, "verifyToken");
function cookieHeader(name, value, request, maxAge) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}
__name(cookieHeader, "cookieHeader");
function isSameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}
__name(isSameOrigin, "isSameOrigin");
async function chatHubHash(v){const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('')}
async function chatConsumeCode(env,code){if(!/^[a-f0-9]{64}$/.test(code||''))return null;const h=await chatHubHash(code),now=Date.now();const row=await env.DB.prepare("SELECT user_id FROM hub_codes WHERE code_hash=? AND app='chat' AND expires_at>?").bind(h,now).first();if(!row)return null;return await env.DB.prepare("DELETE FROM hub_codes WHERE code_hash=? AND app='chat' AND expires_at>? RETURNING user_id").bind(h,now).first()}
var index_default = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if(url.searchParams.has("sso")){const row=await chatConsumeCode(env,url.searchParams.get("sso"));if(!row)return new Response("인증 코드가 만료되었거나 이미 사용되었습니다.",{status:401});const account=await env.DB.prepare("SELECT nickname FROM users WHERE id=?").bind(row.user_id).first();const token=await signToken({kind:"user",uid:String(row.user_id),nickname:account?.nickname||"",exp:Date.now()+30*86400*1000},env.SESSION_SECRET);return new Response(null,{status:302,headers:{Location:"/","Set-Cookie":cookieHeader(USER_COOKIE,token,request,30*86400),"Cache-Control":"no-store"}})}
    if (url.pathname.startsWith("/api/") || url.pathname === "/ws") {
      const id = env.CHAT_ROOM.idFromName("global-room-v1");
      return env.CHAT_ROOM.get(id).fetch(request);
    }
    return env.ASSETS.fetch(request);
  }
};
var ChatRoom = class extends DurableObject {
  static {
    __name(this, "ChatRoom");
  }
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.lastOnlineCount = 0;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        nickname TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        avatar TEXT NOT NULL DEFAULT '',
        name_color TEXT NOT NULL DEFAULT '#4C78E8',
        bio TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT '\uC628\uB77C\uC778'
      );
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        nickname TEXT NOT NULL,
        content TEXT NOT NULL,
        reply_to TEXT,
        created_at INTEGER NOT NULL,
        deleted INTEGER NOT NULL DEFAULT 0,
        is_admin INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at);
      CREATE TABLE IF NOT EXISTS message_reads (
        message_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        read_at INTEGER NOT NULL,
        PRIMARY KEY (message_id, user_id)
      );
      CREATE INDEX IF NOT EXISTS idx_message_reads_message ON message_reads(message_id);
      CREATE TABLE IF NOT EXISTS notices (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        active INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE IF NOT EXISTS polls (
        id TEXT PRIMARY KEY,
        question TEXT NOT NULL,
        options TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        active INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE IF NOT EXISTS votes (
        poll_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        option_index INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (poll_id, user_id)
      );
      CREATE TABLE IF NOT EXISTS bans (
        user_id TEXT PRIMARY KEY,
        reason TEXT NOT NULL,
        expires_at INTEGER,
        created_at INTEGER NOT NULL,
        by_admin TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS banned_words (
        word TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS rate_limits (
        user_id TEXT PRIMARY KEY,
        window_start INTEGER NOT NULL,
        count INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS message_reactions (
        message_id TEXT NOT NULL, user_id TEXT NOT NULL, emoji TEXT NOT NULL, created_at INTEGER NOT NULL,
        PRIMARY KEY (message_id, user_id, emoji)
      );
      CREATE TABLE IF NOT EXISTS message_reports (
        id TEXT PRIMARY KEY, message_id TEXT NOT NULL, user_id TEXT NOT NULL, reason TEXT NOT NULL,
        created_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'open', UNIQUE(message_id, user_id)
      );
      CREATE TABLE IF NOT EXISTS message_bookmarks (
        message_id TEXT NOT NULL, user_id TEXT NOT NULL, created_at INTEGER NOT NULL,
        PRIMARY KEY (message_id, user_id)
      );
      CREATE TABLE IF NOT EXISTS poll_multi_votes (
        poll_id TEXT NOT NULL, user_id TEXT NOT NULL, option_index INTEGER NOT NULL, created_at INTEGER NOT NULL,
        PRIMARY KEY (poll_id, user_id, option_index)
      );
      CREATE TABLE IF NOT EXISTS chat_game (
        id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at INTEGER NOT NULL
      );
    `);
    const migrations = [
      "ALTER TABLE messages ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE messages ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE users ADD COLUMN avatar TEXT NOT NULL DEFAULT ''",
      "ALTER TABLE users ADD COLUMN name_color TEXT NOT NULL DEFAULT '#4C78E8'",
      "ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT ''",
      "ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT '\uC628\uB77C\uC778'",
      "ALTER TABLE polls ADD COLUMN multi_select INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE polls ADD COLUMN anonymous INTEGER NOT NULL DEFAULT 1",
      "ALTER TABLE polls ADD COLUMN deadline_at INTEGER",
      "ALTER TABLE polls ADD COLUMN closed INTEGER NOT NULL DEFAULT 0"
    ];
    for (const migration of migrations) {
      try {
        this.sql.exec(migration);
      } catch {
      }
    }
  }
  rows(sql, ...args) {
    return this.sql.exec(sql, ...args).toArray();
  }
  first(sql, ...args) {
    return this.rows(sql, ...args)[0] || null;
  }
  now() {
    return Date.now();
  }
  uuid() {
    return crypto.randomUUID();
  }
  async getUser(request) {
    const token = await verifyToken(cookieValue(request, USER_COOKIE), this.env.SESSION_SECRET);
    if (!token || token.kind !== "user" || typeof token.uid !== "string") return null;
    return { id: token.uid, nickname: typeof token.nickname === "string" ? token.nickname : null };
  }
  async isAdmin(request) {
    const token = await verifyToken(cookieValue(request, ADMIN_COOKIE), this.env.SESSION_SECRET);
    return !!token && token.kind === "admin" && token.role === "admin";
  }
  async ensureUser(userId) {
    this.sql.exec("INSERT OR IGNORE INTO users (id, nickname, created_at) VALUES (?, ?, ?)", userId, `\uC0AC\uC6A9\uC790-${userId.slice(0, 4)}`, this.now());
    return this.first("SELECT id, nickname, avatar, name_color AS nameColor, bio, status FROM users WHERE id = ?", userId);
  }
  activeBan(userId) {
    const ban = this.first("SELECT user_id, reason, expires_at, created_at FROM bans WHERE user_id = ?", userId);
    if (ban && ban.expires_at !== null && ban.expires_at <= this.now()) {
      this.sql.exec("DELETE FROM bans WHERE user_id = ?", userId);
      return null;
    }
    return ban;
  }
  broadcast(data) {
    const message = JSON.stringify(data);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(message);
      } catch {
      }
    }
  }
  requireUser(user) {
    return user ? null : json({ error: "\uC0AC\uC6A9\uC790 \uC138\uC158\uC774 \uC5C6\uC2B5\uB2C8\uB2E4. \uD398\uC774\uC9C0\uB97C \uC0C8\uB85C\uACE0\uCE68\uD574 \uC8FC\uC138\uC694." }, 401);
  }
  requireAdmin(isAdmin) {
    return isAdmin ? null : json({ error: "\uAD00\uB9AC\uC790 \uAD8C\uD55C\uC774 \uD544\uC694\uD569\uB2C8\uB2E4." }, 403);
  }
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/ws") return this.handleWebSocket(request);
    if (!url.pathname.startsWith("/api/")) return json({ error: "Not found" }, 404);
    if (request.method !== "GET" && !isSameOrigin(request)) return json({ error: "\uC798\uBABB\uB41C \uC694\uCCAD \uCD9C\uCC98\uC785\uB2C8\uB2E4." }, 403);
    if (url.pathname === "/api/session" && request.method === "POST") return this.createSession(request);
    if (url.pathname === "/api/admin/login" && request.method === "POST") return this.adminLogin(request);
    const user = await this.getUser(request);
    const admin = await this.isAdmin(request);
    if (url.pathname === "/api/state" && request.method === "GET") {
      if (!user) return json({ error: "\uC138\uC158\uC744 \uBA3C\uC800 \uC0DD\uC131\uD574 \uC8FC\uC138\uC694." }, 401);
      const me = await this.ensureUser(user.id, user.nickname);
      return json(this.stateFor(user.id, me, admin));
    }
    if (url.pathname === "/api/search" && request.method === "GET") return this.searchMessages(url, user);
    if (url.pathname === "/api/message" && request.method === "GET") return this.getMessage(url, user);
    if (url.pathname === "/api/bookmark" && request.method === "POST") return this.toggleBookmark(request, user);
    if (url.pathname === "/api/nickname" && request.method === "POST") return this.setNickname(request, user);
    if (url.pathname === "/api/profile" && request.method === "POST") return this.setProfile(request, user);
    if (url.pathname === "/api/message" && request.method === "POST") return this.sendMessage(request, user, admin);
    if (url.pathname === "/api/reaction" && request.method === "POST") return this.toggleReaction(request, user);
    if (url.pathname === "/api/message/pin" && request.method === "POST") return this.togglePin(request, admin);
    if (url.pathname === "/api/message/report" && request.method === "POST") return this.reportMessage(request, user);
    if (url.pathname === "/api/admin/reports" && request.method === "GET") return this.getReports(admin);
    if (url.pathname === "/api/admin/report/resolve" && request.method === "POST") return this.resolveReport(request, admin);
    if (url.pathname === "/api/game" && request.method === "POST") return this.gameAction(request, user);
    if (url.pathname === "/api/admin/banned-words" && request.method === "POST") return this.setBannedWords(request, admin);
    if (url.pathname === "/api/admin/clear-chat" && request.method === "POST") return this.clearChat(admin);
    if (url.pathname === "/api/message/delete" && request.method === "POST") return this.deleteMessage(request, user, admin);
    if (url.pathname === "/api/notice" && request.method === "POST") return this.createNotice(request, admin);
    if (url.pathname === "/api/notice/delete" && request.method === "POST") return this.deleteNotice(request, admin);
    if (url.pathname === "/api/poll" && request.method === "POST") return this.createPoll(request, user, admin);
    if (url.pathname === "/api/poll/vote" && request.method === "POST") return this.vote(request, user);
    if (url.pathname === "/api/poll/close" && request.method === "POST") return this.closePoll(request, admin);
    if (url.pathname === "/api/admin/ban" && request.method === "POST") return this.banUser(request, admin);
    if (url.pathname === "/api/admin/unban" && request.method === "POST") return this.unbanUser(request, admin);
    if (url.pathname === "/api/admin/logout" && request.method === "POST") {
      return json({ ok: true }, 200, { "set-cookie": cookieHeader(ADMIN_COOKIE, "", request, 0) });
    }
    return json({ error: "Not found" }, 404);
  }
  async createSession(request) {
    let user = await this.getUser(request);
    if (!user) user = { id: this.uuid() };
    await this.ensureUser(user.id, user.nickname);
    const token = await signToken({ kind: "user", uid: user.id, exp: this.now() + 1e3 * 60 * 60 * 24 * 30 }, this.env.SESSION_SECRET);
    return json({ ok: true }, 200, { "set-cookie": cookieHeader(USER_COOKIE, token, request, 60 * 60 * 24 * 30) });
  }
  async adminLogin(request) {
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "\uC798\uBABB\uB41C \uC694\uCCAD\uC785\uB2C8\uB2E4." }, 400);
    }
    const password = typeof body.password === "string" ? body.password : "";
    if (!this.env.ADMIN_PASSWORD || password.length > 256 || password !== this.env.ADMIN_PASSWORD) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      return json({ error: "\uAD00\uB9AC\uC790 \uBE44\uBC00\uBC88\uD638\uAC00 \uC62C\uBC14\uB974\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4." }, 401);
    }
    const token = await signToken({ kind: "admin", role: "admin", exp: this.now() + 1e3 * 60 * 60 * 8 }, this.env.SESSION_SECRET);
    return json({ ok: true }, 200, { "set-cookie": cookieHeader(ADMIN_COOKIE, token, request, 60 * 60 * 8) });
  }
  stateFor(userId, me, admin) {
    const messages = this.rows(`SELECT m.id, m.user_id AS userId, m.nickname, m.content, m.reply_to AS replyTo,
      m.created_at AS createdAt, m.deleted, m.is_admin AS isAdmin, m.is_pinned AS isPinned,
      (SELECT COUNT(*) FROM message_reads mr WHERE mr.message_id = m.id) AS readCount,
      u.avatar, u.name_color AS nameColor, u.bio, u.status
      FROM messages m LEFT JOIN users u ON u.id = m.user_id
      ORDER BY m.created_at DESC LIMIT 150`).reverse();
    const reactions = this.rows("SELECT message_id AS messageId, emoji, COUNT(*) AS count FROM message_reactions GROUP BY message_id, emoji");
    const myReactions = this.rows("SELECT message_id AS messageId, emoji FROM message_reactions WHERE user_id = ?", userId);
    const pinnedMessages = this.rows(`SELECT m.id, m.user_id AS userId, m.nickname,
      CASE WHEN substr(m.content, 1, 11) = 'data:image/' THEN '\uC774\uBBF8\uC9C0 \uCCA8\uBD80' ELSE m.content END AS content,
      CASE WHEN substr(m.content, 1, 11) = 'data:image/' THEN 1 ELSE 0 END AS isImage,
      m.reply_to AS replyTo, m.created_at AS createdAt, m.deleted, m.is_admin AS isAdmin, m.is_pinned AS isPinned,
      (SELECT COUNT(*) FROM message_reads mr WHERE mr.message_id = m.id) AS readCount,
      u.avatar, u.name_color AS nameColor, u.bio, u.status
      FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.is_pinned = 1 ORDER BY m.created_at DESC LIMIT 20`).map((m) => ({ ...m, isPinned: !!m.isPinned }));
    for (const message of messages) {
      message.isPinned = !!message.isPinned;
      message.reactions = reactions.filter((r) => r.messageId === message.id).map((r) => ({ emoji: r.emoji, count: r.count, mine: myReactions.some((m) => m.messageId === message.id && m.emoji === r.emoji) }));
    }
    const notices = this.rows("SELECT id, title, content, created_at AS createdAt FROM notices WHERE active = 1 ORDER BY created_at DESC LIMIT 10");
    const pollRows = this.rows("SELECT id, question, options, created_at AS createdAt, active, multi_select AS multiSelect, anonymous, deadline_at AS deadlineAt, closed FROM polls WHERE active = 1 ORDER BY created_at DESC LIMIT 10");
    const polls = pollRows.map((p) => {
      const options = JSON.parse(p.options);
      const voteRows = p.multiSelect ? this.rows("SELECT option_index AS optionIndex, COUNT(*) AS count FROM poll_multi_votes WHERE poll_id = ? GROUP BY option_index", p.id) : this.rows("SELECT option_index AS optionIndex, COUNT(*) AS count FROM votes WHERE poll_id = ? GROUP BY option_index", p.id);
      const voters = p.anonymous ? [] : p.multiSelect ? this.rows("SELECT v.option_index AS optionIndex, u.nickname FROM poll_multi_votes v JOIN users u ON u.id = v.user_id WHERE v.poll_id = ? ORDER BY v.created_at DESC LIMIT 200", p.id) : this.rows("SELECT v.option_index AS optionIndex, u.nickname FROM votes v JOIN users u ON u.id = v.user_id WHERE v.poll_id = ? ORDER BY v.created_at DESC LIMIT 200", p.id);
      const myVotes = p.multiSelect ? this.rows("SELECT option_index AS optionIndex FROM poll_multi_votes WHERE poll_id = ? AND user_id = ?", p.id, userId).map((v) => v.optionIndex) : this.rows("SELECT option_index AS optionIndex FROM votes WHERE poll_id = ? AND user_id = ?", p.id, userId).map((v) => v.optionIndex);
      const counts = Array(options.length).fill(0);
      for (const vote of voteRows) counts[vote.optionIndex] = vote.count;
      return {
        id: p.id,
        question: p.question,
        options,
        createdAt: p.createdAt,
        active: !!p.active,
        counts,
        myVotes,
        myVote: myVotes.length ? myVotes[0] : null,
        multiSelect: !!p.multiSelect,
        anonymous: !!p.anonymous,
        voters,
        deadlineAt: p.deadlineAt,
        closed: !!p.closed || p.deadlineAt !== null && p.deadlineAt <= this.now()
      };
    });
    const ban = this.activeBan(userId);
    const bannedWords = admin ? this.rows("SELECT word FROM banned_words ORDER BY word").map((row) => row.word) : void 0;
    const kstNow = new Date(this.now() + 9 * 60 * 60 * 1e3);
    kstNow.setUTCHours(0, 0, 0, 0);
    const todayStart = kstNow.getTime() - 9 * 60 * 60 * 1e3;
    const popularMessages = this.rows(`SELECT m.id, m.user_id AS userId, m.nickname, m.content, m.reply_to AS replyTo, m.created_at AS createdAt,
      m.deleted, m.is_admin AS isAdmin, m.is_pinned AS isPinned,
      (SELECT COUNT(*) FROM message_reads mr WHERE mr.message_id = m.id) AS readCount,
      u.avatar, u.name_color AS nameColor, u.bio, u.status, COUNT(r.emoji) AS reactionCount
      FROM messages m LEFT JOIN message_reactions r ON r.message_id = m.id LEFT JOIN users u ON u.id = m.user_id
      WHERE m.deleted = 0 AND m.created_at >= ? AND substr(m.content, 1, 11) != 'data:image/'
      GROUP BY m.id ORDER BY reactionCount DESC, m.created_at DESC LIMIT 5`, todayStart).map((m) => ({ ...m, isAdmin: !!m.isAdmin, isPinned: !!m.isPinned, reactions: [] }));
    const myStats = {
      messages: this.first("SELECT COUNT(*) AS count FROM messages WHERE user_id = ? AND deleted = 0", userId)?.count || 0,
      reactionsReceived: this.first("SELECT COUNT(*) AS count FROM message_reactions r JOIN messages m ON m.id = r.message_id WHERE m.user_id = ?", userId)?.count || 0,
      votes: this.first("SELECT COUNT(*) AS count FROM votes WHERE user_id = ?", userId)?.count || 0,
      multiVotes: this.first("SELECT COUNT(DISTINCT poll_id) AS count FROM poll_multi_votes WHERE user_id = ?", userId)?.count || 0
    };
    const topUsers = this.rows(`SELECT m.user_id AS userId, COALESCE(u.nickname, MAX(m.nickname)) AS nickname, COUNT(*) AS messages
      FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.deleted = 0 GROUP BY m.user_id ORDER BY messages DESC LIMIT 5`);
    const bookmarkedMessages = this.rows(`SELECT m.id, m.user_id AS userId, m.nickname, CASE WHEN substr(m.content, 1, 11) = 'data:image/' THEN '\uC774\uBBF8\uC9C0 \uCCA8\uBD80' ELSE m.content END AS content,
      CASE WHEN substr(m.content, 1, 11) = 'data:image/' THEN 1 ELSE 0 END AS isImage, m.reply_to AS replyTo, m.created_at AS createdAt,
      m.deleted, m.is_admin AS isAdmin, m.is_pinned AS isPinned, (SELECT COUNT(*) FROM message_reads mr WHERE mr.message_id = m.id) AS readCount,
      u.avatar, u.name_color AS nameColor, u.bio, u.status
      FROM message_bookmarks b JOIN messages m ON m.id = b.message_id LEFT JOIN users u ON u.id = m.user_id
      WHERE b.user_id = ? ORDER BY b.created_at DESC LIMIT 100`, userId);
    const gameRow = this.first("SELECT payload FROM chat_game WHERE id = 'global'");
    let game = null;
    try {
      game = gameRow ? JSON.parse(gameRow.payload) : null;
    } catch {
      game = null;
    }
    if (game) {
      game = { ...game };
      delete game.target;
      delete game.answer;
    }
    const reports = admin ? this.rows(`SELECT r.id, r.message_id AS messageId, r.reason, r.created_at AS createdAt,
      r.status, m.nickname, m.content, r.user_id AS userId FROM message_reports r LEFT JOIN messages m ON m.id = r.message_id
      WHERE r.status = 'open' ORDER BY r.created_at DESC LIMIT 50`).map((r) => ({ ...r, content: String(r.content || "").startsWith("data:image/") ? "\uC774\uBBF8\uC9C0" : r.content || "\uC0AD\uC81C\uB41C \uBA54\uC2DC\uC9C0" })) : void 0;
    return {
      me,
      isAdmin: admin,
      messages,
      notices,
      polls,
      bannedWords,
      ban: ban ? { reason: ban.reason, expiresAt: ban.expires_at } : null,
      serverTime: this.now(),
      pinnedMessages,
      bookmarkedMessages,
      popularMessages,
      myStats,
      topUsers,
      game,
      reports
    };
  }
  onlineSnapshot() {
    const users = /* @__PURE__ */ new Map();
    const now = this.now();
    for (const ws of this.ctx.getWebSockets()) {
      try {
        const a = ws.deserializeAttachment();
        if (!a?.userId) continue;
        const previous = users.get(a.userId);
        const profile = this.first("SELECT nickname, avatar, name_color AS nameColor, status FROM users WHERE id = ?", a.userId);
        const item = { userId: a.userId, nickname: profile?.nickname || a.nickname || "\uC0AC\uC6A9\uC790", status: profile?.status || a.status || "\uC628\uB77C\uC778", avatar: profile?.avatar || "", nameColor: profile?.nameColor || a.nameColor || "#4C78E8" };
        const typing = !!a.typingAt && now - a.typingAt < 6e3;
        users.set(a.userId, { ...previous, ...item, typing: !!previous?.typing || typing });
      } catch {
      }
    }
    return [...users.values()];
  }
  broadcastPresence() {
    const users = this.onlineSnapshot();
    this.broadcast({ type: "presence", onlineCount: users.length, users, typingUsers: users.filter((u) => u.typing).map((u) => ({ userId: u.userId, nickname: u.nickname })) });
    if (this.lastOnlineCount < 5 && users.length >= 5) this.broadcast({ type: "system:event", message: `\uCD95\uD558\uD574\uC694! ${users.length}\uBA85\uC774 \uCC44\uD305\uBC29\uC5D0 \uBAA8\uC600\uC5B4\uC694 \u{1F389}` });
    this.lastOnlineCount = users.length;
  }
  async readBody(request) {
    try {
      return await request.json();
    } catch {
      return null;
    }
  }
  async getMessage(url, user) {
    if (!user) return this.requireUser(user);
    const id = (url.searchParams.get("id") || "").slice(0, 128);
    if (!id) return json({ error: "\uBA54\uC2DC\uC9C0 ID\uAC00 \uD544\uC694\uD569\uB2C8\uB2E4." }, 400);
    const message = this.first(`SELECT m.id, m.user_id AS userId, m.nickname, m.content, m.reply_to AS replyTo,
      m.created_at AS createdAt, m.deleted, m.is_admin AS isAdmin, m.is_pinned AS isPinned,
      (SELECT COUNT(*) FROM message_reads mr WHERE mr.message_id = m.id) AS readCount,
      u.avatar, u.name_color AS nameColor, u.bio, u.status
      FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.id = ?`, id);
    if (!message) return json({ error: "\uBA54\uC2DC\uC9C0\uB97C \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4." }, 404);
    message.isAdmin = !!message.isAdmin;
    message.isPinned = !!message.isPinned;
    message.reactions = this.rows("SELECT emoji, COUNT(*) AS count FROM message_reactions WHERE message_id = ? GROUP BY emoji", id).map((r) => ({ ...r, mine: !!this.first("SELECT 1 AS present FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?", id, user.id, r.emoji) }));
    return json({ message });
  }
  async searchMessages(url, user) {
    if (!user) return this.requireUser(user);
    const query = (url.searchParams.get("q") || "").trim().slice(0, 120);
    const author = (url.searchParams.get("author") || "").trim().slice(0, 60);
    const fromRaw = url.searchParams.get("from") || "";
    const toRaw = url.searchParams.get("to") || "";
    const from = /^\d{4}-\d{2}-\d{2}$/.test(fromRaw) ? (/* @__PURE__ */ new Date(`${fromRaw}T00:00:00+09:00`)).getTime() : null;
    const to = /^\d{4}-\d{2}-\d{2}$/.test(toRaw) ? (/* @__PURE__ */ new Date(`${toRaw}T23:59:59.999+09:00`)).getTime() : null;
    const conditions = ["m.deleted = 0", "substr(m.content, 1, 11) != 'data:image/'"];
    const args = [];
    if (query) {
      conditions.push("m.content LIKE ?");
      args.push(`%${query}%`);
    }
    if (author) {
      conditions.push("m.nickname LIKE ?");
      args.push(`%${author}%`);
    }
    if (from !== null) {
      conditions.push("m.created_at >= ?");
      args.push(from);
    }
    if (to !== null) {
      conditions.push("m.created_at <= ?");
      args.push(to);
    }
    const results = this.rows(`SELECT m.id, m.user_id AS userId, m.nickname, m.content, m.reply_to AS replyTo, m.created_at AS createdAt,
      m.deleted, m.is_admin AS isAdmin, m.is_pinned AS isPinned,
      (SELECT COUNT(*) FROM message_reads mr WHERE mr.message_id = m.id) AS readCount,
      u.avatar, u.name_color AS nameColor, u.bio, u.status
      FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE ${conditions.join(" AND ")}
      ORDER BY m.created_at DESC LIMIT 100`, ...args).reverse();
    const reactions = this.rows("SELECT message_id AS messageId, emoji, COUNT(*) AS count FROM message_reactions GROUP BY message_id, emoji");
    const myReactions = this.rows("SELECT message_id AS messageId, emoji FROM message_reactions WHERE user_id = ?", user.id);
    for (const message of results) {
      message.isPinned = !!message.isPinned;
      message.reactions = reactions.filter((r) => r.messageId === message.id).map((r) => ({ emoji: r.emoji, count: r.count, mine: myReactions.some((m) => m.messageId === message.id && m.emoji === r.emoji) }));
    }
    return json({ results, capped: results.length === 100 });
  }
  async toggleBookmark(request, user) {
    if (!user) return this.requireUser(user);
    const body = await this.readBody(request);
    const id = typeof body?.id === "string" ? body.id : "";
    const saved = !!body?.saved;
    if (!id) return json({ error: "\uBA54\uC2DC\uC9C0 ID\uAC00 \uD544\uC694\uD569\uB2C8\uB2E4." }, 400);
    const message = this.first("SELECT id, deleted FROM messages WHERE id = ?", id);
    if (!message || message.deleted) return json({ error: "\uC800\uC7A5\uD560 \uBA54\uC2DC\uC9C0\uB97C \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4." }, 404);
    if (saved) this.sql.exec("INSERT OR IGNORE INTO message_bookmarks (message_id, user_id, created_at) VALUES (?, ?, ?)", id, user.id, this.now());
    else this.sql.exec("DELETE FROM message_bookmarks WHERE message_id = ? AND user_id = ?", id, user.id);
    return json({ ok: true, saved });
  }
  async setProfile(request, user) {
    if (!user) return this.requireUser(user);
    const body = await this.readBody(request);
    if (!body || typeof body !== "object") return json({ error: "\uD504\uB85C\uD544 \uC124\uC815\uC744 \uC77D\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4." }, 400);
    const avatar = typeof body.avatar === "string" ? body.avatar : "";
    const bio = typeof body.bio === "string" ? body.bio.trim().slice(0, 120) : "";
    const status = typeof body.status === "string" ? body.status.trim().slice(0, 40) : "\uC628\uB77C\uC778";
    const nameColor = typeof body.nameColor === "string" && /^#[0-9a-fA-F]{6}$/.test(body.nameColor) ? body.nameColor : "#4C78E8";
    if (avatar && (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(avatar) || avatar.length > 4e4)) return json({ error: "\uD504\uB85C\uD544 \uC0AC\uC9C4\uC740 \uC791\uC740 JPG/PNG/WebP \uC774\uBBF8\uC9C0\uB97C \uC0AC\uC6A9\uD574 \uC8FC\uC138\uC694." }, 400);
    if (!["\uC628\uB77C\uC778", "\uC790\uB9AC \uBE44\uC6C0", "\uC9D1\uC911 \uC911", "\uAC8C\uC784 \uC911", "\uC7A0\uC2DC \uC790\uB9AC \uBE44\uC6C0"].includes(status)) return json({ error: "\uC0C1\uD0DC \uBA54\uC2DC\uC9C0\uAC00 \uC62C\uBC14\uB974\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4." }, 400);
    this.sql.exec("UPDATE users SET avatar = ?, name_color = ?, bio = ?, status = ? WHERE id = ?", avatar, nameColor, bio, status, user.id);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        const a = ws.deserializeAttachment();
        if (a?.userId === user.id) {
          Object.assign(a, { nameColor, status });
          ws.serializeAttachment(a);
        }
      } catch {
      }
    }
    this.broadcast({ type: "profile:changed", userId: user.id });
    this.broadcastPresence();
    return json({ ok: true });
  }
  async toggleReaction(request, user) {
    if (!user) return this.requireUser(user);
    const body = await this.readBody(request);
    const messageId = typeof body?.messageId === "string" ? body.messageId : "";
    const emoji = typeof body?.emoji === "string" ? body.emoji : "";
    const allowed = ["\u{1F44D}", "\u2764\uFE0F", "\u{1F602}", "\u{1F525}", "\u{1F62E}", "\u{1F389}", "\u{1F44E}", "\u{1F4AF}"];
    if (!messageId || !allowed.includes(emoji)) return json({ error: "\uBA54\uC2DC\uC9C0 \uB610\uB294 \uB9AC\uC561\uC158\uC774 \uC62C\uBC14\uB974\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4." }, 400);
    const message = this.first("SELECT id, deleted FROM messages WHERE id = ?", messageId);
    if (!message || message.deleted) return json({ error: "\uBA54\uC2DC\uC9C0\uB97C \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4." }, 404);
    const existing = this.first("SELECT emoji FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?", messageId, user.id, emoji);
    if (existing) this.sql.exec("DELETE FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?", messageId, user.id, emoji);
    else this.sql.exec("INSERT OR IGNORE INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)", messageId, user.id, emoji, this.now());
    const reactions = this.rows("SELECT emoji, COUNT(*) AS count FROM message_reactions WHERE message_id = ? GROUP BY emoji", messageId);
    const mine = this.rows("SELECT emoji FROM message_reactions WHERE message_id = ? AND user_id = ?", messageId, user.id).map((r) => r.emoji);
    this.broadcast({ type: "reaction:changed", messageId, reactions: reactions.map((r) => ({ emoji: r.emoji, count: r.count })) });
    return json({ ok: true, messageId, reactions: reactions.map((r) => ({ emoji: r.emoji, count: r.count })), mine });
  }
  async togglePin(request, admin) {
    const denied = this.requireAdmin(admin);
    if (denied) return denied;
    const body = await this.readBody(request);
    const id = typeof body?.id === "string" ? body.id : "";
    const pinned = !!body?.pinned;
    const message = id ? this.first("SELECT id, deleted FROM messages WHERE id = ?", id) : null;
    if (!message || message.deleted) return json({ error: "\uBA54\uC2DC\uC9C0\uB97C \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4." }, 404);
    this.sql.exec("UPDATE messages SET is_pinned = ? WHERE id = ?", pinned ? 1 : 0, id);
    this.broadcast({ type: "message:pin-changed", id, pinned });
    return json({ ok: true });
  }
  async reportMessage(request, user) {
    if (!user) return this.requireUser(user);
    const body = await this.readBody(request);
    const id = typeof body?.id === "string" ? body.id : "";
    const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 240) : "\uAE30\uD0C0";
    const message = id ? this.first("SELECT id, user_id FROM messages WHERE id = ? AND deleted = 0", id) : null;
    if (!message) return json({ error: "\uC2E0\uACE0\uD560 \uBA54\uC2DC\uC9C0\uB97C \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4." }, 404);
    if (message.user_id === user.id) return json({ error: "\uBCF8\uC778 \uBA54\uC2DC\uC9C0\uB294 \uC2E0\uACE0\uD560 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4." }, 400);
    try {
      this.sql.exec("INSERT INTO message_reports (id, message_id, user_id, reason, created_at, status) VALUES (?, ?, ?, ?, ?, 'open')", this.uuid(), id, user.id, reason || "\uAE30\uD0C0", this.now());
    } catch {
      return json({ error: "\uC774 \uBA54\uC2DC\uC9C0\uB294 \uC774\uBBF8 \uC2E0\uACE0\uD588\uC2B5\uB2C8\uB2E4." }, 409);
    }
    this.broadcast({ type: "report:changed" });
    return json({ ok: true });
  }
  async getReports(admin) {
    const denied = this.requireAdmin(admin);
    if (denied) return denied;
    const reports = this.rows(`SELECT r.id, r.message_id AS messageId, r.user_id AS userId, r.reason, r.created_at AS createdAt,
      r.status, m.nickname, m.content FROM message_reports r LEFT JOIN messages m ON m.id = r.message_id
      WHERE r.status = 'open' ORDER BY r.created_at DESC LIMIT 100`);
    return json({ reports: reports.map((r) => ({ ...r, content: String(r.content || "").startsWith("data:image/") ? "\uC774\uBBF8\uC9C0" : r.content || "\uC0AD\uC81C\uB41C \uBA54\uC2DC\uC9C0" })) });
  }
  async resolveReport(request, admin) {
    const denied = this.requireAdmin(admin);
    if (denied) return denied;
    const body = await this.readBody(request);
    if (typeof body?.id !== "string") return json({ error: "\uC2E0\uACE0 ID\uAC00 \uD544\uC694\uD569\uB2C8\uB2E4." }, 400);
    this.sql.exec("UPDATE message_reports SET status = 'resolved' WHERE id = ?", body.id);
    this.broadcast({ type: "report:changed" });
    return json({ ok: true });
  }
  async gameAction(request, user) {
    if (!user) return this.requireUser(user);
    const body = await this.readBody(request);
    const action = String(body?.action || "");
    const me = await this.ensureUser(user.id, user.nickname);
    const getGame = /* @__PURE__ */ __name(() => {
      const row = this.first("SELECT payload FROM chat_game WHERE id = 'global'");
      try {
        return row ? JSON.parse(row.payload) : null;
      } catch {
        return null;
      }
    }, "getGame");
    let game = getGame();
    if (action === "start-number") game = { type: "number", active: true, target: 1 + Math.floor(Math.random() * 100), attempts: 0, lastHint: "", startedBy: me.nickname, updatedAt: this.now() };
    else if (action === "start-word") game = { type: "word", active: true, words: [], lastWord: "", updatedAt: this.now() };
    else if (action === "start-quiz") {
      const quizzes = [
        { question: "\uB300\uD55C\uBBFC\uAD6D\uC758 \uC218\uB3C4\uB294?", answer: "\uC11C\uC6B8" },
        { question: "\uD0DC\uC591\uACC4\uC5D0\uC11C \uAC00\uC7A5 \uD070 \uD589\uC131\uC740?", answer: "\uBAA9\uC131" },
        { question: "\uBB3C\uC758 \uD654\uD559\uC2DD\uC740?", answer: "h2o" },
        { question: "\uD55C\uAE00\uC744 \uCC3D\uC81C\uD55C \uC655\uC740?", answer: "\uC138\uC885\uB300\uC655" },
        { question: "1\uBC14\uC774\uD2B8\uB294 \uBA87 \uBE44\uD2B8\uC77C\uAE4C\uC694?", answer: "8" }
      ];
      const q = quizzes[Math.floor(Math.random() * quizzes.length)];
      game = { type: "quiz", active: true, question: q.question, answer: q.answer, attempts: 0, updatedAt: this.now() };
    } else if (action === "guess") {
      if (!game?.active || game.type !== "number") return json({ error: "\uC9C4\uD589 \uC911\uC778 \uC22B\uC790 \uAC8C\uC784\uC774 \uC5C6\uC2B5\uB2C8\uB2E4." }, 400);
      const guess = Number(body.guess);
      if (!Number.isInteger(guess) || guess < 1 || guess > 100) return json({ error: "1~100 \uC0AC\uC774\uC758 \uC815\uC218\uB97C \uC785\uB825\uD574 \uC8FC\uC138\uC694." }, 400);
      game.attempts++;
      game.lastHint = guess === game.target ? `${me.nickname}\uB2D8\uC774 ${game.attempts}\uBC88\uC9F8 \uC2DC\uB3C4\uC5D0 \uC815\uB2F5\uC744 \uB9DE\uD614\uC2B5\uB2C8\uB2E4!` : guess < game.target ? "UP \u2B06 \uB354 \uD070 \uC218\uC608\uC694" : "DOWN \u2B07 \uB354 \uC791\uC740 \uC218\uC608\uC694";
      if (guess === game.target) {
        game.active = false;
        game.winner = me.nickname;
      }
      game.updatedAt = this.now();
    } else if (action === "word") {
      if (!game?.active || game.type !== "word") return json({ error: "\uC9C4\uD589 \uC911\uC778 \uB05D\uB9D0\uC787\uAE30\uAC00 \uC5C6\uC2B5\uB2C8\uB2E4." }, 400);
      const word = typeof body.word === "string" ? body.word.trim().replace(/\s+/g, "") : "";
      if (word.length < 2 || word.length > 20 || !/^[가-힣]+$/.test(word)) return json({ error: "\uD55C\uAE00 2~20\uC790 \uB2E8\uC5B4\uB97C \uC785\uB825\uD574 \uC8FC\uC138\uC694." }, 400);
      if (game.words.includes(word)) return json({ error: "\uC774\uBBF8 \uB098\uC628 \uB2E8\uC5B4\uC785\uB2C8\uB2E4." }, 400);
      if (game.lastWord && game.lastWord.slice(-1) !== word[0]) return json({ error: `\u201C${game.lastWord}\u201D\uC758 \uB9C8\uC9C0\uB9C9 \uAE00\uC790 \u201C${game.lastWord.slice(-1)}\u201D\uB85C \uC2DC\uC791\uD574\uC57C \uD569\uB2C8\uB2E4.` }, 400);
      game.words = [...game.words, word].slice(-100);
      game.lastWord = word;
      game.lastPlayer = me.nickname;
      game.updatedAt = this.now();
    } else if (action === "answer-quiz") {
      if (!game?.active || game.type !== "quiz") return json({ error: "\uC9C4\uD589 \uC911\uC778 \uD034\uC988\uAC00 \uC5C6\uC2B5\uB2C8\uB2E4." }, 400);
      const answer = String(body.answer || "").trim().toLocaleLowerCase("ko-KR").replace(/\s+/g, "");
      game.attempts++;
      if (answer && answer === String(game.answer).toLocaleLowerCase("ko-KR").replace(/\s+/g, "")) {
        game.active = false;
        game.winner = me.nickname;
        game.lastHint = `${me.nickname}\uB2D8\uC774 \uC815\uB2F5\uC744 \uB9DE\uD614\uC5B4\uC694!`;
      } else game.lastHint = "\uC544\uC27D\uC9C0\uB9CC \uC815\uB2F5\uC774 \uC544\uB2C8\uC5D0\uC694. \uB2E4\uC2DC \uC2DC\uB3C4\uD574 \uBCF4\uC138\uC694.";
      game.updatedAt = this.now();
    } else if (action === "stop") {
      if (!game) return json({ error: "\uC9C4\uD589 \uC911\uC778 \uAC8C\uC784\uC774 \uC5C6\uC2B5\uB2C8\uB2E4." }, 400);
      game.active = false;
      game.stoppedBy = me.nickname;
      game.updatedAt = this.now();
    } else return json({ error: "\uAC8C\uC784 \uB3D9\uC791\uC774 \uC62C\uBC14\uB974\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4." }, 400);
    if (game.type === "number" && !game.active) delete game.target;
    if (game.type === "quiz" && !game.active) delete game.answer;
    this.sql.exec("INSERT INTO chat_game (id, payload, updated_at) VALUES ('global', ?, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at", JSON.stringify(game), this.now());
    this.broadcast({ type: "game:changed", game: { ...game, target: void 0, answer: void 0 } });
    return json({ ok: true, game: { ...game, target: void 0, answer: void 0 } });
  }
  async setNickname(request, user) {
    if (!user) return this.requireUser(user);
    const body = await this.readBody(request);
    if (!body || typeof body.nickname !== "string") return json({ error: "\uB2C9\uB124\uC784\uC744 \uC785\uB825\uD574 \uC8FC\uC138\uC694." }, 400);
    const nickname = body.nickname.trim().replace(/[\u0000-\u001f\u007f]/g, "");
    if (!nickname || nickname.length > MAX_NICKNAME_LENGTH) return json({ error: `\uB2C9\uB124\uC784\uC740 1~${MAX_NICKNAME_LENGTH}\uC790\uC5EC\uC57C \uD569\uB2C8\uB2E4.` }, 400);
    await this.ensureUser(user.id, user.nickname);
    const normalizeNickname = /* @__PURE__ */ __name((value) => String(value).normalize("NFKC").toLocaleLowerCase("ko-KR").replace(/[\s\u200B-\u200D\uFEFF]/g, ""), "normalizeNickname");
    const baseNickname = nickname.replace(/\s*\(\d+\)$/, "").trim();
    const normalized = normalizeNickname(baseNickname);
    if (!normalized) return json({ error: "\uACF5\uBC31\uB9CC\uC73C\uB85C \uB2C9\uB124\uC784\uC744 \uB9CC\uB4E4 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4." }, 400);
    const existingUsers = this.rows("SELECT id, nickname FROM users WHERE id != ?", user.id);
    const matchingUsers = existingUsers.filter((row) => {
      const existingBase = String(row.nickname).replace(/\s*\(\d+\)$/, "").trim();
      return normalizeNickname(existingBase) === normalized;
    });
    const usedNames = new Set(matchingUsers.map((row) => row.nickname));
    let assignedNickname = baseNickname;
    if (matchingUsers.length > 0) {
      let suffix = 1;
      while (usedNames.has(`${baseNickname} (${suffix})`)) suffix++;
      assignedNickname = `${baseNickname} (${suffix})`;
    }
    this.sql.exec("UPDATE users SET nickname = ? WHERE id = ?", assignedNickname, user.id);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        const a = ws.deserializeAttachment();
        if (a?.userId === user.id) {
          a.nickname = assignedNickname;
          ws.serializeAttachment(a);
        }
      } catch {
      }
    }
    this.broadcast({ type: "system", message: `${assignedNickname}\uB2D8\uC774 \uB2C9\uB124\uC784\uC744 \uC124\uC815\uD588\uC2B5\uB2C8\uB2E4.` });
    this.broadcastPresence();
    return json({ ok: true, nickname: assignedNickname });
  }
  async sendMessage(request, user, admin) {
    if (!user) return this.requireUser(user);
    const ban = this.activeBan(user.id);
    if (ban) return json({ error: "\uD604\uC7AC \uCC44\uD305 \uC815\uC9C0 \uC0C1\uD0DC\uC785\uB2C8\uB2E4.", ban: { reason: ban.reason, expiresAt: ban.expires_at } }, 403);
    const body = await this.readBody(request);
    if (!body || typeof body.content !== "string") return json({ error: "\uBA54\uC2DC\uC9C0\uB97C \uC785\uB825\uD574 \uC8FC\uC138\uC694." }, 400);
    const content = body.content.trim();
    const isImage = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(content);
    if (!content || !isImage && content.length > MAX_MESSAGE_LENGTH || isImage && content.length > MAX_IMAGE_DATA_LENGTH) {
      return json({ error: isImage ? "\uC774\uBBF8\uC9C0\uB294 \uB108\uBB34 \uD07D\uB2C8\uB2E4. \uB354 \uC791\uC740 \uC774\uBBF8\uC9C0\uB97C \uC0AC\uC6A9\uD574 \uC8FC\uC138\uC694." : `\uBA54\uC2DC\uC9C0\uB294 1~${MAX_MESSAGE_LENGTH}\uC790\uC5EC\uC57C \uD569\uB2C8\uB2E4.` }, 400);
    }
    if (!admin && !isImage) {
      const bannedWords = this.rows("SELECT word FROM banned_words").map((row) => row.word).filter(Boolean);
      const normalizedContent = content.normalize("NFKC").toLocaleLowerCase("ko-KR");
      const found = bannedWords.find((word) => normalizedContent.includes(word.normalize("NFKC").toLocaleLowerCase("ko-KR")));
      if (found) return json({ error: `\uAE08\uC9C0\uC5B4\uAC00 \uD3EC\uD568\uB418\uC5B4 \uBA54\uC2DC\uC9C0\uB97C \uBCF4\uB0BC \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.` }, 400);
    }
    const now = this.now();
    const rate = this.first("SELECT window_start AS windowStart, count FROM rate_limits WHERE user_id = ?", user.id);
    if (rate && now - rate.windowStart < 1e4 && rate.count >= 8) return json({ error: "\uBA54\uC2DC\uC9C0\uB97C \uB108\uBB34 \uBE60\uB974\uAC8C \uBCF4\uB0B4\uACE0 \uC788\uC2B5\uB2C8\uB2E4. \uC7A0\uC2DC \uAE30\uB2E4\uB824 \uC8FC\uC138\uC694." }, 429);
    if (!rate || now - rate.windowStart >= 1e4) {
      this.sql.exec("INSERT INTO rate_limits (user_id, window_start, count) VALUES (?, ?, 1) ON CONFLICT(user_id) DO UPDATE SET window_start = excluded.window_start, count = 1", user.id, now);
    } else {
      this.sql.exec("UPDATE rate_limits SET count = count + 1 WHERE user_id = ?", user.id);
    }
    const me = await this.ensureUser(user.id, user.nickname);
    let replyTo = null;
    if (body.replyTo) {
      const original = this.first("SELECT id FROM messages WHERE id = ? AND deleted = 0", String(body.replyTo));
      if (original) replyTo = original.id;
    }
    const message = { id: this.uuid(), userId: user.id, nickname: me.nickname, content, replyTo, createdAt: now, deleted: 0, isAdmin: !!admin, readCount: 0, reactions: [], isPinned: false, avatar: me.avatar || "", nameColor: me.nameColor || "#4C78E8", bio: me.bio || "", status: me.status || "\uC628\uB77C\uC778" };
    this.sql.exec("INSERT INTO messages (id, user_id, nickname, content, reply_to, created_at, deleted, is_admin) VALUES (?, ?, ?, ?, ?, ?, 0, ?)", message.id, message.userId, message.nickname, message.content, message.replyTo, message.createdAt, admin ? 1 : 0);
    this.broadcast({ type: "message:new", message });
    return json({ ok: true, message });
  }
  async deleteMessage(request, user, admin) {
    if (!user) return this.requireUser(user);
    const body = await this.readBody(request);
    const id = body?.id;
    if (typeof id !== "string") return json({ error: "\uBA54\uC2DC\uC9C0 ID\uAC00 \uD544\uC694\uD569\uB2C8\uB2E4." }, 400);
    const message = this.first("SELECT id, user_id AS userId, deleted FROM messages WHERE id = ?", id);
    if (!message || message.deleted) return json({ error: "\uBA54\uC2DC\uC9C0\uB97C \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4." }, 404);
    if (message.userId !== user.id && !admin) return json({ error: "\uBCF8\uC778 \uBA54\uC2DC\uC9C0\uB9CC \uC0AD\uC81C\uD560 \uC218 \uC788\uC2B5\uB2C8\uB2E4." }, 403);
    this.sql.exec("UPDATE messages SET content = '\uC0AD\uC81C\uB41C \uBA54\uC2DC\uC9C0\uC785\uB2C8\uB2E4.', deleted = 1 WHERE id = ?", id);
    this.broadcast({ type: "message:deleted", id });
    return json({ ok: true });
  }
  async createNotice(request, admin) {
    const denied = this.requireAdmin(admin);
    if (denied) return denied;
    const body = await this.readBody(request);
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    const content = typeof body?.content === "string" ? body.content.trim() : "";
    if (!title || title.length > 100 || !content || content.length > MAX_NOTICE_LENGTH) return json({ error: "\uACF5\uC9C0 \uC81C\uBAA9(1~100\uC790)\uACFC \uB0B4\uC6A9(1~1200\uC790)\uC744 \uC785\uB825\uD574 \uC8FC\uC138\uC694." }, 400);
    const notice = { id: this.uuid(), title, content, createdAt: this.now() };
    this.sql.exec("INSERT INTO notices (id, title, content, created_at, active) VALUES (?, ?, ?, ?, 1)", notice.id, title, content, notice.createdAt);
    this.broadcast({ type: "notice:changed" });
    return json({ ok: true, notice });
  }
  async deleteNotice(request, admin) {
    const denied = this.requireAdmin(admin);
    if (denied) return denied;
    const body = await this.readBody(request);
    if (typeof body?.id !== "string") return json({ error: "\uACF5\uC9C0 ID\uAC00 \uD544\uC694\uD569\uB2C8\uB2E4." }, 400);
    this.sql.exec("UPDATE notices SET active = 0 WHERE id = ?", body.id);
    this.broadcast({ type: "notice:changed" });
    return json({ ok: true });
  }
  async createPoll(request, user, admin) {
    if (!user) return this.requireUser(user);
    const ban = this.activeBan(user.id);
    if (ban) return json({ error: "\uC815\uC9C0 \uC0C1\uD0DC\uC5D0\uC11C\uB294 \uD22C\uD45C\uB97C \uB9CC\uB4E4 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4." }, 403);
    const body = await this.readBody(request);
    const question = typeof body?.question === "string" ? body.question.trim() : "";
    const options = Array.isArray(body?.options) ? body.options.map((x) => typeof x === "string" ? x.trim() : "").filter(Boolean) : [];
    const multiSelect = !!body?.multiSelect;
    const anonymous = body?.anonymous !== false;
    const deadlineMinutes = Number(body?.deadlineMinutes || 0);
    if (!question || question.length > 180 || options.length < 2 || options.length > MAX_POLL_OPTIONS || options.some((x) => x.length > 100)) return json({ error: "\uC9C8\uBB38\uC740 1~180\uC790, \uC120\uD0DD\uC9C0\uB294 2~8\uAC1C(\uAC01 100\uC790 \uC774\uD558)\uC5EC\uC57C \uD569\uB2C8\uB2E4." }, 400);
    if (!Number.isFinite(deadlineMinutes) || deadlineMinutes < 0 || deadlineMinutes > 10080) return json({ error: "\uB9C8\uAC10 \uC2DC\uAC04\uC740 0~10080\uBD84\uC774\uC5B4\uC57C \uD569\uB2C8\uB2E4." }, 400);
    const deadlineAt = deadlineMinutes > 0 ? this.now() + deadlineMinutes * 6e4 : null;
    const poll = { id: this.uuid(), question, options, createdAt: this.now(), active: true, counts: options.map(() => 0), myVote: null, myVotes: [], multiSelect, anonymous, deadlineAt, closed: false };
    this.sql.exec("INSERT INTO polls (id, question, options, created_at, active, multi_select, anonymous, deadline_at, closed) VALUES (?, ?, ?, ?, 1, ?, ?, ?, 0)", poll.id, question, JSON.stringify(options), poll.createdAt, multiSelect ? 1 : 0, anonymous ? 1 : 0, deadlineAt);
    this.broadcast({ type: "poll:changed" });
    return json({ ok: true, poll });
  }
  async vote(request, user) {
    if (!user) return this.requireUser(user);
    const ban = this.activeBan(user.id);
    if (ban) return json({ error: "\uC815\uC9C0 \uC0C1\uD0DC\uC5D0\uC11C\uB294 \uD22C\uD45C\uD560 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4." }, 403);
    const body = await this.readBody(request);
    const poll = typeof body?.pollId === "string" ? this.first("SELECT id, options, active, multi_select AS multiSelect, deadline_at AS deadlineAt, closed FROM polls WHERE id = ?", body.pollId) : null;
    if (!poll || !poll.active) return json({ error: "\uD22C\uD45C\uB97C \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4." }, 404);
    if (poll.closed || poll.deadlineAt && poll.deadlineAt <= this.now()) return json({ error: "\uC774 \uD22C\uD45C\uB294 \uB9C8\uAC10\uB418\uC5C8\uC2B5\uB2C8\uB2E4." }, 400);
    const options = JSON.parse(poll.options);
    if (poll.multiSelect) {
      const indices = Array.isArray(body?.optionIndices) ? [...new Set(body.optionIndices.map(Number))] : [];
      if (!indices.length || indices.some((index) => !Number.isInteger(index) || index < 0 || index >= options.length)) return json({ error: "\uD558\uB098 \uC774\uC0C1\uC758 \uC720\uD6A8\uD55C \uC120\uD0DD\uC9C0\uB97C \uACE8\uB77C \uC8FC\uC138\uC694." }, 400);
      this.sql.exec("DELETE FROM poll_multi_votes WHERE poll_id = ? AND user_id = ?", poll.id, user.id);
      for (const index of indices) this.sql.exec("INSERT INTO poll_multi_votes (poll_id, user_id, option_index, created_at) VALUES (?, ?, ?, ?)", poll.id, user.id, index, this.now());
    } else {
      const optionIndex = Number(body?.optionIndex);
      if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= options.length) return json({ error: "\uC120\uD0DD\uC9C0\uAC00 \uC62C\uBC14\uB974\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4." }, 400);
      this.sql.exec("INSERT INTO votes (poll_id, user_id, option_index, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(poll_id, user_id) DO UPDATE SET option_index = excluded.option_index, created_at = excluded.created_at", poll.id, user.id, optionIndex, this.now());
    }
    this.broadcast({ type: "poll:changed" });
    return json({ ok: true });
  }
  async closePoll(request, admin) {
    const denied = this.requireAdmin(admin);
    if (denied) return denied;
    const body = await this.readBody(request);
    if (typeof body?.pollId !== "string") return json({ error: "\uD22C\uD45C ID\uAC00 \uD544\uC694\uD569\uB2C8\uB2E4." }, 400);
    this.sql.exec("UPDATE polls SET closed = 1 WHERE id = ?", body.pollId);
    this.broadcast({ type: "poll:changed" });
    return json({ ok: true });
  }
  async setBannedWords(request, admin) {
    const denied = this.requireAdmin(admin);
    if (denied) return denied;
    const body = await this.readBody(request);
    if (typeof body?.words !== "string" || body.words.length > 5e3) return json({ error: "\uAE08\uC9C0\uC5B4 \uBAA9\uB85D\uC740 5000\uC790 \uC774\uD558\uB85C \uC785\uB825\uD574 \uC8FC\uC138\uC694." }, 400);
    const words = [...new Set(body.words.split(/[\n,]/).map((word) => word.trim().normalize("NFKC")).filter((word) => word.length > 0 && word.length <= 80))].slice(0, 100);
    this.sql.exec("DELETE FROM banned_words");
    for (const word of words) this.sql.exec("INSERT OR IGNORE INTO banned_words (word, created_at) VALUES (?, ?)", word, this.now());
    this.broadcast({ type: "settings:changed" });
    return json({ ok: true, words });
  }
  async clearChat(admin) {
    const denied = this.requireAdmin(admin);
    if (denied) return denied;
    this.sql.exec("DELETE FROM messages");
    this.sql.exec("DELETE FROM message_reads");
    this.sql.exec("DELETE FROM message_reactions");
    this.sql.exec("DELETE FROM message_reports");
    this.sql.exec("DELETE FROM message_bookmarks");
    this.broadcast({ type: "chat:cleared" });
    return json({ ok: true });
  }
  async banUser(request, admin) {
    const denied = this.requireAdmin(admin);
    if (denied) return denied;
    const body = await this.readBody(request);
    const userId = typeof body?.userId === "string" ? body.userId : "";
    const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 200) : "\uAD00\uB9AC\uC790\uC5D0 \uC758\uD55C \uC815\uC9C0";
    const minutes = Number(body?.minutes);
    if (!userId || !Number.isFinite(minutes) || minutes < 0 || minutes > 525600) return json({ error: "\uC815\uC9C0 \uB300\uC0C1\uACFC \uC720\uD6A8\uD55C \uAE30\uAC04(0~525600\uBD84)\uC774 \uD544\uC694\uD569\uB2C8\uB2E4." }, 400);
    const expiresAt = minutes === 0 ? null : this.now() + Math.floor(minutes) * 6e4;
    this.sql.exec("INSERT INTO bans (user_id, reason, expires_at, created_at, by_admin) VALUES (?, ?, ?, ?, 'admin') ON CONFLICT(user_id) DO UPDATE SET reason = excluded.reason, expires_at = excluded.expires_at, created_at = excluded.created_at, by_admin = excluded.by_admin", userId, reason || "\uAD00\uB9AC\uC790\uC5D0 \uC758\uD55C \uC815\uC9C0", expiresAt, this.now());
    this.broadcast({ type: "ban:changed", userId });
    return json({ ok: true, expiresAt });
  }
  async unbanUser(request, admin) {
    const denied = this.requireAdmin(admin);
    if (denied) return denied;
    const body = await this.readBody(request);
    if (typeof body?.userId !== "string" || !body.userId) return json({ error: "\uC0AC\uC6A9\uC790 ID\uAC00 \uD544\uC694\uD569\uB2C8\uB2E4." }, 400);
    this.sql.exec("DELETE FROM bans WHERE user_id = ?", body.userId);
    this.broadcast({ type: "ban:changed", userId: body.userId });
    return json({ ok: true });
  }
  async handleWebSocket(request) {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response("Expected websocket", { status: 426 });
    const user = await this.getUser(request);
    if (!user) return new Response("Create a session first", { status: 401 });
    const me = await this.ensureUser(user.id, user.nickname);
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ userId: user.id, nickname: me.nickname, nameColor: me.nameColor || "#4C78E8", status: me.status || "\uC628\uB77C\uC778", typingAt: 0 });
    server.send(JSON.stringify({ type: "connected", at: this.now() }));
    this.broadcastPresence();
    return new Response(null, { status: 101, webSocket: client });
  }
  async webSocketMessage(ws, message) {
    if (typeof message !== "string") return;
    try {
      const data = JSON.parse(message);
      const attachment = ws.deserializeAttachment();
      if (!attachment?.userId) return;
      if (data.type === "ping") ws.send(JSON.stringify({ type: "pong", at: this.now() }));
      if (data.type === "typing") {
        attachment.typingAt = data.typing ? this.now() : 0;
        ws.serializeAttachment(attachment);
        this.broadcastPresence();
      }
      if (data.type === "message:read" && typeof data.messageId === "string" && data.messageId.length <= 128) {
        const messageRow = this.first("SELECT id, user_id AS userId FROM messages WHERE id = ? AND deleted = 0", data.messageId);
        if (!messageRow || messageRow.userId === attachment.userId) return;
        const existing = this.first("SELECT message_id FROM message_reads WHERE message_id = ? AND user_id = ?", messageRow.id, attachment.userId);
        if (existing) return;
        this.sql.exec("INSERT OR IGNORE INTO message_reads (message_id, user_id, read_at) VALUES (?, ?, ?)", messageRow.id, attachment.userId, this.now());
        const count = this.first("SELECT COUNT(*) AS count FROM message_reads WHERE message_id = ?", messageRow.id)?.count || 0;
        this.broadcast({ type: "message:read-count", messageId: messageRow.id, readCount: count });
      }
    } catch {
    }
  }
  webSocketClose() {
    this.broadcastPresence();
  }
  webSocketError() {
    this.broadcastPresence();
  }
};
export {
  ChatRoom,
  index_default as default
};
//# sourceMappingURL=index.js.map
