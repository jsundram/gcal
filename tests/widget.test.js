import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { addDays, compactTime, dateKey, localDate, normalize, parseTimePrefix } from "../calendar-model.js";

// The widget runtime takes 1 file with no imports, so widget.js copies the model's rules. These tests hold the copies to the originals.
const source = readFileSync(new URL("../widget/widget.js", import.meta.url), "utf8");
const load = extra => vm.runInNewContext(`let widget;${source};({ widget, parseTimePrefix, rowsOf, agenda, timeOf, birthdayName })`, { Intl, Date, ...extra });
const { widget, parseTimePrefix: parse, rowsOf, agenda, timeOf, birthdayName } = load();
const plain = value => JSON.parse(JSON.stringify(value));

const day = dateKey(), at = (hour, minute = 0, key = day) => { const d = localDate(key); d.setHours(hour, minute); return d.toISOString(); };
const timed = (summary, from, to, more) => ({ id: summary, summary, start: { dateTime: at(from) }, end: { dateTime: at(to) }, ...more });
const dated = (summary, days = 1, more) => ({ id: summary, summary, start: { date: day }, end: { date: addDays(day, days) }, ...more });
const rows = events => plain(rowsOf({ events }));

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

test("each page's date is its day's, every event is under its own day, and the arrows reach them all", () => {
  const names = ["VStack", "HStack", "ZStack", "Rectangle", "Capsule", "Icon", "Button", "Spacer", "Text"];
  const nodes = Object.fromEntries(names.map(type => [type, (...args) => ({ type, args: args.flat(Infinity).filter(Boolean) })]));
  const { widget } = load(nodes);
  const isNode = a => Array.isArray(a.args), texts = ({ args, type }) => type === "Text" ? [args[0]] : args.filter(isNode).flatMap(texts);
  const buttons = node => [...(node.type === "Button" ? [node.args[0]] : []), ...node.args.filter(isNode).flatMap(buttons)];
  const on = (offset, title, from, to) => ({ ...timed(title, 0, 0), start: { dateTime: at(from, 0, addDays(day, offset)) }, end: { dateTime: at(to, 0, addDays(day, offset)) } });
  const events = [dated("Away", 3, { start: { date: addDays(day, -2) }, end: { date: addDays(day, 2) } }), dated("Holiday"), on(0, "Now or never", 14, 16), on(0, "Supper", 19, 20),
    on(1, "Studio", 9, 10), on(1, "Lunch with the whole string section", 12, 13), on(1, "Schumann and Mozart concert", 14, 15), on(1, "Rehearsal", 19, 20), on(2, "Dentist", 9, 10), on(3, "Trio", 18, 20)];
  const label = offset => { const d = localDate(addDays(day, offset)); return new Intl.DateTimeFormat("en-US", { weekday: "short" }).format(d) + " " + d.getDate(); };
  const own = { Holiday: 0, "Now or never": 0, Supper: 0, Studio: 1, "Lunch with the whole string section": 1, "Schumann and Mozart concert": 1, Rehearsal: 1, Dentist: 2, Trio: 3 };
  for (const [now, first] of [[13, 0], [23, 1]]) for (const [family, width, height] of [["small", 162, 162], ["medium", 342, 162], ["large", 342, 358]]) {
    const list = rowsOf({ events: now < 20 ? events : events.filter(e => !(e.summary in own) || own[e.summary]) });
    const ctx = { family, width, height, now: +new Date(at(now)), locale: "en-US", units: { hours: 12 }, state: { events: list, at: 1, labels: {}, open: {}, page: {} } }, seen = new Set();
    for (let page = 0; page < 30; page++) {
      ctx.state.page = { [family]: page };
      const tree = widget.render(ctx), shown = texts(tree).map(String), days = [0, 1, 2, 3].map(label), more = shown[2] === "More";
      let under = [0, 1, 2, 3].find(n => String(localDate(addDays(day, n)).getDate()) === shown[0]);
      if (!page) assert.equal(under, first, `${family} at ${now}`);
      for (const text of shown.slice(3)) {
        if (days.includes(text)) under = days.indexOf(text);
        if (text in own) { if (!more) assert.equal(under, own[text], `${family} page ${page}: ${text}`); seen.add(text); }
        if (text === "Away") seen.add(text);
      }
      const later = buttons(tree).find(b => b.action === "turn" && b.args.by === 1);
      if (!later || later.hidden) break;
    }
    assert.deepEqual([...seen].sort(), list.map(e => e.t).sort(), family);
  }
});

test("birthdays shorten and copies merge", () => {
  assert.deepEqual(["Ana Lopez birthday", "Ana’s birthday", "Ana Lopez (1990)", "Happy birthday", "Birthday party", "Room 5 birthday"].map(birthdayName), ["Ana", "Ana", "Ana", null, null, null]);
  assert.deepEqual(rows([dated("Ana Lopez birthday"), dated("Ana (1990)")]).map(e => e.t), ["Ana 🧁"]);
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
