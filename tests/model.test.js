import test from "node:test";
import assert from "node:assert/strict";
import { addDays, addMonths, bandOf, compactTime, eventColor, localDate, normalize, parseTimePrefix, viewRange, weekStart } from "../calendar-model.js";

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
