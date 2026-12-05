// The API behind CloudFront's origin access control (the dev console on AWS, deployed from locksmith-cloud). CloudFront
// signs each request to the Lambda function URL with SigV4, which takes the Authorization header, and it refuses a
// request body that comes without its SHA-256. So for this origin's API calls the person's bearer token travels in
// X-Locksmith-Authorization (the server in front of the API puts it back in Authorization) and every body carries
// x-amz-content-sha256. Calls to other origins (the sign-in provider) are not touched.

export const TOKEN_HEADER = "x-locksmith-authorization";

async function sha256hex(body: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Wraps `inner` so requests to `apiPrefix` (a same-origin path such as "/v1") fit a CloudFront-signed origin. */
export function signedOriginFetch(inner: typeof fetch, apiPrefix: string, origin = location.origin): typeof fetch {
  return async (input, init) => {
    const target = new URL(input instanceof Request ? input.url : String(input), origin);
    if (target.origin !== origin || !target.pathname.startsWith(apiPrefix)) return inner(input, init);
    const req = input instanceof Request ? new Request(input, init) : new Request(target.href, init);
    const headers = new Headers(req.headers);
    const auth = headers.get("authorization");
    if (auth) {
      headers.set(TOKEN_HEADER, auth);
      headers.delete("authorization");
    }
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.text();
    headers.set("x-amz-content-sha256", await sha256hex(body ?? ""));
    return inner(target.href, {
      method: req.method,
      headers,
      body,
      signal: req.signal,
      cache: init?.cache ?? "no-store",
    });
  };
}
