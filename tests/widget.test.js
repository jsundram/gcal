import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { addDays, birthdayGroups, compactTime, dateKey, localDate, normalize, parseTimePrefix } from "../calendar-model.js";
import { withSharedRules } from "../scripts/widget-rules.mjs";

// The widget runtime takes 1 file with no imports, so a script copies the model's rules into widget.js. These tests fail while the copy is out of date.
const source = readFileSync(new URL("../widget/widget.js", import.meta.url), "utf8");
const load = extra => vm.runInNewContext(`let widget;${source};({ widget, parseTimePrefix, rowsOf, agenda, timeOf, spread, fit, grow, DENSE })`, { Intl, Date, ...extra });
const { widget, parseTimePrefix: parse, rowsOf, agenda, timeOf } = load();
const plain = value => JSON.parse(JSON.stringify(value));

const day = dateKey(), at = (hour, minute = 0, key = day) => { const d = localDate(key); d.setHours(hour, minute); return d.toISOString(); };
const timed = (summary, from, to, more) => ({ id: summary, summary, start: { dateTime: at(from) }, end: { dateTime: at(to) }, ...more });
const dated = (summary, days = 1, more) => ({ id: summary, summary, start: { date: day }, end: { date: addDays(day, days) }, ...more });
const rows = events => plain(rowsOf({ events }));

test("the widget has the app's rules as they are now", () => {
  const model = readFileSync(new URL("../calendar-model.js", import.meta.url), "utf8");
  assert.ok(withSharedRules(source, model) === source, "widget/widget.js is out of date: run `npm run widget`, then publish the widget");
  assert.ok(withSharedRules(source, model.replace("const DULL", "const DULLER")) !== source, "a changed rule goes unnoticed");
  assert.throws(() => withSharedRules(source, model.replaceAll("<shared>", "")), /shared/);
  assert.throws(() => withSharedRules(source, model.replace("// </shared>", "")), /not closed/);
});

test("repeated events show once", () => {
  const shown = rows([timed("Dinner at Example Cafe", 19, 21), timed("Reservation at Example Cafe", 19, 20), timed("6pm The Lantern Room", 8, 9), timed("Swim", 8, 9)]);
  assert.deepEqual(shown.map(({ t }) => t).sort(), ["Dinner at Example Cafe", "Lantern Room", "Swim"]);
});

test("title times parse as in the app", () => {
  const titles = ["5pm Show", "5 p.m. Show", "5? pm Show", "7 p.m.? Show", "11am–1:45pm Show", "9-10:30am Show", "4 to 6pm Show", "10pm-1am Show", "noon Show", "midnight? Show", "08:30 Show", "19:30 Show",
    "830p Show", "5 Show", "4tets", "13pm Show", "9:75 Show", "2026 plans", "3-4 Show", "7:30: Show", "Show 5pm", "5pm"];
  for (const title of titles) for (const reference of [undefined, 480, 1200]) assert.deepEqual(plain(parse(title, reference)), plain(parseTimePrefix(title, reference)), `${title} @ ${reference}`);
});

test("events show the app's title, time and state", () => {
  const events = [timed("5pm Rehearse", 8, 9), timed("7-9:30pm Concert", 8, 9), timed("11pm? Call", 8, 9), timed("~~6pm Supper~~", 8, 9), timed("Lunch", 12, 13, { status: "tentative" }), timed("Late set", 22, 26),
    dated("2pm Reading"), dated("Festival", 3), dated("5pm Festival", 3), timed("Gone", 9, 10, { status: "cancelled" }), timed("No", 9, 10, { reply: "declined", attendees: [{ self: true, responseStatus: "declined" }] })]
    .map(event => ({ ...event, calendarId: "c" }));
  const range = { start: day, end: addDays(day, 5) };
  const app = new Map([...normalize(events, [{ id: "c" }], null, range).values()].flat().filter(e => !e.continuation).map(e => [e.sourceId, e]));
  const shown = events.flatMap(event => rows([event]).map(row => [event.id, row]));
  assert.deepEqual(shown.map(([id]) => id).sort(), [...app.keys()].sort());
  for (const [id, { t, a, b, q, x }] of shown) {
    const e = app.get(id);
    assert.deepEqual(plain({ t, q, x, a: a && new Date(a).toISOString(), b: b > a ? new Date(b).toISOString() : undefined }),
      plain({ t: e.title.replaceAll("~~", ""), q: e.tentative, x: e.title.startsWith("~~"), a: e.displayStart, b: e.displayEnd }), id);
  }
});

test("times are the app's compact ones, with a or p for the missing bands", () => {
  const ctx = { now: 0, units: { hours: 12 } };
  for (const [hour, minute] of [[0, 0], [9, 30], [12, 0], [17, 5], [23, 59]]) assert.equal(timeOf({ a: +new Date(at(hour, minute)) }, ctx), compactTime(hour * 60 + minute) + (hour < 12 ? "a" : "p"));
  assert.equal(timeOf({ a: +new Date(at(17)), q: true }, ctx), "5p?");
  assert.equal(timeOf({ a: 5 }, { ...ctx, now: 6 }), "Now");
});

test("recoloring patches the open event and reloads a stale one", async () => {
  const music = { id: "m", name: "Music", backgroundColor: "#e4c441" }, calls = [];
  let status = 200;
  const event = timed("Later", 20, 21, { calendarId: "c", etag: '"1"', labelId: "x", editable: true });
  const fetch = async (url, { body } = {}) => {
    calls.push(body && JSON.parse(body));
    const code = body ? status : 200;
    return { ok: code < 400, status: code, text: async () => "no", json: async () => (body ? { etag: '"2"' } : { events: [event], labels: { c: [music] } }) };
  };
  const { actions, load: read } = load({ fetch }).widget, ctx = { now: +new Date(at(7)), family: "small", state: {} };
  await read(ctx);
  actions.open(ctx, { n: 0 });
  await actions.paint(ctx, { label: "m" });
  assert.deepEqual(calls.at(-1), { calendarId: "c", eventId: "Later", labelId: "m", etag: '"1"' });
  const { c, s, g } = ctx.state.events[0];
  assert.deepEqual([c, s, g], ["#e4c441", "m", '"2"']);
  await actions.paint(ctx, { label: "m" });
  assert.equal(calls.length, 2);
  await read(ctx);
  assert.deepEqual(plain(ctx.state.open), {});
  actions.open(ctx, { n: 0 });
  status = 409;
  await actions.paint(ctx, { label: "m" });
  assert.deepEqual([ctx.state.events[0].s, ctx.state.open.small], ["x", 0]);
  status = 403;
  await assert.rejects(actions.paint(ctx, { label: "m" }), /HTTP 403/);
});

test("each page is 1 day, today comes first, and the arrows reach every event", () => {
  const names = ["VStack", "HStack", "ZStack", "Rectangle", "Path", "Icon", "Button", "Spacer", "Text"];
  const nodes = Object.fromEntries(names.map(type => [type, (...args) => ({ type, args: args.flat(Infinity).filter(Boolean) })]));
  const { widget } = load(nodes);
  const isNode = a => Array.isArray(a.args), texts = ({ args, type }) => type === "Text" ? [String(args[0])] : args.filter(isNode).flatMap(texts);
  const buttons = node => [...(node.type === "Button" ? [node.args[0]] : []), ...node.args.filter(isNode).flatMap(buttons)];
  const on = (offset, title, from, to) => ({ ...timed(title, 0, 0), start: { dateTime: at(from, 0, addDays(day, offset)) }, end: { dateTime: at(to, 0, addDays(day, offset)) } });
  const away = dated("Away", 3, { start: { date: addDays(day, -2) }, end: { date: addDays(day, 2) } });
  const today = [dated("Holiday"), on(0, "Now or never", 14, 16), on(0, "Supper", 19, 20)];
  const ahead = [on(1, "Studio", 9, 10), on(1, "Lunch with the whole string section", 12, 13), on(1, "Schumann and Mozart concert", 14, 15), on(1, "Rehearsal", 19, 20), on(1, "Late call", 21, 22), on(2, "Dentist", 9, 10), on(3, "Trio", 18, 20)];
  const own = { ...Object.fromEntries(today.map(e => [e.summary, 0])), Studio: 1, "Lunch with the whole string section": 1, "Schumann and Mozart concert": 1, Rehearsal: 1, "Late call": 1, Dentist: 2, Trio: 3 };
  for (const [now, events] of [[13, [away, ...today, ...ahead]], [23, ahead]]) for (const [family, width, height] of [["small", 162, 162], ["medium", 342, 162], ["large", 342, 358]]) {
    const ctx = { family, width, height, now: +new Date(at(now)), locale: "en-US", units: { hours: 12 }, state: { events: rowsOf({ events }), at: 1, labels: {}, open: {}, page: {} } }, seen = new Set();
    for (let page = 0; page < 30; page++) {
      ctx.state.page = { [family]: page };
      const tree = widget.render(ctx), shown = texts(tree), offset = [0, 1, 2, 3].find(n => String(localDate(addDays(day, n)).getDate()) === shown[0]);
      if (!page) assert.equal(offset, 0, `${family} at ${now}`);
      if (!page) assert.equal(shown.includes("Clear"), now > 20);
      for (const text of shown.slice(2)) if (text in own) { seen.add(text); assert.equal(offset, own[text], `${family} page ${page}: ${text}`); }
      assert.ok(buttons(tree).some(b => b.action === "refresh" && b.label.endsWith(", refresh")), `${family} page ${page}: the date refreshes`);
      const later = buttons(tree).find(b => b.action === "later");
      if (!later || later.hidden) break;
    }
    assert.deepEqual([...seen].sort(), events.map(e => e.summary).filter(title => title !== "Away").sort(), family);
  }
});

test("a tap opens the event under it, and never covers the words of another", () => {
  const { areas } = vm.runInNewContext(`let widget;${source};({ areas })`, { Intl, Date });
  const row = (h, before = 0, lines = 1) => ({ h, before, lines, k: { line: 16 } });
  const shape = rows => plain(areas(rows)).map(({ rows, from, to }) => [rows.length, from, to]);
  // A holiday above a long afternoon, and below one.
  assert.deepEqual(shape([row(20), row(84)]), [[1, 0, 32], [1, 32, 104]]);
  assert.deepEqual(shape([row(84), row(20)]), [[1, 0, 72], [1, 72, 104]]);
  // Free time goes first.
  assert.deepEqual(shape([row(20), row(40, 30)]), [[1, 0, 32], [1, 50, 90]]);
  assert.deepEqual(shape([row(20, 40), row(40)]), [[1, 28, 60], [1, 60, 100]]);
  // No neighbor can spare it, so they share.
  assert.deepEqual(shape([row(20), row(20), row(20)]), [[3, 0, 60]]);
  assert.deepEqual(shape([row(20), row(40, 0, 2)]), [[2, 0, 60]]);
  for (let round = 0, seed = 7; round < 400; round++) {
    const next = n => (seed = seed * 48271 % 2147483647) % n;
    const rows = Array.from({ length: 1 + next(6) }, (_, i) => { const lines = 1 + next(2); return row(lines * 16 + next(50), i ? next(3) * next(20) : 0, lines); });
    const found = plain(areas(rows)), all = found.flatMap(area => area.rows);
    assert.equal(all.length, rows.length);
    found.forEach((area, i) => {
      assert.ok(!i || area.from >= found[i - 1].to);
      if (found.length > 1) assert.ok(area.to - area.from >= 32);
      for (const r of area.rows) { const middle = r.top + r.h / 2, words = r.lines * 16 / 2; assert.ok(middle - words >= area.from - 1 && middle + words <= area.to + 1); }
    });
  }
});

test("a trip under way is only an initial, and only today", () => {
  const nodes = Object.fromEntries(["VStack", "HStack", "ZStack", "Rectangle", "Path", "Icon", "Button", "Text"].map(type => [type, (...args) => ({ type, args: args.flat(Infinity).filter(Boolean) })]));
  const { widget } = load(nodes), isNode = a => Array.isArray(a.args), texts = ({ args, type }) => type === "Text" ? [String(args[0])] : args.filter(isNode).flatMap(texts);
  const camp = { ...timed("Camp", 0, 0), start: { dateTime: at(15, 0, addDays(day, -1)) }, end: { dateTime: at(11, 0, addDays(day, 3)) } };
  const show = (events, page = 0) => texts(widget.render({ family: "small", width: 162, height: 162, now: +new Date(at(7)), locale: "en-US", units: { hours: 12 }, state: { events: rowsOf({ events }), at: 1, labels: {}, open: {}, page: { small: page } } }));
  assert.deepEqual(show([camp, timed("Call", 9, 10), timed("Lunch", 12, 13)]).slice(2), ["C", "Call", "9a", "1h", "Lunch", "12p", "1h"]);
  assert.deepEqual(show([camp]).slice(2), ["Clear", "C"]);
  const tomorrow = { ...timed("Tomorrow", 0, 0), start: { dateTime: at(9, 0, addDays(day, 1)) }, end: { dateTime: at(10, 0, addDays(day, 1)) } };
  assert.ok(!show([camp, tomorrow], 1).includes("C"));
});

test("an event stands lower the later it is, and a full day still fits", () => {
  const { spread, rowsOf } = load(), place = (hours, h = 40) => { let y = 0; return spread(rowsOf({ events: hours.map(hour => timed("At " + hour, hour, hour + 1)) }).map((e, i) => ({ e, h, cut: i ? 4 : 0 })), 108).map(r => { const top = y + r.before; y = top + h; return top; }); };
  assert.deepEqual(plain([place([7]), place([15]), place([22])]), [[0], [34], [68]]);
  assert.deepEqual(plain(place([9, 18])), [5, 49]);
  assert.deepEqual(plain(place([20, 21])), [24, 68]);
  assert.ok(place([9, 10, 11], 32).at(-1) + 32 <= 108);
});

test("a longer event is never shorter on the page, whatever the names", () => {
  const { fit, grow, rowsOf, DENSE } = load(), ctx = { now: 0, units: { hours: 12 } };
  const heights = (...events) => grow([fit(ctx, rowsOf({ events }), 146, 120, { ...DENSE.looks[2], pad: 4 })], 120)[0].rows.map(r => r.h);
  const [prep, main] = heights(timed("Sextet Prep Sesh", 13, 15), timed("IEJ", 15, 21));
  assert.ok(main > prep + 10 && main + prep <= 120, `${main} > ${prep}`);
  const [wordy, long] = heights(timed("A name that needs more than a line", 9, 10), timed("Trio", 14, 17));
  assert.ok(long >= wordy, `${long} >= ${wordy}`);
  const [allDay, short] = heights(dated("Holiday"), timed("Call", 9, 10));
  assert.ok(allDay < short);
});

test("up to 5 events share the small widget's page, however long their names", () => {
  const nodes = Object.fromEntries(["VStack", "HStack", "ZStack", "Rectangle", "Path", "Icon", "Button", "Text"].map(type => [type, (...args) => ({ type, args: args.flat(Infinity).filter(Boolean) })]));
  const { widget } = load(nodes), isNode = a => Array.isArray(a.args), texts = ({ args, type }) => type === "Text" ? [String(args[0])] : args.filter(isNode).flatMap(texts);
  for (const count of [2, 3, 4, 5]) {
    const names = Array.from({ length: count }, (_, i) => `Event ${i} with a name that is far too long to fit on this small a page of the calendar`);
    const tree = widget.render({ family: "small", width: 162, height: 162, now: +new Date(at(7)), locale: "en-US", units: { hours: 12 }, state: { events: rowsOf({ events: names.map((name, i) => timed(name, 9 + 2 * i, 10 + 2 * i)) }), at: 1, labels: {}, open: {}, page: {} } });
    assert.deepEqual(texts(tree).filter(text => text.startsWith("Event")), names);
  }
});

test("a day is round where it begins and ends, and straight where free time cuts it or a part is over", () => {
  const nodes = Object.fromEntries(["VStack", "HStack", "ZStack", "Rectangle", "Path", "Icon", "Button", "Text"].map(type => [type, (...args) => ({ type, args: args.flat(Infinity).filter(Boolean) })]));
  const { widget } = load(nodes), isNode = a => Array.isArray(a.args);
  const shapes = node => [...(["Rectangle", "Path"].includes(node.type) && typeof node.args[0].fill === "string" ? [node.args[0]] : []), ...node.args.filter(isNode).flatMap(shapes)];
  const corners = ({ d = [] }) => [d.some(([kind, , , , from]) => kind === "A" && from === 180) ? "round" : "straight", d.some(([kind, , , , from]) => kind === "A" && from === 0) ? "round" : "straight"].join(" ");
  const draw = (hour, ...events) => shapes(widget.render({ family: "large", width: 342, height: 358, now: +new Date(at(hour)), locale: "en-US", units: { hours: 12 }, state: { events: rowsOf({ events }), at: 1, labels: {}, open: {}, page: {} } })).map(corners);
  const day3 = [timed("A", 9, 10), timed("B", 12, 13), timed("C", 16, 17)];
  assert.deepEqual(draw(7, ...day3), ["round straight", "straight straight", "straight round"]);
  assert.deepEqual(draw(7, day3[1]), ["round round"]);
  assert.deepEqual(draw(11, ...day3), ["straight straight", "straight round"]);
  assert.deepEqual(draw(14, ...day3), ["straight round"]);
});

test("a label's color shows exactly as the calendar gives it", () => {
  const nodes = Object.fromEntries(["VStack", "HStack", "ZStack", "Rectangle", "Path", "Icon", "Button", "Text"].map(type => [type, (...args) => ({ type, args: args.flat(Infinity).filter(Boolean) })]));
  const { widget } = load(nodes), isNode = a => Array.isArray(a.args), fills = node => [...(["Rectangle", "Path"].includes(node.type) && typeof node.args[0].fill === "string" ? [node.args[0].fill] : []), ...node.args.filter(isNode).flatMap(fills)];
  const colors = ["#e4c441", "#f03d25", "#616161"], events = rowsOf({ events: colors.map((color, i) => timed("Event " + i, 10 + 2 * i, 11 + 2 * i, { color })) });
  const tree = widget.render({ family: "large", width: 342, height: 358, now: +new Date(at(7)), locale: "en-US", units: { hours: 12 }, state: { events, at: 1, labels: {}, open: {}, page: {} } });
  assert.deepEqual(plain(fills(tree)), colors);
});

test("the small widget reaches all 24 colors", () => {
  const nodes = Object.fromEntries(["VStack", "HStack", "ZStack", "Rectangle", "Path", "Icon", "Button", "Text"].map(type => [type, (...args) => ({ type, args: args.flat(Infinity).filter(Boolean) })]));
  const { widget } = load(nodes), isNode = a => Array.isArray(a.args), buttons = node => [...(node.type === "Button" ? [node.args[0]] : []), ...node.args.filter(isNode).flatMap(buttons)];
  const labels = { c: Array.from({ length: 24 }, (_, i) => ({ i: "l" + i, n: i < 4 ? "Name " + i : "", c: "#d2a8" + (16 + i) })) };
  const events = rowsOf({ events: [timed("Later", 20, 21, { calendarId: "c", editable: true, labelId: "l1" })] });
  const ctx = { family: "small", width: 162, height: 162, now: +new Date(at(7)), locale: "en-US", units: { hours: 12 }, state: { events, at: 1, labels, open: { small: 0 }, page: {}, more: {} } };
  const picks = () => buttons(widget.render(ctx)).filter(b => b.action === "paint").map(b => b.args.label);
  assert.deepEqual(plain(picks().slice(0, 4)), ["l0", "l1", "l2", "l3"]);
  const all = [0, 1].flatMap(n => { ctx.state.more = { small: n }; return picks(); });
  assert.deepEqual(plain(all), labels.c.map(l => l.i));
});

test("birthdays shorten, and copies merge as in the app", () => {
  const cases = [["Ana Lopez birthday", "Ana Lopez (1990)"], ["Ana Lopez birthday", "Ana Smith birthday"], ["Jennifer Smith’s birthday", "Jen Smith (1990)"], ["Ana Lopez (1990)", "Ana Lopez (2001)"],
    ["~~Ana Lopez birthday~~", "Ana Lopez (1990)"], ["Ana’s birthday"], ["Happy birthday"], ["Birthday party"], ["Room 5 birthday"]];
  for (const titles of cases) {
    const events = titles.map(title => ({ ...dated(title), calendarId: "c" }));
    const list = normalize(events, [{ id: "c" }], null, { start: day, end: addDays(day, 1) }).get(day), groups = birthdayGroups(list);
    const app = list.filter(e => (groups.get(e)?.events[0] ?? e) === e).map(e => (groups.has(e) ? groups.get(e).first + " 🧁" : e.title));
    assert.deepEqual(rows(events).map(e => e.t).sort(), app.sort(), titles.join(" + "));
  }
  const names = (...titles) => rows(titles.map(title => dated(title))).map(e => e.t);
  assert.deepEqual(names(...cases[0]), ["Ana 🧁"]);
  assert.deepEqual(names(...cases[1]), ["Ana 🧁", "Ana 🧁"]);
  assert.deepEqual(names(...cases[2]), ["Jen 🧁"]);
});

test("the agenda drops what is over and names each event once", () => {
  const events = rowsOf({ events: [dated("Trip", 4), timed("Early", 8, 9), timed("5pm Late", 8, 9), timed("Lunch", 12, 13), { ...timed("Next", 0, 0), start: { dateTime: at(10, 0, addDays(day, 2)) }, end: { dateTime: at(11, 0, addDays(day, 2)) } }] });
  const names = now => plain(agenda(events, +new Date(now)).map(({ list }) => list.map(e => e.t)));
  assert.deepEqual(names(at(12, 30)), [["Trip", "Lunch", "Late"], ["Next"]]);
  assert.deepEqual(names(at(23)), [["Trip"], ["Next"]]);
});

test("load reads one window in order, keeps the color, and reports a bad reply", async () => {
  const run = async (data, status = 200) => {
    const calls = [], ctx = { now: +new Date(at(7)), state: {} };
    const fetch = async url => (calls.push(new URL(url)), { ok: status < 400, status, json: async () => data, text: async () => "no" });
    await load({ fetch }).widget.load(ctx);
    return { calls, state: plain(ctx.state) };
  };
  const { calls: [url, ...more], state } = await run({ events: [timed("Later", 20, 21, { color: "#d2a821" }), timed("Soon", 9, 10)] });
  assert.deepEqual(state.events.map(e => [e.t, e.c]), [["Soon", "#647786"], ["Later", "#d2a821"]]);
  assert.equal(more.length, 0);
  assert.deepEqual([url.searchParams.get("start"), url.searchParams.get("end")], [localDate(day).toISOString(), localDate(addDays(day, 7)).toISOString()]);
  assert.deepEqual((await run({ events: [] })).state.events, []);
  await assert.rejects(run({}), /another shape/);
  await assert.rejects(run({}, 401), /HTTP 401/);
  assert.equal(widget.layout, 2);
});
