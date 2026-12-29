export const apiOrigin = "https://mini.tail8b0808.ts.net:9443";

export async function request(path, { data } = {}) {
  const response = await fetch(apiOrigin + path, {
    method: data ? "POST" : "GET", body: data && JSON.stringify(data),
    headers: data && { "Content-Type": "application/json" },
    credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(20000),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "unavailable");
  return payload;
}
