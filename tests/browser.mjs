import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { once } from "node:events";
import { join } from "node:path";

const { chromium } = await import(process.env.GCAL_PLAYWRIGHT || "playwright-core");
const output = process.env.GCAL_SCREENSHOTS || "docs";
const chrome = process.env.GCAL_CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const port = 8395;
const root = `http://127.0.0.1:${port}/`;
const server = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1"], { stdio: "ignore" });
let browser;
try {
  for (let attempt = 0; attempt < 30; attempt++) {
    if (await fetch(root).then(result => result.ok).catch(() => false)) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  browser = await chromium.launch({ executablePath: chrome, headless: true });
  await mkdir(output, { recursive: true });
  for (const [width, height] of [[375, 812], [390, 844], [402, 874], [430, 932], [820, 1180], [1366, 900]]) {
    for (const colorScheme of ["light", "dark"]) {
      const context = await browser.newContext({ reducedMotion: "reduce",
        viewport: { width, height }, colorScheme, timezoneId: "America/New_York", hasTouch: width < 900, locale: "en-US",
      });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.clock.setFixedTime(new Date("2026-11-30T14:30:00-05:00"));
      await page.goto(root + "?demo=typical");
      await page.waitForSelector(".week-row .event");
      const metrics = await page.evaluate(() => {
        const scroller = document.querySelector(".scroll"), { start, end } = document.querySelector("#app").dataset;
        // Week draws days beyond the screen so it can scroll on. The 7 on screen fill it.
        const shown = [...document.querySelectorAll(".week-row")].filter(row => row.dataset.day >= start && row.dataset.day < end);
        const head = document.querySelector(".matrix-head").offsetHeight;
        return {
          content: head + shown.reduce((sum, row) => sum + row.offsetHeight, 0),
          height: scroller.clientHeight - document.querySelector(".status-row").offsetHeight,
          right: document.querySelector(".cells").getBoundingClientRect().right,
          width: scroller.clientWidth, scrollWidth: scroller.scrollWidth,
          rows: shown.length,
          events: shown.reduce((sum, row) => sum + row.querySelectorAll(".event").length, 0),
          paintedHeight: head + shown.reduce((sum, row) => sum + row.offsetHeight, 0),
          strandedTimes: [...document.querySelectorAll(".event-time")].filter(time => {
            const range = document.createRange();
            range.setStart(time.nextSibling, 1);
            range.setEnd(time.nextSibling, 2);
            return Math.abs(range.getBoundingClientRect().top - time.getBoundingClientRect().top) > 5;
          }).length,
          elapsed: performance.now(),
        };
      });
      assert.equal(metrics.rows, 7);
      assert.equal(metrics.right, width);
      assert.equal(metrics.width, metrics.scrollWidth);
      assert.equal(metrics.strandedTimes, 0, JSON.stringify(metrics));
      assert.ok(metrics.content <= metrics.height && metrics.content > metrics.height - 8, JSON.stringify(metrics));
      assert.ok(metrics.events >= 20 && metrics.events <= 30);
      assert.deepEqual(errors, []);
      console.log(`${width}×${height} ${colorScheme}: ${metrics.events} cards, ${metrics.paintedHeight}px matrix within ${metrics.height}px scroll area, paint check ${Math.round(metrics.elapsed)} ms`);
      await page.screenshot({ path: join(output, `week-${width}-${colorScheme}.png`) });
      if (width === 402 && colorScheme === "light") {
        const title = await page.locator("h1").textContent();
        await page.getByRole("button", { name: "Next week" }).click();
        assert.notEqual(await page.locator("h1").textContent(), title);
        await page.getByRole("button", { name: "Today" }).click();
        assert.equal(await page.locator("h1").textContent(), title);
        await page.locator(".event").first().click();
        assert.match(await page.locator("#detail-title").textContent(), /chamber music program/);
        await page.getByRole("button", { name: "Close event details" }).click();
        await page.getByRole("button", { name: "Monday, November 30, 2026" }).click();
        await page.waitForSelector(".agenda .event");
        await page.screenshot({ path: join(output, "day-402-light.png") });
        await page.getByRole("button", { name: "Month", exact: true }).click();
        await page.waitForSelector(".month");
        const current = page.locator(".month-date.current");
        assert.equal(await current.locator("b").textContent(), "30");
        assert.equal(await current.locator(".event-count").textContent(), "4");
        assert.equal(await page.locator(".this-weekday").textContent(), "Mon");
        assert.equal(await page.evaluate(() => { const { start, end } = document.querySelector("#app").dataset; return [...document.querySelectorAll(".month-date.past")].filter(day => day.dataset.day >= start && day.dataset.day < end).length; }), 35);
        await page.screenshot({ path: join(output, "month-402-light.png") });
        await page.getByRole("button", { name: "Year", exact: true }).click();
        const rows = page.locator(".year-week");
        assert.equal(await rows.count(), 53);
        // 2026 ends on a Thursday: the line runs below 4 days, then steps up over the 3 that belong to 2027.
        assert.equal(await page.locator(".year-day.year-foot").count(), 4);
        // The background tells time alike in every view, and weekends have none of their own.
        const grounds = () => page.evaluate(() => Object.fromEntries(["past", "now", "ahead"].map(time => {
          const looks = new Set([...document.querySelectorAll(`#app .${time}`)].map(day => getComputedStyle(day)).map(style => style.backgroundColor + (/ (7|16|40)px /.test(style.boxShadow) ? " lit" : "")));
          return [time, [...looks].join()];
        })));
        const inYear = await grounds();
        assert.equal(new Set(Object.values(inYear)).size, 3);
        await page.getByRole("button", { name: "Month", exact: true }).click();
        assert.deepEqual(await grounds(), inYear);
        await page.getByRole("button", { name: "Day", exact: true }).click();
        assert.equal(await page.locator(".agenda").evaluate(day => getComputedStyle(day).backgroundColor + (/ (7|16|40)px /.test(getComputedStyle(day).boxShadow) ? " lit" : "")), inYear.now);
        await page.getByRole("button", { name: "Week", exact: true }).click();
        const inWeek = await grounds();
        assert.deepEqual([inWeek.now, inWeek.ahead], [inYear.now, inYear.ahead]);
        await page.getByRole("button", { name: "Year", exact: true }).click();
        assert.equal(await rows.last().locator(".month-top").count(), 3);
        assert.equal(await rows.last().locator(".month-side").count(), 1);
        assert.ok(await page.locator(".scroll").evaluate(el => el.scrollHeight <= el.clientHeight));
        assert.equal(await page.getByText("Cancelled: Lake weekend").count(), 0);
        await page.screenshot({ path: join(output, "year-402-light.png") });
        await page.getByRole("button", { name: /^Week of Monday, March 30, 2026.*Lisbon/ }).click();
        assert.equal(await page.locator("h1").textContent(), "Mar 30 – Apr 5");
        await page.getByRole("button", { name: "Today" }).click();
        await page.waitForFunction(() => navigator.serviceWorker.controller);
        await context.setOffline(true);
        await page.reload();
        await page.waitForSelector(".week-row .event");
        assert.deepEqual(errors, []);
      }
      await context.close();
    }
  }

  const context = await browser.newContext({ reducedMotion: "reduce",
    viewport: { width: 402, height: 874 }, timezoneId: "America/New_York", hasTouch: true, locale: "en-US",
  });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date("2026-11-30T14:30:00-05:00"));
  await page.goto(root + "?demo=empty");
  await page.waitForSelector(".event");
  // Week draws the days beside the screen too. These checks are about the 7 on screen.
  const shownDays = () => page.evaluate(() => {
    const { start, end } = document.querySelector("#app").dataset;
    return [...document.querySelectorAll(".week-row")].map(row => row.dataset.day).filter(day => day >= start && day < end);
  });
  const shown = (days, selector) => page.locator(days.map(day => `.week-row[data-day="${day}"] ${selector}`).join(", "));
  const emptyWeek = await shownDays();
  assert.equal(await shown(emptyWeek, ".event").count(), 1);
  const sparseTitle = await shown(emptyWeek, ".event-text").evaluate(el => ({
    visible: el.clientHeight, content: el.scrollHeight, lines: getComputedStyle(el).getPropertyValue("--lines"),
  }));
  assert.equal(sparseTitle.visible, sparseTitle.content, JSON.stringify(sparseTitle));
  assert.ok(sparseTitle.visible >= 32, JSON.stringify(sparseTitle));
  await page.screenshot({ path: join(output, "week-402-empty.png") });
  await page.goto(root + "?demo=busy");
  await page.waitForSelector(".event");
  const busyWeek = await shownDays();
  assert.ok(await shown(busyWeek, ".event").count() >= 45);
  assert.ok(await shown(busyWeek, ".event-text").evaluateAll(nodes => nodes.some(el => el.scrollHeight > el.clientHeight)));
  await page.locator(".scroll").evaluate(el => el.scrollTop = el.scrollHeight);
  assert.ok(await page.getByRole("button", { name: "Week", exact: true }).evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
  await page.getByRole("button", { name: "Today" }).click();
  await page.waitForFunction(first => document.querySelector("#app").dataset.start === first, busyWeek[0]);
  await page.screenshot({ path: join(output, "week-402-busy.png") });
  const firstDay = page.locator(`.week-row[data-day="${busyWeek[0]}"]`);
  assert.equal(await firstDay.locator(".birthday-name").textContent(), "Jen");
  assert.equal(await firstDay.getByText("Early train", { exact: true }).evaluate(node => node.tagName), "S");
  await firstDay.locator(".day-label").click();
  assert.equal(await page.locator(".agenda .birthday-name").textContent(), "Jen");
  const birthday = page.locator(".agenda .event").filter({ has: page.locator(".birthday-name") });
  await birthday.click();
  await page.getByRole("button", { name: /Jennifer Example’s birthday/ }).click();
  assert.match(await page.locator("#detail-title").textContent(), /Jennifer Example’s birthday/);
  await page.getByRole("button", { name: "Close event details" }).click();
  await page.getByRole("button", { name: "Month", exact: true }).click();
  assert.equal(await page.evaluate(() => { const { start, end } = document.querySelector("#app").dataset; return [...document.querySelectorAll(".month-week")].filter(row => { const day = row.querySelector("[data-day]").dataset.day; return day >= start && day < end; }).length; }), 6);
  const monthBands = page.locator(".month-clock").first().locator("span");
  assert.deepEqual(await monthBands.allTextContents(), ["AM", "PM", "EVE"]);
  assert.deepEqual(await page.locator(".month").evaluate(month => [
    month.style.getPropertyValue("--am-end"), month.style.getPropertyValue("--pm-end"),
  ]), ["25%", "56.25%"]);
  const monthDay = page.getByRole("button", { name: /Monday, November 30, 2026.*before 8 AM/ });
  assert.equal(await monthDay.locator(".birthday-name").textContent(), "Jen");
  assert.equal(await monthDay.locator(".month-header-event s").textContent(), "Early train");
  assert.ok(await monthDay.locator(".month-block").count() > 0);
  await page.setViewportSize({ width: 844, height: 390 });
  assert.equal(await monthBands.evaluateAll(labels => {
    const boxes = labels.map(label => label.getBoundingClientRect());
    return boxes.every((box, index) => box.height > 0 && (!index || boxes[index - 1].bottom <= box.top));
  }), true);
  const monthWidth = await page.locator(".month").evaluate(month => month.getBoundingClientRect().width);
  assert.equal(monthWidth, 844);
  await monthDay.click();
  await page.getByRole("button", { name: /Early train/ }).click();
  assert.equal(await page.locator("#detail-title s").textContent(), "6:30 am Early train");
  assert.match(await page.locator("#detail-body").textContent(), /Google Calendar/);
  await context.close();

  const live = await browser.newContext({ reducedMotion: "reduce", viewport: { width: 402, height: 874 }, timezoneId: "America/New_York" });
  const testPage = await live.newPage();
  await testPage.clock.setFixedTime(new Date("2026-11-30T14:30:00-05:00"));
  const calendar = { id: "mock", summary: "Test", accessRole: "owner", selected: true, backgroundColor: "#ed4030" };
  const colors = { event: { 1: { background: "#55a899" } } };
  let recolored;
  let revision = 0;
  const music = { id: "music", name: "Music", backgroundColor: "#d2a821" };
  const coral = { id: "coral", backgroundColor: "#ee7d73" };
  const violet = { id: "violet", name: " ", backgroundColor: "#ab47bc" };
  const palette = [
    "#7c4dff", "#3367d6", "#16a765", "#1a9c9b", "#8d6e63", "#616161",
    "#f09300", "#f6bf26", "#b4a82d", "#76a542", "#e46b44", "#f4511e",
    "#c63527", "#b93280", "#8567af", "#6b7bc3", "#9ca8b6", "#c5cad1",
  ];
  const labels = [music, coral, violet, ...palette.map(color => ({ id: color, backgroundColor: color }))];
  let refusal = "disconnected", canRecolor = false;
  await live.route("https://mini.tail8b0808.ts.net:9443/**", route => {
    const path = new URL(route.request().url()).pathname;
    const headers = { "Access-Control-Allow-Origin": "http://127.0.0.1:" + port };
    assert.equal(route.request().headers().authorization, undefined);
    if (path === "/api/session") return route.fulfill({ json: { connected: !refusal }, headers });
    if (refusal) return route.fulfill({ status: 401, json: { error: refusal }, headers });
    if (path === "/api/calendars") return route.fulfill({ json: { calendars: [calendar], colors }, headers });
    if (path === "/api/event-labels") return route.fulfill({ json: { labels, canRecolor }, headers });
    if (path === "/api/event-color") {
      const next = [music, coral][revision];
      assert.deepEqual(route.request().postDataJSON(), { calendarId: "mock", eventId: "example", etag: `"${revision}"`, labelId: next.id });
      recolored = next;
      revision++;
      return route.fulfill({ json: { etag: `"${revision}"`, labelId: next.id, color: next.backgroundColor }, headers });
    }
    if (path === "/api/events") return route.fulfill({ json: { events: [{
      id: "example", calendarId: "mock", etag: `"${revision}"`,
      ...(recolored ? { eventLabelId: recolored.id, labelColor: recolored.backgroundColor } : {}), summary: "9am? Example calendar appointment",
      start: { date: "2026-11-30" }, end: { date: "2026-12-01" }, description: "<img src=z onerror=alert(1)>",
    }, {
      id: "override", calendarId: "mock", colorId: "1", labelColor: "#b9a5ef", summary: "11am–1:45pm Music session",
      start: { dateTime: "2026-11-30T13:00:00-05:00" }, end: { dateTime: "2026-11-30T14:00:00-05:00" },
    }] }, headers });
    return route.abort();
  });
  const foreground = () => testPage.evaluate(() => { document.dispatchEvent(new Event("visibilitychange", { bubbles: true })); });
  await testPage.goto(root);
  await testPage.getByText("Sample calendar", { exact: true }).waitFor();
  await testPage.locator("#connect").click();
  await testPage.locator("#pair").click();
  if (await testPage.locator("#continue").isVisible()) await testPage.locator("#continue").click();
  const authorize = testPage.getByRole("link", { name: "Authorize in browser" });
  await authorize.waitFor();
  assert.equal(await authorize.getAttribute("href"), "https://mini.tail8b0808.ts.net:9443/auth/login");
  assert.equal(await testPage.locator(".event").count(), 0);
  await testPage.getByRole("button", { name: "Close settings" }).click();
  refusal = "";
  await foreground();
  await testPage.waitForSelector(".event");
  await testPage.evaluate(() => localStorage.setItem("gcal-session", JSON.stringify("a".repeat(64))));
  await testPage.reload();
  await testPage.waitForSelector(".event");
  assert.equal(await testPage.evaluate(() => localStorage.getItem("gcal-session")), null);
  for (const colorScheme of ["light", "dark"]) {
    await testPage.emulateMedia({ colorScheme });
    const renderedColors = await testPage.locator(".event").evaluateAll(cards => cards.map(card => {
      const style = getComputedStyle(card);
      return { source: style.getPropertyValue("--event-color").trim(), fill: style.backgroundColor,
        border: style.borderLeftWidth, ink: getComputedStyle(card.querySelector(".event-time")).color };
    }));
    assert.deepEqual(renderedColors.map(card => card.source), ["#ed4030", "#b9a5ef"]);
    assert.deepEqual(renderedColors.map(card => card.fill), ["rgb(237, 64, 48)", "rgb(185, 165, 239)"]);
    assert.ok(renderedColors.every(card => card.border === "0px"));
    assert.deepEqual(renderedColors.map(card => card.ink), ["rgb(255, 255, 255)", "rgb(20, 24, 26)"]);
  }
  const titleRange = testPage.getByRole("button", { name: "11:00 AM–1:45 PM, Music session" });
  assert.equal(await titleRange.locator(".event-time").textContent(), "11–145");
  assert.equal(await titleRange.evaluate(card => card.parentElement.getAttribute("aria-label")), "AM");
  await titleRange.click();
  assert.match(await testPage.getByText(/^Displayed · /).textContent(), /11:00 AM.*1:45 PM/);
  assert.match(await testPage.getByText(/^Google Calendar · /).textContent(), /1:00 PM.*2:00 PM/);
  await testPage.getByRole("button", { name: "Close event details" }).click();
  await testPage.locator(".event").first().click();
  assert.equal(await testPage.locator(".description").count(), 0);
  const described = await testPage.evaluate(async sources => {
    const { showDetails } = await import("./calendar-view.js");
    const dialog = document.createElement("dialog");
    dialog.innerHTML = '<div id="detail-body"></div>';
    document.body.append(dialog);
    const shown = sources.map(description => {
      showDetails(dialog, { originalTitle: "Example", calendar: "Main", color: "#123456", start: { date: "2026-11-30" }, description });
      const found = dialog.querySelector(".description");
      return found && { text: found.innerText, html: found.innerHTML };
    });
    dialog.remove();
    return shown;
  }, [
    `<html>\n<head>\n<meta http-equiv="Content-Type" content="text/html; charset=utf-8">\n<style>p { color:red }</style></head>\n<body>\n<div dir="ltr" style="font-family:Aptos; font-size:12pt">\nNot going, but invited&nbsp;</div>\n<div dir="ltr" id="mail-editor-reference-message-container" class="ms-outlook-mobile-reference-message">\n</div>\n</body>\n</html>`,
    `<p onclick="alert(1)">Bring <b>music</b> &amp; stands</p><ul><li>Viola</li></ul><a href="https://example.com/a?b=1&amp;c=2" style="color:red">Map</a> <a href="javascript:alert(1)">Bad</a><script>alert(1)</script><img src=z onerror=alert(1)><svg onload=alert(1)>x</svg><div style="display:none">hidden</div><iframe src="https://example.com"></iframe>`,
    "Call 5 < 6 people\nAsk <pat@example.com> first\n  https://example.com/x?a=1&b=2",
    "Gate code 12\n<b>Park</b> behind",
    "<div><br></div>",
  ]);
  assert.equal(described[0].text.trim(), "Not going, but invited");
  assert.equal(described[1].html, '<p>Bring <b>music</b> &amp; stands</p><ul><li>Viola</li></ul><a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">Map</a> Bad');
  assert.equal(described[2].text, "Call 5 < 6 people\nAsk <pat@example.com> first\n  https://example.com/x?a=1&b=2");
  assert.equal(described[3].text, "Gate code 12\nPark behind");
  assert.equal(described[4], null);
  const enableLink = testPage.getByRole("link", { name: "Enable recoloring" });
  assert.equal(await enableLink.getAttribute("href"), "https://mini.tail8b0808.ts.net:9443/auth/login?recolor=1");
  await enableLink.evaluate(link => { link.addEventListener("click", event => event.preventDefault()); link.click(); });
  canRecolor = true;
  await foreground();
  await testPage.getByRole("button", { name: "Music", exact: true }).click();
  await testPage.getByText("Color saved.", { exact: true }).waitFor();
  assert.equal(await testPage.getByRole("button", { name: "Music", exact: true }).getAttribute("aria-pressed"), "true");
  assert.equal(await testPage.locator(".event").first().evaluate(card => card.style.getPropertyValue("--event-color")), music.backgroundColor);
  const generic = testPage.getByRole("group", { name: "Other colors", exact: true });
  assert.equal(await generic.getByRole("button").count(), 20);
  assert.equal(await generic.textContent(), "");
  assert.ok(await generic.evaluate(grid => grid.scrollWidth === grid.clientWidth && grid.offsetHeight < 170));
  await testPage.screenshot({ path: join(output, "color-picker-402-dark.png") });
  const swatch = generic.getByRole("button", { name: `Color swatch 1 (${coral.backgroundColor})`, exact: true });
  await swatch.click();
  await testPage.getByText("Color saved.", { exact: true }).waitFor();
  assert.equal(await swatch.getAttribute("aria-pressed"), "true");
  assert.equal(await testPage.getByRole("button", { name: "Music", exact: true }).getAttribute("aria-pressed"), "false");
  assert.equal(await testPage.locator(".event").first().evaluate(card => card.style.getPropertyValue("--event-color")), coral.backgroundColor);
  await testPage.getByRole("button", { name: "Close event details" }).click();
  await testPage.waitForFunction(() => navigator.serviceWorker.controller);
  await testPage.waitForFunction(async () => {
    const cache = await import("./calendar-cache.js");
    return (await cache.read(["2026-11-23", "2026-11-30", "2026-12-07"])).every(Boolean);
  });
  await live.unroute("https://mini.tail8b0808.ts.net:9443/**");
  await live.setOffline(true);
  await testPage.reload();
  await testPage.waitForSelector(".event");
  assert.equal(await testPage.locator(".event").first().evaluate(card => card.style.getPropertyValue("--event-color")), coral.backgroundColor);
  console.log(`Cached calendar card visible offline within ${Math.round(await testPage.evaluate(() => performance.now()))} ms`);
  const currentWeek = await testPage.locator("h1").textContent();
  const navigationStart = await testPage.evaluate(() => performance.now());
  await testPage.getByRole("button", { name: "Previous week" }).click();
  await testPage.waitForFunction(title => document.querySelector("h1").textContent !== title
    && document.querySelector("#status").textContent.includes("updated"), currentWeek);
  const navigationMs = await testPage.evaluate(start => performance.now() - start, navigationStart);
  console.log(`Cached adjacent-week navigation completed in ${Math.round(navigationMs)} ms`);
  await testPage.getByRole("button", { name: "Today" }).click();
  await testPage.waitForSelector(".event");
  await live.setOffline(false);
  await live.route("https://mini.tail8b0808.ts.net:9443/**", route => {
    const path = new URL(route.request().url()).pathname;
    const headers = { "Access-Control-Allow-Origin": "http://127.0.0.1:" + port };
    return route.fulfill({ json: path === "/api/calendars" ? { calendars: [calendar], colors: {} } : { events: [] }, headers });
  });
  await testPage.reload();
  await testPage.waitForFunction(() => document.querySelector(".matrix") && !document.querySelector(".event") && !document.querySelector("#status").textContent);
  const cached = await testPage.evaluate(async () => (await (await import("./calendar-cache.js")).read(["2026-11-30"]))[0]);
  assert.equal(cached.events.length, 0);
  await testPage.getByRole("button", { name: "Settings" }).click();
  await testPage.getByRole("button", { name: "Log out" }).click();
  await testPage.waitForFunction(() => localStorage.getItem("gcal-connected") === "false");
  const remaining = await testPage.evaluate(async () => (await (await import("./calendar-cache.js")).read(["2026-11-30", "info"])));
  assert.ok(remaining.every(item => item === undefined));
  console.log("Calendar colors and event overrides in both themes, offline launch, replacement of deleted data, safe event text, and logout cache clearing passed.");
  await live.close();
} finally {
  await browser?.close();
  if (server.exitCode === null && server.kill()) await once(server, "exit");
}
