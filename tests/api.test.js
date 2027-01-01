import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { buildServer, configuration, dateBounds } from "../server/server.js";
import { googleClient, scopes, recolorScope } from "../server/google.js";

const config = {
  origin: "https://frontend.example.org",
  redirectUri: "https://api.example.org/auth/callback",
  owner: "owner@example.org", tailscaleLogin: "owner@example.org",
  clientId: "test-client", clientSecret: "test-secret",
};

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

const label = { id: "music", name: "Music", backgroundColor: "#e6b926" };
const owner = { "Tailscale-User-Login": "Owner@example.org" };
const week = { start: "2026-03-02T05:00:00.000Z", end: "2026-03-09T04:00:00.000Z" };
const colorRequest = { calendarId: "primary", eventId: "event", labelId: "music", etag: '"original"' };
const palette = "/api/event-labels?calendarId=primary";
const widget = "/api/widget?" + new URLSearchParams(week);

async function start(t, { google = {}, state } = {}) {
  const stateDir = await mkdtemp(join(tmpdir(), "gcal-test-"));
  if (state) await writeFile(join(stateDir, "credentials.json"), JSON.stringify(state));
  const clock = { now: Date.now() }, revoked = [];
  const fakeGoogle = {
    authorize: state => "https://accounts.example.org/auth?state=" + state,
    exchange: async (_, __, recolor) => ({ refresh: recolor ? "write-refresh" : "refresh", subject: "owner-id" }),
    calendars: async () => [
      { id: "primary", accessRole: "owner", primary: true, backgroundColor: "#111111" },
      { id: "shared", accessRole: "reader", selected: false }, { id: "busy", accessRole: "freeBusyReader", selected: true },
    ],
    colors: async () => ({}),
    labelList: async () => [label],
    recolor: async (refresh, calendarId, eventId, labelId, etag) => {
      assert.deepEqual([refresh, calendarId, eventId, labelId, etag], ["write-refresh", "primary", "event", "music", '"original"']);
      return { etag: '"updated"', eventLabelId: labelId };
    },
    events: async () => [{ id: "event" }],
    revoke: async refresh => { revoked.push(refresh); },
    ...google,
  };
  const server = buildServer({ ...config, stateDir }, fakeGoogle, () => clock.now);
  t.after(async () => { server.close(); await rm(stateDir, { force: true, recursive: true }); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const root = "http://127.0.0.1:" + server.address().port;
  const call = (path, { body, origin = config.origin, headers = owner, method } = {}) => fetch(root + path, {
    method: method || (body ? "POST" : "GET"), redirect: "manual",
    headers: { ...(origin && { Origin: origin }), ...(body && { "Content-Type": "application/json" }), ...headers },
    body: body && JSON.stringify(body),
  });
  const status = async (path, options) => (await call(path, options)).status;
  const read = async (path, options) => (await call(path, options)).json();
  async function login(query = "") {
    const { headers } = await call("/auth/login" + query, { origin: null });
    const cookie = headers.get("set-cookie");
    return { cookie, callback: "/auth/callback?code=code&state=" + new URL(headers.get("location")).searchParams.get("state") };
  }
  async function authorize(query) {
    const { cookie, callback } = await login(query);
    return status(callback, { origin: null, headers: { Cookie: cookie.split(";")[0] } });
  }
  return { stateDir, clock, revoked, fakeGoogle, call, status, read, login, authorize };
}

test("only the owner's Tailscale login from the app's origin gets in, and old tokens count for nothing", async t => {
  const token = "a".repeat(64), digest = "ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb";
  const state = { owner: config.owner, subject: "owner-id", refresh: "refresh", recolorRefresh: "write-refresh",
    sessions: { [digest]: Date.now() + 1e9 }, recolorSessions: { [digest]: true } };
  const { stateDir, status, read, authorize } = await start(t, { state });
  const bearer = { Authorization: "Bearer " + token };
  assert.equal(await status("/api/session", { headers: {} }), 401);
  assert.equal(await status("/api/session", { headers: bearer }), 401);
  assert.equal(await status("/api/events?" + new URLSearchParams({ ...week, ids: '["primary"]' }), { headers: bearer }), 401);
  assert.equal(await status("/api/event-color", { headers: bearer, body: colorRequest }), 401);
  assert.equal(await status("/auth/disconnect", { headers: bearer, body: {} }), 401);
  assert.equal(await status("/auth/login", { headers: bearer }), 400);
  assert.equal(await status("/api/session", { headers: { "Tailscale-User-Login": "visitor@example.org" } }), 401);
  assert.equal(await status("/api/session", { origin: "https://wrong.example.org" }), 403);
  assert.deepEqual(await read("/api/session"), { connected: true });
  for (const path of ["/api/pair/start", "/api/pair/claim", "/auth/logout"]) assert.equal(await status(path, { body: {} }), 404);
  // The Google access of earlier versions carries over, and the next save drops only their sessions.
  assert.deepEqual(await read(palette), { labels: [label], canRecolor: true });
  assert.equal(await authorize(), 200);
  assert.deepEqual(JSON.parse(await readFile(join(stateDir, "credentials.json"), "utf8")),
    { owner: config.owner, subject: "owner-id", refresh: "refresh", recolorRefresh: "write-refresh" });
});

test("Google authorization requires state and its cookie, expires, and ends with a disconnect", async t => {
  const { stateDir, clock, revoked, fakeGoogle, call, status, read, login, authorize } = await start(t);
  assert.deepEqual(await read("/api/session"), { connected: false });
  assert.deepEqual(await read("/api/calendars"), { error: "disconnected" });
  assert.equal(await status("/auth/login", { headers: {} }), 400);
  const { cookie, callback } = await login();
  assert.match(cookie, /HttpOnly; Secure; SameSite=Lax/);
  const headers = { Cookie: cookie.split(";")[0] };
  assert.equal(await status(callback), 400);
  assert.equal(await status(callback, { headers }), 200);
  assert.equal(await status(callback, { headers }), 400);
  assert.equal((await stat(join(stateDir, "credentials.json"))).mode & 0o777, 0o600);
  assert.deepEqual(await read("/api/session"), { connected: true });
  const late = await login();
  clock.now += 11 * 60000;
  assert.equal(await status(late.callback, { headers: { Cookie: late.cookie.split(";")[0] } }), 400);

  assert.deepEqual(await read(palette), { labels: [label], canRecolor: false });
  assert.equal(await status("/api/event-color", { body: colorRequest }), 403);
  assert.equal(await authorize("?recolor=1"), 200);
  assert.deepEqual(await read(palette), { labels: [label], canRecolor: true });

  // A disconnect while Google answers wins over that answer.
  const exchange = fakeGoogle.exchange;
  fakeGoogle.exchange = async (...args) => { assert.equal(await status("/auth/disconnect", { body: {} }), 200); return exchange(...args); };
  assert.equal(await authorize(), 400);
  assert.deepEqual(revoked, ["refresh", "write-refresh"]);
  assert.deepEqual(await read("/api/session"), { connected: false });
  fakeGoogle.exchange = async () => ({ refresh: "refresh", subject: "owner-id" });
  assert.equal(await authorize(), 200);
  assert.deepEqual(await read(palette), { labels: [label], canRecolor: false });
  fakeGoogle.exchange = async () => ({ refresh: "refresh", subject: "someone-else" });
  assert.equal(await authorize(), 403);
  assert.equal((await call("/health", { headers: {}, origin: null })).status, 200);
});

const connected = { owner: config.owner, subject: "owner-id", refresh: "refresh", recolorRefresh: "write-refresh" };

test("events and recoloring work from the app and the widget, and from nowhere else", async t => {
  let fails = false;
  const { call, status, read } = await start(t, { state: connected, google: {
    events: async (_, id) => { if (id === "shared" && fails) throw Error("upstream failure"); return [{ id: "event" }]; },
  } });
  const query = "/api/events?" + new URLSearchParams({ ...week, ids: '["primary","shared"]' });
  const events = await call(query);
  assert.equal(events.headers.get("cache-control"), "no-store, private");
  assert.deepEqual((await events.json()).events.map(event => event.calendarId), ["primary", "shared"]);
  fails = true;
  assert.equal(await status(query), 500);
  const updated = { etag: '"updated"', labelId: "music", color: "#e6b926" };
  assert.deepEqual(await read("/api/event-color", { body: colorRequest }), updated);
  assert.equal(await status("/api/event-color", { body: { ...colorRequest, calendarId: "shared" } }), 403);
  assert.equal(await status("/api/event-color", { body: { ...colorRequest, labelId: "invalid" } }), 400);
  assert.equal(await status("/api/event-color", { body: { ...colorRequest, summary: "no" } }), 400);

  const origin = null;
  assert.deepEqual(await read(widget, { origin }), {
    events: [{ color: "#111111", id: "event", calendarId: "primary", editable: true }], labels: { primary: [label] },
  });
  assert.deepEqual(await read("/api/event-color", { origin, body: colorRequest }), updated);
  assert.equal(await status("/api/event-color", { origin, headers: {}, body: colorRequest }), 403);
  assert.equal(await status("/api/event-color", { origin: "null", body: colorRequest }), 403);
  assert.equal(await status(widget, { origin, headers: {} }), 403);
  assert.equal(await status(widget, { origin: "https://wrong.example.org" }), 403);
  assert.equal(await status("/api/calendars", { origin }), 403);
  assert.equal(await status("/auth/disconnect", { origin, method: "POST" }), 403);
});

test("the choice of calendars holds for every device and the widget, and outlives a disconnect", async t => {
  const { stateDir, status, read, authorize } = await start(t, { state: connected });
  const choose = (choice, more) => read("/api/calendar-choice", { body: { choice, ...more } });
  const shown = async () => { const { calendars, chosen } = await read("/api/calendars"); return [calendars.map(({ id, shown }) => [id, shown]), chosen]; };
  const inWidget = async () => (await read(widget, { origin: null })).events.map(event => event.calendarId);
  assert.deepEqual(await shown(), [[["primary", true], ["shared", false]], false]);

  assert.deepEqual(await choose({ primary: false, shared: true }, { initial: true }), { choice: { primary: false, shared: true } });
  assert.deepEqual(await inWidget(), ["shared"]);
  // A second device offers its own list too late, but can change 1 calendar.
  assert.deepEqual(await choose({ primary: true }, { initial: true }), { choice: { primary: false, shared: true } });
  assert.deepEqual(await choose({ primary: true }), { choice: { primary: true, shared: true } });
  assert.deepEqual(await shown(), [[["primary", true], ["shared", true]], true]);
  assert.deepEqual(await inWidget(), ["primary", "shared"]);

  assert.deepEqual(await choose({ unknown: true }), { error: "unknown_calendar" });
  assert.deepEqual(await choose({ busy: true }), { error: "unknown_calendar" });
  for (const body of [{}, { choice: {} }, { choice: ["primary"] }, { choice: { primary: 1 } }, { choice: { primary: true }, more: 1 }, { choice: { primary: true }, initial: "yes" }]) {
    assert.equal(await status("/api/calendar-choice", { body }), 400);
  }
  assert.equal(await status("/api/calendar-choice", { origin: null, body: { choice: { primary: false } } }), 403);
  assert.equal(await status("/api/calendar-choice", { headers: {}, body: { choice: { primary: false } } }), 401);

  assert.equal(await status("/auth/disconnect", { body: {} }), 200);
  assert.equal(await authorize(), 200);
  assert.deepEqual(await inWidget(), ["primary", "shared"]);
  assert.equal((await stat(join(stateDir, "calendars.json"))).mode & 0o777, 0o600);
});

test("the widget gets the words of a description, cut after its markup is gone", async t => {
  const page = (style, text) => `<html>\r\n<head>\r\n<meta charset="utf-8">\r\n<style type="text/css">${style}</style>\r\n</head>\r\n<body>\r\n<div dir="ltr" style="font-family:Aptos">${text}&nbsp;</div>\r\n</body>\r\n</html>`;
  const descriptions = [
    page("P {margin:0;} ".repeat(80), "Bring the blue folder"),
    "Tom &lt;3 &quot;jazz&quot; &#39;night&#39; &#x1F3B5; &amp;lt; &unknown;",
    "Call 5 < 6 people\nAsk <pat@example.com> or <https://example.com/x>",
    page("", "<o:p></o:p>"), undefined,
    `<p title="a > b">One</p><p>Two<br>Three</p><!-- <b>no</b> --><script>alert("<p>")</script><style>never closed`,
    "<p>" + "word ".repeat(300) + "</p>",
  ];
  const { read } = await start(t, { state: connected, google: { events: async () => descriptions.map((description, id) => ({ id, description })) } });
  const { events } = await read(widget, { origin: null });
  const found = events.map(({ description }) => description);
  assert.deepEqual(found.slice(0, 6), [
    "Bring the blue folder", `Tom <3 "jazz" 'night' \u{1F3B5} &lt; &unknown;`,
    "Call 5 < 6 people Ask <pat@example.com> or <https://example.com/x>", "", undefined, "One Two Three",
  ]);
  assert.equal(found[6].length, 600);
});
