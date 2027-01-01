// Runs the app on 2 devices against the real server, with a made-up Google behind it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildServer } from "../server/server.js";

const { chromium } = await import(process.env.GCAL_PLAYWRIGHT || "playwright-core");
const executablePath = process.env.GCAL_CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const origin = "http://127.0.0.1:8397", owner = "owner@example.org", login = { "Tailscale-User-Login": owner };
const pages = spawn("python3", ["-m", "http.server", "8397", "--bind", "127.0.0.1"], { stdio: "ignore" });
const stateDir = await mkdtemp(join(tmpdir(), "gcal-test-"));
await writeFile(join(stateDir, "credentials.json"), JSON.stringify({ owner, subject: "owner-id", refresh: "refresh" }));
const names = { main: "Rehearsal", holidays: "Public holiday", moon: "Full moon" };
const api = buildServer({ origin, owner, tailscaleLogin: owner, clientId: "test", clientSecret: "test", stateDir }, {
  calendars: async () => [
    { id: "main", summary: "Main", accessRole: "owner", primary: true, selected: true, backgroundColor: "#396b94" },
    { id: "holidays", summary: "Holidays", accessRole: "reader", selected: true, backgroundColor: "#387663" },
    { id: "moon", summary: "Moon", accessRole: "reader", backgroundColor: "#7753ae" },
  ],
  colors: async () => ({}), labelList: async () => [],
  events: async (_, id) => ["2026-06-10", "2026-12-16"].map(date => ({ id: id + date, summary: names[id], start: { date }, end: { date: date.slice(0, 8) + (+date.slice(8) + 1) } })),
});
api.listen(0, "127.0.0.1");
await once(api, "listening");
const mini = "http://127.0.0.1:" + api.address().port;
const range = new URLSearchParams({ start: "2026-12-14T05:00:00.000Z", end: "2026-12-21T05:00:00.000Z" });
const widget = async () => (await (await fetch(mini + "/api/widget?" + range, { headers: login })).json()).events.filter(({ start }) => start.date === "2026-12-16").map(({ calendarId }) => calendarId);
let browser;

async function device({ own, fails = false, isOldMini = false } = {}) {
  const state = { fails, isOldMini, asked: [] };
  const context = await browser.newContext({ viewport: { width: 402, height: 874 }, timezoneId: "America/New_York", locale: "en-US", reducedMotion: "reduce", serviceWorkers: "block" });
  await context.addInitScript(own => {
    if (localStorage.getItem("gcal-connected")) return;
    localStorage.setItem("gcal-connected", "true");
    if (own) localStorage.setItem("gcal-calendars", JSON.stringify(own));
  }, own);
  await context.route("https://mini.tail8b0808.ts.net:9443/**", async route => {
    const request = route.request(), { pathname, search } = new URL(request.url());
    state.asked.push(pathname);
    if (state.fails && pathname === "/api/calendar-choice" || state.isStuck && pathname === "/api/calendars") return route.abort();
    const response = await fetch(mini + pathname + search, { method: request.method(), headers: { ...login, Origin: origin, "Content-Type": "application/json" }, body: request.postData() ?? undefined });
    const json = await response.json();
    if (state.isOldMini && json.calendars) { delete json.chosen; json.calendars.forEach(calendar => { delete calendar.shown; }); }
    return route.fulfill({ status: response.status, headers: { "Access-Control-Allow-Origin": origin }, json });
  });
  const page = await context.newPage(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.clock.setFixedTime(new Date("2026-12-16T14:30:00-05:00"));
  await page.goto(origin);
  const shows = wanted => page.waitForFunction(wanted => {
    const found = [...document.querySelectorAll("#app .event")].map(card => card.getAttribute("aria-label")).filter(Boolean).map(label => label.replace("All day, ", ""));
    return !document.querySelector("#status").textContent && JSON.stringify(found.sort()) === JSON.stringify(wanted);
  }, wanted.map(id => names[id]).sort(), { timeout: 5000 });
  const settings = () => page.getByRole("button", { name: "Settings", exact: true }).click();
  const close = () => page.getByRole("button", { name: "Close settings" }).click();
  const box = name => page.locator("#calendar-options").getByLabel(name);
  const own_ = () => page.evaluate(() => localStorage.getItem("gcal-calendars"));
  // The app joins a refresh that is still under way, so wait for that one to end.
  const refresh = async () => { await page.waitForLoadState("networkidle"); await page.evaluate(() => dispatchEvent(new Event("online"))); };
  const done = async () => { assert.deepEqual(errors, []); await context.close(); };
  return { state, context, page, shows, settings, close, box, own: own_, refresh, done };
}

try {
  for (let attempt = 0; attempt < 30 && !await fetch(origin).then(({ ok }) => ok, () => false); attempt++) await new Promise(resolve => setTimeout(resolve, 100));
  browser = await chromium.launch({ executablePath, headless: true });

  // An app that is newer than the mini keeps this device's own choice.
  const early = await device({ own: { holidays: false }, isOldMini: true });
  await early.shows(["main"]);
  await early.settings();
  await early.box("Moon").check();
  await early.shows(["main", "moon"]);
  assert.deepEqual(JSON.parse(await early.own()), { holidays: false, moon: true });
  assert.ok(!early.state.asked.includes("/api/calendar-choice"));
  assert.deepEqual(await widget(), ["main", "holidays"]);
  await early.done();
  console.log("ok an older mini");

  // The first device hands over its choice, also if the first try fails. The next ones follow it.
  const phone = await device({ own: { holidays: false, gone: true }, fails: true });
  await phone.shows(["main"]);
  assert.ok(await phone.own());
  assert.deepEqual(await widget(), ["main", "holidays"]);
  phone.state.fails = false;
  await phone.refresh();
  await phone.page.waitForFunction(() => !localStorage.getItem("gcal-calendars"));
  assert.deepEqual(await widget(), ["main"]);
  const laptop = await device({ own: { moon: true } });
  await laptop.shows(["main"]);
  assert.equal(await laptop.own(), null);
  console.log("ok the first choice counts everywhere");

  // A change on one device reaches the other and the widget.
  await laptop.settings();
  await laptop.box("Holidays").check();
  await laptop.shows(["main", "holidays"]);
  assert.ok(await laptop.box("Holidays").isChecked());
  assert.deepEqual(await widget(), ["main", "holidays"]);
  await phone.refresh();
  await phone.shows(["main", "holidays"]);
  await phone.page.reload();
  await phone.shows(["main", "holidays"]);
  console.log("ok a change reaches the other device and the widget");

  // In Year, where most months are not due yet, a change elsewhere still reaches every month.
  await phone.page.getByRole("button", { name: "Year", exact: true }).click();
  const rings = count => phone.page.waitForFunction(count => !document.querySelector("#status").textContent
    && document.querySelectorAll(".year-ring").length === 2 && [...document.querySelectorAll(".year-ring")].every(ring => ring.children.length === count), count, { timeout: 5000 });
  await rings(2);
  await laptop.box("Moon").check();
  await laptop.shows(["main", "holidays", "moon"]);
  await phone.page.clock.setFixedTime(new Date("2026-12-16T14:40:00-05:00"));
  await phone.refresh();
  await rings(3);
  console.log("ok a change reaches every month of a year");

  // A save that fails goes back and says so. Offline there is nothing to tap.
  laptop.state.fails = true;
  await laptop.box("Main").click();
  await laptop.page.getByText("Couldn’t save the change.").waitFor();
  assert.ok(await laptop.box("Main").isChecked());
  assert.deepEqual(await widget(), ["main", "holidays", "moon"]);
  laptop.state.fails = false;
  // A saved choice holds on the device even if the refresh after it fails.
  laptop.state.isStuck = true;
  await laptop.box("Main").click();
  await laptop.page.getByText("Calendar API unavailable").waitFor();
  assert.equal(await laptop.box("Main").isChecked(), false);
  assert.deepEqual(await widget(), ["holidays", "moon"]);
  laptop.state.isStuck = false;
  await laptop.refresh();
  await laptop.shows(["holidays", "moon"]);
  assert.equal(await laptop.page.locator("#calendar-note").textContent(), "");
  await laptop.context.setOffline(true);
  await laptop.page.getByText("Go online to change calendars.").waitFor();
  assert.ok(await laptop.box("Main").isDisabled());
  if (process.env.GCAL_SCREENSHOTS) await laptop.page.screenshot({ path: join(process.env.GCAL_SCREENSHOTS, "settings-offline.png") });
  await laptop.context.setOffline(false);
  await laptop.page.waitForFunction(() => !document.querySelector("#calendar-options input").disabled);
  console.log("ok a failed save and no connection");
  await phone.done();
  await laptop.done();
} finally {
  await browser?.close();
  api.closeAllConnections();
  api.close();
  pages.kill();
  await rm(stateDir, { recursive: true, force: true });
}
