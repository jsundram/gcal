import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdirSync, renameSync, chmodSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ApiError, googleClient } from "./google.js";
import { eventColor } from "../calendar-model.js";

const productionOrigin = "https://jsundram.github.io";
const pairLifetime = 10 * 60000;
const sessionLifetime = 180 * 86400000;
const digest = input => createHash("sha256").update(input).digest("hex");
const random = () => randomBytes(32).toString("base64url");
const validId = id => typeof id === "string" && id.length > 0 && id.length <= 1024 && ![".", ".."].includes(id);
const isSecret = input => typeof input === "string" && /^[\da-f]{64}$/.test(input);
const cookieName = "__Host-gcal_oauth";
const cookie = (value, seconds) => `${cookieName}=${value}; Max-Age=${seconds}; Path=/; HttpOnly; Secure; SameSite=Lax`;

export function configuration(env) {
  return {
    origin: env.GCAL_FRONTEND_ORIGIN || productionOrigin,
    redirectUri: env.GCAL_REDIRECT_URI || "https://mini.tail8b0808.ts.net:9443/auth/callback",
    owner: env.GCAL_OWNER_EMAIL?.trim().toLowerCase(),
    tailscaleLogin: (env.GCAL_TAILSCALE_LOGIN || env.GCAL_OWNER_EMAIL)?.trim().toLowerCase(),
    clientId: env.GCAL_CLIENT_ID,
    clientSecret: env.GCAL_CLIENT_SECRET,
    stateDir: env.GCAL_STATE_DIR || join(env.HOME, "Library", "Application Support", "gcal"),
  };
}

function store(path) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  chmodSync(path, 0o700);
  const file = join(path, "credentials.json");
  let data = { sessions: {} };
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
    chmodSync(file, 0o600);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return {
    get: () => data,
    save(next) {
      const temporary = file + ".tmp";
      writeFileSync(temporary, JSON.stringify(next), { mode: 0o600 });
      renameSync(temporary, file);
      data = next;
    },
  };
}

async function readBody(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers["content-type"] || "")) {
    throw new ApiError(415, "expected_json");
  }
  const chunks = [];
  let length = 0;
  for await (const bytes of request) {
    length += bytes.length;
    if (length > 2048) throw new ApiError(413, "request_too_large");
    chunks.push(bytes);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString());
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch { /* malformed body */ }
  throw new ApiError(400, "invalid_request");
}

export function dateBounds(query) {
  const valid = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
  const start = query.get("start"), end = query.get("end");
  const min = Date.parse(start), max = Date.parse(end);
  if (!valid.test(start) || !valid.test(end) || !(max > min) || max - min > 45 * 86400000
      || new Date(min).toISOString() !== start || new Date(max).toISOString() !== end) {
    throw new ApiError(400, "invalid_range");
  }
  // All-day dates belong to the calendar's zone. Include a UTC buffer so the PWA
  // can apply the requested device dates without dropping events at either edge.
  const buffer = 36 * 3600000;
  return [new Date(min - buffer).toISOString(), new Date(max + buffer).toISOString()];
}

function browserPage(response, status, message) {
  response.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
  response.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>gcal authorization</title><h1>gcal</h1><p>${message}</p></html>`);
}

export function buildServer(config, google = googleClient(config), now = Date.now) {
  const storage = store(config.stateDir);
  const configured = Boolean(config.owner && config.clientId && config.clientSecret);
  const pairs = new Map();
  const oauth = new Map();
  let disconnecting = false;

  function prune() {
    for (const map of [pairs, oauth]) {
      for (const [key, item] of map) if (item.expires <= now()) map.delete(key);
    }
  }

  const loginErrors = {
    wrong_account: "This Google account is not the configured gcal owner.",
    color_scope_missing: "Google did not grant permission to change event colors. Return to gcal to try again.",
    calendar_scope_missing: "Google Calendar read access is required. Return to gcal and authorize again.",
  };

  return createServer({ requestTimeout: 25000 }, async (request, response) => {
    const json = (status, payload) => {
      response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      response.end(JSON.stringify(payload));
    };
    response.setHeader("Cache-Control", "no-store, private");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    response.setHeader("Vary", "Origin");
    const trusted = request.headers.origin === config.origin;
    if (trusted) {
      response.setHeader("Access-Control-Allow-Origin", config.origin);
      response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
      response.setHeader("Access-Control-Max-Age", "600");
    }

    try {
      const url = new URL(request.url, "http://localhost");
      const path = url.pathname;
      const method = request.method;
      // Tailscale Serve sets this header itself. It is trustworthy only because the server listens on loopback behind Serve.
      // A request that carries a token stands or falls by the token, so logout and expiry still hold.
      const tailnet = !request.headers.authorization && Boolean(config.tailscaleLogin)
        && request.headers["tailscale-user-login"]?.toLowerCase() === config.tailscaleLogin;
      prune();
      if (path === "/health" && method === "GET") return json(200, { status: "ok", configured });
      if (method === "OPTIONS") return trusted ? response.writeHead(204).end() : json(403, { error: "origin" });

      if (path === "/auth/login" && method === "GET") {
        let id = url.searchParams.get("pair");
        if (!id && tailnet) {
          id = random();
          // No challenge, so no device can claim a session from it.
          pairs.set(id, { recolor: url.searchParams.has("recolor"), approved: false, expires: now() + pairLifetime });
        }
        if (!configured || disconnecting || !pairs.has(id) || pairs.get(id).approved) {
          return browserPage(response, 400, "Return to gcal and start a new connection.");
        }
        if (oauth.size >= 32) return browserPage(response, 429, "Too many pending connections. Try again in a few minutes.");
        const state = random(), verifier = random();
        oauth.set(state, { id, verifier, expires: now() + pairLifetime });
        const challenge = createHash("sha256").update(verifier).digest("base64url");
        response.setHeader("Set-Cookie", cookie(state, 600));
        return response.writeHead(302, { Location: google.authorize(state, challenge, pairs.get(id).recolor) }).end();
      }

      if (path === "/auth/callback" && method === "GET") {
        const state = url.searchParams.get("state");
        const cookieState = request.headers.cookie?.split(/;\s*/).find(value => value.startsWith(cookieName + "="))?.split("=")[1];
        const flow = oauth.get(state);
        response.setHeader("Set-Cookie", cookie("", 0));
        if (!state || state !== cookieState || !flow || disconnecting) {
          return browserPage(response, 400, "This request expired or didn’t match your browser. Return to gcal and try again.");
        }
        oauth.delete(state);
        const pair = pairs.get(flow.id);
        const code = url.searchParams.get("code");
        if (!pair || !code || url.searchParams.has("error")) {
          return browserPage(response, 400, "Google authorization was not completed. Return to gcal and try again.");
        }
        try {
          const result = await google.exchange(code, flow.verifier, pair.recolor);
          if (pairs.get(flow.id) !== pair || disconnecting || pair.expires <= now()) throw new ApiError(400, "pair_expired");
          const stored = storage.get();
          if (stored.subject && stored.subject !== result.subject) throw new ApiError(403, "wrong_account");
          if (!result.refresh && (pair.recolor || !stored.refresh)) throw new ApiError(401, "reconnect");
          const credential = pair.recolor ? { recolorRefresh: result.refresh } : { refresh: result.refresh || stored.refresh };
          storage.save({ ...stored, ...credential, subject: result.subject, owner: config.owner });
          pair.approved = true;
          return browserPage(response, 200, "Google Calendar is authorized. Close this tab and return to gcal.");
        } catch (error) {
          return browserPage(response, error.status || 502, loginErrors[error.message] || "Couldn’t complete Google authorization. Return to gcal and try again.");
        }
      }

      if (!path.startsWith("/api/") && !["/auth/logout", "/auth/disconnect"].includes(path)) {
        return json(404, { error: "not_found" });
      }
      // The Home Screen widget is no web page, so it sends no Origin. A page that omits its own cannot read the reply.
      // Browsers always send one with a POST, so no page can recolor this way.
      const widget = tailnet && !request.headers.origin
        && (method === "GET" ? path === "/api/widget" : method === "POST" && path === "/api/event-color");
      if (!trusted && !widget) throw new ApiError(403, "origin");
      if (!configured) throw new ApiError(503, "not_configured");
      if (disconnecting) throw new ApiError(409, "busy");

      const rawToken = request.headers.authorization?.match(/^Bearer ([\da-f]{64})$/)?.[1];
      const key = rawToken && digest(rawToken);
      const stored = storage.get();
      const session = stored.owner === config.owner ? stored : { sessions: {} };
      const allowed = state => tailnet || state.owner === config.owner && state.sessions[key] > now();
      const recolors = state => allowed(state) && Boolean(state.recolorRefresh && (tailnet || state.recolorSessions?.[key]));
      const authenticated = allowed(session);
      if (path === "/api/pair/start" && method === "POST") {
        const { challenge, recolor = false } = await readBody(request);
        if (recolor === true && !authenticated) throw new ApiError(401, "unauthorized");
        if (typeof recolor !== "boolean" || !isSecret(challenge)) throw new ApiError(400, "invalid_request");
        if (pairs.size >= 24) throw new ApiError(429, "try_later");
        const id = random();
        pairs.set(id, { challenge, recolor, approved: false, expires: now() + pairLifetime });
        return json(201, { id });
      }
      if (path === "/api/pair/claim" && method === "POST") {
        const { id, secret } = await readBody(request);
        const pair = pairs.get(id);
        if (!pair || !isSecret(secret) || digest(secret) !== pair.challenge) throw new ApiError(404, "pair_expired");
        if (!pair.approved) return json(200, { approved: false });
        const stored = storage.get();
        if (!stored.sessions[pair.challenge]) {
          const sessions = Object.fromEntries(Object.entries(stored.sessions).filter(([, expires]) => expires > now()));
          sessions[pair.challenge] = now() + sessionLifetime;
          const recolorSessions = Object.fromEntries(Object.keys(stored.recolorSessions || {})
            .filter(key => sessions[key] > now()).map(key => [key, true]));
          if (pair.recolor) recolorSessions[pair.challenge] = true;
          storage.save({ ...stored, sessions, recolorSessions });
        }
        return json(200, { approved: true });
      }

      if (!authenticated) throw new ApiError(401, "unauthorized");
      if (path === "/api/session" && method === "GET") return json(200, { connected: Boolean(session.refresh) });
      if (path === "/auth/logout" && method === "POST") {
        const sessions = { ...session.sessions }, recolorSessions = { ...session.recolorSessions };
        delete sessions[key];
        delete recolorSessions[key];
        for (const [id, pair] of pairs) if (pair.challenge === key) pairs.delete(id);
        storage.save({ ...stored, sessions, recolorSessions });
        return json(200, { connected: false });
      }
      if (path === "/auth/disconnect" && method === "POST") {
        disconnecting = true;
        try {
          for (const refresh of new Set([session.refresh, session.recolorRefresh].filter(Boolean))) {
            await google.revoke(refresh);
          }
          storage.save({ sessions: {} });
          pairs.clear();
          oauth.clear();
        } finally { disconnecting = false; }
        return json(200, { connected: false });
      }

      if (!session.refresh) throw new ApiError(401, tailnet ? "disconnected" : "reconnect");
      const canRecolor = recolors(session);
      if (path === "/api/calendars" && method === "GET") {
        const [calendars, colors] = await Promise.all([google.calendars(session.refresh), google.colors(session.refresh)]);
        return json(200, { calendars: readableCalendars(calendars), colors });
      }
      if (path === "/api/event-labels" && method === "GET") {
        const calendarId = url.searchParams.get("calendarId");
        if (!validId(calendarId)) throw new ApiError(400, "invalid_request");
        await requireOwnedCalendar(google, session.refresh, calendarId);
        return json(200, { labels: await palette(google, session.refresh, calendarId), canRecolor });
      }
      if (path === "/api/event-color" && method === "POST") {
        if (!canRecolor) throw new ApiError(403, "color_permission");
        const data = await readBody(request);
        const { calendarId, eventId, labelId, etag } = data;
        if (Object.keys(data).length !== 4 || ![calendarId, eventId, labelId].every(validId)
            || typeof etag !== "string" || !/^"[^"\x00-\x1f\x7f]{1,120}"$/.test(etag)) {
          throw new ApiError(400, "invalid_request");
        }
        await requireOwnedCalendar(google, session.refresh, calendarId);
        const label = (await google.labelList(session.refresh, calendarId)).find(item => item.id === labelId);
        if (!label || !/^#[\da-f]{6}$/i.test(label.backgroundColor)) throw new ApiError(400, "unknown_label");
        const current = storage.get();
        if (current.recolorRefresh !== session.recolorRefresh || !recolors(current) || disconnecting) {
          throw new ApiError(403, "color_permission");
        }
        let updated;
        try {
          updated = await google.recolor(session.recolorRefresh, calendarId, eventId, labelId, etag);
        } catch (error) {
          if (error.message === "reconnect") throw new ApiError(403, "color_permission");
          throw error;
        }
        if (updated.eventLabelId !== labelId || !updated.etag) throw new ApiError(502, "color_unconfirmed");
        return json(200, { etag: updated.etag, labelId, color: label.backgroundColor });
      }
      if (path === "/api/widget" && method === "GET") {
        const bounds = dateBounds(url.searchParams);
        const [calendars, colors] = await Promise.all([google.calendars(session.refresh), google.colors(session.refresh)]);
        const shown = readableCalendars(calendars).filter(({ selected, primary }) => selected ?? primary);
        const events = await calendarEvents(google, session.refresh, shown, bounds, (event, calendar) => ({
          summary: event.summary, start: event.start, end: event.end, status: event.status, location: event.location,
          link: event.htmlLink, reply: event.attendees?.find(person => person.self)?.responseStatus,
          color: eventColor(event, calendar, colors), description: event.description?.slice(0, 600),
          id: event.id, calendarId: calendar.id, etag: event.etag, labelId: event.eventLabelId,
          editable: calendar.accessRole === "owner" && !event.locked && (event.eventType || "default") === "default",
        }));
        const owned = shown.filter(({ accessRole }) => accessRole === "owner");
        const labels = Object.fromEntries(canRecolor
          ? await Promise.all(owned.map(async ({ id }) => [id, await palette(google, session.refresh, id)])) : []);
        return json(200, { events, labels });
      }
      if (path === "/api/events" && method === "GET") {
        const [start, end] = dateBounds(url.searchParams);
        let ids;
        try { ids = JSON.parse(url.searchParams.get("ids")); } catch { /* checked below */ }
        if (!Array.isArray(ids) || ids.length > 100 || ids.some(id => typeof id !== "string" || id.length > 1024)) {
          throw new ApiError(400, "invalid_calendars");
        }
        const calendars = readableCalendars(await google.calendars(session.refresh));
        const available = new Set(calendars.map(calendar => calendar.id));
        const selected = [...new Set(ids)];
        if (selected.some(id => !available.has(id))) throw new ApiError(400, "unknown_calendar");
        const events = await calendarEvents(google, session.refresh, selected.map(id => ({ id })), [start, end],
          (event, { id }) => ({ ...event, calendarId: id }));
        return json(200, { events });
      }
      return json(404, { error: "not_found" });
    } catch (error) {
      json(error.status || 500, { error: error instanceof ApiError ? error.message : "unavailable" });
    }
  });
}

async function palette(google, refresh, id) {
  return (await google.labelList(refresh, id))
    .filter(label => /^#[\da-f]{6}$/i.test(label.backgroundColor))
    .sort((a, b) => Number(Boolean(b.name)) - Number(Boolean(a.name)) || (a.name || "").localeCompare(b.name || ""));
}

async function calendarEvents(google, refresh, calendars, [start, end], shape) {
  const events = [];
  for (let index = 0; index < calendars.length; index += 6) {
    const chunk = await Promise.all(calendars.slice(index, index + 6).map(async calendar =>
      (await google.events(refresh, calendar.id, start, end)).map(event => shape(event, calendar))));
    events.push(...chunk.flat());
  }
  return events;
}

async function requireOwnedCalendar(google, refresh, id) {
  const calendars = await google.calendars(refresh);
  if (!calendars.some(calendar => calendar.id === id && calendar.accessRole === "owner")) {
    throw new ApiError(403, "calendar_not_owned");
  }
}

function readableCalendars(calendars) {
  return calendars.filter(calendar => ["reader", "writer", "owner"].includes(calendar.accessRole));
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  process.umask(0o077);
  const port = Number(process.env.GCAL_PORT || 8795);
  buildServer(configuration(process.env)).listen(port, "127.0.0.1", () => {
    console.log(`gcal API is listening on 127.0.0.1:${port}`);
  });
}
