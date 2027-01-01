export const bands = [
  { label: "AM", hours: "before noon", endMinutes: 12 * 60 },
  { label: "PM", hours: "noon – 5", endMinutes: 17 * 60 },
  { label: "EVE", hours: "5 – midnight", endMinutes: 24 * 60 },
];

const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", hellip: "…", bull: "•" };
// The words of a description that may be a whole HTML page, as Outlook sends. Only what looks like a tag goes, so an address in angle brackets stays.
export function plainText(source) {
  return source?.replace(/<!--[\s\S]*?(?:-->|$)|<![a-z][^>]*>/gi, "")
    .replace(/<(head|style|script|title)(?=[\s>])[\s\S]*?(?:<\/\1\s*>|$)/gi, " ")
    .replace(/<br\s*\/?>|<\/(?:p|div|li|ul|ol|tr|td|table|blockquote|h[1-6])\s*>/gi, " ")
    .replace(/<\/?[a-z][\w:-]*(?:\s(?:"[^"]*"|'[^']*'|[^<>"'])*)?\/?>/gi, "")
    .replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]+));/gi, (match, decimal, hex, name) => {
      if (name) return entities[name.toLowerCase()] ?? match;
      const code = decimal ? +decimal : parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/\s+/g, " ").trim();
}

const pad = number => String(number).padStart(2, "0");

export function dateKey(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function localDate(key) {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day);
}

export function addDays(key, amount) {
  const date = localDate(key);
  date.setDate(date.getDate() + amount);
  return dateKey(date);
}

export function addMonths(key, amount, desiredDay = localDate(key).getDate()) {
  const date = localDate(key);
  const year = date.getFullYear(), month = date.getMonth() + amount;
  const lastDay = new Date(year, month + 1, 0).getDate();
  return dateKey(new Date(year, month, Math.min(lastDay, desiredDay)));
}

export function weekStart(key) {
  return addDays(key, -((localDate(key).getDay() + 6) % 7));
}

export function viewRange(mode, key) {
  if (mode === "year") {
    const year = key.slice(0, 4);
    return { start: weekStart(year + "-01-01"), end: addDays(weekStart(year + "-12-31"), 7) };
  }
  if (mode === "month") {
    const first = key.slice(0, 8) + "01";
    const next = addMonths(first, 1);
    return { start: weekStart(first), end: addDays(weekStart(addDays(next, -1)), 7) };
  }
  const start = weekStart(key);
  return { start, end: addDays(start, 7) };
}

export function keysBetween(start, end) {
  const keys = [];
  for (let day = start; day < end; day = addDays(day, 1)) keys.push(day);
  return keys;
}

// <shared> with widget/widget.js. Run `npm run widget` after a change.
const clockPrefix = /^(\d{1,2})(?:(:)(\d{2})|(\d{2}))?(\s*\?)?(?:\s*([ap])\.?\s*m\.?)?(\s*\?)?(?=\s|$|[:–—,-])/i;
const dayMinutes = 24 * 60;

function readClock(text) {
  const named = /^(noon|midnight)(\?)?(?=\s|$|[:–—,-])/i.exec(text);
  if (named) return {
    options: [named[1].toLowerCase() === "noon" ? 720 : 0],
    explicit: true, tentative: Boolean(named[2]), rest: text.slice(named[0].length),
  };
  const match = clockPrefix.exec(text);
  if (!match) return null;
  const [, hours, colon, minutes, compact, before, meridiem, after] = match;
  const hour = Number(hours);
  const minute = Number(minutes || compact || 0);
  if (minute > 59 || (meridiem ? hour < 1 || hour > 12 : hour > 23 || compact)) return null;
  const am = (hour % 12) * 60 + minute;
  const options = meridiem ? [am + (meridiem.toLowerCase() === "p" ? 720 : 0)]
    : hour === 0 || hour > 12 || (colon && hours.startsWith("0")) ? [hour * 60 + minute] : [am, am + 720];
  return { options, explicit: Boolean(meridiem || colon), tentative: Boolean(before || after), rest: text.slice(match[0].length) };
}

export function parseTimePrefix(title, reference = 9 * 60) {
  const start = readClock(title.trimStart());
  if (!start) return null;
  const separator = /^\s*(?:[-–—]|to\b)\s*(?=\d|noon\b|midnight\b)/i.exec(start.rest);
  const end = separator ? readClock(start.rest.slice(separator[0].length)) : null;
  const clean = rest => rest.replace(/^\s*[:–—,-]?\s*/, "").trim();
  const distance = value => Math.abs(value - reference);
  if (end && (start.explicit || end.explicit)) {
    const ranges = start.options.flatMap(minutes => end.options.map(last => ({
      minutes, endMinutes: last < minutes ? last + dayMinutes : last,
    })));
    // The shortest valid interval determines an omitted AM/PM. A recorded start
    // breaks ties between two otherwise identical half-day intervals.
    ranges.sort((a, b) => (a.endMinutes - a.minutes) - (b.endMinutes - b.minutes)
      || distance(a.minutes) - distance(b.minutes));
    return { ...ranges[0], tentative: start.tentative || end.tentative, title: clean(end.rest) };
  }
  if (!start.explicit) return null;
  const minutes = start.options.sort((a, b) => distance(a) - distance(b))[0];
  return { minutes, tentative: start.tentative, title: clean(start.rest) };
}
// </shared>

export function compactTime(minutes, tentative = false) {
  const hour = Math.floor(minutes / 60) % 12 || 12;
  return `${hour}${minutes % 60 ? pad(minutes % 60) : ""}${tentative ? "?" : ""}`;
}

// Where a time stands on the page of a day, from 0 to 1. Noon and 5 keep their places, as in Month, and hours stretch between them.
// The start of an event is a fact and its length mostly a guess, so each event weighs its length plus a bit over an hour.
const EVENT_WEIGHT = 72, MORNING = 8 * 60;
const READABLE = .024 / 60; // the least share of the page for a free minute, which leaves an event of an hour 2 lines on a phone
export function elasticDay(spans) {
  const cuts = [...new Set([MORNING, ...bands.map(band => band.endMinutes), ...spans.flatMap(({ from, to }) => [from, to])])].sort((a, b) => a - b);
  const weights = cuts.slice(1).map((to, index) => {
    const from = cuts[index], free = to <= MORNING ? .25 : 1; // The hours before an early event need little room.
    return (to - from) * Math.max(free, ...spans.filter(span => span.from < to && span.to > from).map(span => 1 + EVENT_WEIGHT / (span.to - span.from)));
  });
  const parts = bands.map(({ endMinutes }, index) => {
    const start = index ? bands[index - 1].endMinutes : 0;
    const weight = weights.reduce((sum, weight, index) => cuts[index] >= start && cuts[index] < endMinutes ? sum + weight : sum, 0);
    return { weight, usual: (endMinutes - (start || MORNING)) / (1440 - MORNING), need: weight * READABLE };
  });
  // A part grows only when its events could not be read, and takes that room from the parts that can spare it.
  const over = parts.reduce((sum, { need, usual }) => sum + Math.max(0, need - usual), 0);
  const spare = parts.reduce((sum, { need, usual }) => sum + Math.max(0, usual - need), 0);
  const needs = parts.reduce((sum, { need }) => sum + need, 0);
  for (const part of parts) part.share = over > spare ? part.need / needs : part.need > part.usual ? part.need : part.usual - (over && over * (part.usual - part.need) / spare);
  const sums = [0];
  weights.forEach((weight, index) => { const part = parts[bandOf(cuts[index])]; sums.push(sums.at(-1) + part.share * weight / part.weight); });
  return time => {
    const index = Math.max(1, cuts.findIndex(cut => cut >= time));
    return sums[index - 1] + (sums[index] - sums[index - 1]) * (time - cuts[index - 1]) / (cuts[index] - cuts[index - 1]);
  };
}
// Events at the same time stand side by side, and only they do.
export function sideBySide(spans) {
  const groups = [];
  let end = -1;
  for (const span of [...spans].sort((a, b) => a.from - b.from || b.to - a.to)) {
    if (span.from >= end) groups.push([]);
    const group = groups.at(-1), taken = new Set(group.filter(other => other.to > span.from).map(other => other.lane));
    let lane = 0;
    while (taken.has(lane)) lane++;
    group.push({ ...span, lane });
    end = Math.max(end, span.to);
  }
  return groups.flatMap(group => { const lanes = Math.max(...group.map(({ lane }) => lane)) + 1; return group.map(span => ({ ...span, lanes })); });
}
export const bandOf = minutes => minutes < bands[0].endMinutes ? 0 : minutes < bands[1].endMinutes ? 1 : 2;

export function fullTime(minutes) {
  const hour = Math.floor(minutes / 60) % 12 || 12;
  return `${hour}:${pad(minutes % 60)} ${minutes < 720 ? "AM" : "PM"}`;
}

const clockMinutes = date => date.getHours() * 60 + date.getMinutes();
function atClock(day, minutes) {
  const date = localDate(day);
  date.setHours(Math.floor(minutes / 60), minutes % 60);
  return date;
}
const hex = color => typeof color === "string" && /^#[\da-f]{6}$/i.test(color);

export function eventColor(event, calendar, colors) {
  return [
    event.labelColor,
    colors?.event?.[event.colorId]?.background,
    calendar.backgroundColor,
    colors?.calendar?.[calendar.colorId]?.background,
  ].find(hex) || "#647786";
}

// <shared>
export const plainTitle = title => title.replace(/~~([\s\S]+?)~~/g, "$1");

function birthdayInfo(event) {
  if (!event.allDay || event.continuation) return null;
  const title = plainTitle(event.title);
  const match = /^(.*?)(?:\s+birthday(?:\s+\([^)]*\))?|\s+\((\d{4})\))$/iu.exec(title);
  if (!match) return null;
  const name = match[1].trim().replace(/['’]s$/iu, "");
  if (!/^\p{L}[\p{L}\p{M}.'’ -]*$/u.test(name)) return null;
  const [first, ...rest] = name.split(/\s+/);
  if (/^(birthday|happy)$/iu.test(first)) return null;
  const canonical = word => word.normalize("NFC").toLowerCase().replaceAll("’", "'");
  const given = canonical(first);
  const person = [given === "jen" ? "jennifer" : given, ...rest.map(canonical)].join(" ");
  return { first, year: match[2], key: JSON.stringify([person, title !== event.title]) };
}

// Maps each birthday of a day to its person's group: the shortest first name, and the entries in order. The first one stands for all.
export function birthdayGroups(events) {
  const people = new Map(), groups = new Map();
  for (const event of events) {
    const birthday = birthdayInfo(event);
    if (!birthday) continue;
    const { first, year, key } = birthday, samePerson = people.get(key) || [];
    const matches = samePerson.filter(group => !group.year || !year || group.year === year);
    let [group] = matches;
    if (matches.length !== 1) {
      group = { first, year, events: [] };
      people.set(key, [...samePerson, group]);
    }
    group.year ||= year;
    if (first.length < group.first.length) group.first = first;
    group.events.push(event);
    groups.set(event, group);
  }
  return groups;
}
// </shared>

const lasting = event => event.allDay
  ? event.end?.date > addDays(event.first, 1)
  : Date.parse(event.displayEnd) - Date.parse(event.displayStart) >= dayMinutes * 60000;
// Something with a time, on the day it starts. All-day entries, trips, cancelled events and what continues from the day before do not count.
export const isAppointment = event => !event.allDay && !event.continuation && !lasting(event) && !cancelled(event.title);
const nextDay = event => !lasting(event) ? addDays(event.first, 1)
  : event.allDay ? event.end.date : addDays(dateKey(new Date(Date.parse(event.displayEnd) - 1)), 1);
const cancelled = title => /^~~[\s\S]+~~$|^\W*(?:cancell?ed|not going)\b/i.test(title);
const booking = /^Stay at /;
const isBirthday = event => event.allDay && (/\b(?:birthday|bday)\b(?! party)|\(b\.? ?\d{4}\)/i.test(event.title) || Boolean(birthdayInfo(event)));

// What the year shows: titled spans for events that last, and the other events' colors by day.
export function yearSummary(groups, today) {
  const events = new Map([...groups.values()].flat().map(event => [event.id, event]));
  const shown = [...events.values()]
    .map(event => ({ event, title: event.title, from: event.first, to: nextDay(event) }))
    .filter(({ title, to }) => to <= today || !cancelled(title));
  const long = shown.filter(({ event }) => lasting(event));
  const spans = long.filter(({ title }) => !booking.test(title));
  // Gmail adds a booking beside the trip it belongs to, so a booking takes only the days nothing else explains.
  for (const stay of long.filter(({ title }) => booking.test(title))) {
    const runs = [];
    for (const day of keysBetween(stay.from, stay.to)) {
      if (spans.some(({ from, to }) => day >= from && day < to)) continue;
      if (runs.at(-1)?.to === day) runs.at(-1).to = addDays(day, 1);
      else runs.push({ ...stay, title: "", from: day, to: addDays(day, 1) });
    }
    const length = run => keysBetween(run.from, run.to).length;
    const main = runs.reduce((best, run) => best && length(best) >= length(run) ? best : run, null);
    if (main) main.title = stay.title;
    spans.push(...runs);
  }
  const brief = new Set(shown.filter(({ event }) => !lasting(event) && !isBirthday(event)).map(({ event }) => event.id));
  const colors = new Map([...groups].map(([day, list]) =>
    [day, [...new Set(list.filter(({ id }) => brief.has(id)).map(({ color }) => color))]]));
  const members = new Map([...groups].map(([day, list]) => [day, list.filter(({ id }) => brief.has(id)).map(({ id, color }) => ({ id, color }))]));
  return { members, spans: spans.sort((a, b) => a.from.localeCompare(b.from) || b.to.localeCompare(a.to)), colors };
}

// <shared>
// Words that many unrelated events share, so they say nothing about which event this is.
const DULL = new Set(("the and for with from our stay reservation flight train trip breakfast brunch lunch dinner supper coffee drinks call meeting meet chat "
  + "visit visiting appointment birthday bday party concert rehearsal lesson session festival music chamber quartet quartets weekend weekly min minutes pick pickup drop").split(" "));
const nameKey = title => title.toLowerCase().replace(/\s*\b20\d\d\W*$/, "").replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const telling = title => new Set((title.replace(/['’]s\b/gi, "").toLowerCase().match(/\p{L}{3,}/gu) || []).filter(word => !DULL.has(word)));
const onlinePlace = /https?:|zoom|google meet|teams/i, personal = /birthday|anniversary|\(\d{4}\)\s*$/i;
const within = (a, b) => ` ${b} `.includes(` ${a} `) || ` ${a} `.includes(` ${b} `);

function samePlace(a, b) {
  if (!a || !b || onlinePlace.test(a + b)) return false;
  const [x, y] = [a, b].map(nameKey);
  return x === y || x.includes(" ") && y.includes(" ") && within(x, y);
}

// Each item has a title, start and end in ms, and maybe allDay, place and label. Starts are the ones shown, so a title's time counts.
function isDuplicate(a, b) {
  if (a.start !== b.start && !(a.start < b.end && b.start < a.end)) return false;
  if (a.allDay && b.allDay && (personal.test(a.title) || personal.test(b.title))) return false;
  const [x, y] = [a, b].map(item => telling(item.title));
  const shared = [...x].filter(word => y.has(word)).length, smaller = Math.min(x.size, y.size);
  if (a.start === b.start && !a.allDay === !b.allDay) {
    if (samePlace(a.place, b.place) || shared && 2 * shared >= smaller) return true;
    if (a.end === b.end && [a, b].every(({ title }) => title.startsWith("Stay at "))) return true;
  }
  const [name, other] = [a, b].map(({ title }) => nameKey(title.replace(/^Reservation at (.+?)( - [^-]+)?$/, "$1")));
  if (name && name === other && [a, b].every(({ start, end }) => end - start > 90000000)) return true;
  if ([a, b].some(({ title }) => title.startsWith("Reservation at ")) && Math.min(name.length, other.length) > 3 && within(name, other)) return true;
  if ([a, b].every(({ title }) => /✈|\bflight\b/i.test(title))) {
    const [flights, others] = [a, b].map(({ title }) => (title.match(/\d{2,4}/g) || []).map(Number));
    const [city, otherCity] = [a, b].map(({ title }) => /^Flight to (.+) \(/.exec(title)?.[1]);
    if (flights.some(number => others.includes(number)) || city && city === otherCity) return true;
  }
  return !a.allDay && !b.allDay && Math.abs(a.start - b.start) <= 900000 && shared > 1 && shared === smaller;
}

// Maps each repeated item to the one that stands for it: the owner's before Gmail's, then a labeled, longer or placed one.
export function findDuplicates(items) {
  const automatic = ({ title }) => /^(?:(?:Flight|Train) to|(?:Reservation|Stay) at) /.test(title);
  const ranks = [item => !automatic(item), item => Boolean(item.label), item => item.end - item.start, item => Boolean(item.place), item => item.title.length];
  const ranked = [...items].sort((a, b) => ranks.reduce((order, rank) => order || rank(b) - rank(a), 0));
  const stands = new Map();
  for (const [index, item] of ranked.entries()) {
    const twin = ranked.slice(0, index).find(earlier => isDuplicate(item, earlier));
    if (twin) stands.set(item, stands.get(twin) || twin);
  }
  return stands;
}

// Compact views drop opening words that carry nothing. Details keep the whole title.
export const shortTitle = title => title.replace(/^(~~)?(?:(?:stay|reservation) at )?(?:the )?(?=\S)/i, "$1");
// </shared>

export function normalize(events, calendars, colors, range) {
  const byId = new Map(calendars.map(calendar => [calendar.id, calendar]));
  const groups = new Map(keysBetween(range.start, range.end).map(day => [day, []]));
  const distinct = new Map();
  for (const event of events) {
    if (event.id && byId.has(event.calendarId)) distinct.set(JSON.stringify([event.calendarId, event.id]), event);
  }
  const items = [];
  for (const [id, event] of distinct) {
    const attending = event.attendees?.find(person => person.self);
    if (event.status === "cancelled" || attending?.responseStatus === "declined") continue;
    const calendar = byId.get(event.calendarId);
    const originalTitle = event.summary?.trim() || "(Untitled event)";
    const isDate = Boolean(event.start?.date);
    const recordedStart = isDate ? null : new Date(event.start?.dateTime);
    const rawEnd = isDate ? null : new Date(event.end?.dateTime);
    if (!isDate && !Number.isFinite(+recordedStart)) continue;
    const recordedEnd = rawEnd > recordedStart ? rawEnd : null;
    const first = isDate ? event.start.date : dateKey(recordedStart);
    const next = addDays(first, 1);
    const recordedMinutes = isDate ? undefined : clockMinutes(recordedStart);
    const struck = /^~~([\s\S]+?)~~$/.exec(originalTitle);
    const parsed = !isDate || (event.end?.date || next) === next
      ? parseTimePrefix(struck?.[1] ?? originalTitle, recordedMinutes) : null;
    const inferred = isDate && Boolean(parsed);
    const allDay = isDate && !inferred;
    const minutes = parsed?.minutes ?? recordedMinutes;
    let shownStart = recordedStart;
    let shownEnd = recordedEnd;
    if (parsed && (inferred || minutes !== recordedMinutes)) {
      shownStart = atClock(first, minutes);
      // A title with only a start time keeps a timed event's recorded duration.
      shownEnd = shownEnd ? new Date(+shownStart + (+recordedEnd - +recordedStart)) : null;
    }
    if (parsed?.endMinutes != null) shownEnd = atClock(first, parsed.endMinutes);
    const until = allDay ? (event.end?.date || next)
      : shownEnd > shownStart ? addDays(dateKey(new Date(+shownEnd - 1)), 1) : next;
    const parsedTitle = parsed?.title || "(Untitled event)";
    const title = !parsed ? originalTitle : struck ? `~~${parsedTitle}~~` : parsedTitle;
    const titleTime = Boolean(parsed && (inferred || +shownStart !== +recordedStart || +shownEnd !== +recordedEnd));
    const tentative = event.status === "tentative" || attending?.responseStatus === "tentative" || Boolean(parsed?.tentative);
    const base = {
      id, calendarId: event.calendarId, title, originalTitle, tentative, inferred, minutes, first,
      sourceId: event.id, etag: event.etag, labelId: event.eventLabelId,
      colorEditable: Boolean(event.etag && !event.locked && (!event.eventType || event.eventType === "default")),
      recurring: Boolean(event.recurringEventId),
      start: event.start, end: event.end, allDay, titleTime,
      displayStart: shownStart?.toISOString(), displayEnd: shownEnd?.toISOString(),
      titleEndMinutes: parsed?.endMinutes,
      color: eventColor(event, calendar, colors), calendar: calendar.summaryOverride || calendar.summary || "Calendar",
      location: event.location, description: event.description, link: event.htmlLink,
    };
    items.push({
      base, first, until, title: title.replaceAll("~~", ""), allDay, place: event.location, label: event.eventLabelId,
      start: +(allDay ? localDate(first) : shownStart), end: +(allDay ? localDate(until) : shownEnd || shownStart),
    });
  }
  const duplicates = findDuplicates(items);
  for (const [{ base }, { base: shown }] of duplicates) (shown.copies ||= []).push(base);
  for (const item of items) {
    if (duplicates.has(item)) continue;
    const { base, first, until } = item;
    const start = first < range.start ? range.start : first;
    const end = until > range.end ? range.end : until;
    for (const day of keysBetween(start, end)) {
      const continuation = day !== first;
      groups.get(day).push({ ...base, continuation, band: base.allDay ? -1 : continuation ? 0 : bandOf(base.minutes) });
    }
  }
  for (const group of groups.values()) {
    group.sort((a, b) => a.band - b.band
      || Number(b.continuation) - Number(a.continuation)
      || (a.minutes ?? 0) - (b.minutes ?? 0)
      || a.id.localeCompare(b.id));
  }
  return groups;
}
