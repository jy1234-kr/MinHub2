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
  const response = await fetch(forwarded);
  const location = response.headers.get("Location");
  // Keep protected-service login redirects on the Pages dashboard.
  if (response.status >= 300 && response.status < 400 && location) {
    const redirect = new URL(location);
    if (redirect.origin === "https://minhub2.mintube.workers.dev" && redirect.searchParams.get("login") === "required") {
      const responseHeaders = new Headers(response.headers);
      responseHeaders.set("Location", redirect.pathname + redirect.search);
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers: responseHeaders });
    }
  }
  return response;
}
