export const apiOrigin = "https://mini.tail8b0808.ts.net:9443";

export async function request(path, { token, data } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (data) headers["Content-Type"] = "application/json";
  const response = await fetch(apiOrigin + path, {
    method: data ? "POST" : "GET", body: data ? JSON.stringify(data) : undefined, headers,
    credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(20000),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "unavailable");
  return payload;
}

export async function createPair(token, recolor = false) {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const secret = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)));
  const challenge = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
  const { id } = await request("/api/pair/start", { token, data: { challenge, recolor } });
  return { id, secret };
}
