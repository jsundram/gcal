import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { buildServer, configuration, dateBounds } from "../server/server.js";
import { googleClient, scopes, recolorScope } from "../server/google.js";

const config = {
  origin: "https://frontend.example.org",
  redirectUri: "https://api.example.org/auth/callback",
  owner: "owner@example.org", tailscaleLogin: "owner@example.org",
  clientId: "test-client", clientSecret: "test-secret",
};
const digest = value => createHash("sha256").update(value).digest("hex");

test("OAuth verifies the configured Google owner and uses scoped offline consent", async () => {
  let email = "visitor@example.org", verified = true, scope = scopes.join(" ");
  const client = googleClient(config, async (url, args) => {
    if (url.endsWith("/token")) {
      assert.equal(args.body.get("code_verifier"), "verifier");
      return Response.json({ access_token: "access", scope, refresh_token: "refresh" });
    }
    assert.equal(args.headers.Authorization, "Bearer access");
    return Response.json({ sub: "owner-id", email, email_verified: verified });
  });
  const url = new URL(client.authorize("csrf-state", "challenge"));
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.deepEqual(url.searchParams.get("scope").split(" "), scopes);
  assert.deepEqual(new URL(client.authorize("state", "challenge", true)).searchParams.get("scope").split(" "), [...scopes, recolorScope]);
  await assert.rejects(client.exchange("code", "verifier"), { message: "wrong_account", status: 403 });
  email = config.owner;
  verified = false;
  await assert.rejects(client.exchange("code", "verifier"), { message: "wrong_account", status: 403 });
  verified = true;
  assert.deepEqual(await client.exchange("code", "verifier"), { refresh: "refresh", subject: "owner-id" });
  await assert.rejects(client.exchange("code", "verifier", true), { message: "color_scope_missing", status: 403 });
  scope += " " + recolorScope;
  assert.equal((await client.exchange("code", "verifier", true)).refresh, "refresh");
});

test("parallel Calendar reads share refresh, follow pagination and renew expired credentials", async () => {
  let time = 10000, refreshes = 0, force401 = false, revoked = false;
  const calls = [];
  const client = googleClient(config, async (url, args) => {
    if (String(url).endsWith("/token")) {
      assert.equal(args.body.get("refresh_token"), "refresh");
      refreshes++;
      return revoked ? Response.json({ error: "invalid_grant" }, { status: 400 })
        : Response.json({ access_token: "access" + refreshes, expires_in: 180 });
    }
    assert.equal(args.headers.Authorization, "Bearer access" + refreshes);
    calls.push(url);
    if (force401) { force401 = false; return new Response(null, { status: 401 }); }
    if (url.pathname.endsWith("/colors")) return Response.json({ event: {} });
    if (url.pathname.endsWith("/events")) {
      assert.equal(url.searchParams.get("singleEvents"), "true");
      assert.equal(url.searchParams.get("showDeleted"), "false");
      if (!url.searchParams.has("pageToken")) return Response.json({ items: [{ id: "1" }], nextPageToken: "next" });
      return Response.json({ items: [{ id: "2" }] });
    }
    return Response.json({ items: [] });
  }, () => time);
  await Promise.all([client.calendars("refresh"), client.colors("refresh")]);
  assert.equal(refreshes, 1);
  assert.deepEqual(await client.events("refresh", "other/calendar@example.org", "start", "end"), [{ id: "1" }, { id: "2" }]);
  assert.match(calls.at(-1).pathname, /other%2Fcalendar/);
  time += 180000;
  await client.calendars("refresh");
  assert.equal(refreshes, 2);
  force401 = true;
  await client.calendars("refresh");
  assert.equal(refreshes, 3);
  time += 180000;
  revoked = true;
  await assert.rejects(client.calendars("refresh"), { message: "reconnect", status: 401 });
});

test("event color labels resolve against their own calendar after pagination", async () => {
  const requests = [];
  const client = googleClient(config, async url => {
    if (String(url).endsWith("/token")) return Response.json({ access_token: "access", expires_in: 3600 });
    requests.push(url);
    if (!url.pathname.endsWith("/events")) {
      const color = url.pathname.endsWith("/primary") ? "#e6b926" : "#159388";
      return Response.json({ labelProperties: { eventLabels: [{ id: "label", backgroundColor: color }] } });
    }
    assert.match(url.searchParams.get("fields"), /colorId,eventLabelId/);
    if (!url.searchParams.has("pageToken")) return Response.json({ items: [{ id: "legacy", colorId: "1" }], nextPageToken: "next" });
    return Response.json({ items: [{ id: "custom", eventLabelId: "label" }, { id: "missing", eventLabelId: "removed" }] });
  });
  const first = await client.events("refresh", "primary", "start", "end");
  const second = await client.events("refresh", "other", "start", "end");
  assert.deepEqual(first.map(event => event.labelColor), [undefined, "#e6b926", undefined]);
  assert.deepEqual(second.map(event => event.labelColor), [undefined, "#159388", undefined]);
  assert.equal(first[0].colorId, "1");
  assert.deepEqual(requests.filter(url => !url.pathname.endsWith("/events")).map(url => url.searchParams.get("fields")),
    Array(2).fill("labelProperties(eventLabels(id,backgroundColor,name))"));
});

test("a color write patches only the event label and is conditional on the event version", async () => {
  let patchCount = 0, status = 200, recurrence;
  const client = googleClient(config, async (url, args) => {
    if (String(url).endsWith("/token")) return Response.json({ access_token: "access", expires_in: 3600 });
    if (args.method !== "PATCH") return Response.json({ etag: '"previous"', recurrence });
    patchCount++;
    assert.match(url.pathname, /calendars\/primary\/events\/instance$/);
    assert.equal(url.searchParams.get("eventLabelVersion"), "1");
    assert.equal(url.searchParams.get("sendUpdates"), "none");
    assert.equal(args.headers["If-Match"], '"previous"');
    assert.deepEqual(JSON.parse(args.body), { eventLabelId: "music" });
    return Response.json({ eventLabelId: "music", etag: '"updated"' }, { status });
  });
  assert.deepEqual(await client.recolor("refresh", "primary", "instance", "music", '"previous"'),
    { eventLabelId: "music", etag: '"updated"' });
  status = 412;
  await assert.rejects(client.recolor("refresh", "primary", "instance", "music", '"previous"'), { message: "event_changed" });
  await assert.rejects(client.recolor("refresh", "primary", "instance", "music", '"stale"'), { message: "event_changed" });
  recurrence = ["RRULE:FREQ=WEEKLY"];
  await assert.rejects(client.recolor("refresh", "primary", "instance", "music", '"previous"'), { message: "color_unavailable" });
  assert.equal(patchCount, 2);
});

test("the Tailscale login defaults to the owner and is off with neither", () => {
  const login = env => configuration({ HOME: "/tmp", ...env }).tailscaleLogin;
  assert.equal(login({ GCAL_OWNER_EMAIL: " Owner@example.org " }), "owner@example.org");
  assert.equal(login({ GCAL_OWNER_EMAIL: "owner@example.org", GCAL_TAILSCALE_LOGIN: "owner@github" }), "owner@github");
  assert.equal(login({}), undefined);
});

test("date API bounds reject malformed dates and cap range, including DST windows", () => {
  const q = (start, end) => new URLSearchParams({ start, end });
  assert.deepEqual(dateBounds(q("2026-03-02T05:00:00.000Z", "2026-03-09T04:00:00.000Z")), [
    "2026-02-28T17:00:00.000Z", "2026-03-10T16:00:00.000Z",
  ]);
  assert.throws(() => dateBounds(q("2026-02-30T00:00:00.000Z", "2026-03-09T04:00:00.000Z")), { message: "invalid_range" });
  assert.throws(() => dateBounds(q("2026-01-02T05:00:00.000Z", "2026-03-09T04:00:00.000Z")), { message: "invalid_range" });
});

test("paired sessions require state, verified consent and the device secret; disconnect revokes access", async t => {
  const stateDir = await mkdtemp(join(tmpdir(), "gcal-test-"));
  let revoked = false, time = Date.now(), partialFailure = false;
  const label = { id: "music", name: "Music", backgroundColor: "#e6b926" };
  const fakeGoogle = {
    authorize: state => "https://accounts.example.org/auth?state=" + state,
    exchange: async (_, __, recolor) => ({ refresh: recolor ? "write-refresh" : "refresh", subject: "owner-id" }),
    calendars: async () => [{ id: "primary", accessRole: "owner", primary: true, backgroundColor: "#111111" }, { id: "shared", accessRole: "reader", selected: false }],
    colors: async () => ({}),
    labelList: async () => [label],
    recolor: async (refresh, calendarId, eventId, labelId, etag) => {
      assert.deepEqual([refresh, calendarId, eventId, labelId, etag], ["write-refresh", "primary", "event", "music", '"original"']);
      return { etag: '"updated"', eventLabelId: labelId };
    },
    events: async (_, id) => {
      if (id === "shared" && partialFailure) throw Error("upstream failure");
      return [{ id: "event" }];
    },
    revoke: async () => { revoked = true; },
  };
  const server = buildServer({ ...config, stateDir }, fakeGoogle, () => time);
  t.after(async () => { server.close(); await rm(stateDir, { force: true, recursive: true }); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const root = "http://127.0.0.1:" + server.address().port;
  function call(path, { token, body, origin = config.origin, headers = {}, method } = {}) {
    return fetch(root + path, {
      method: method || (body ? "POST" : "GET"), redirect: "manual",
      headers: {
        Origin: origin, ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}), ...headers,
      },
      body: body && JSON.stringify(body),
    });
  }
  async function pair(secret, existing) {
    const started = await call("/api/pair/start", { token: existing, body: { challenge: digest(secret), recolor: Boolean(existing) } });
    const { id } = await started.json();
    const claim = token => call("/api/pair/claim", { body: { id, secret: token } });
    assert.deepEqual(await (await claim(secret)).json(), { approved: false });
    assert.equal((await claim("0".repeat(64))).status, 404);
    const redirect = await call("/auth/login?pair=" + id);
    const state = new URL(redirect.headers.get("location")).searchParams.get("state");
    const setCookie = redirect.headers.get("set-cookie");
    assert.match(setCookie, /HttpOnly; Secure; SameSite=Lax/);
    const callback = "/auth/callback?code=code&state=" + state;
    assert.equal((await call(callback)).status, 400);
    assert.equal((await call(callback, { headers: { Cookie: setCookie.split(";")[0] } })).status, 200);
    assert.deepEqual(await (await claim(secret)).json(), { approved: true });
    return claim;
  }
  const token = "a".repeat(64);
  assert.equal((await call("/api/session", { token })).status, 401);
  assert.equal((await call("/api/pair/start", { body: { challenge: digest(token) }, origin: "https://wrong.example.org" })).status, 403);
  const claim = await pair(token);
  const colorRequest = { calendarId: "primary", eventId: "event", labelId: "music", etag: '"original"' };
  const palette = "/api/event-labels?calendarId=primary";
  assert.deepEqual(await (await call(palette, { token })).json(), { labels: [label], canRecolor: false });
  assert.equal((await call("/api/event-color", { token, body: colorRequest })).status, 403);
  assert.equal((await call("/api/pair/start", { body: { challenge: digest(token), recolor: true } })).status, 401);
  const editToken = "d".repeat(64);
  await pair(editToken, token);
  assert.deepEqual(await (await call(palette, { token: editToken })).json(), { labels: [label], canRecolor: true });
  assert.deepEqual(await (await call(palette, { token })).json(), { labels: [label], canRecolor: false });
  assert.equal((await call("/api/event-color", { token, body: colorRequest })).status, 403);
  assert.equal((await call("/api/event-color", { token: editToken, body: { ...colorRequest, calendarId: "shared" } })).status, 403);
  assert.equal((await call("/api/event-color", { token: editToken, body: { ...colorRequest, labelId: "invalid" } })).status, 400);
  assert.equal((await call("/api/event-color", { token: editToken, body: { ...colorRequest, summary: "no" } })).status, 400);
  assert.deepEqual(await (await call("/api/event-color", { token: editToken, body: colorRequest })).json(),
    { etag: '"updated"', labelId: "music", color: "#e6b926" });
  assert.equal((await stat(join(stateDir, "credentials.json"))).mode & 0o777, 0o600);
  const query = new URLSearchParams({
    start: "2026-03-02T05:00:00.000Z", end: "2026-03-09T04:00:00.000Z", ids: '["primary","shared"]',
  });
  const events = await call("/api/events?" + query, { token });
  assert.equal(events.headers.get("cache-control"), "no-store, private");
  assert.deepEqual((await events.json()).events.map(event => event.calendarId), ["primary", "shared"]);
  const tailnet = { "Tailscale-User-Login": "Owner@example.org" };
  const status = async (path, options) => (await call(path, options)).status;
  assert.equal(await status("/api/session"), 401);
  assert.deepEqual(await (await call("/api/session", { headers: tailnet })).json(), { connected: true });
  assert.equal(await status("/api/session", { headers: { "Tailscale-User-Login": "visitor@example.org" } }), 401);
  assert.equal(await status("/api/session", { headers: tailnet, token: "e".repeat(64) }), 401);
  assert.equal(await status("/api/session", { headers: tailnet, origin: "https://wrong.example.org" }), 403);
  assert.equal(await status("/api/events?" + query, { headers: tailnet }), 200);
  assert.equal(await status("/api/event-color", { headers: tailnet, body: colorRequest }), 200);
  const widget = "/api/widget?" + new URLSearchParams({ start: "2026-03-02T05:00:00.000Z", end: "2026-03-09T04:00:00.000Z" });
  const bare = headers => fetch(root + widget, { headers });
  assert.deepEqual(await (await bare(tailnet)).json(), {
    events: [{ color: "#111111", id: "event", calendarId: "primary", editable: true }], labels: { primary: [label] },
  });
  const recolor = headers => fetch(root + "/api/event-color", {
    method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(colorRequest),
  });
  assert.equal((await recolor(tailnet)).status, 200);
  assert.equal((await recolor()).status, 403);
  assert.equal((await recolor({ ...tailnet, Origin: "null" })).status, 403);
  assert.equal((await fetch(root + "/auth/disconnect", { method: "POST", headers: tailnet })).status, 403);
  assert.equal((await bare()).status, 403);
  assert.equal((await bare({ ...tailnet, Origin: "https://wrong.example.org" })).status, 403);
  assert.equal((await fetch(root + "/api/calendars", { headers: tailnet })).status, 403);
  partialFailure = true;
  assert.equal((await call("/api/events?" + query, { token })).status, 500);
  assert.equal((await call("/auth/logout", { token, body: {} })).status, 200);
  assert.equal((await claim(token)).status, 404);
  assert.equal((await call("/api/session", { token })).status, 401);
  const token2 = "b".repeat(64), token3 = "c".repeat(64);
  await pair(token2);
  time += 181 * 86400000;
  assert.equal((await call("/api/session", { token: token2 })).status, 401);
  await pair(token3);
  assert.equal((await call("/auth/disconnect", { token: token3, body: {} })).status, 200);
  assert.equal(revoked, true);
  assert.deepEqual(await (await call("/api/session", { headers: tailnet })).json(), { connected: false });
  assert.deepEqual(await (await call("/api/calendars", { headers: tailnet })).json(), { error: "disconnected" });
  assert.equal(await status("/auth/login"), 400);
  async function authorize(query = "") {
    const { headers } = await call("/auth/login" + query, { headers: tailnet });
    const callback = "/auth/callback?code=code&state=" + new URL(headers.get("location")).searchParams.get("state");
    assert.equal(await status(callback, { headers: { Cookie: headers.get("set-cookie").split(";")[0] } }), 200);
  }
  await authorize();
  assert.deepEqual(await (await call("/api/session", { headers: tailnet })).json(), { connected: true });
  assert.deepEqual(await (await call(palette, { headers: tailnet })).json(), { labels: [label], canRecolor: false });
  await authorize("?recolor=1");
  assert.deepEqual(await (await call(palette, { headers: tailnet })).json(), { labels: [label], canRecolor: true });
  assert.equal((await call("/api/session", { token: token3 })).status, 401);
});
