var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/api/youtube.js
var INNERTUBE_HEADERS = {
  "Content-Type": "application/json",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  "Origin": "https://www.youtube.com",
  "Referer": "https://www.youtube.com/"
};
var INNERTUBE_CONTEXT = {
  client: {
    clientName: "WEB",
    clientVersion: "2.20240401.01.00",
    hl: "ko",
    gl: "KR"
  }
};
function extractVideos(contents) {
  const items = [];
  if (!contents) return items;
  function traverse(obj) {
    if (!obj || typeof obj !== "object") return;
    const v = obj.videoRenderer || obj.gridVideoRenderer || obj.compactVideoRenderer;
    if (v && v.videoId) {
      const channelAvatar = v.channelThumbnail?.thumbnails?.[0]?.url || v.ownerBadges?.[0]?.metadataBadgeRenderer?.icon?.thumbnails?.[0]?.url || v.channelThumbnailSupportedRenderers?.channelThumbnailWithLinkRenderer?.thumbnail?.thumbnails?.[0]?.url || "";
      const title = v.title?.runs?.[0]?.text || v.title?.simpleText || "";
      const channelTitle = v.ownerText?.runs?.[0]?.text || v.longBylineText?.runs?.[0]?.text || v.shortBylineText?.runs?.[0]?.text || "YouTube Channel";
      const channelId = v.ownerText?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId || v.longBylineText?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId || "";
      const publishedTimeText = v.publishedTimeText?.simpleText || v.viewCountText?.simpleText || v.shortViewCountText?.simpleText || "";
      items.push({
        id: { videoId: v.videoId },
        snippet: {
          title,
          channelTitle,
          channelId,
          publishedTimeText,
          thumbnails: { medium: { url: `https://img.youtube.com/vi/${v.videoId}/mqdefault.jpg` } },
          channelThumbnail: channelAvatar
        }
      });
    }
    const reel = obj.reelItemRenderer || obj.shortsLockupViewModel;
    if (reel) {
      const videoId = reel.videoId || reel.onTap?.innertubeCommand?.watchEndpoint?.videoId;
      const title = reel.headline?.simpleText || reel.title?.runs?.[0]?.text || "Shorts";
      if (videoId) {
        items.push({
          id: { videoId },
          snippet: {
            title,
            channelTitle: "Shorts",
            channelId: "",
            publishedTimeText: "Shorts",
            thumbnails: { medium: { url: `https://img.youtube.com/vi/${videoId}/mqdefault.jpg` } },
            channelThumbnail: ""
          }
        });
      }
    }
    for (const key in obj) {
      if (Object.prototype.hasOwnProperty.call(obj, key)) {
        traverse(obj[key]);
      }
    }
  }
  __name(traverse, "traverse");
  traverse(contents);
  return items;
}
__name(extractVideos, "extractVideos");
async function fetchAlgorithmHome() {
  const res = await fetch("https://www.youtube.com/youtubei/v1/browse?prettyPrint=false", {
    method: "POST",
    headers: INNERTUBE_HEADERS,
    body: JSON.stringify({ context: INNERTUBE_CONTEXT, browseId: "FEwhat_to_watch" }),
    cf: { cacheTtl: 60 }
  });
  const data = await res.json();
  return extractVideos(data).slice(0, 24);
}
__name(fetchAlgorithmHome, "fetchAlgorithmHome");
async function fetchShorts() {
  const res = await fetch("https://www.youtube.com/youtubei/v1/search?prettyPrint=false", {
    method: "POST",
    headers: INNERTUBE_HEADERS,
    body: JSON.stringify({ context: INNERTUBE_CONTEXT, query: "#shorts", params: "EgZzhGydHM%3D" }),
    cf: { cacheTtl: 120 }
  });
  const data = await res.json();
  let items = extractVideos(data);
  if (items.length === 0) {
    const res2 = await fetch("https://www.youtube.com/youtubei/v1/browse?prettyPrint=false", {
      method: "POST",
      headers: INNERTUBE_HEADERS,
      body: JSON.stringify({ context: INNERTUBE_CONTEXT, browseId: "FEshorts" }),
      cf: { cacheTtl: 120 }
    });
    const data2 = await res2.json();
    items = extractVideos(data2);
  }
  return items.slice(0, 15);
}
__name(fetchShorts, "fetchShorts");
async function fetchSearch(query) {
  const res = await fetch("https://www.youtube.com/youtubei/v1/search?prettyPrint=false", {
    method: "POST",
    headers: INNERTUBE_HEADERS,
    body: JSON.stringify({ context: INNERTUBE_CONTEXT, query }),
    cf: { cacheTtl: 120 }
  });
  const data = await res.json();
  return extractVideos(data).slice(0, 20);
}
__name(fetchSearch, "fetchSearch");
async function fetchChannel(channelId) {
  const res = await fetch("https://www.youtube.com/youtubei/v1/browse?prettyPrint=false", {
    method: "POST",
    headers: INNERTUBE_HEADERS,
    body: JSON.stringify({ context: INNERTUBE_CONTEXT, browseId: channelId }),
    cf: { cacheTtl: 300 }
  });
  const data = await res.json();
  let channelName = "\uCC44\uB110";
  let bannerUrl = "";
  let avatarUrl = "";
  let subscriberCount = "\uAD6C\uB3C5\uC790 10\uB9CC\uBA85";
  try {
    const header = data.header?.c4TabbedHeaderRenderer || data.header?.pageHeaderRenderer || data.header?.interactiveTabbedHeaderRenderer;
    if (header) {
      channelName = header.title || header.pageHeaderRenderer?.content?.pageHeaderViewModel?.title?.dynamicTextViewModel?.text || "\uCC44\uB110";
      bannerUrl = header.banner?.thumbnails?.[0]?.url || header.header?.pageHeaderRenderer?.content?.pageHeaderViewModel?.banner?.imageBannerViewModel?.image?.sources?.[0]?.url || "";
      avatarUrl = header.avatar?.thumbnails?.[0]?.url || header.header?.pageHeaderRenderer?.content?.pageHeaderViewModel?.image?.decoratedAvatarViewModel?.avatar?.avatarViewModel?.image?.sources?.[0]?.url || "";
      subscriberCount = header.subscriberCountText?.simpleText || header.header?.pageHeaderRenderer?.content?.pageHeaderViewModel?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text || "\uAD6C\uB3C5\uC790 10\uB9CC\uBA85";
    }
  } catch (err) {
  }
  const items = extractVideos(data);
  return { channelName, bannerUrl, avatarUrl, subscriberCount, items: items.length > 0 ? items.slice(0, 20) : [] };
}
__name(fetchChannel, "fetchChannel");

async function hubHash(v){const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('')}
function mtCookie(v,max){return 'mt_sid='+v+'; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age='+max}
function mtReadCookie(r){const p=(r.headers.get('Cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('mt_sid='));return p?decodeURIComponent(p.slice(7)):''}
function mtRandom(){return [...crypto.getRandomValues(new Uint8Array(32))].map(x=>x.toString(16).padStart(2,'0')).join('')}
async function consumeHubCode(env,code){if(!/^[a-f0-9]{64}$/.test(code||''))return null;const hash=await hubHash(code),now=Date.now();const row=await env.DB.prepare("SELECT user_id FROM hub_codes WHERE code_hash=? AND app='tube' AND expires_at>?").bind(hash,now).first();if(!row)return null;const del=await env.DB.prepare("DELETE FROM hub_codes WHERE code_hash=? AND app='tube' AND expires_at>? RETURNING user_id").bind(hash,now).first();return del||null}
// src/index.js
import htmlUI from "./05a3b7e4890656ee2fb783aae09faa9da45e15f1-index.html";
var index_default = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if(url.searchParams.has('sso')){const row=await consumeHubCode(env,url.searchParams.get('sso'));if(!row)return new Response('인증 코드가 만료되었거나 이미 사용되었습니다.',{status:401});const token=mtRandom(),now=Date.now(),max=30*86400;await env.DB.prepare("INSERT INTO service_sessions(token_hash,user_id,app,expires_at,created_at) VALUES(?,?,'tube',?,?)").bind(await hubHash(token),row.user_id,now+max*1000,now).run();return new Response(null,{status:302,headers:{Location:'/', 'Set-Cookie':mtCookie(token,max),'Cache-Control':'no-store'}})}
    if(url.pathname==='/api/me'){const token=mtReadCookie(request);const user=token?await env.DB.prepare("SELECT u.id,u.username,u.nickname FROM service_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.app='tube' AND s.expires_at>?").bind(await hubHash(token),Date.now()).first():null;return Response.json({user:user||null},{headers:{'Cache-Control':'no-store'}})}
    if(url.pathname==='/api/logout'&&request.method==='POST'){const token=mtReadCookie(request);if(token)await env.DB.prepare("DELETE FROM service_sessions WHERE token_hash=? AND app='tube'").bind(await hubHash(token)).run();return new Response(JSON.stringify({ok:true}),{headers:{'content-type':'application/json','Set-Cookie':mtCookie('',0)}})};
    if (url.pathname === "/api/home") {
      try {
        const items = await fetchAlgorithmHome();
        return Response.json(items, { headers: { "Content-Type": "application/json" } });
      } catch (e) {
        return Response.json([], { headers: { "Content-Type": "application/json" } });
      }
    }
    if (url.pathname === "/api/shorts") {
      try {
        const items = await fetchShorts();
        return Response.json(items, { headers: { "Content-Type": "application/json" } });
      } catch (e) {
        return Response.json([], { headers: { "Content-Type": "application/json" } });
      }
    }
    if (url.pathname === "/api/search") {
      const query = url.searchParams.get("q");
      if (!query) return Response.json([], { headers: { "Content-Type": "application/json" } });
      try {
        const items = await fetchSearch(query);
        return Response.json(items, { headers: { "Content-Type": "application/json" } });
      } catch (e) {
        return Response.json({ error: "\uAC80\uC0C9 \uC2E4\uD328" }, { status: 500 });
      }
    }
    if (url.pathname === "/api/channel") {
      const channelId = url.searchParams.get("id");
      if (!channelId) return Response.json({ error: "No channel ID" }, { status: 400 });
      try {
        const data = await fetchChannel(channelId);
        return Response.json(data, { headers: { "Content-Type": "application/json" } });
      } catch (e) {
        return Response.json({ error: "\uCC44\uB110 \uB85C\uB4DC \uC2E4\uD328" }, { status: 500 });
      }
    }
    return new Response(htmlUI, {
      headers: { "Content-Type": "text/html;charset=UTF-8" }
    });
  }
};
export {
  index_default as default
};
//# sourceMappingURL=index.js.map
