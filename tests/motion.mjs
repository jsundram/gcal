import assert from "node:assert/strict";
import { spawn } from "node:child_process";

const { chromium } = await import(process.env.GCAL_PLAYWRIGHT || "playwright-core");
const executablePath = process.env.GCAL_CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const root = "http://127.0.0.1:8396/", api = "https://mini.tail8b0808.ts.net:9443";
const server = spawn("python3", ["-m", "http.server", "8396", "--bind", "127.0.0.1"], { stdio: "ignore" });
const views = ["Day", "Week", "Month", "Year"];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let browser;

async function open({ size = [402, 874], day = "2026-12-16", events, ...more } = {}) {
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, timezoneId: "America/New_York", locale: "en-US", serviceWorkers: "block", ...more });
  const page = await context.newPage(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.clock.setFixedTime(new Date(day + "T14:30:00-05:00"));
  if (events) {
    await context.addInitScript(() => localStorage.setItem("gcal-connected", "true"));
    await context.route(api + "/**", route => route.fulfill({
      headers: { "Access-Control-Allow-Origin": "http://127.0.0.1:8396", "Access-Control-Allow-Credentials": "true" },
      json: route.request().url().includes("/calendars") ? { calendars: [{ id: "main", summary: "Main", accessRole: "owner", primary: true, selected: true, backgroundColor: "#396b94" }], colors: {} } : { events: events() },
    }));
  }
  await page.goto(root + (events ? "" : "?demo=typical"));
  await page.waitForSelector(".event");
  const tap = name => page.getByRole("button", { name, exact: true }).click();
  const moving = () => page.locator(".shell.playing").count();
  // Saved days are read before a move starts, so stillness counts only once the page names the new view.
  const rest = name => page.waitForFunction(name => document.querySelector("#period").textContent.startsWith(name) && !document.querySelector(".scene"), name);
  const shows = async name => {
    assert.equal(await page.locator(`[data-mode=${name.toLowerCase()}]`).getAttribute("aria-pressed"), "true");
    assert.match(await page.locator("#period").textContent(), new RegExp("^" + name));
    assert.ok(await page.locator("#app").isVisible());
  };
  const done = async () => { assert.deepEqual(errors, []); await context.close(); };
  return { page, tap, moving, rest, shows, done };
}

const checks = {
  // Each route goes along a move and back, so every pair is seen in both directions.
  ...Object.fromEntries([["Day", "Month", "Day", "Week"], ["Month", "Year", "Month", "Week", "Month"], ["Year", "Day", "Year", "Week", "Year"]].map(route => [route.join(" → "), async () => {
    const { tap, moving, rest, shows, done } = await open();
    for (const name of route) { await tap(name); assert.ok(await moving(), name); await rest(name); await shows(name); }
    await done();
  }])),
  async "a tap turns a move around"() {
    const { tap, moving, rest, shows, done } = await open();
    await tap("Month");
    await pause(500);
    await tap("Week");
    assert.ok(await moving());
    await rest("Week");
    await shows("Week");
    await done();
  },
  async "a third view waits its turn"() {
    const { tap, rest, shows, done } = await open();
    await tap("Month");
    await pause(300);
    await tap("Year");
    await rest("Year");
    await shows("Year");
    await done();
  },
  async "a touch or a new size ends a move"() {
    const { page, tap, moving, shows, done } = await open();
    await tap("Month");
    await page.locator("#scroll").dispatchEvent("pointerdown");
    assert.equal(await moving(), 0);
    await shows("Month");
    await tap("Year");
    await page.setViewportSize({ width: 874, height: 402 });
    await page.waitForFunction(() => !document.querySelector(".playing"));
    await shows("Year");
    await done();
  },
  async "reduced motion has none"() {
    const { tap, moving, shows, done } = await open({ reducedMotion: "reduce" });
    for (const name of ["Month", "Day", "Year"]) { await tap(name); assert.equal(await moving(), 0); await shows(name); }
    await done();
  },
  async "saved data arrives late, twice, and changes mid-way"() {
    let title = "Rehearsal";
    const events = () => Array.from({ length: 28 }, (_, index) => ({ id: "e" + index, calendarId: "main", summary: title + " " + index, start: { dateTime: `2026-12-${String(index + 1).padStart(2, "0")}T18:00:00-05:00` }, end: { dateTime: `2026-12-${String(index + 1).padStart(2, "0")}T19:00:00-05:00` } }));
    const { page, tap, rest, shows, done } = await open({ events });
    await page.evaluate(() => { for (const mode of ["month", "day", "month"]) document.querySelector(`[data-mode=${mode}]`).click(); });
    // The app joins a refresh that is already under way, so the change waits until the first one is in.
    await page.waitForFunction(() => document.querySelector("#app").textContent.includes("Rehearsal 20"));
    await tap("Day");
    await rest("Day");
    await page.waitForLoadState("networkidle");
    title = "Concert";
    await tap("Month");
    await page.evaluate(() => dispatchEvent(new Event("online")));
    await rest("Month");
    await shows("Month");
    await tap("Week");
    await rest("Week");
    await shows("Week");
    await page.waitForFunction(() => document.querySelector("#app").textContent.includes("Concert"));
    await done();
  },
  async "a day stands true to time"() {
    const { page, tap, done } = await open({ size: [402, 812], reducedMotion: "reduce" });
    await tap("Month");
    const inMonth = await page.locator(".month").evaluate(month => ["--am-end", "--pm-end"].map(name => parseFloat(month.style.getPropertyValue(name)) / 100));
    await tap("Day");
    const day = await page.evaluate(() => {
      const plot = document.querySelector(".day-plot").getBoundingClientRect(), port = document.querySelector("#scroll");
      return {
        rules: [...document.querySelectorAll(".day-rule")].map(rule => (rule.getBoundingClientRect().top - plot.top) / plot.height),
        tops: [...document.querySelectorAll(".day-field .event")].map(card => card.getBoundingClientRect().top),
        cut: [...document.querySelectorAll(".day-field .event-text")].filter(text => text.clientHeight < 18).length,
        scrolls: port.scrollHeight > port.clientHeight,
      };
    });
    day.rules.forEach((at, index) => assert.ok(Math.abs(at - inMonth[index]) < .005, `${at}`));
    assert.deepEqual(day.tops, [...day.tops].sort((a, b) => a - b));
    assert.equal(day.cut, 0);
    assert.equal(day.scrolls, false);
    await done();
  },
  async "a long panel can always be closed"() {
    const { page, done } = await open({ size: [375, 420], reducedMotion: "reduce" });
    await page.getByRole("button", { name: "Settings" }).click();
    await page.evaluate(() => {
      const dialog = document.querySelector("#settings");
      dialog.append(...Array.from({ length: 40 }, () => Object.assign(document.createElement("p"), { textContent: "Example calendar" })));
      dialog.scrollTop = dialog.scrollHeight;
      if (dialog.scrollTop < 100) throw new Error("the panel does not scroll");
      const { x, y, width, height } = dialog.querySelector(".dialog-nav button").getBoundingClientRect();
      if (!document.elementFromPoint(x + width / 2, y + height / 2)?.closest(".dialog-nav")) throw new Error("the close button is out of reach");
    });
    await page.getByRole("button", { name: "Close settings" }).click();
    assert.equal(await page.locator("#settings").evaluate(dialog => dialog.open), false);
    await done();
  },
  async "a move back returns to where the view was scrolled"() {
    const { page, tap, rest, done } = await open({ size: [375, 420] });
    const before = await page.locator("#title").textContent();
    await page.locator("#scroll").evaluate(scroll => { scroll.scrollTop += 120; });
    // Week scrolls on a row at a time, and its heading follows the first day on screen once the scroll is at rest.
    await page.waitForFunction(before => document.querySelector("#title").textContent !== before, before);
    await pause(300);
    // The first day on screen and where it stands, just below the labels that stay on top.
    const place = () => page.evaluate(() => {
      const { start } = document.querySelector("#app").dataset, row = document.querySelector(`.week-row[data-day="${start}"]`);
      return [start, document.querySelector("#title").textContent, Math.round(row.getBoundingClientRect().top - document.querySelector(".matrix-head").getBoundingClientRect().bottom) || 0];
    });
    const scrolled = await place();
    assert.notEqual(scrolled[1], before);
    await tap("Day");
    await pause(200);
    await tap("Week");
    await rest("Week");
    assert.deepEqual(await place(), scrolled);
    await done();
  },
  // The first and last frame are the real views, on every size, on awkward days.
  ...Object.fromEntries([[402, 874, "2026-12-16"], [375, 667, "2026-12-31"], [375, 667, "2026-09-30"], [820, 1180, "2026-03-01"], [1366, 900, "2027-01-01"]].map(([width, height, day]) => [`scene ${width}×${height} ${day}`, async () => {
    const { page, done } = await open({ size: [width, height], day, reducedMotion: "reduce" });
    const worst = await page.evaluate(async today => {
      const { read, plan, draw } = await import("./scene.js"), $ = id => document.getElementById(id), states = [], crossings = [];
      for (const mode of ["day", "week", "month", "year"]) {
        document.querySelector(`[data-mode=${mode}]`).click();
        states.push(read({ shell: document.querySelector(".shell"), scroll: $("scroll"), app: $("app"), title: $("title"), period: $("period"), mode, selected: today }));
      }
      const tops = new Set(states.map(({ top }) => Math.round(top)));
      if (tops.size > 1) throw new Error("the header changes its height: " + [...tops]);
      const ctx = document.createElement("canvas").getContext("2d");
      const over = (a, b) => Math.min(Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
      for (let big = 1; big < 4; big++) for (let small = 0; small < big; small++) {
        const scene = plan(states[big], states[small]);
        Object.assign(scene, { widths: new Map(), light: { color: "0 0 0", halo: .4, lamp: .3 }, accent: "#000", edge: "#000" });
        const at = p => { scene.log = { events: [], words: [] }; draw(ctx, scene, p, "sans-serif", "#fff", "#000"); return scene.log.events.filter(event => event.alpha > .3 && Math.abs(event.bend) < .1); };
        const pairs = list => new Map(list.flatMap((a, i) => list.slice(i + 1).filter(b => b.day === a.day).map(b => [a.id + b.id, over(a, b)])));
        const start = pairs(at(0)), end = pairs(at(1));
        let most = 0;
        for (let p = 0; p <= 1; p += .025) for (const [key, depth] of pairs(at(p))) most = Math.max(most, depth - Math.max(0, start.get(key) ?? 0, end.get(key) ?? 0));
        const last = at(1).filter(event => { const real = states[small].events.get(event.id); return Math.abs(event.x - real.x) > 1.5 || Math.abs(event.w - real.w) > 2; });
        // A day contains its events: none is cut by the edge of its day on the way.
        let cut = 0;
        if (small === 0 && big < 3) for (let p = 0; p <= 1; p += .025) for (const event of at(p)) cut = Math.max(cut, event.whole - event.h);
        crossings.push([scene.kind, Math.round(most), last.length, at(1).length, Math.round(cut)]);
      }
      return crossings;
    }, day);
    console.log(`  ${width}×${height} ${day}`, worst.map(([kind, px, off, n, cut]) => `${kind} ${px}px ${off}/${n} cut ${cut}`).join(", "));
    for (const [kind, px, off, , cut] of worst) { assert.ok(cut <= 2, `${kind}: an event leaves its day by ${cut}px`); assert.ok(px <= 24, `${kind}: events pass ${px}px into each other`); assert.equal(off, 0, kind); }
    await done();
  }])),
};

try {
  for (let attempt = 0; attempt < 30 && !await fetch(root).then(({ ok }) => ok, () => false); attempt++) await pause(100);
  browser = await chromium.launch({ executablePath, headless: true });
  const queue = Object.entries(checks);
  let failed = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [name, check] = next;
      try { await check(); console.log("ok", name); } catch (error) { failed++; console.log("FAILED", name, "\n ", error.message.split("\n").slice(0, 6).join("\n  ")); }
    }
  }));
  process.exitCode = failed ? 1 : 0;
} finally {
  await browser?.close();
  server.kill();
}
