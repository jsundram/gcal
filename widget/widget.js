// gcal's day view: what is left of today. The arrows go to the days ahead.
// Title times, birthdays, strikes and duplicates come from calendar-model.js in jsundram/gcal; `npm run widget` there copies them in.
const API = "https://mini.tail8b0808.ts.net/gcal/api/", DAY = 86400000, HOUR = 3600000, EVERY = 30, DAYS = 7, KEEP = 60;
const FULL = { maxWidth: "infinity", maxHeight: "infinity" }, LEFT = { maxWidth: "infinity", frameAlign: "leading" }, P = { privacy: true };
const ground = { light: "#D9DCD6", dark: "#0C0D0E" }, head = { light: "#FDFCFA", dark: "#26292C" }, ink = { light: "#202629", dark: "#EFF2EF" }, muted = { light: "#5B666B", dark: "#ADB7B8" };
const accent = { light: "#255B87", dark: "#A4C8E9" };

// A label's color shows exactly as the calendar gives it, never mixed or dimmed. The words on it turn dark or white instead.
const lum = c => [1, 3, 5].reduce((n, i, j) => { const v = parseInt(c.slice(i, i + 2), 16) / 255; return n + [0.2126, 0.7152, 0.0722][j] * (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); }, 0);
const inkOn = c => (lum(c) > 0.19 ? "#14181A" : "#FFFFFF");

// <shared> Made from calendar-model.js by scripts/widget-rules.mjs. Change it there.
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

function parseTimePrefix(title, reference = 9 * 60) {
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

const plainTitle = title => title.replace(/~~([\s\S]+?)~~/g, "$1");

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
function birthdayGroups(events) {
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
function findDuplicates(items) {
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
const shortTitle = title => title.replace(/^(~~)?(?:(?:stay|reservation) at )?(?:the )?(?=\S)/i, "$1");
// </shared>

// Days are whole numbers in the iPhone's own zone, as in the app.
const dayOf = ms => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY; };
const dateDay = date => Date.parse(date + "T00:00Z") / DAY;
const atClock = (day, minutes = 0) => { const d = new Date(day * DAY); return +new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, minutes); };
const say = (day, locale, options) => new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(day * DAY);
const plainText = s => String(s ?? "").replace(/<br\s*\/?>|<\/p>/gi, " ").replace(/<\/?[a-z][\w:-]*(?:\s[^<>]*)?\/?>/gi, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim().slice(0, 240);

// One event as shown: d first day, u day after the last, a and b its times in ms (none for all day).
const normalize = e => {
  const isDate = !!e?.start?.date, from = Date.parse(e?.start?.dateTime), to = Date.parse(e?.end?.dateTime);
  if (!isDate && !(from > 0) || e.status === "cancelled" || e.reply === "declined") return null;
  const raw = String(e.summary ?? "").trim() || "(Untitled event)", struck = /^~~([\s\S]+?)~~$/.exec(raw), plain = struck?.[1] ?? raw;
  const d = isDate ? dateDay(e.start.date) : dayOf(from), until = isDate && e.end?.date ? dateDay(e.end.date) : d + 1, clock = new Date(from);
  const parsed = !isDate || until === d + 1 ? parseTimePrefix(plain, isDate ? undefined : clock.getHours() * 60 + clock.getMinutes()) : null;
  const base = { d, x: !!struck, q: e.status === "tentative" || e.reply === "tentative" || !!parsed?.tentative, c: /^#[\da-f]{6}$/i.test(e.color) ? e.color : "#647786", l: String(e.location ?? "").split(/[\n,]/)[0].slice(0, 60), i: e.id, k: e.calendarId, g: e.etag, s: e.labelId, w: !!e.editable, m: plainText(e.description) };
  const t = plainTitle(parsed ? parsed.title || "(Untitled event)" : plain).replace(/\s+/g, " ").slice(0, 120);
  if (isDate && !parsed) return { ...base, t, u: Math.max(until, d + 1) };
  const a = parsed ? atClock(d, parsed.minutes) : from, b = parsed?.endMinutes != null ? atClock(d, parsed.endMinutes) : to > from ? a + to - from : a;
  if (parsed) base.o = isDate ? [] : [from, to];
  return { ...base, t, a, b, u: Math.max(dayOf(Math.max(a, b - 1)), d) + 1 };
};
const rowsOf = d => {
  if (!Array.isArray(d?.events)) throw new Error("the mini gave another shape");
  const items = d.events.map(raw => ({ raw, e: normalize(raw) })).filter(({ e }) => e)
    .map(({ raw, e }) => ({ e, title: e.a == null ? String(raw.summary ?? "").trim() : e.t, allDay: e.a == null, place: raw.location, label: e.s, start: e.a ?? atClock(e.d), end: e.a == null ? atClock(e.u) : e.b }));
  const repeated = findDuplicates(items), days = new Map(items.map(({ e }) => [e.d, items.filter(item => item.e.d === e.d && !repeated.has(item))]));
  const birthdays = new Map([...days.values()].flatMap(list => [...birthdayGroups(list)]));
  return items.filter(item => !repeated.has(item) && (birthdays.get(item)?.events[0] ?? item) === item)
    .map(item => ({ ...item.e, t: birthdays.has(item) ? birthdays.get(item).first + " 🧁" : shortTitle(item.e.t) }));
};
const ends = e => (e.a == null ? atClock(e.u) : e.b > e.a ? e.b : e.a + HOUR);
// An event over days, such as a trip. It stands on its first day; after that it is no news, and today shows only its initial.
const isLong = e => e.u - e.d > 1 && (e.a == null || e.b - e.a >= 0.75 * DAY);
const isOver = (e, day, now) => e.a != null && !isLong(e) && e.d === day && ends(e) <= now;
// Each event stands once, on its first day that is not over: all day first, then by the clock.
const agenda = (events, now) => {
  const today = dayOf(now), days = new Map([[today, []]]);
  for (const e of events) if (ends(e) > now) { const on = Math.max(today, e.d); days.set(on, [...(days.get(on) ?? []), e]); }
  return [...days].sort(([a], [b]) => a - b).map(([day, list]) => ({ day, list: list.sort((a, b) => (a.a ?? 0) - (b.a ?? 0)) }));
};

const LINE = 16, EDGE = 8, TOP = 36, t = (s, o) => Text(String(s), { font: 13, weight: "semibold", color: ink, lineLimit: 1, ...o });
// The widths of letters in shares of the font size, a little wide, so that a title is never cut for want of a line.
const em = word => [...word].reduce((n, c) => n + (/[iljI|.,:;'’!()]/.test(c) ? 0.31 : /[ftr\-–"]/.test(c) ? 0.43 : /[mwMW]/.test(c) ? 0.92 : /[A-Z0-9&]/.test(c) ? 0.72 : /[\u0000-\u024F]/.test(c) ? 0.62 : 1.3), 0);
const linesOf = (s, width, font) => { let n = 1, x = 0; for (const word of s.split(" ")) { const w = em(word) * font; if (x && x + w > width) { n++; x = 0; } x += w + 0.29 * font; if (w > width) n += Math.floor(w / width); } return n; };
const clockOf = (ms, ctx) => {
  const d = new Date(ms), h = d.getHours(), m = String(d.getMinutes()).padStart(2, "0");
  return (ctx.units.hours === 24 ? h + ":" + m : (h % 12 || 12) + (+m ? m : "") + (h < 12 ? "a" : "p"));
};
const timeOf = (e, ctx) => (e.a == null ? "" : e.a <= ctx.now ? "Now" : clockOf(e.a, ctx) + (e.q ? "?" : ""));
const timeWidth = (s, font) => (s && [...s].reduce((n, c) => n + (c === ":" ? 5 : /[Nw]/.test(c) ? 11 : 8.6), 4) * font / 13);
const lasts = e => { const m = Math.round((e.b - e.a) / 60000); return [m >= 60 && Math.floor(m / 60) + "h", m % 60 && m % 60 + "m"].filter(Boolean).join(" "); };

// How a page can draw its events, best first: with time and place below the name, with the time, or on 1 line. All events of a page look alike, and their height says how long they last.
const PAD = 20 - EDGE, GAP = 2, CUT = 4, ROUND = 22, SHRINK = 0.9, AIR = [4], TIGHT = [4, 2];
const looks = (big, small) => [{ ...big, sub: true, place: true, pads: AIR }, { ...big, sub: true, pads: AIR }, { ...small, sub: true, pads: AIR }, { ...small, pads: TIGHT },
  // The day matters more than a whole name: before an event goes to another page, names shrink and lose lines.
  { ...small, sub: true, pads: AIR, cap: 2 }, { ...small, pads: [2, 1], cap: 2 }, { ...small, pads: [2, 1], cap: 1 }];
const DENSE = { font: 13, line: 16, up: { font: 17, line: 21 }, looks: looks({ font: 15, line: 19 }, { font: 13, line: 16 }) }, ROOMY = { font: 15, line: 19, up: { font: 20, line: 25 }, looks: looks({ font: 17, line: 21 }, { font: 15, line: 19 }) };
// Free time cuts the day. Events that follow each other at once touch.
const isFree = (e, next) => (e.a == null ? next.a != null : ends(e) < next.a - HOUR / 12);
const fit = (ctx, events, width, room, k) => {
  const wide = k.sub ? 0 : Math.max(0, ...events.map(e => timeWidth(timeOf(e, ctx), k.font)));
  const rows = events.map((e, i) => {
    // The letters are reckoned a little wide, and the name can shrink by as much.
    const lines = Math.min(linesOf(e.t, (width - PAD - 8 - (e.a == null ? 0 : wide)) / (k.cap ? 0.75 : SHRINK), k.font), k.cap ?? 4), sub = k.sub && (e.a != null || isLong(e)), place = k.place && e.l;
    const span = e.a == null || isLong(e) ? 0 : e.b - e.a;
    return { e, k, lines, sub, place, span, width, cut: i && isFree(events[i - 1], e) ? CUT : 0, h: (lines * k.line + (sub ? LINE : 0) + (place ? LINE : 0) + k.pad) };
  });
  // An event starts from the height that its words need, but none stands taller than one that lasts longer.
  for (const r of rows) if (r.span) r.h = Math.max(...rows.filter(o => o.span && o.span <= r.span).map(o => o.h));
  let used = 0, n = 0;
  while (n < rows.length && used + rows[n].cut + rows[n].h <= room) used += rows[n].cut + rows[n++].h;
  // A time that did not make the page does not widen its column.
  return n && n < rows.length ? { ...fit(ctx, events.slice(0, n), width, room, k), n } : { rows: rows.slice(0, n), n, wide };
};
// Then each grows with the time that it lasts, on a page 14 hours high, as far as there is room. One scale holds for all columns.
const grow = (views, room) => {
  const more = r => r.span / HOUR * room / 14, sum = (rows, f) => rows.reduce((n, r) => n + f(r), 0);
  const scale = Math.min(1, ...views.map(({ rows }) => (room - sum(rows, r => r.cut + r.h)) / (sum(rows, more) || 1)));
  return views.map(v => ({ ...v, rows: v.rows.map(r => ({ ...r, h: r.h + Math.floor(more(r) * scale) })) }));
};
// The room that is left says when: 8 in the morning is the top of the page, 10 at night its foot. The order holds, and nothing falls off.
const spread = (rows, room) => {
  let y = 0, after = rows.reduce((n, r) => n + r.cut + r.h, 0);
  return rows.map((r, i) => {
    const d = new Date(r.e.a), hour = r.e.a == null || r.e.d < dayOf(r.e.a) ? 0 : d.getHours() + d.getMinutes() / 60;
    after -= r.cut;
    const top = i && !r.cut ? y : Math.max(y + r.cut, Math.min(Math.round((room - r.h) * Math.min(1, Math.max(0, (hour - 8) / 14))), room - after)), before = top - y;
    y = top + r.h;
    after -= r.h;
    return { ...r, before };
  });
};
// Every event is drawn alike: its name, and lighter the rest, on a band of its label's color.
const strip = (ctx, { e, k, h, lines, sub, place, width, low = 0 }, wide) => {
  const on = e.a != null && !e.x && e.a <= ctx.now, end = isLong(e) ? say(e.u - 1, ctx.locale, { weekday: "short" }) : clockOf(e.b, ctx), color = inkOn(e.c);
  const [when, long] = e.a == null ? ["to " + end] : on ? ["Now" + (e.b > e.a ? " until " + end : "")] : [timeOf(e, ctx), isLong(e) ? "to " + end : lasts(e)];
  const small = (s, now) => t(s, { ...P, weight: now ? "semibold" : "regular", color, height: LINE, ...LEFT });
  // The words stand in the middle, so a name that needs a line less than reckoned leaves no hole.
  return HStack({ align: "center", spacing: 0, height: h, offset: { x: 0, y: low }, ...LEFT },
    HStack({ align: "top", spacing: 0, padding: { leading: PAD, trailing: 8 }, width, frameAlign: "leading" },
      sub || e.a == null ? null : t(timeOf(e, ctx), { font: k.font, height: k.line, weight: on ? "semibold" : "regular", color, width: wide, frameAlign: "leading", monospacedDigit: true }),
      VStack({ align: "leading", spacing: 0, ...LEFT },
        t(e.t, { ...P, font: k.font, weight: "medium", strikethrough: e.x, lineLimit: lines, minScale: k.cap ? 0.75 : SHRINK, textAlign: "leading", color, ...LEFT }),
        sub ? HStack({ spacing: 0, padding: { trailing: 4 }, ...LEFT }, small(when, on), long ? t(long, { weight: "regular", color, height: LINE, fixedSize: true }) : null) : null,
        place ? small(place) : null)));
};
const dayName = (ctx, day, long) => (long ? say(day, ctx.locale, { weekday: "long", month: "short", day: "numeric" }) : say(day, ctx.locale, { weekday: "short" }) + " " + say(day, ctx.locale, { day: "numeric" }));
// The date of the page leads, as large as the line of the arrows lets it. Today says no more than its weekday, unless it is clear.
// A tap on a date loads the calendar again, which also leads back to today. In small it is the only way.
const reload = (ctx, day, props, ...parts) => Button({ action: "refresh", ...props, label: dayName(ctx, day, true) + ", refresh" }, ...parts);
const pageName = (ctx, { day, list }) => {
  const today = dayOf(ctx.now), small = ["small", "medium"].includes(ctx.family), n = list.length;
  const about = day === today ? (n ? null : "Clear") : small ? say(day, ctx.locale, { month: "short" }) : (day === today + 1 ? "Tomorrow" : say(day, ctx.locale, { month: "long" })) + " · " + n + (n > 1 ? " events" : " event");
  return [t(say(day, ctx.locale, { day: "numeric" }), { font: 28, weight: "light", fixedSize: true }),
    VStack({ align: "leading", spacing: 0, ...LEFT }, t(say(day, ctx.locale, { weekday: small ? "short" : "long" }), { color: day === today ? accent : ink, height: LINE, minScale: 0.8, ...LEFT }), about && t(about, { weight: "regular", color: muted, height: LINE, minScale: 0.8, ...LEFT }))];
};

// A tap needs 32 points. A thinner row borrows them from the free time around it, then from a neighbor that keeps 32 itself and all its words.
// Only rows with no such neighbor share a tap, which opens the first of them; the arrow there goes on to the next.
const TAP = 32, spare = r => Math.max(0, Math.floor(Math.min(r.h - TAP, (r.h - r.lines * r.k.line - (r.sub ? LINE : 0) - (r.place ? LINE : 0)) / 2)));
const areas = rows => {
  let y = 0;
  const list = rows.map(r => { const top = y + r.before; y = top + r.h; return { rows: [{ ...r, top }], from: top, to: y, give: spare(r) }; });
  list.forEach((a, i) => {
    const after = list[i + 1], before = list[i - 1], lack = () => Math.max(0, TAP - a.to + a.from);
    const lends = o => (o ? Math.min(o.give, Math.max(0, o.to - o.from - TAP)) : 0), below = lends(after), above = lends(before);
    if (after) a.to += Math.min(lack(), after.from - a.to);
    a.from -= Math.min(lack(), a.from - (before?.to ?? 0));
    if (after && below) { a.to += Math.min(lack(), after.from - a.to + below); after.from = Math.max(after.from, a.to); }
    if (before && above) { a.from -= Math.min(lack(), a.from - before.to + above); before.to = Math.min(before.to, a.from); }
  });
  const joined = [], thin = a => a && a.to - a.from < TAP, join = (a, b) => { a.rows.push(...b.rows); a.to = b.to; };
  for (const a of list) if (thin(joined.at(-1))) join(joined.at(-1), a); else joined.push(a);
  if (joined.length > 1 && thin(joined.at(-1))) { const last = joined.pop(); join(joined.at(-1), last); }
  return joined;
};
const taps = (ctx, rows, wide) => {
  let y = 0;
  // The heights are fixed: iOS squeezes flexible ones to an equal share of the page, and names run into each other.
  return areas(rows).map(a => {
    const gap = a.from - y, height = Math.max(TAP, a.to - a.from);
    let at = a.from;
    y = a.from + height;
    return VStack({ padding: { top: gap }, ...LEFT }, Button({ action: "open", args: { n: ctx.state.events.indexOf(a.rows[0].e) }, height, ...LEFT }, VStack({ align: "leading", spacing: 0, height, maxWidth: "infinity", frameAlign: "topLeading" }, a.rows.map(r => {
      // What a row gives away is cut from its tap, while its words stay in the middle of its band.
      const over = Math.max(0, a.from - r.top), under = Math.max(0, r.top + r.h - a.to), top = Math.max(r.top, a.from) - at;
      at = Math.max(r.top, a.from) + r.h - over - under;
      return VStack({ padding: { top }, ...LEFT }, strip(ctx, { ...r, h: r.h - over - under, low: (r.low ?? 0) + (under - over) / 2 }, wide));
    }))));
  });
};
// A shape as wide as its room, round at the top, at the foot or both, with the curve of the widget's own corners.
const shape = (w, h, top, foot, fill) => {
  if (!top && !foot) return Rectangle({ width: w, height: h, fill, ...P });
  const R = Math.min(ROUND, top && foot ? h / 2 : h), x = n => n / w, y = n => n / h, arc = (cx, cy, from) => ["A", x(cx), y(cy), R / Math.min(w, h), from, from + 90];
  return Path({ width: w, height: h, fill, ...P, d: [...(top ? [["M", 0, y(R)], arc(R, R, 180), ["L", x(w - R), 0], arc(w - R, R, 270)] : [["M", 0, 0], ["L", 1, 0]]),
    ...(foot ? [["L", 1, y(h - R)], arc(w - R, h - R, 0), ["L", x(R), 1], arc(R, h - R, 90)] : [["L", 1, 1], ["L", 0, 1]]), ["Z"]] });
};
// A day is 1 shape: round where its events begin and end, straight where free time cuts it or where a part of it is over. The shape runs to the edges of the widget, which cuts its corners; words and taps stay inside, so it lies under them. An event that ends near the foot runs on to it.
const footOf = (rows, room) => { const left = room - rows.reduce((n, r) => n + r.before + r.h, 0); return left <= PAD ? left + EDGE : 0; };
const bands = (rows, width, room, begin, end) => {
  const extra = footOf(rows, room);
  return VStack({ align: "leading", spacing: 0 }, rows.map((r, i) => {
    const last = i === rows.length - 1, foot = last && extra > 0;
    return VStack({ padding: { top: r.before } }, ZStack({ align: "top" }, shape(width, r.h + (foot ? extra : 0), begin && !i, end && last && !foot, r.e.c),
      i && !r.before ? Rectangle({ width, height: 0.75, fill: { color: inkOn(r.e.c), opacity: 0.35 } }) : null));
  }));
};
// The header is a shape too. The widget's own corners are its top. What it shows stands a little above the middle of the taps, which must keep clear of the edge.
const UP = { offset: { x: 0, y: -2 } };
const header = (W, height, ...parts) => ZStack({ align: "bottom", width: W, height: EDGE + height }, shape(W, EDGE + height, false, true, head), HStack({ height, spacing: 0, padding: { horizontal: EDGE }, ...LEFT }, parts));
const chunk = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
// The calendar's labels, as in the app: names first, then plain colors.
const labelsOf = (ctx, e) => (e.w ? ctx.state.labels?.[e.k] ?? [] : []);
const swatch = (e, l, width, text) => {
  const on = l.i === e.s;
  return Button({ action: "paint", args: { label: l.i }, width, height: 32, background: l.c, cornerRadius: 8, border: { color: on ? ink : l.c, width: 2 }, label: (l.n || "Color " + l.c) + (on ? ", chosen" : "") },
    text ? t(text, { color: inkOn(l.c), minScale: 0.7, padding: { horizontal: 3 } }) : on ? Icon("check", { font: 15, style: "bold", color: inkOn(l.c), label: "Chosen" }) : Rectangle({ fill: l.c, width: 12, height: 12 }));
};
const choices = (ctx, e, width) => {
  const all = labelsOf(ctx, e), named = all.filter(l => l.n), wide = Math.max(3, Math.floor((width + 8) / 84));
  return [...chunk(named, Math.ceil(named.length / Math.ceil(named.length / wide)) || 1), ...chunk(all.filter(l => !l.n), Math.floor((width + 8) / 40))].slice(0, 6)
    .map(row => HStack({ spacing: 8, height: 32, ...LEFT }, row.map(l => swatch(e, l, l.n ? (width - 8 * (row.length - 1)) / row.length : 32, l.n))));
};
// The small sizes have squares, with the first letters of a name. The dots lead to the squares that did not fit.
const TILE = 38, tool = (icon, n, label, action = "more") => Button({ action, args: { n }, width: 32, height: 32, background: { light: "#E4E7E4", dark: "#33393B" }, cornerRadius: 8, label }, Icon(icon, { font: 17, style: "bold", color: ink, label }));
const tiles = (cells, per) => VStack({ align: "leading", spacing: 6 }, chunk(cells, per).map(row => HStack({ spacing: 6, height: 32 }, row)));
const square = e => l => swatch(e, l, 32, [...l.n].slice(0, 2).join(""));
const someTiles = (ctx, e, per, rows) => {
  const all = labelsOf(ctx, e), room = per * rows;
  return tiles(all.length > room ? [...all.slice(0, room - 1).map(square(e)), tool("dots-three", 0, "All colors")] : all.map(square(e)), per);
};
const allTiles = (ctx, e, n) => {
  const all = labelsOf(ctx, e), per = Math.floor((ctx.width - 2 * EDGE + 6) / TILE), room = per * Math.floor((ctx.height - 2 * EDGE + 6) / TILE), size = all.length > room - 1 ? room - 2 : room - 1;
  return VStack({ align: "leading", padding: EDGE, ...FULL, frameAlign: "topLeading" }, tiles([n ? tool("caret-left", n - 1, "Back") : tool("caret-left", undefined, "Back", "less"), ...all.slice(n * size, (n + 1) * size).map(square(e)), all.length > (n + 1) * size ? tool("caret-right", n + 1, "More colors") : null].filter(Boolean), per));
};
const range = (ctx, a, b) => clockOf(a, ctx) + (b > a ? "–" + clockOf(b, ctx) : "");
const detail = (ctx, e, following) => {
  const { width: W, height: H, family: f } = ctx, small = f === "small", medium = f === "medium", wide = f === "extraWide", big = H > 200, full = W - 2 * EDGE, date = day => say(day, ctx.locale, { month: "short", day: "numeric" });
  const has = labelsOf(ctx, e).length > 0, w = has && medium ? full - 5 * TILE - 2 : has && wide ? (full - EDGE) / 2 : full, picks = has && big ? choices(ctx, e, w) : [], fore = inkOn(e.c);
  // The small size has 2 rows of colors, so there the time moves up beside the day.
  const tight = small && has, h = tight ? 36 : H - 2 * EDGE - 36 - (wide ? 0 : picks.length * 40);
  const inner = w - PAD - 8, pad = big ? 12 : tight ? 2 : 3, roomy = !big && !tight && linesOf(e.t, inner, DENSE.up.font) * DENSE.up.line + LINE <= h - 2 * pad, { font: size, line: step } = big ? ROOMY.up : roomy ? DENSE.up : DENSE;
  const facts = [e.a == null || isLong(e) ? (e.u - e.d > 1 ? date(e.d) + " – " + date(e.u - 1) : "All day") : range(ctx, e.a, e.b), e.q && "Tentative", e.l, e.o && "Google: " + (e.o.length ? range(ctx, ...e.o) : "all day")].filter(Boolean);
  const need = Math.min(linesOf(e.t, inner, size), Math.max(1, Math.floor((h - 2 * pad - (tight ? 0 : LINE)) / step)), 4), shown = tight ? [] : facts.slice(0, Math.max(1, Math.floor((h - 2 * pad - need * step) / LINE)));
  // Notes show whole or not at all.
  const notes = e.m ? linesOf(e.m, inner, 13) : 0, spare = notes * LINE + 8 <= h - 2 * pad - need * step - shown.length * LINE ? notes : 0;
  const tall = 2 * pad + need * step + shown.length * LINE + (spare ? spare * LINE + 8 : 0);
  const beside = medium || wide, foot = beside || !has, cardW = (beside && has ? w : full + EDGE) + EDGE, cardH = (big && !foot ? tall : h) + (foot ? EDGE : 0);
  const card = ZStack({ align: "topLeading" }, shape(cardW, cardH, true, !foot, e.c), VStack({ align: "leading", spacing: 0, padding: { top: pad, bottom: pad + (foot ? EDGE : 0), leading: PAD + EDGE, trailing: 8 }, width: cardW, height: cardH, frameAlign: "leading" },
    t(e.t, { ...P, font: size, weight: "semibold", color: fore, strikethrough: e.x, lineLimit: need, height: need * step, ...(tight ? { minScale: 0.7 } : {}), textAlign: "leading", maxWidth: "infinity", frameAlign: "topLeading" }),
    shown.map((s, i) => t(s, { ...P, color: fore, weight: i ? "regular" : "medium", height: LINE, ...LEFT })),
    spare > 0 ? t(e.m, { ...P, color: fore, weight: "regular", lineLimit: spare, height: spare * LINE + 8, textAlign: "leading", padding: { top: 8 }, maxWidth: "infinity", frameAlign: "topLeading" }) : null));
  const bar = header(W, 34,
    Button({ action: "close", height: 32, ...LEFT, label: "Back to the calendar" }, HStack({ spacing: 4, height: 32, padding: { leading: 4 }, ...LEFT }, Icon("caret-left", { font: 15, style: "bold", color: accent, label: "Back" }), t(tight ? (isLong(e) ? "" : say(Math.max(e.d, dayOf(ctx.now)), ctx.locale, { weekday: "short" }) + " ") + facts[0] : dayName(ctx, Math.max(e.d, dayOf(ctx.now)), big), { font: 15, weight: "semibold", color: accent, minScale: 0.7 }))),
    Button({ action: "step", args: { n: following }, hidden: following < 0, width: 32, height: 32, label: "Next event" }, Icon("caret-right", { font: 17, color: muted, label: "Next event", width: 32, height: 32 })));
  const colors = !has ? null : small ? someTiles(ctx, e, 4, 2) : medium ? someTiles(ctx, e, 5, 3) : VStack({ align: "leading", spacing: 8, ...(wide ? { width: w, height: h, frameAlign: "topLeading" } : { padding: { top: 4 } }) }, picks);
  return VStack({ align: "leading", spacing: GAP, ...FULL, frameAlign: "topLeading" }, bar, beside ? HStack({ align: "top", spacing: EDGE }, card, colors) : VStack({ align: "leading", spacing: 4 }, card, colors && VStack({ padding: { leading: EDGE } }, colors)));
};
const next = ctx => { const [today, ahead] = agenda(ctx.state.events, ctx.now), e = today.list.find(e => e.a > ctx.now) ?? today.list.find(e => e.a != null && !isLong(e)) ?? ahead?.list[0] ?? today.list[0]; return e && { e, day: Math.max(e.d, today.day), today: today.day }; };
const when = (ctx, { e, day, today }) => [day > today && say(day, ctx.locale, { weekday: "short" }), timeOf(e, ctx) || "all day"].filter(Boolean).join(" ");

widget = {
  layout: 2,
  initialState: { events: [], at: 0, past: 0, labels: {}, open: {}, page: {}, more: {} },
  refreshMinutes: EVERY,
  leftOut: { large: ["more", "less"], extraLarge: ["more", "less"] },
  async load(ctx) {
    const today = dayOf(ctx.now), from = e => e.a ?? atClock(e.d), iso = day => new Date(atClock(day)).toISOString();
    const r = await fetch(API + "widget?start=" + iso(today) + "&end=" + iso(today + DAYS));
    if (!r.ok) throw new Error("HTTP " + r.status + " for the week: " + (await r.text()).slice(0, 200));
    const data = await r.json(), all = rowsOf(data), events = all.filter(e => ends(e) > ctx.now && e.d < today + DAYS).sort((a, b) => from(a) - from(b));
    // The labels in use this week lead, since a small widget shows few. The order holds until the next load, so none moves under the finger.
    const used = l => events.filter(e => e.s === l.i).length, order = (a, b) => !!b.n - !!a.n || used(b) - used(a);
    const labels = Object.fromEntries(Object.entries(data.labels ?? {}).map(([id, list]) => [id, list.map(l => ({ i: l.id, n: l.name?.trim() ?? "", c: l.backgroundColor })).sort(order).slice(0, 40)]));
    Object.assign(ctx.state, { events: events.slice(0, KEEP), at: ctx.now, past: all.some(e => isOver(e, today, ctx.now)) ? today : 0, labels, open: {}, page: {}, more: {} });
  },
  timeline(ctx) {
    const soon = ctx.state.events.flatMap(e => (e.a == null ? [] : [e.a, ends(e)])).filter(at => at > ctx.now && at < ctx.now + DAY);
    const nights = [1, 2].map(n => atClock(dayOf(ctx.now) + n));
    return [...new Set([...soon, ...nights])].sort((a, b) => a - b).slice(0, 16).map(at => ({ at: at + 1000, state: at >= nights[0] ? { open: {}, page: {}, more: {} } : {} }));
  },
  relevantNow: ctx => ctx.state.events.some(e => e.a != null && ctx.now >= e.a - HOUR / 2 && ctx.now < e.a + HOUR / 6),
  turn(ctx, by) { ctx.state.page = { ...ctx.state.page, [ctx.family]: Math.max(0, (ctx.state.page?.[ctx.family] ?? 0) + by) }; },
  actions: {
    refresh: ctx => widget.load(ctx),
    open: (ctx, { n }) => { ctx.state.open = { ...ctx.state.open, [ctx.family]: n }; ctx.state.more = {}; },
    less: ctx => { ctx.state.more = {}; },
    more: (ctx, { n }) => { ctx.state.more = { ...ctx.state.more, [ctx.family]: n }; },
    earlier: ctx => widget.turn(ctx, -1),
    later: ctx => widget.turn(ctx, 1),
    step: (ctx, args) => widget.actions.open(ctx, args),
    close: ctx => { ctx.state.open = { ...ctx.state.open, [ctx.family]: undefined }; },
    async paint(ctx, { label }) {
      const { state } = ctx, open = state.open, e = state.events[open?.[ctx.family]], pick = state.labels?.[e?.k]?.find(l => l.i === label);
      if (!pick || label === e.s) return;
      const r = await fetch(API + "event-color", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ calendarId: e.k, eventId: e.i, labelId: label, etag: e.g }) });
      // Someone changed the event since the last load. Show it as it is now, for a second try.
      if (r.status === 409) { await widget.load(ctx); const n = state.events.findIndex(o => o.i === e.i && o.k === e.k); state.open = n < 0 ? {} : { ...open, [ctx.family]: n }; return; }
      if (!r.ok) throw new Error("HTTP " + r.status + " for the color: " + (await r.text()).slice(0, 200));
      Object.assign(e, { c: pick.c, s: label, g: (await r.json()).etag ?? e.g });
    },
  },
  render(ctx) {
    const { width: W, height: H, state: s, family: f } = ctx, root = { containerBackground: { linear: [ground, ground] }, tint: accent, color: ink, fullBleed: true, padding: 0, ...FULL };
    const refresh = Button({ action: "refresh" }, Icon("arrow-clockwise", { label: "Refresh", font: 17, color: muted, width: 32, height: TOP, ...UP }));
    const corner = f === "small" ? null : VStack({ padding: { top: EDGE, trailing: EDGE } }, refresh);
    const flat = agenda(s.events, ctx.now).flatMap(({ list }) => list);
    if (!s.at) return ZStack({ ...root, align: "topTrailing" },
      VStack({ align: "leading", spacing: 4, padding: 20, ...FULL, frameAlign: "leading" }, reload(ctx, dayOf(ctx.now), { height: 32, minWidth: 64, frameAlign: "leading" }, t(dayName(ctx, dayOf(ctx.now)), { font: 15, weight: "bold", color: accent, height: 32, minWidth: 64, frameAlign: "topLeading" })), Spacer(),
        t(ctx.loadError ? "Can't reach mini" : "Loading", { font: 17, minScale: 0.8 }), t(ctx.loadError ? "Check Tailscale" : "Calendar", { weight: "regular", color: muted })), corner);
    const chosen = s.events[s.open?.[f]], place = flat.indexOf(chosen);
    if (chosen && place >= 0) return ZStack({ ...root, align: "topLeading" }, s.more?.[f] >= 0 && labelsOf(ctx, chosen).length ? allTiles(ctx, chosen, s.more[f]) : detail(ctx, chosen, s.events.indexOf(flat[place + 1])));
    const k = ["small", "medium"].includes(f) ? DENSE : ROOMY, full = W - 2 * EDGE, half = (W - GAP) / 2 - EDGE, room = H - 2 * EDGE - TOP - GAP, today = dayOf(ctx.now);
    const columns = f === "medium" || f === "extraWide" ? [[full], [half, half]] : [[full]];
    const pack = (events, widths, look) => {
      const views = widths.map(width => { const { rows, n, wide } = fit(ctx, events, width, room, look); events = events.slice(n); return { rows, wide, width }; });
      // The last band shows more color below its words than above, so they move down with it, though not all the way: the corners draw the eye up.
      const settle = rows => rows.map((r, i) => (i === rows.length - 1 ? { ...r, low: Math.round(footOf(rows, room) * 0.3) } : r));
      return { views: grow(views, room).map(v => ({ ...v, rows: settle(widths.length > 1 ? v.rows.map(r => ({ ...r, before: r.cut })) : spread(v.rows, room)) })), rest: events };
    };
    const best = events => { for (const look of k.looks) for (const pad of look.pads) for (const widths of columns) { const page = pack(events, widths, { ...look, pad }); if (!page.rest.length) return page; } };
    // Each page is one day. A day with little in it stays that way.
    const isUnderWay = s.past === today || s.events.some(e => isOver(e, today, ctx.now)), pages = [], tightest = { ...k.looks.at(-1), pad: TIGHT.at(-1) };
    for (const { day, list: every } of agenda(s.events, ctx.now)) {
      const list = every.filter(e => !isLong(e) || e.d === day);
      if (!list.length && day !== today) continue;
      let rest = list;
      do {
        const n = best(rest) ? rest.length : rest.length - pack(rest, columns.at(-1), tightest).rest.length;
        pages.push({ day: { day, list }, views: best(rest.slice(0, n)).views, begin: rest === list && !(day === today && isUnderWay), end: n === rest.length });
        rest = rest.slice(n);
      } while (rest.length);
    }
    const away = flat.filter(e => isLong(e) && e.d < today);
    const at = Math.min(s.page?.[f] ?? 0, pages.length - 1), { views, day, begin, end } = pages[at];
    const turn = (by, icon, label) => Button({ action: by < 0 ? "earlier" : "later", hidden: !pages[at + by], width: 32, height: TOP, label }, Icon(icon, { font: 17, color: muted, label, width: 32, height: TOP, ...UP }));
    // Nothing is earlier than today, so there the initials of the trips under way take the place of that arrow.
    const trips = at || !away.length ? null : Button({ action: "open", args: { n: s.events.indexOf(away[0]) }, width: 32, height: TOP, label: "Under way" },
      t(away.slice(0, 2).map(e => [...e.t][0]).join(""), { ...P, font: 13, color: muted, minScale: 0.7, textAlign: "center", width: away.length > 1 ? 32 : 22, height: 22, border: { color: away[0].c, width: 1 }, cornerRadius: 11, ...UP }));
    const later = turn(1, "caret-right", "Later"), arrows = trips ? [trips, later] : pages.length > 1 ? [turn(-1, "caret-left", "Earlier"), later] : null;
    const bleed = views.length > 1 ? (W - GAP) / 2 : W;
    return VStack({ ...root, align: "leading", spacing: GAP, frameAlign: "topLeading" },
      header(W, TOP, reload(ctx, day.day, { height: TOP, ...LEFT }, HStack({ spacing: 6, height: TOP, padding: { leading: PAD }, ...UP, ...LEFT }, pageName(ctx, day))), arrows, f === "small" ? null : refresh),
      HStack({ align: "top", spacing: GAP }, views.map(({ width, rows, wide }, i) => ZStack({ align: "topLeading", width: bleed, height: room + EDGE, frameAlign: "topLeading" }, bands(rows, bleed, room, begin && !i, end && i === views.length - 1),
        VStack({ padding: { leading: i ? 0 : EDGE } }, VStack({ align: "leading", spacing: 0, width }, taps(ctx, rows, wide)))))));
  },
  extraWide: ctx => widget.render(ctx),
  lockScreen: {
    circular: ctx => { const n = next(ctx); return VStack({ spacing: 0 }, Icon("calendar", { font: 15, label: "Next event" }), Text(n ? when(ctx, n).split(" ").at(-1) : "Clear", { font: 15, weight: "semibold", lineLimit: 1, minScale: 0.6 })); },
    rectangular: ctx => { const n = next(ctx); return VStack({ align: "leading", spacing: 0, ...LEFT }, Text(n ? when(ctx, n) : "All clear", { font: 15, weight: "semibold", lineLimit: 1, minScale: 0.6 }), Text(n ? n.e.t : "Next 7 days", { font: 15, lineLimit: 2, minScale: 0.8, ...P })); },
    inline: ctx => { const n = next(ctx); return Text(n ? when(ctx, n) + " " + n.e.t : "Calendar clear", { lineLimit: 1, minScale: 0.6, ...P }); },
  },
};
