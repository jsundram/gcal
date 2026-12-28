// gcal's day view, from today on: what has ended drops off, and the days ahead fill the room that is left.
// Title times, birthdays, strikes and tints follow calendar-model.js, calendar-view.js and styles.css in jsundram/gcal; tests/widget.test.js there holds the two together.
const DAY = 86400000, HOUR = 3600000, EVERY = 30, DAYS = 7, KEEP = 33;
const FULL = { maxWidth: "infinity", maxHeight: "infinity" }, LEFT = { maxWidth: "infinity", frameAlign: "leading" }, P = { privacy: true };
const paper = { light: "#FAF9F6", dark: "#1B1E20" }, ink = { light: "#202629", dark: "#EFF2EF" }, muted = { light: "#5B666B", dark: "#ADB7B8" };
const band = { light: "#EDEFEB", dark: "#252A2B" }, accent = { light: "#255B87", dark: "#A4C8E9" };

// Google's 11 event colors. The connector sends no custom label and no calendar color: such events take the setting's.
const EVENT = [, "#A4BDFC", "#7AE7BF", "#DBADFF", "#FF887C", "#FBD75B", "#FFB878", "#46D6DB", "#E1E1E1", "#5484ED", "#51B749", "#DC2127"];
const CALENDAR = { Blue: "#396B94", Purple: "#7753AE", Red: "#AE463B", Green: "#387663", Orange: "#B8651B", Gray: "#647786" };
const settingsOf = ctx => ctx.settings ?? Object.fromEntries(Object.entries(widget.settings).map(([key, s]) => [key, s.default]));
const mix = (a, b, k) => "#" + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - k) + parseInt(b.slice(i, i + 2), 16) * k).toString(16).padStart(2, "0")).join("");
const toInk = (c, light, dark) => ({ light: mix(c, ink.light, light), dark: mix(c, ink.dark, dark) });
const onPaper = (c, k) => ({ light: mix(paper.light, c, k), dark: mix(paper.dark, c, k) });

const clockPrefix = /^(\d{1,2})(?:(:)(\d{2})|(\d{2}))?(\s*\?)?(?:\s*([ap])\.?\s*m\.?)?(\s*\?)?(?=\s|$|[:–—,-])/i;
const readClock = text => {
  const named = /^(noon|midnight)(\?)?(?=\s|$|[:–—,-])/i.exec(text);
  if (named) return { options: [named[1].toLowerCase() === "noon" ? 720 : 0], explicit: true, tentative: !!named[2], rest: text.slice(named[0].length) };
  const match = clockPrefix.exec(text);
  if (!match) return null;
  const [, hours, colon, minutes, compact, before, meridiem, after] = match, hour = +hours, minute = +(minutes || compact || 0);
  if (minute > 59 || (meridiem ? hour < 1 || hour > 12 : hour > 23 || compact)) return null;
  const am = (hour % 12) * 60 + minute;
  const options = meridiem ? [am + (meridiem.toLowerCase() === "p" ? 720 : 0)] : hour === 0 || hour > 12 || (colon && hours.startsWith("0")) ? [hour * 60 + minute] : [am, am + 720];
  return { options, explicit: !!(meridiem || colon), tentative: !!(before || after), rest: text.slice(match[0].length) };
};
const parseTimePrefix = (title, reference = 540) => {
  const start = readClock(title.trimStart());
  if (!start) return null;
  const separator = /^\s*(?:[-–—]|to\b)\s*(?=\d|noon\b|midnight\b)/i.exec(start.rest), end = separator && readClock(start.rest.slice(separator[0].length));
  const clean = rest => rest.replace(/^\s*[:–—,-]?\s*/, "").trim(), distance = value => Math.abs(value - reference);
  if (end && (start.explicit || end.explicit)) {
    const [range] = start.options.flatMap(minutes => end.options.map(last => ({ minutes, endMinutes: last < minutes ? last + 1440 : last })))
      .sort((a, b) => (a.endMinutes - a.minutes) - (b.endMinutes - b.minutes) || distance(a.minutes) - distance(b.minutes));
    return { ...range, tentative: start.tentative || end.tentative, title: clean(end.rest) };
  }
  if (!start.explicit) return null;
  return { minutes: start.options.sort((a, b) => distance(a) - distance(b))[0], tentative: start.tentative, title: clean(start.rest) };
};
const birthdayName = title => {
  const match = /^(.*?)(?:\s+birthday(?:\s+\([^)]*\))?|\s+\((\d{4})\))$/iu.exec(title), name = match?.[1].trim().replace(/['’]s$/iu, "");
  return name && /^\p{L}[\p{L}\p{M}.'’ -]*$/u.test(name) && !/^(birthday|happy)\b/iu.test(name) ? name.split(/\s+/)[0] : null;
};

// Days are whole numbers in the iPhone's own zone, as in the app.
const dayOf = ms => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY; };
const dateDay = date => Date.parse(date + "T00:00Z") / DAY;
const atClock = (day, minutes = 0) => { const d = new Date(day * DAY); return +new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, minutes); };
const say = (day, locale, options) => new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(day * DAY);
const safe = u => (/^https:\/\/www\.google\.com\/calendar\/event\?[\w=&%./+-]+$/.test(u) ? u : "");

// One event as shown: d first day, u day after the last, a and b its times in ms (none for all day).
const normalize = e => {
  const self = e?.attendees?.find?.(p => p?.self), isDate = !!e?.start?.date, from = Date.parse(e?.start?.dateTime), to = Date.parse(e?.end?.dateTime);
  if (!isDate && !(from > 0) || e.status === "cancelled" || self?.responseStatus === "declined") return null;
  const raw = String(e.summary ?? "").trim() || "(Untitled event)", struck = /^~~([\s\S]+?)~~$/.exec(raw), plain = struck?.[1] ?? raw;
  const d = isDate ? dateDay(e.start.date) : dayOf(from), until = isDate && e.end?.date ? dateDay(e.end.date) : d + 1, clock = new Date(from);
  const parsed = !isDate || until === d + 1 ? parseTimePrefix(plain, isDate ? undefined : clock.getHours() * 60 + clock.getMinutes()) : null;
  const base = { d, x: !!struck, q: e.status === "tentative" || self?.responseStatus === "tentative" || !!parsed?.tentative, c: +e.colorId || 0, l: String(e.location ?? "").split(/[\n,]/)[0].slice(0, 60), h: safe(e.htmlLink) };
  const name = isDate && birthdayName(plain), t = (parsed ? parsed.title || "(Untitled event)" : name ? name + " 🧁" : plain).replace(/~~([\s\S]+?)~~/g, "$1").replace(/\s+/g, " ").slice(0, 120);
  if (isDate && !parsed) return { ...base, t, u: Math.max(until, d + 1) };
  const a = parsed ? atClock(d, parsed.minutes) : from, b = parsed?.endMinutes != null ? atClock(d, parsed.endMinutes) : to > from ? a + to - from : a;
  return { ...base, t, a, b, u: Math.max(dayOf(Math.max(a, b - 1)), d) + 1 };
};
const rowsOf = ({ data: d }) => {
  if (d?.timeZone && d.events === undefined && !d.nextPageToken) return [];
  if (!Array.isArray(d?.events)) throw new Error("list_events gave another shape");
  const seen = new Set();
  return d.events.map(normalize).filter(e => e && !(e.t.endsWith("🧁") && (seen.has(e.d + e.t) || !seen.add(e.d + e.t))));
};
const ends = e => (e.a == null ? atClock(e.u) : e.b > e.a ? e.b : e.a + HOUR);
// Each event stands once, on its first day that is not over: all day first, then by the clock.
const agenda = (events, now) => {
  const today = dayOf(now), days = new Map([[today, []]]);
  for (const e of events) if (ends(e) > now) { const on = Math.max(today, e.d); days.set(on, [...(days.get(on) ?? []), e]); }
  return [...days].sort(([a], [b]) => a - b).map(([day, list]) => ({ day, list: list.sort((a, b) => (a.a ?? 0) - (b.a ?? 0)) }));
};

const LINE = 16, EDGE = 8, t = (s, o) => Text(String(s), { font: 13, weight: "semibold", color: ink, lineLimit: 1, ...o });
const linesOf = (s, width, per) => { let n = 1, x = 0; for (const word of s.split(" ")) { const w = word.length * per; if (x && x + w > width) { n++; x = 0; } x += w + per / 2; } return n; };
const timeOf = (e, ctx) => {
  if (e.a == null) return "";
  if (e.a <= ctx.now) return "Now";
  const d = new Date(e.a), h = d.getHours(), m = String(d.getMinutes()).padStart(2, "0");
  return (ctx.units.hours === 24 ? h + ":" + m : (h % 12 || 12) + (+m ? m : "") + (h < 12 ? "a" : "p")) + (e.q ? "?" : "");
};
const timeWidth = (s, font) => (s && [...s].reduce((n, c) => n + (c === ":" ? 5 : /[Nw]/.test(c) ? 11 : 8.6), 4) * font / 13);
const lasts = e => { const m = Math.round((e.b - e.a) / 60000); return [m >= 60 && Math.floor(m / 60) + "h", m % 60 && m % 60 + "m"].filter(Boolean).join(" "); };

// Small and medium are the week's dense cards, the larger sizes the day view's rows, which also take a tap.
const PAD = 20 - EDGE, GAP = 2, HEAD = 18, DENSE = { font: 13, line: 16, min: 18, pad: 2, per: 7.4 }, ROOMY = { font: 15, line: 19, min: 32, pad: 6, per: 9 };
// The rows of one page. A day's name goes with its first event. Titles come whole, in 2 lines if need be, before one more event does; spare lines go to longer titles, then to where the first one is.
const fit = (ctx, items, width, room, k) => {
  const size = r => (r.head ? HEAD + GAP : 0) + Math.max(k.min, r.lines * k.line + (r.note ? LINE : 0) + k.pad), wide = Math.max(0, ...items.map(it => timeWidth(timeOf(it.e, ctx), k.font)));
  const rows = items.map(it => {
    const e = it.e, note = k === ROOMY ? e.l : "", span = k === ROOMY && e.a != null ? lasts(e) : "";
    return { ...it, note, span, need: linesOf(e.t, width - PAD - 4 - (e.a == null ? 0 : wide) - (span ? 8 * span.length + 6 : 0), k.per) };
  }).map(r => ({ ...r, lines: Math.min(r.need, 2) }));
  let used = -GAP, n = 0;
  for (; n < rows.length; n++) {
    const r = rows[n], left = room - used - GAP;
    if (size(r) > left) { const one = { ...r, lines: 1 }; if (size(one) > left) break; rows[n] = one; }
    used += size(rows[n]) + GAP;
  }
  for (const r of rows.slice(0, n)) while (r.lines < Math.min(r.need, 4)) { const more = { ...r, lines: r.lines + 1 }, d = size(more) - size(r); if (used + d > room) break; r.lines++; used += d; }
  const soon = rows.slice(0, n).find(r => r.e.a != null);
  if (soon?.e.l && !soon.note && used + LINE <= room) { soon.note = soon.e.l; used += LINE; }
  // A time that did not make the page does not widen its column.
  return n && n < rows.length ? { ...fit(ctx, items.slice(0, n), width, room, k), n } : { rows: rows.slice(0, n).map(r => ({ ...r, h: size(r) - (r.head ? HEAD + GAP : 0) })), n, wide };
};
const strip = (ctx, { e, h, lines, note, span }, wide, k) => {
  const c = EVENT[e.c] ?? CALENDAR[settingsOf(ctx).option] ?? CALENDAR.Blue, on = e.a != null && e.a <= ctx.now, whole = e.a == null, label = toInk(c, 0.83, 0.72), o = { font: k.font, height: k.line };
  const row = HStack({ align: "top", spacing: 0, height: h, background: whole ? band : onPaper(c, on ? 0.5 : 0.32), opacity: e.x ? 0.6 : 1, cornerRadius: 3, ...LEFT },
    Rectangle({ width: 4, height: h, fill: toInk(c, 0.34, 0.23), ...P }),
    HStack({ align: "top", spacing: 0, padding: { top: (h - lines * k.line - (note ? LINE : 0)) / 2, leading: PAD - 4, trailing: 4 }, ...LEFT },
      whole ? null : t(timeOf(e, ctx), { ...o, weight: "bold", color: label, width: wide, frameAlign: "leading", monospacedDigit: true }),
      VStack({ align: "leading", spacing: 0, ...LEFT },
        t(e.t, { ...P, ...o, strikethrough: e.x, height: lines * k.line, lineLimit: lines, textAlign: "leading", color: whole ? label : ink, maxWidth: "infinity", frameAlign: "topLeading" }),
        note ? t(note, { ...P, weight: "regular", color: muted, height: LINE, ...LEFT }) : null),
      span ? t(span, { ...o, font: 13, weight: "regular", color: muted, fixedSize: true, padding: { leading: 6 } }) : null));
  return e.h && h >= 32 ? Link(e.h, row) : row;
};
const dayName = (ctx, day, long) => (long ? say(day, ctx.locale, { weekday: "long", month: "short", day: "numeric" }) : say(day, ctx.locale, { weekday: "short" }) + " " + say(day, ctx.locale, { day: "numeric" }));
const title = (ctx, { day, n }, long, font, bare) => [t(dayName(ctx, day, long), { font, weight: "bold", color: day === dayOf(ctx.now) ? accent : ink, ...(bare ? { minScale: 0.85, ...LEFT } : { fixedSize: true }) }), bare ? null : t(day === dayOf(ctx.now) ? (ctx.family === "small" ? n : n ? n + " left" : "Clear") : n, { font, weight: "regular", color: muted, ...LEFT })];
const line = (ctx, it, wide, k) => (it.head ? VStack({ align: "leading", spacing: GAP, ...LEFT }, HStack({ spacing: 5, height: HEAD, padding: { leading: PAD }, ...LEFT }, title(ctx, it, false, 13)), strip(ctx, it, wide, k)) : strip(ctx, it, wide, k));
const next = ctx => { const [today, ahead] = agenda(ctx.state.events, ctx.now), e = today.list.find(e => e.a > ctx.now) ?? today.list.find(e => e.a != null) ?? ahead?.list[0] ?? today.list[0]; return e && { e, day: Math.max(e.d, today.day), today: today.day }; };
const when = (ctx, { e, day, today }) => [day > today && say(day, ctx.locale, { weekday: "short" }), timeOf(e, ctx) || "all day"].filter(Boolean).join(" ");

widget = {
  layout: 2,
  settings: { option: { title: "Default color", type: "list", choices: Object.keys(CALENDAR), default: "Blue" } },
  initialState: { events: [], at: 0 },
  refreshMinutes: EVERY,
  leftOut: { small: ["refresh"] },
  async load(ctx) {
    const today = dayOf(ctx.now), midnight = day => new Date(day * DAY).toISOString().slice(0, 19);
    const r = await connector.call("list_events", { startTime: midnight(today), endTime: midnight(today + DAYS), orderBy: "startTime", pageSize: 50 });
    Object.assign(ctx.state, { events: rowsOf(r).filter(e => ends(e) > ctx.now).slice(0, KEEP), at: ctx.now });
  },
  timeline(ctx) {
    const soon = ctx.state.events.flatMap(e => (e.a == null ? [] : [e.a, ends(e)])).filter(at => at > ctx.now && at < ctx.now + DAY);
    return [...new Set([...soon, atClock(dayOf(ctx.now) + 1), atClock(dayOf(ctx.now) + 2)])].sort((a, b) => a - b).slice(0, 16).map(at => ({ at: at + 1000, state: {} }));
  },
  relevantNow: ctx => ctx.state.events.some(e => e.a != null && ctx.now >= e.a - HOUR / 2 && ctx.now < e.a + HOUR / 6),
  actions: { async refresh(ctx) { await widget.load(ctx); } },
  render(ctx) {
    const { width: W, height: H, state: s, family: f } = ctx, root = { containerBackground: { linear: [paper, paper] }, tint: accent, color: ink, fullBleed: true, padding: 0, ...FULL };
    const refresh = Button({ action: "refresh" }, Icon("arrow-clockwise", { label: "Refresh", font: 17, color: muted, width: 32, height: 32 }));
    const corner = f === "small" ? null : VStack({ padding: { top: EDGE, trailing: EDGE } }, refresh);
    if (!s.at || !s.events.length) return ZStack({ ...root, align: "topTrailing" },
      VStack({ align: "leading", spacing: 4, padding: 20, ...FULL, frameAlign: "leading" }, t(dayName(ctx, dayOf(ctx.now)), { font: 15, weight: "bold", color: accent }), Spacer(),
        t(s.at ? "All clear" : ctx.loadError ? "No calendar now" : "Loading", { font: 17, minScale: 0.8 }), t(s.at ? "Next 7 days" : "Google Calendar", { weight: "regular", color: muted })), corner);
    // Each page is packed here and is 1 row of the List, whose arrows turn it: the host alone would give each event the height of the tallest.
    const cols = { medium: 2, extraWide: 2 }[f] ?? 1, k = ["small", "medium"].includes(f) ? DENSE : ROOMY, lean = f === "medium" ? 8 : 0, w = (W - EDGE * (cols + 1)) / cols, room = H - 2 * EDGE - 34, views = [], days = agenda(s.events, ctx.now);
    let items = days.flatMap(({ day, list }) => list.map((e, j) => ({ e, day, n: list.length, head: !j })));
    const page = (width, day) => {
      items = items.map((it, i) => (i ? it : { ...it, head: true })).map(it => (it.day === day ? { ...it, head: false } : it));
      const { rows, n, wide } = fit(ctx, items, width, room, k);
      items = items.slice(n);
      return VStack({ align: "leading", spacing: GAP, width, height: room, frameAlign: "topLeading" }, rows.map(it => line(ctx, it, wide, k)));
    };
    for (let i = 0; i < cols && (!i || items.length); i++) {
      const last = i === cols - 1, width = w + (last ? lean : -lean), day = i ? items[0].day : days[0].day, head = { day, n: items.filter(p => p.day === day).length };
      const bar = { height: 32, align: "baseline", spacing: 5, padding: { leading: PAD, trailing: (f === "medium" ? !last : last && f !== "small") ? 32 : 0 }, ...LEFT }, name = title(ctx, head, k === ROOMY && cols < 2, 15, f === "medium" && last), pages = [page(width, day)];
      while (last && items.length && pages.length < 12) pages.push(page(width));
      views.push(last ? List({ id: "events", spacing: GAP, width }, Header(bar, name), pages) : VStack({ align: "leading", spacing: GAP, width, maxHeight: "infinity", frameAlign: "topLeading" }, HStack(bar, name), pages));
    }
    return ZStack({ ...root, align: f === "medium" ? "topLeading" : "topTrailing" }, HStack({ align: "top", spacing: EDGE, padding: EDGE, ...FULL, frameAlign: "topLeading" }, views), f === "medium" ? VStack({ padding: { top: EDGE, leading: EDGE + w - lean - 32 } }, refresh) : corner);
  },
  extraWide: ctx => widget.render(ctx),
  lockScreen: {
    circular: ctx => { const n = next(ctx); return VStack({ spacing: 0 }, Icon("calendar", { font: 15, label: "Next event" }), Text(n ? when(ctx, n).split(" ").at(-1) : "Clear", { font: 15, weight: "semibold", lineLimit: 1, minScale: 0.6 })); },
    rectangular: ctx => { const n = next(ctx); return VStack({ align: "leading", spacing: 0, ...LEFT }, Text(n ? when(ctx, n) : "All clear", { font: 15, weight: "semibold", lineLimit: 1, minScale: 0.6 }), Text(n ? n.e.t : "Next 7 days", { font: 15, lineLimit: 2, minScale: 0.8, ...P })); },
    inline: ctx => { const n = next(ctx); return Text(n ? when(ctx, n) + " " + n.e.t : "Calendar clear", { lineLimit: 1, minScale: 0.6, ...P }); },
  },
};
