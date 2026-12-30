import test from "node:test";
import assert from "node:assert/strict";
import { addDays, addMonths, bandOf, compactTime, elasticDay, eventColor, isAppointment, localDate, normalize, parseTimePrefix, shortTitle, sideBySide, viewRange, weekStart, yearSummary } from "../calendar-model.js";

process.env.TZ = "America/New_York";
const cal = { id: "work", summary: "Office", backgroundColor: "#abcdef" };
const allDay = (id, summary, date, end = addDays(date, 1)) => ({
  id, calendarId: "work", summary, start: { date }, end: { date: end },
});
const timed = (id, summary, dateTime, end) => ({
  id, calendarId: "work", summary, start: { dateTime }, end: { dateTime: end },
});

test("explicit leading title times, tentative markers and ambiguous numbers", () => {
  for (const [prefix, minutes, tentative] of [
    ["7pm", 1140, false], ["7 PM", 1140, false], ["7:30pm", 1170, false],
    ["730pm", 1170, false], ["9am", 540, false], ["9:15 AM", 555, false],
    ["5pm?", 1020, true], ["5? pm", 1020, true], ["12am", 0, false], ["12pm", 720, false],
    ["7 p.m.", 1140, false], ["noon", 720, false], ["midnight", 0, false],
  ]) assert.deepEqual(parseTimePrefix(prefix + " Sound check"), { minutes, tentative, title: "Sound check" });
  for (const title of ["7 Quartets", "7–8 Quartets", "2026-11-30 Meeting", "Op. 76", "2026 Conference", "Around 7pm dinner", "177pm", "13pm", "9:60 AM", "7pms"]) {
    assert.equal(parseTimePrefix(title), null);
  }
});

test("compact formatting and half-open bands", () => {
  assert.deepEqual([0, 540, 545, 570, 720, 855, 1110].map(time => compactTime(time)), ["12", "9", "905", "930", "12", "215", "630"]);
  assert.equal(compactTime(1020, true), "5?");
  assert.deepEqual([0, 719, 720, 1019, 1020, 1439].map(bandOf), [0, 0, 1, 1, 2, 2]);
});

test("Monday boundaries, leap months and DST use local calendar dates", () => {
  assert.equal(weekStart("2027-01-01"), "2026-12-28");
  assert.equal(addMonths("2028-01-31", 1), "2028-02-29");
  assert.deepEqual(viewRange("month", "2026-08-12"), { start: "2026-07-27", end: "2026-09-07" });
  assert.equal((localDate("2026-03-09") - localDate("2026-03-08")) / 3600000, 23);
  assert.equal((localDate("2026-11-02") - localDate("2026-11-01")) / 3600000, 25);
});

test("all-day range, inferred appointment, and true timed title normalization", () => {
  const start = "2026-11-30", next = addDays(start, 1), end = addDays(next, 1);
  const events = [
    allDay("festival", "7pm Fair", start, end),
    allDay("inferred", "5pm? Gate pickup", next),
    timed("genuine", "7pm Concert", next + "T19:00:00-05:00", end + "T00:00:00-05:00"),
    timed("different", "8pm Reception", next + "T20:30:00-05:00", end + "T02:00:00-05:00"),
  ];
  const groups = normalize(events, [cal], {}, { start, end: addDays(end, 1) });
  assert.equal(groups.get(start)[0].title, "7pm Fair");
  assert.equal(groups.get(start)[0].allDay, true);
  assert.deepEqual(groups.get(next).map(event => [event.title, event.band, event.continuation, event.tentative]), [
    ["7pm Fair", -1, true, false], ["Gate pickup", 2, false, true],
    ["Concert", 2, false, false], ["Reception", 2, false, false],
  ]);
  assert.equal(groups.get(next)[1].inferred, true);
  assert.equal(groups.get(next)[1].end.date, end);
  assert.equal(groups.get(end).length, 1);
  assert.equal(groups.get(end)[0].continuation, true);
  assert.equal(groups.get(end)[0].band, 0);
});

test("title times override recorded times and ranges can set the end", () => {
  const day = "2026-12-04";
  const saturday = addDays(day, 1);
  const events = [
    timed("evening", "7 p.m. Concert", day + "T08:00:00-05:00", day + "T09:15:00-05:00"),
    timed("range", "11am-1:45pm Rehearsal", day + "T15:30:00-05:00", day + "T16:00:00-05:00"),
    timed("later", "6:55pm Dinner", day + "T18:59:00-05:00", day + "T20:00:00-05:00"),
    allDay("overnight", "11pm to 1:30am Sound check", day),
    timed("other", "7 Quartets", day + "T08:00:00-05:00", day + "T09:00:00-05:00"),
  ];
  const result = normalize(events, [cal], {}, viewRange("week", day));
  assert.deepEqual(result.get(day).map(event => [event.title, event.band, event.minutes]), [
    ["7 Quartets", 0, 480], ["Rehearsal", 0, 660], ["Dinner", 2, 1135],
    ["Concert", 2, 1140], ["Sound check", 2, 1380],
  ]);
  const [, rehearsal, , concert, overnight] = result.get(day);
  assert.equal(rehearsal.displayEnd, "2026-12-04T18:45:00.000Z");
  assert.equal(rehearsal.titleEndMinutes, 825);
  assert.equal(concert.displayStart, "2026-12-05T00:00:00.000Z");
  assert.equal(concert.displayEnd, "2026-12-05T01:15:00.000Z");
  assert.equal(concert.start.dateTime, day + "T08:00:00-05:00");
  assert.equal(concert.titleTime, true);
  assert.equal(overnight.displayEnd, "2026-12-05T06:30:00.000Z");
  assert.equal(result.get(saturday)[0].continuation, true);
  for (const [prefix, reference, minutes, endMinutes] of [
    ["11 to 1:45", 660, 660, 825], ["11 to 1:45", 1380, 1380, 1545],
    ["11–1:45pm", 900, 660, 825], ["23:30–01:15", 900, 1410, 1515],
  ]) assert.deepEqual(parseTimePrefix(prefix + " Session", reference), { minutes, endMinutes, tentative: false, title: "Session" });
  assert.equal(parseTimePrefix("08:30 Session", 1200).minutes, 510);
});

test("calendar overrides, cancelled updates, duplicate instances and declined invitations", () => {
  const start = "2026-11-30";
  const colors = { event: { 1: { background: "#111111" } }, calendar: { 2: { background: "#222222" } } };
  assert.equal(eventColor({ labelColor: "#e6b926", colorId: 1 }, cal, colors), "#e6b926");
  assert.equal(eventColor({ labelColor: "invalid", colorId: 1 }, cal, colors), "#111111");
  assert.equal(eventColor({ colorId: 1 }, cal, colors), "#111111");
  assert.equal(eventColor({}, cal, colors), "#abcdef");
  assert.equal(eventColor({}, { colorId: "2" }, colors), "#222222");
  const repeated = allDay("same", "Base", start);
  const events = [
    repeated, { ...repeated, summary: "Updated" }, { ...repeated, calendarId: "other" },
    allDay("cancel", "Cancelled", start), { id: "cancel", calendarId: "work", status: "cancelled" },
    { ...allDay("decline", "Declined", start), attendees: [{ self: true, responseStatus: "declined" }] },
  ];
  const output = normalize(events, [cal, { ...cal, id: "other" }], colors, viewRange("week", start)).get(start);
  assert.deepEqual(output.map(event => event.title).sort(), ["Base", "Updated"]);
});

test("one event entered twice shows once and lists its copies", () => {
  const at = (summary, from, to, more) => ({ ...timed(summary, summary, `2026-03-18T${from}:00-04:00`, `2026-03-18T${to}:00-04:00`), ...more });
  const days = (summary, from, to, more) => ({ ...allDay(summary, summary, from, to), ...more });
  const shown = (...events) => [...new Map([...normalize(events, [cal], null, { start: "2026-03-10", end: "2026-03-24" }).values()].flat().map(event => [event.id, event])).values()];
  const pairs = {
    "a shared telling word": [at("Maple's Birthday Party!", "13:00", "14:00"), at("Maple Bday party", "13:00", "13:50")],
    "a shared place": [at("Checkup at noon", "12:00", "13:00", { location: "12 Example St, Springfield" }), at("Dr. Sample", "12:00", "12:30", { location: "Example Clinic, 12 Example St, Springfield, MA" })],
    "title times": [at("7pm Lantern reading", "08:00", "09:00"), at("Lantern", "19:00", "19:30")],
    "a flight number": [at("✈ OSL\u200b→\u200bORD • ZZ\u00a01234", "10:20", "18:40"), at("Flight to Chicago (ZZ 1234)", "10:00", "18:10"), at("Flight to Chicago (YY 567)", "10:10", "18:00")],
    "a flight number with zeros": [at("✈ DEN→ORD • XX 78", "15:10", "19:00"), at("DEN - ORD Sample Air Flight 0078", "15:20", "16:20")],
    "a table": [at("Dinner at Fig & Fennel's", "19:00", "21:00"), at("Reservation at Fig & Fennel’s - Springfield", "19:30", "20:30")],
    "a hotel in the trip's city": [days("Springfield, IL", "2026-03-12", "2026-03-16"), days("Stay at Grand Hotel Springfield", "2026-03-12", "2026-03-16")],
    "a trip's name": [days("Fjords 2026", "2026-03-12", "2026-03-20"), timed("Fjords", "Fjords", "2026-03-13T12:00:00-04:00", "2026-03-18T12:00:00-04:00")],
    "a stay": [days("Stay at Hillside House", "2026-03-16", "2026-03-18", { location: "1 Example Street" }), days("Stay at Springfield", "2026-03-16", "2026-03-18")],
  };
  for (const [reason, events] of Object.entries(pairs)) for (const order of [events, [...events].reverse()]) {
    const list = shown(...order);
    assert.deepEqual(list.map(({ sourceId }) => sourceId), [events[0].id], reason);
    assert.deepEqual(list[0].copies.map(({ sourceId }) => sourceId).sort(), events.slice(1).map(({ id }) => id).sort(), reason);
  }
  const different = {
    "different title times": [at("12pm Lantern trio", "08:00", "09:00"), at("5-10 Lantern crew", "08:00", "09:00")],
    "only dull words": [days("Harbor chamber music festival", "2026-03-12", "2026-03-14"), days("Valley Music", "2026-03-12", "2026-03-15")],
    "one name among many": [at("Robin | Morgan weekly budget check", "11:30", "12:30"), at("Robin Example and Jackie Sample product talk", "11:30", "12:00")],
    "birthdays in 1 family": [days("Lara Example Birthday (2007)", "2026-03-12", "2026-03-13"), days("Lena Example Birthday (2010)", "2026-03-12", "2026-03-13")],
    "an online room": [at("Budget", "10:00", "11:00", { location: "https://zoom.us/j/1" }), at("Hiring", "10:00", "11:00", { location: "https://zoom.us/j/1" })],
    "different times": [at("Lantern run", "09:00", "10:00"), at("Lantern supper", "19:00", "20:00")],
    "different flights": [at("Flight to Denver (ZZ 123)", "09:00", "12:00"), at("✈ ORD→DEN • ZZ 1234", "11:00", "15:00")],
  };
  for (const [reason, events] of Object.entries(different)) assert.equal(shown(...events).length, 2, reason);
  assert.equal(shown(pairs["a table"][1], { ...pairs["a table"][0], status: "cancelled" })[0].sourceId, pairs["a table"][1].id);
});

test("compact titles lose only empty opening words", () => {
  assert.deepEqual(["The Lantern Room", "Stay at The Harbor Inn", "Reservation at Cafe", "~~The Show~~", "Theory class", "The", "Dinner at The Mill"].map(shortTitle),
    ["Lantern Room", "Harbor Inn", "Cafe", "~~Show~~", "Theory class", "The", "Dinner at The Mill"]);
});

test("year range covers whole weeks and its summary merges, trims and hides spans", () => {
  const range = viewRange("year", "2026-08-12");
  assert.deepEqual(range, { start: "2025-12-29", end: "2027-01-04" });
  const summary = today => {
    const { spans, colors } = yearSummary(normalize([
      allDay("trip", "Coast 2026", "2026-06-06", "2026-06-15"), allDay("again", "coast", "2026-06-07", "2026-06-11"),
      allDay("hotel", "Stay at Harbor Inn", "2026-06-02", "2026-06-07"), allDay("covered", "Stay at Beach House", "2026-06-07", "2026-06-09"),
      allDay("off", "CANCELLED: Lake weekend", "2026-09-05", "2026-09-07"), allDay("chore", "Cancel the newspaper", "2026-09-05", "2026-09-07"),
      timed("struck", "~~Supper~~", "2026-09-10T19:00:00-04:00", "2026-09-10T21:00:00-04:00"),
      allDay("birthday", "Robin Example’s birthday", "2026-04-07"), allDay("born", "Robin Example (1990)", "2026-04-07"), allDay("mine", "My Birthday!", "2026-04-07"), allDay("b", "Pat Example (b1949)", "2026-04-07"),
      allDay("fair", "Street fair", "2026-04-08"), allDay("birthday-2", "Sam Example Birthday", "2026-04-08"),
      timed("party", "Robin’s birthday", "2026-04-09T19:00:00-04:00", "2026-04-09T21:00:00-04:00"),
      timed("late", "Session", "2026-03-01T22:00:00-05:00", "2026-03-02T01:00:00-05:00"),
      timed("two", "Two days", "2026-03-10T12:00:00-04:00", "2026-03-12T12:00:00-04:00"),
    ], [cal], null, range), today);
    return { spans: spans.map(({ title, from, to }) => [title, from, to]), supper: colors.get("2026-09-10"), late: colors.get("2026-03-01"), birthdays: ["07", "08", "09"].map(day => colors.get("2026-04-" + day).length) };
  };
  const before = summary("2026-09-01"), after = summary("2026-12-01");
  assert.deepEqual(before.spans, [
    ["Two days", "2026-03-10", "2026-03-13"], ["Stay at Harbor Inn", "2026-06-02", "2026-06-06"],
    ["Coast 2026", "2026-06-06", "2026-06-15"], ["Cancel the newspaper", "2026-09-05", "2026-09-07"],
  ]);
  assert.deepEqual([before.supper, before.late], [[], ["#abcdef"]]);
  assert.deepEqual(before.birthdays, [0, 1, 1]);
  assert.ok(after.spans.some(([title]) => title === "CANCELLED: Lake weekend"));
  assert.deepEqual(after.supper, ["#abcdef"]);
});

test("only timed events count as appointments, once, on the day they start", () => {
  const range = { start: "2026-03-02", end: "2026-03-05" };
  const groups = normalize([
    allDay("birthday", "Pat Example birthday", "2026-03-02"), allDay("trip", "Coast", "2026-03-02", "2026-03-05"), allDay("titled", "5pm Tea", "2026-03-02"),
    timed("struck", "~~7pm Supper~~", "2026-03-02T19:00:00-05:00", "2026-03-02T21:00:00-05:00"), timed("off", "Cancelled: Swim", "2026-03-02T08:00:00-05:00", "2026-03-02T09:00:00-05:00"),
    timed("late", "Session", "2026-03-02T23:00:00-05:00", "2026-03-03T01:00:00-05:00"), timed("long", "Retreat", "2026-03-03T12:00:00-05:00", "2026-03-04T18:00:00-05:00"),
  ], [cal], null, range);
  assert.deepEqual([...groups.values()].map(events => events.filter(isAppointment).map(event => event.sourceId).sort()), [["late", "titled"], [], []]);
});

test("a day gives each event weight, keeps the order of time, and leaves free hours free", () => {
  const at = (from, to) => ({ from: from * 60, to: to * 60 }), size = (map, { from, to }) => map(to) - map(from);
  const free = elasticDay([]);
  assert.deepEqual([8, 12, 17, 24].map(hour => free(hour * 60)), [0, .25, .5625, 1]);
  const spans = [at(7, 7.5), at(13.5, 13.75), at(14, 15), at(19, 22), at(21, 24)], map = elasticDay(spans);
  assert.equal(map(7 * 60), 0);
  assert.ok(Math.abs(map(1440) - 1) < 1e-9);
  for (let time = 425; time <= 1440; time += 5) assert.ok(map(time) > map(time - 5));
  const [, errand, hour, concert] = spans.map(span => size(map, span));
  assert.ok(errand > size(map, at(15, 16)), "15 minutes with an event outweigh a free hour");
  assert.ok(hour > errand && concert > hour && concert < 3 * hour);
  // Noon and 5 stay where they are on an ordinary day, and move only for a part that is too full to read.
  const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
  close(map(12 * 60), .25);
  close(map(17 * 60), .5625);
  const full = elasticDay([13, 13.5, 14, 14.5, 15, 15.5, 16, 16.5].map(hour => at(hour, hour + .5)));
  assert.ok(full(12 * 60) < .25 && full(17 * 60) > .5625);
});

test("only events at the same time stand side by side", () => {
  const lanes = sideBySide([{ from: 0, to: 60 }, { from: 60, to: 120 }, { from: 90, to: 200 }, { from: 130, to: 150 }, { from: 300, to: 360 }]);
  assert.deepEqual(lanes.map(({ lane, lanes }) => [lane, lanes]), [[0, 1], [0, 2], [1, 2], [0, 2], [0, 1]]);
});
