import { addDays, addMonths, dateKey, localDate, viewRange, keysBetween, normalize, eventColor } from "./calendar-model.js";
import { apiOrigin, request } from "./calendar-api.js";
import * as cache from "./calendar-cache.js";
import { demoData } from "./demo.js";
import { fitCalendar, heading, period, renderCalendar, showDetails, labelPanel, timeOf } from "./calendar-view.js";
import { startShell } from "./pwa.js";
import { inward, plan, read, run } from "./scene.js";

const VER_PREFIX = "gcal-v";
const APP_V = "gcal-v24";
const REFRESH_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MOTION_MS = 2000;
const $ = id => document.getElementById(id);
const scroll = $("scroll");
const settings = $("settings");
const app = $("app");
const fixture = new URLSearchParams(location.search).get("demo");
const isDemoLink = ["typical", "empty", "busy"].includes(fixture);
const connectedKey = "gcal-connected";
const preferencesKey = "gcal-calendars"; // this device's own choice of calendars, until the mini has one for all

function get(key, fallback = null) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function set(key, value) {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, JSON.stringify(value));
}

let connected = !isDemoLink && Boolean(get(connectedKey));
try { localStorage.removeItem("gcal-session"); } catch { /* the unused login token of v9 and earlier */ }
let preferences = get(preferencesKey, {});
const saving = new Map(); // calendars whose choice is on its way to the mini
let choiceNote = "";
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
let disconnecting = false;
let recoloring;
let currentZone = zone();
let shown; // what the page shows, which a cache read can leave a moment behind `mode` and `selected`
let leaving; // the view that the next paint moves away from
let scene;
let fresh = false;

function zone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
function enabled(calendar) {
  return calendar.shown ?? preferences[calendar.id] ?? Boolean(calendar.selected ?? calendar.primary);
}
function activeIds(items) {
  return items.filter(enabled).map(item => item.id).sort();
}
function validDays() {
  return mode === "day" ? [selected] : keysBetween(range.start, range.end);
}
function needsGoogle() {
  return connected && ["reconnect", "disconnected"].includes(issue);
}
function renderStatus() {
  const keys = validDays();
  const saved = keys.map(key => coverage.get(key) || 0);
  const complete = saved.every(Boolean);
  const partial = saved.some(Boolean) && !complete;
  let status = "";
  if (!connected) status = issue === "unauthorized" ? "Not recognized · sample calendar" : "Sample calendar";
  else if (needsGoogle()) status = "Reconnect Google";
  else if (!navigator.onLine || issue) {
    const timestamps = saved.filter(Boolean);
    const age = timestamps.length ? Math.max(0, Math.floor((Date.now() - Math.min(...timestamps)) / 60000)) : null;
    status = !navigator.onLine ? "Offline" : "Couldn’t refresh";
    if (partial) status += " · some dates unavailable";
    else if (age != null) status += ` · updated ${age ? age + "m ago" : "just now"}`;
    else status += " · calendar data unavailable";
  } else if (!complete) status = partial ? "Loading missing dates…" : "Loading calendar…";
  $("status").textContent = status;
  $("connect").hidden = isDemoLink || (connected && !needsGoogle());
}

const shell = document.querySelector(".shell");
const canvas = document.createElement("canvas");
canvas.className = "scene";
canvas.setAttribute("aria-hidden", "true");
const look = () => read({ shell, scroll, app, title: $("title"), period: $("period"), ...shown });

function play(from, to) {
  const deeper = inward(from.mode, to.mode), chart = deeper ? plan(from, to) : plan(to, from);
  const root = getComputedStyle(document.documentElement), css = name => root.getPropertyValue(name).trim();
  chart.accent = css("--accent");
  chart.light = { color: css("--light"), halo: +css("--halo"), lamp: +css("--lamp") };
  chart.edge = getComputedStyle(app.querySelector(".year-day") || app).getPropertyValue("--edge") || css("--line");
  canvas.getAnimations().forEach(animation => animation.cancel());
  shell.append(canvas);
  shell.classList.add("playing");
  scene = run({
    canvas, scene: chart, start: deeper ? 0 : 1, goal: deeper ? 1 : 0, duration: MOTION_MS,
    family: root.fontFamily, paper: getComputedStyle(document.body).backgroundColor, line: css("--line"), onend: arrive,
  });
  scene.views = [chart.from, chart.to];
}
function arrive() {
  if (!scene) return;
  const { next, stop } = scene;
  stop();
  scene = null;
  shell.classList.remove("playing");
  if (next) { canvas.remove(); next(); return; }
  canvas.animate({ opacity: [1, 0] }, 140).finished.then(() => canvas.remove(), () => {});
}
function follow(left) {
  if (left.turn) {
    const index = scene?.views.findIndex(view => view.mode === mode) ?? -1;
    if (index < 0) return;
    scroll.scrollTop = scene.views[index].scrolled;
    scene.aim(index);
    return;
  }
  if (!inward(left.mode, mode)) {
    // Where the place you come from would be off screen, the larger view opens scrolled to it.
    const box = app.querySelector(`[data-day="${selected}"]`)?.getBoundingClientRect(), port = scroll.getBoundingClientRect();
    if (box && (box.top < port.top || box.bottom > port.bottom)) scroll.scrollTop += box.top - port.top - Math.max(0, (port.height - box.height) / 2);
  }
  play(left, look());
}

function paint() {
  const focused = document.activeElement;
  const y = fresh ? 0 : scroll.scrollTop;
  fresh = false;
  const preview = !connected;
  const source = preview ? demoData(selected, fixture || "typical", ["month", "year"].includes(mode) ? range : null) : null;
  const events = preview ? normalize(source.events, source.calendars, null, range) : groups;
  const title = heading(mode, selected, range);
  $("title").textContent = title;
  $("period").textContent = period(mode, selected, range);
  $("previous").setAttribute("aria-label", `Previous ${mode}`);
  $("next").setAttribute("aria-label", `Next ${mode}`);
  for (const button of document.querySelectorAll("[data-mode]")) button.setAttribute("aria-pressed", button.dataset.mode === mode);
  renderCalendar(app, mode, {
    selected, range, groups: events, today: dateKey(), preview, loaded: coverage.has(selected),
    onDay: day => navigate(day, "day"),
    onWeek: day => navigate(day, "week"),
    onEvent: openEvent,
  });
  scroll.className = "scroll" + (mode === "day" ? " " + timeOf(selected, dateKey()) : "");
  renderStatus();
  fitCalendar(app, scroll);
  scroll.scrollTop = y;
  shown = { mode, selected };
  const left = leaving;
  leaving = null;
  if (left) follow(left);
  if (focused?.isConnected === false && focused.getAttribute("aria-label")) {
    const label = focused.getAttribute("aria-label");
    [...app.querySelectorAll("button")].find(button => button.getAttribute("aria-label") === label)?.focus({ preventScroll: true });
  }
}

async function openEvent(event) {
  const dialog = $("details");
  const owned = calendars.some(calendar => calendar.id === event.calendarId && calendar.accessRole === "owner");
  if (!connected || !owned || !event.colorEditable) { showDetails(dialog, event, null, openEvent); return; }

  const { panel, choices, status, show } = labelPanel(event);
  showDetails(dialog, event, panel, openEvent);
  if (!navigator.onLine) { status.textContent = "Go online to change the color."; return; }
  status.textContent = "Loading color labels…";
  const current = () => dialog.open && panel.isConnected;
  const query = new URLSearchParams({ calendarId: event.calendarId });

  function enable() {
    const link = document.createElement("a");
    link.className = "label-choice";
    link.textContent = "Enable recoloring ↗";
    link.href = apiOrigin + "/auth/login?recolor=1";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.onclick = () => { recoloring = event; };
    choices.replaceChildren(link);
    status.textContent = "Google will ask once for permission to change event colors. Return here afterward.";
  }

  try {
    const { labels, canRecolor } = await request("/api/event-labels?" + query);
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
          data: { calendarId: event.calendarId, eventId: event.sourceId, etag: version, labelId: label.id },
        });
        if (!connected) return;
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
  $("calendar-settings").hidden = !connected || !calendars.length;
  const options = $("calendar-options");
  const focused = document.activeElement?.dataset.calendar;
  options.replaceChildren(...calendars.map(calendar => {
    const label = document.createElement("label");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = saving.get(calendar.id) ?? enabled(calendar);
    checkbox.disabled = saving.has(calendar.id) || calendar.shown !== undefined && !navigator.onLine;
    checkbox.dataset.calendar = calendar.id;
    checkbox.onchange = () => choose(calendar, checkbox.checked);
    const dot = document.createElement("i");
    dot.style.setProperty("--event-color", eventColor({}, calendar));
    label.append(checkbox, dot, document.createTextNode(calendar.summaryOverride || calendar.summary || "Calendar"));
    return label;
  }));
  if (focused) [...options.querySelectorAll("input")].find(input => input.dataset.calendar === focused)?.focus();
  $("calendar-note").textContent = choiceNote || (calendars.some(({ shown }) => shown !== undefined) && !navigator.onLine ? "Go online to change calendars." : "");
  $("connection-state").textContent = connectionNote || (needsGoogle() ? "Authorize Google in your browser, then return here."
    : !connected ? "Tailscale must be connected to use your calendar."
    : issue ? "Calendar API unavailable. Check Tailscale." : "Connected");
  $("last-refresh").textContent = lastRefresh ? "Last refreshed " + new Date(lastRefresh).toLocaleString() : "";
  $("pair").hidden = connected;
  $("authorize").hidden = !needsGoogle();
  $("logout").hidden = $("disconnect").hidden = !connected || disconnecting;
  $("continue").hidden = true;
}

async function choose(calendar, shown) {
  choiceNote = "";
  if (calendar.shown === undefined) { // a mini from before the shared choice
    preferences = { ...preferences, [calendar.id]: shown };
    set(preferencesKey, preferences);
    loadView(true);
    return;
  }
  saving.set(calendar.id, shown);
  renderSettings();
  try {
    await request("/api/calendar-choice", { data: { choice: { [calendar.id]: shown } } });
    if (!connected) return;
    calendars = calendars.map(item => item.id === calendar.id ? { ...item, shown } : item);
    await cache.replace([], { saved: lastRefresh, calendars }).catch(() => {});
    loadView(true);
  } catch {
    choiceNote = "Couldn’t save the change. Check your connection and try again.";
  } finally {
    saving.delete(calendar.id);
    renderSettings();
  }
}

// Gives the mini this device's choice if it has none, so no list is lost. After that the mini's counts everywhere.
async function shareChoice(items, chosen) {
  const own = Object.fromEntries(items.filter(({ id }) => Object.hasOwn(preferences, id)).map(({ id }) => [id, preferences[id]]));
  if (chosen === undefined) return items;
  let shared = {};
  if (!chosen && Object.keys(own).length) {
    try { ({ choice: shared } = await request("/api/calendar-choice", { data: { choice: own, initial: true } })); }
    catch { return items.map(item => ({ ...item, shown: own[item.id] ?? item.shown })); }
  }
  preferences = {};
  set(preferencesKey, null);
  return items.map(item => ({ ...item, shown: shared[item.id] ?? item.shown }));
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
  if (!connected) { paint(); renderSettings(); return; }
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
  if (force || Date.now() - oldest >= REFRESH_MS) await refresh(force);
}

async function fetchRange(bounds, items, colors, timeZone, valid, foreground = false) {
  const enabledItems = items.filter(enabled);
  const ids = activeIds(items);
  let events = [];
  if (enabledItems.length) {
    const query = new URLSearchParams({
      start: localDate(bounds.start).toISOString(), end: localDate(bounds.end).toISOString(), ids: JSON.stringify(ids),
    });
    ({ events } = await request("/api/events?" + query));
  }
  if (!valid()) return;
  const snapshot = normalize(events, enabledItems, colors, bounds);
  const saved = Date.now();
  const entries = [...snapshot].map(([key, dayEvents]) => [key, { key, events: dayEvents, ids, zone: timeZone }]);
  await cache.replace(entries, { saved, calendars: foreground ? items : undefined }).catch(() => {});
  return { snapshot, saved };
}

// The API answers 45 days at most, so a year takes one request a month, nearest today first.
// Distant months change rarely and wait a day unless a refresh asks for everything.
function dueRanges(everything) {
  if (mode !== "year") return [range];
  const year = selected.slice(0, 4), today = dateKey();
  const edges = [range.start, ...Array.from({ length: 11 }, (_, index) => addMonths(year + "-01-01", index + 1)), range.end];
  const distance = ({ start, end }) => today < start ? localDate(start) - localDate(today) : today >= end ? localDate(today) - localDate(end) : 0;
  return edges.slice(1).map((end, index) => ({ start: edges[index], end }))
    .filter(span => everything || Date.now() - Math.min(...keysBetween(span.start, span.end).map(key => coverage.get(key) || 0))
      >= (distance(span) < 31 * DAY_MS ? REFRESH_MS : DAY_MS))
    .sort((a, b) => distance(a) - distance(b));
}

async function refresh(everything = false) {
  if (!connected || !navigator.onLine || disconnecting) { renderStatus(); return; }
  if (activeRefresh?.generation === generation) return activeRefresh.promise;
  const run = generation, bounds = range, timeZone = currentZone;
  let due = dueRanges(everything);
  if (!due.length && !issue) { renderStatus(); return; }
  const valid = () => run === generation && get(connectedKey);
  const promise = (async () => {
    try {
      const { calendars: listed, colors, chosen } = await request("/api/calendars");
      if (!valid()) return;
      const items = await shareChoice(listed, chosen);
      if (!valid()) return;
      // Another device may have changed which calendars show. Then no saved day is complete.
      if (activeIds(calendars).join() !== activeIds(items).join()) due = dueRanges(true);
      calendars = items;
      for (let index = 0; index < due.length; index += 3) {
        const results = await Promise.all(due.slice(index, index + 3)
          .map(span => fetchRange(span, items, colors, timeZone, valid, true)));
        if (!valid()) return;
        let changed = false;
        for (const { snapshot, saved } of results) {
          for (const [key, events] of snapshot) {
            changed ||= JSON.stringify(groups.get(key)) !== JSON.stringify(events);
            groups.set(key, events);
            coverage.set(key, saved);
          }
          lastRefresh = saved;
        }
        if (index + 3 >= due.length) issue = "";
        if (changed || (mode === "day" && !app.querySelector(".event"))) paint();
        else { renderStatus(); fitCalendar(app, scroll); }
      }
      issue = "";
      renderStatus();
      renderSettings();
      if (["day", "week"].includes(mode)) {
        const adjacent = { start: addDays(bounds.start, -7), end: addDays(bounds.end, 7) };
        for (const nearby of [{ start: adjacent.start, end: bounds.start }, { start: bounds.end, end: adjacent.end }]) {
          if (!valid()) break;
          const records = await cache.read(keysBetween(nearby.start, nearby.end)).catch(() => []);
          if (!valid()) break;
          if (records.length && records.every(record => record?.zone === timeZone && activeIds(items).every(id => record.ids?.includes(id)) && Date.now() - record.saved < REFRESH_MS)) continue;
          await fetchRange(nearby, items, colors, timeZone, valid).catch(() => {});
        }
      }
    } catch (error) {
      if (!valid()) return;
      issue = error.message;
      if (["unauthorized", "disconnected"].includes(issue)) {
        ++generation;
        if (issue === "unauthorized") set(connectedKey, connected = false);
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
  const moves = view !== shown.mode && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (scene) {
    if (scene.views.some(({ mode }) => mode === view) && day === selected) leaving = { turn: true };
    else {
      scene.next = () => navigate(day, view, rememberDay);
      scene.aim(scene.state.goal, .25);
      return;
    }
  } else leaving = moves ? { ...look(), selected: shown.mode === "day" ? shown.selected : day } : null;
  selected = day;
  if (rememberDay) preferredDay = localDate(day).getDate();
  mode = view;
  fresh = true;
  loadView();
}
function step(delta) {
  if (["month", "year"].includes(mode)) navigate(addMonths(selected, delta * (mode === "year" ? 12 : 1), preferredDay), mode, false);
  else navigate(addDays(selected, delta * (mode === "week" ? 7 : 1)));
}

function openSettings() {
  if (!settings.open) settings.showModal();
  renderSettings();
}

async function connect() {
  window.InstallHint.hide();
  $("pair").disabled = true;
  connectionNote = "Connecting…";
  renderSettings();
  try {
    await request("/api/session");
    set(connectedKey, connected = true);
    issue = connectionNote = "";
    await loadView(true);
  } catch (error) {
    connectionNote = {
      unauthorized: "The Mac mini doesn’t recognize this device’s Tailscale login.",
      not_configured: "Google OAuth credentials still need to be configured on the Mac mini.",
    }[error.message] || "Can’t reach the Calendar API. Check Tailscale and try again.";
  } finally {
    $("pair").disabled = false;
    renderSettings();
  }
}

async function logout() {
  ++generation;
  set(connectedKey, connected = false);
  set(preferencesKey, null);
  preferences = {};
  calendars = [];
  lastRefresh = 0;
  issue = connectionNote = "";
  $("details").close();
  await cache.clear().catch(() => {});
  loadView();
}

async function disconnect() {
  if (disconnecting || !confirm("Disconnect Google and clear this device’s cached calendar?")) return;
  disconnecting = true;
  ++generation;
  renderSettings();
  try {
    await request("/auth/disconnect", { data: {} });
    await logout();
    connectionNote = "Google disconnected";
  } catch (error) {
    issue = error.message;
    connectionNote = "Couldn’t disconnect. Check Tailscale and try again.";
  } finally {
    disconnecting = false;
    renderSettings();
  }
}

function resume() {
  if (recoloring) {
    const event = recoloring;
    recoloring = undefined;
    if ($("details").open) openEvent(event);
  }
  if (currentZone !== zone()) { loadView(true); return; }
  if (connected && (issue || Date.now() - Math.min(...validDays().map(key => coverage.get(key) || 0)) >= REFRESH_MS)) refresh();
  else { renderStatus(); if (dateKey() !== lastDay) paint(); }
  lastDay = dateKey();
}

let lastDay = dateKey();
$("previous").onclick = () => step(-1);
$("next").onclick = () => step(1);
$("today").onclick = () => navigate(dateKey());
$("settings-button").onclick = openSettings;
$("connect").onclick = openSettings;
$("pair").onclick = () => {
  if (!window.InstallHint.show()) { connect(); return; }
  settings.append($("install-hint"));
  connectionNote = "Install gcal first to connect from your Home Screen, or continue here.";
  renderSettings();
  $("continue").hidden = false;
};
$("continue").onclick = connect;
$("appearance").onchange = event => Theme.set(event.target.value);
$("authorize").href = apiOrigin + "/auth/login";
$("logout").onclick = logout;
$("disconnect").onclick = disconnect;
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
// The scene is drawn for 1 size, and a touch on the calendar need not wait for it.
window.addEventListener("resize", arrive);
scroll.addEventListener("pointerdown", arrive);
window.addEventListener("online", () => { renderSettings(); refresh(); });
window.addEventListener("offline", () => { renderSettings(); renderStatus(); });
settings.addEventListener("close", () => window.InstallHint.hide());
window.addEventListener("storage", event => {
  if (event.key === connectedKey && !isDemoLink && Boolean(get(connectedKey)) !== connected) location.reload();
});
Theme.init();
startShell(APP_V, VER_PREFIX, () => refresh(true), resume);
setInterval(() => { if (!document.hidden) resume(); }, REFRESH_MS);
loadView(true);
