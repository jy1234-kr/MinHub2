export async function onRequest(context) {
  const { request } = context;
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/") && !url.pathname.startsWith("/go/")) {
    return context.next();
  }

  // Keep the Pages UI and its authentication cookie on one origin.
  // The Worker remains the backend; Pages only proxies API and service hand-offs.
  const upstream = new URL(url.pathname + url.search, "https://minhub2.mintube.workers.dev");
  const headers = new Headers(request.headers);
  headers.delete("host");
  const forwarded = new Request(upstream, {
    method: request.method,
    headers,
    body: ["GET", "HEAD"].includes(request.method) ? undefined : request.body,
    redirect: "manual"
  });
  return fetch(forwarded);
}
