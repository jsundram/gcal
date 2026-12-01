import { addDays, addMonths, dateKey, localDate, viewRange, keysBetween, normalize, eventColor } from "./calendar-model.js";
import { apiOrigin, request, createPair } from "./calendar-api.js";
import * as cache from "./calendar-cache.js";
import { demoData } from "./demo.js";
import { fitCalendar, heading, renderCalendar, showDetails, labelPanel } from "./calendar-view.js";
import { startShell } from "./pwa.js";

const VER_PREFIX = "gcal-v";
const APP_V = "gcal-v9";
const REFRESH_MS = 5 * 60 * 1000;
const $ = id => document.getElementById(id);
const scroll = $("scroll");
const settings = $("settings");
const app = $("app");
const fixture = new URLSearchParams(location.search).get("demo");
const isDemoLink = ["typical", "empty", "busy"].includes(fixture);
const sessionKey = "gcal-session";
const pairKey = "gcal-pair";
const preferencesKey = "gcal-calendars";

function get(key, fallback = null) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function set(key, value) {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, JSON.stringify(value));
}

let session = isDemoLink ? null : get(sessionKey);
let pairing = isDemoLink ? null : get(pairKey);
let preferences = get(preferencesKey, {});
let selected = dateKey();
let preferredDay = localDate(selected).getDate();
let mode = "week";
let range = viewRange(mode, selected);
let calendars = [];
let groups = new Map();
let coverage = new Map();
let lastRefresh = 0;
let issue = "";
let connectionNote = "";
let generation = 0;
let activeRefresh;
let checkingPair = false;
let endingSession = false;
let recolorAfterPair;
let currentZone = zone();

function zone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
function enabled(calendar) {
  return Object.hasOwn(preferences, calendar.id)
    ? preferences[calendar.id]
    : calendar.selected === undefined ? Boolean(calendar.primary) : calendar.selected;
}
function activeIds(items) {
  return items.filter(enabled).map(item => item.id).sort();
}
function validDays() {
  return mode === "day" ? [selected] : keysBetween(range.start, range.end);
}
function renderStatus() {
  const keys = validDays();
  const saved = keys.map(key => coverage.get(key) || 0);
  const complete = saved.every(Boolean);
  const partial = saved.some(Boolean) && !complete;
  let status = "";
  if (!session) status = pairing ? "Waiting for Google authorization" : issue === "unauthorized" ? "Session expired · sample calendar" : "Sample calendar";
  else if (issue === "reconnect" || issue === "unauthorized") status = "Reconnect Google";
  else if (!navigator.onLine || issue) {
    const timestamps = saved.filter(Boolean);
    const age = timestamps.length ? Math.max(0, Math.floor((Date.now() - Math.min(...timestamps)) / 60000)) : null;
    status = !navigator.onLine ? "Offline" : "Couldn’t refresh";
    if (partial) status += " · some dates unavailable";
    else if (age != null) status += ` · updated ${age ? age + "m ago" : "just now"}`;
    else status += " · calendar data unavailable";
  } else if (!complete) status = partial ? "Loading missing dates…" : "Loading calendar…";
  $("status").textContent = status;
  $("connect").hidden = isDemoLink || Boolean(session && !["reconnect", "unauthorized"].includes(issue));
}

function paint() {
  const focused = document.activeElement;
  const y = scroll.scrollTop;
  const preview = !session;
  const source = preview ? demoData(selected, fixture || "typical", mode === "month" ? range : null) : null;
  const shown = preview ? normalize(source.events, source.calendars, null, range) : groups;
  const title = heading(mode, selected, range);
  $("title").textContent = title;
  $("period").textContent = mode === "week" ? `Week view · ${localDate(selected).getFullYear()}` : (mode === "day" ? "Day view" : "Month view");
  $("previous").setAttribute("aria-label", `Previous ${mode}`);
  $("next").setAttribute("aria-label", `Next ${mode}`);
  for (const button of document.querySelectorAll("[data-mode]")) button.setAttribute("aria-pressed", button.dataset.mode === mode);
  renderCalendar(app, mode, {
    selected, range, groups: shown, today: dateKey(), preview, loaded: coverage.has(selected),
    onDay: day => navigate(day, "day"),
    onEvent: openEvent,
  });
  renderStatus();
  fitCalendar(app, scroll);
  scroll.scrollTop = y;
  if (focused?.isConnected === false && focused.getAttribute("aria-label")) {
    const label = focused.getAttribute("aria-label");
    [...app.querySelectorAll("button")].find(button => button.getAttribute("aria-label") === label)?.focus({ preventScroll: true });
  }
}

async function openEvent(event) {
  const dialog = $("details");
  const token = session;
  const owned = calendars.some(calendar => calendar.id === event.calendarId && calendar.accessRole === "owner");
  if (!token || !owned || !event.colorEditable) { showDetails(dialog, event, null, openEvent); return; }

  const { panel, choices, status, show } = labelPanel(event);
  showDetails(dialog, event, panel, openEvent);
  if (!navigator.onLine) { status.textContent = "Go online to change the color."; return; }
  status.textContent = "Loading color labels…";
  const current = () => dialog.open && panel.isConnected && session === token;
  const query = new URLSearchParams({ calendarId: event.calendarId });

  function enable() {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "label-choice";
    button.textContent = "Enable recoloring";
    button.onclick = () => {
      recolorAfterPair = event.id;
      dialog.close();
      openSettings();
      beginPair(true);
    };
    choices.replaceChildren(button);
    status.textContent = "Google will ask once for permission to change event colors.";
  }

  try {
    const { labels, canRecolor } = await request("/api/event-labels?" + query, { token });
    if (!current()) return;
    if (!labels.length) { status.textContent = "This calendar has no saved color labels."; return; }
    if (!canRecolor) { enable(); return; }
    status.textContent = "";
    let saving = false;
    let selectedLabel = event.labelId;
    let version = event.etag;
    show(labels, selectedLabel, async (label, button) => {
      if (saving || label.id === selectedLabel || !current()) return;
      saving = true;
      status.textContent = "Saving color…";
      try {
        const saved = await request("/api/event-color", {
          token, data: { calendarId: event.calendarId, eventId: event.sourceId, etag: version, labelId: label.id },
        });
        if (session !== token) return;
        ++generation;
        const changes = { color: saved.color, etag: saved.etag, labelId: saved.labelId };
        const stored = cache.updateEvent(event.id, changes).catch(() => {});
        for (const [key, events] of groups) groups.set(key, events.map(item => item.id === event.id ? { ...item, ...changes } : item));
        if (current()) {
          for (const choice of choices.querySelectorAll("button[aria-pressed]")) choice.setAttribute("aria-pressed", String(choice === button));
          panel.parentNode.querySelector(".calendar-tag").style.setProperty("--event-color", saved.color);
          status.textContent = "Color saved.";
        }
        selectedLabel = saved.labelId;
        version = saved.etag;
        paint();
        await stored;
        refresh();
      } catch (error) {
        if (!current()) return;
        if (error.message === "color_permission") enable();
        else if (error.message === "event_changed" || error.message === "unknown_label") {
          choices.replaceChildren();
          status.textContent = "This event or its labels changed. Close and reopen it to try again.";
          ++generation;
          refresh();
        } else {
          status.textContent = "Couldn’t save the color. Check your connection and try again.";
        }
      } finally { saving = false; }
    });
  } catch {
    if (current()) status.textContent = "Couldn’t load color labels. Check Tailscale and reopen the event.";
  }
}

function renderSettings() {
  if (!settings.open) return;
  $("appearance").value = Theme.get();
  $("calendar-settings").hidden = !session || !calendars.length;
  const options = $("calendar-options");
  const focused = document.activeElement?.dataset.calendar;
  options.replaceChildren(...calendars.map(calendar => {
    const label = document.createElement("label");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = enabled(calendar);
    checkbox.dataset.calendar = calendar.id;
    checkbox.onchange = () => {
      preferences = { ...preferences, [calendar.id]: checkbox.checked };
      set(preferencesKey, preferences);
      loadView(true);
    };
    const dot = document.createElement("i");
    dot.style.setProperty("--event-color", eventColor({}, calendar));
    label.append(checkbox, dot, document.createTextNode(calendar.summaryOverride || calendar.summary || "Calendar"));
    return label;
  }));
  if (focused) [...options.querySelectorAll("input")].find(input => input.dataset.calendar === focused)?.focus();
  $("connection-state").textContent = connectionNote || (pairing ? "Authorize in your browser, then return here."
    : ["reconnect", "unauthorized"].includes(issue) ? "Google needs to be reconnected."
    : session && issue ? "Calendar API unavailable. Check Tailscale."
    : session ? "Connected" : "Tailscale must be connected to use your calendar.");
  $("last-refresh").textContent = lastRefresh ? "Last refreshed " + new Date(lastRefresh).toLocaleString() : "";
  $("pair").hidden = Boolean(pairing) || Boolean(session && !["reconnect", "unauthorized"].includes(issue));
  $("pair").textContent = session ? "Reconnect Google" : "Connect Google";
  $("authorize").hidden = !pairing;
  if (pairing) $("authorize").href = apiOrigin + "/auth/login?" + new URLSearchParams({ pair: pairing.id });
  else $("authorize").removeAttribute("href");
  $("logout").hidden = !session || endingSession;
  $("disconnect").hidden = !session || endingSession;
  $("continue").hidden = !pairing;
}

function readDays(rows, ids, timeZone) {
  groups = new Map();
  coverage = new Map();
  const allowed = new Set(ids);
  for (const row of rows) {
    if (!row || row.zone !== timeZone || !row.ids) continue;
    groups.set(row.key, row.events.filter(event => allowed.has(event.calendarId)));
    if (ids.every(id => row.ids.includes(id))) coverage.set(row.key, row.saved);
  }
}

async function loadView(force = false) {
  const run = ++generation;
  currentZone = zone();
  range = viewRange(mode, selected);
  groups = new Map();
  coverage = new Map();
  if (!session) { paint(); renderSettings(); return; }
  const keys = keysBetween(range.start, range.end);
  try {
    const [info, ...rows] = await cache.read(["info", ...keys]);
    if (run !== generation) return;
    if (info) {
      calendars = info.calendars;
      lastRefresh = info.saved;
    }
    readDays(rows, activeIds(calendars), currentZone);
  } catch { /* A blocked or evicted cache does not prevent a live read. */ }
  if (run !== generation) return;
  paint();
  renderSettings();
  if (!navigator.onLine) return;
  const oldest = Math.min(...validDays().map(key => coverage.get(key) || 0));
  if (force || Date.now() - oldest >= REFRESH_MS) await refresh();
}

async function fetchRange(bounds, items, colors, token, timeZone, valid, foreground = false) {
  const enabledItems = items.filter(enabled);
  const ids = activeIds(items);
  let events = [];
  if (enabledItems.length) {
    const query = new URLSearchParams({
      start: localDate(bounds.start).toISOString(), end: localDate(bounds.end).toISOString(), ids: JSON.stringify(ids),
    });
    ({ events } = await request("/api/events?" + query, { token }));
  }
  if (!valid()) return;
  const snapshot = normalize(events, enabledItems, colors, bounds);
  const saved = Date.now();
  const entries = [...snapshot].map(([key, dayEvents]) => [key, { key, events: dayEvents, ids, zone: timeZone }]);
  await cache.replace(entries, { saved, calendars: foreground ? items : undefined }).catch(() => {});
  return { snapshot, saved };
}

async function refresh() {
  if (!session || !navigator.onLine || endingSession) { renderStatus(); return; }
  if (activeRefresh?.generation === generation) return activeRefresh.promise;
  const run = generation, token = session, bounds = range, timeZone = currentZone;
  const valid = () => run === generation && session === token && (!isDemoLink && get(sessionKey) === token);
  const promise = (async () => {
    try {
      const { calendars: items, colors } = await request("/api/calendars", { token });
      if (!valid()) return;
      const result = await fetchRange(bounds, items, colors, token, timeZone, valid, true);
      if (!result || !valid()) return;
      const changed = JSON.stringify([...groups]) !== JSON.stringify([...result.snapshot]);
      calendars = items;
      groups = result.snapshot;
      coverage = new Map([...groups.keys()].map(key => [key, result.saved]));
      lastRefresh = result.saved;
      issue = "";
      if (changed || (mode === "day" && !app.querySelector(".event"))) paint();
      else { renderStatus(); fitCalendar(app, scroll); }
      renderSettings();
      if (mode !== "month") {
        const adjacent = { start: addDays(bounds.start, -7), end: addDays(bounds.end, 7) };
        for (const nearby of [{ start: adjacent.start, end: bounds.start }, { start: bounds.end, end: adjacent.end }]) {
          if (!valid()) break;
          const records = await cache.read(keysBetween(nearby.start, nearby.end)).catch(() => []);
          if (!valid()) break;
          if (records.length && records.every(record => record?.zone === timeZone && activeIds(items).every(id => record.ids?.includes(id)) && Date.now() - record.saved < REFRESH_MS)) continue;
          await fetchRange(nearby, items, colors, token, timeZone, valid).catch(() => {});
        }
      }
    } catch (error) {
      if (!valid()) return;
      issue = error.message;
      if (issue === "unauthorized") {
        ++generation;
        session = null;
        set(sessionKey, null);
        calendars = [];
        lastRefresh = 0;
        coverage.clear();
        groups.clear();
        $("details").close();
        await cache.clear().catch(() => {});
        paint();
      }
      renderStatus();
      renderSettings();
    }
  })();
  activeRefresh = { generation: run, promise };
  try { await promise; } finally { if (activeRefresh?.promise === promise) activeRefresh = null; }
}

function navigate(day, view = mode, rememberDay = true) {
  selected = day;
  if (rememberDay) preferredDay = localDate(day).getDate();
  mode = view;
  scroll.scrollTop = 0;
  loadView();
}
function step(delta) {
  if (mode === "month") navigate(addMonths(selected, delta, preferredDay), mode, false);
  else navigate(addDays(selected, delta * (mode === "week" ? 7 : 1)));
}

function openSettings() {
  if (!settings.open) settings.showModal();
  renderSettings();
}

async function startPairing() {
  if (isDemoLink) return;
  if (window.InstallHint.show()) {
    connectionNote = "Install gcal first to connect from your Home Screen, or continue here.";
    settings.append(document.getElementById("install-hint"));
    $("continue").textContent = "Connect in this browser";
    renderSettings();
    $("continue").hidden = false;
    return;
  }
  await beginPair();
}
async function beginPair(recolor = false) {
  $("pair").disabled = true;
  connectionNote = "Opening Google authorization…";
  renderSettings();
  try {
    pairing = { ...await createPair(recolor ? session : undefined, recolor), expires: Date.now() + 10 * 60000 };
    set(pairKey, pairing);
    connectionNote = "";
    $("continue").textContent = "Cancel connection";
  } catch (error) {
    connectionNote = error.message === "not_configured"
      ? "Google OAuth credentials still need to be configured on the Mac mini."
      : "Can’t reach the Calendar API. Check Tailscale and try again.";
  } finally {
    $("pair").disabled = false;
    renderSettings();
  }
}
async function pollPair() {
  if (!pairing || checkingPair || !navigator.onLine || document.hidden) return;
  const pending = pairing;
  checkingPair = true;
  try {
    const { approved } = await request("/api/pair/claim", { data: { id: pending.id, secret: pending.secret } });
    if (pending !== pairing || !approved) return;
    if (session && session !== pending.secret) request("/auth/logout", { token: session, data: {} }).catch(() => {});
    session = pending.secret;
    set(sessionKey, session);
    set(pairKey, null);
    pairing = null;
    issue = "";
    connectionNote = "";
    await loadView(true);
    if (recolorAfterPair) {
      const event = [...groups.values()].flat().find(item => item.id === recolorAfterPair);
      recolorAfterPair = undefined;
      if (event && settings.open) { settings.close(); openEvent(event); }
    }
  } catch (error) {
    if (pending !== pairing) return;
    if (error.message === "pair_expired" || Date.now() > pending.expires) {
      set(pairKey, null);
      pairing = null;
      recolorAfterPair = undefined;
      connectionNote = "Authorization expired. Connect again to restart.";
      renderStatus();
      renderSettings();
    }
  } finally { checkingPair = false; }
}

async function endSession(disconnect) {
  const token = session;
  if (!token || endingSession) return;
  if (disconnect && !confirm("Disconnect Google and clear this device’s cached calendar?")) return;
  endingSession = true;
  ++generation;
  renderSettings();
  try {
    await request(disconnect ? "/auth/disconnect" : "/auth/logout", { token, data: {} });
  } catch (error) {
    if (disconnect && error.message !== "disconnected") {
      issue = error.message;
      connectionNote = "Couldn’t disconnect. Check Tailscale and try again.";
      endingSession = false;
      renderSettings();
      return;
    }
    connectionNote = "Signed out on this device";
  }
  set(pairKey, null);
  set(sessionKey, null);
  set(preferencesKey, null);
  session = pairing = null;
  recolorAfterPair = undefined;
  preferences = {};
  calendars = [];
  lastRefresh = 0;
  issue = "";
  endingSession = false;
  if (disconnect) connectionNote = "Google disconnected";
  $("details").close();
  await cache.clear().catch(() => {});
  loadView();
}

function resume() {
  pollPair();
  if (currentZone !== zone()) { loadView(true); return; }
  if (session && (issue || Date.now() - Math.min(...validDays().map(key => coverage.get(key) || 0)) >= REFRESH_MS)) refresh();
  else { renderStatus(); if (dateKey() !== lastDay) paint(); }
  lastDay = dateKey();
}

let lastDay = dateKey();
$("previous").onclick = () => step(-1);
$("next").onclick = () => step(1);
$("today").onclick = () => navigate(dateKey());
$("settings-button").onclick = openSettings;
$("connect").onclick = openSettings;
$("pair").onclick = startPairing;
$("continue").onclick = () => {
  if (!pairing) { window.InstallHint.hide(); beginPair(); return; }
  pairing = null;
  recolorAfterPair = undefined;
  set(pairKey, null);
  connectionNote = "";
  renderStatus();
  renderSettings();
};
$("appearance").onchange = event => Theme.set(event.target.value);
$("logout").onclick = () => endSession(false);
$("disconnect").onclick = () => endSession(true);
for (const button of document.querySelectorAll("[data-mode]")) {
  button.onclick = () => navigate(selected, button.dataset.mode, false);
}

let gesture;
scroll.addEventListener("touchstart", event => {
  const finger = event.touches[0];
  gesture = event.touches.length === 1 ? { x: finger.clientX, y: finger.clientY } : null;
}, { passive: true });
scroll.addEventListener("touchcancel", () => { gesture = null; }, { passive: true });
scroll.addEventListener("touchend", event => {
  if (!gesture || mode !== "week") return;
  const finger = event.changedTouches[0];
  const dx = finger.clientX - gesture.x, dy = finger.clientY - gesture.y;
  gesture = null;
  if (Math.abs(dx) > 55 && Math.abs(dx) > 1.8 * Math.abs(dy)) {
    event.preventDefault();
    step(dx > 0 ? -1 : 1);
  }
}, { passive: false });
new ResizeObserver(() => fitCalendar(app, scroll)).observe(scroll);
window.addEventListener("online", () => { pollPair(); refresh(); });
window.addEventListener("offline", renderStatus);
settings.addEventListener("close", () => window.InstallHint.hide());
window.addEventListener("storage", event => {
  if (event.key === sessionKey && !isDemoLink && get(sessionKey) !== session) location.reload();
});
Theme.init();
startShell(APP_V, VER_PREFIX, refresh, resume);
setInterval(() => { if (!document.hidden) resume(); }, REFRESH_MS);
setInterval(pollPair, 2500);
loadView(true);
pollPair();
