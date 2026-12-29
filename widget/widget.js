// gcal's day view, from today on: what has ended drops off, and the days ahead fill the room that is left.
// Title times, birthdays and strikes follow calendar-model.js in jsundram/gcal; tests/widget.test.js there holds the two together.
const API = "https://mini.tail8b0808.ts.net/gcal/api/", DAY = 86400000, HOUR = 3600000, EVERY = 30, DAYS = 7, KEEP = 33;
const FULL = { maxWidth: "infinity", maxHeight: "infinity" }, LEFT = { maxWidth: "infinity", frameAlign: "leading" }, P = { privacy: true };
const paper = { light: "#FAF9F6", dark: "#1B1E20" }, ink = { light: "#202629", dark: "#EFF2EF" }, muted = { light: "#5B666B", dark: "#ADB7B8" };
const accent = { light: "#255B87", dark: "#A4C8E9" };

// The app tints events at 32%. At a glance on a Home Screen that reads as gray, so here a label shows its own color, with the ink that stands out more.
const lum = c => [1, 3, 5].reduce((n, i, j) => { const v = parseInt(c.slice(i, i + 2), 16) / 255; return n + [0.2126, 0.7152, 0.0722][j] * (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); }, 0);
const inkOn = c => (lum(c) > 0.19 ? "#14181A" : "#FFFFFF");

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
const plainText = s => String(s ?? "").replace(/<br\s*\/?>|<\/p>/gi, " ").replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim().slice(0, 240);

// One event as shown: d first day, u day after the last, a and b its times in ms (none for all day).
const normalize = e => {
  const isDate = !!e?.start?.date, from = Date.parse(e?.start?.dateTime), to = Date.parse(e?.end?.dateTime);
  if (!isDate && !(from > 0) || e.status === "cancelled" || e.reply === "declined") return null;
  const raw = String(e.summary ?? "").trim() || "(Untitled event)", struck = /^~~([\s\S]+?)~~$/.exec(raw), plain = struck?.[1] ?? raw;
  const d = isDate ? dateDay(e.start.date) : dayOf(from), until = isDate && e.end?.date ? dateDay(e.end.date) : d + 1, clock = new Date(from);
  const parsed = !isDate || until === d + 1 ? parseTimePrefix(plain, isDate ? undefined : clock.getHours() * 60 + clock.getMinutes()) : null;
  const base = { d, x: !!struck, q: e.status === "tentative" || e.reply === "tentative" || !!parsed?.tentative, c: /^#[\da-f]{6}$/i.test(e.color) ? e.color : "#647786", l: String(e.location ?? "").split(/[\n,]/)[0].slice(0, 60), i: e.id, k: e.calendarId, g: e.etag, s: e.labelId, w: !!e.editable, m: plainText(e.description) };
  const name = isDate && birthdayName(plain), t = (parsed ? parsed.title || "(Untitled event)" : name ? name + " 🧁" : plain).replace(/~~([\s\S]+?)~~/g, "$1").replace(/\s+/g, " ").slice(0, 120);
  if (isDate && !parsed) return { ...base, t, u: Math.max(until, d + 1) };
  const a = parsed ? atClock(d, parsed.minutes) : from, b = parsed?.endMinutes != null ? atClock(d, parsed.endMinutes) : to > from ? a + to - from : a;
  if (parsed) base.o = isDate ? [] : [from, to];
  return { ...base, t, a, b, u: Math.max(dayOf(Math.max(a, b - 1)), d) + 1 };
};
const rowsOf = d => {
  if (!Array.isArray(d?.events)) throw new Error("the mini gave another shape");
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

// Small and medium are the week's dense cards, the larger sizes the day view's rows, which also take a tap.
const PAD = 20 - EDGE, GAP = 2, HEAD = 18, DENSE = { font: 13, line: 16, min: 18, pad: 2, up: { font: 17, line: 21 } }, ROOMY = { font: 15, line: 19, min: 32, pad: 6, up: { font: 20, line: 25 } };
// The rows of one page. A day's name goes with its first event. What is up next leads, larger, with its time below and its place if a line is spare. Titles come whole before one more event does.
const fit = (ctx, items, width, room, k) => {
  const size = r => (r.head ? HEAD + GAP : 0) + Math.max(k.min, r.lines * r.step + (r.up ? LINE : 0) + (r.note ? LINE : 0) + k.pad + (r.up ? 4 : 0)), wide = Math.max(0, ...items.map(it => (it.up ? 0 : timeWidth(timeOf(it.e, ctx), k.font))));
  const rows = items.map(it => {
    const e = it.e, note = k === ROOMY ? e.l : "", span = k === ROOMY && e.a != null && !it.up ? lasts(e) : "";
    // A lead with a long name keeps its place, not its size.
    const big = it.up && linesOf(e.t, width - PAD - 8, k.up.font) < 3 ? k.up : k, inner = width - PAD - (it.up ? 8 : 4 + (e.a == null ? 0 : wide) + (span ? 9 * span.length + 6 : 0)), lines = linesOf(e.t, inner, big.font);
    return { ...it, note, span, font: big.font, step: big.line, lines: Math.min(lines, 4) };
  });
  let used = -GAP, n = 0;
  for (; n < rows.length; n++) {
    const more = size(rows[n]) + GAP;
    if (used + more > room) break;
    used += more;
  }
  const first = rows.slice(0, n).find(r => r.up);
  if (first?.e.l && !first.note && used + LINE <= room) { first.note = first.e.l; used += LINE; }
  // A lead that was made small to let others in grows back if they did not come.
  const grown = first && { ...first, font: k.up.font, step: k.up.line, lines: linesOf(first.e.t, width - PAD - 8, k.up.font) };
  if (grown?.lines < 5 && used + size(grown) - size(first) <= room) Object.assign(first, grown);
  // A time that did not make the page does not widen its column.
  return n && n < rows.length ? { ...fit(ctx, items.slice(0, n), width, room, k), n } : { rows: rows.slice(0, n).map(r => ({ ...r, h: size(r) - (r.head ? HEAD + GAP : 0) })), n, wide };
};
// One filled block, for what is up next. Every other event is quiet text beside a bar in its label's color.
const strip = (ctx, { e, h, lines, note, span, up, font, step: line }, wide) => {
  const on = e.a != null && !e.x && e.a <= ctx.now, fore = up ? inkOn(e.c) : e.x ? muted : ink, o = { font, height: line, weight: "regular" };
  const tall = lines * line + (up ? LINE : 0) + (note ? LINE : 0), small = (s, weight) => t(s, { ...P, weight, color: up ? fore : muted, height: LINE, ...LEFT });
  const name = t(e.t, { ...P, ...o, weight: up ? "semibold" : "medium", strikethrough: e.x, height: lines * line, lineLimit: lines, textAlign: "leading", color: fore, maxWidth: "infinity", frameAlign: "topLeading" });
  const top = (h - tall) / 2, place = note ? small(note, "regular") : null;
  if (up) return VStack({ align: "leading", spacing: 0, height: h, padding: { top, leading: PAD, trailing: 8 }, background: e.c, cornerRadius: 8, ...LEFT, frameAlign: "topLeading" }, name, small(on ? "Now" + (e.b > e.a ? " until " + clockOf(e.b, ctx) : "") : [timeOf(e, ctx), lasts(e)].filter(Boolean).join(" · "), "medium"), place);
  return HStack({ align: "top", spacing: 5, height: h, padding: { leading: PAD - 8 }, ...LEFT },
    VStack({ padding: { top: 2 } }, Capsule({ width: 3, height: h - 4, fill: e.c, ...P })),
    HStack({ align: "top", spacing: 0, padding: { top, trailing: 4 }, ...LEFT },
      e.a == null ? null : t(timeOf(e, ctx), { ...o, color: on ? accent : muted, width: wide, frameAlign: "leading", monospacedDigit: true }),
      VStack({ align: "leading", spacing: 0, ...LEFT }, name, place),
      span ? t(span, { ...o, font: 13, color: muted, width: 9 * span.length + 6, frameAlign: "trailing", textAlign: "trailing" }) : null));
};
const dayName = (ctx, day, long) => (long ? say(day, ctx.locale, { weekday: "long", month: "short", day: "numeric" }) : say(day, ctx.locale, { weekday: "short" }) + " " + say(day, ctx.locale, { day: "numeric" }));
// The date of the page leads, as large as the line of the arrows lets it.
const pageName = (ctx, { day, list, more }) => {
  const today = dayOf(ctx.now), small = ["small", "medium"].includes(ctx.family), n = list.length;
  const about = more ? "More" : day === today ? n + " left" : small ? say(day, ctx.locale, { month: "short" }) : (day === today + 1 ? "Tomorrow" : say(day, ctx.locale, { month: "long" })) + " · " + n + (n > 1 ? " events" : " event");
  return [t(say(day, ctx.locale, { day: "numeric" }), { font: 28, weight: "light", fixedSize: true }),
    VStack({ align: "leading", spacing: 0, ...LEFT }, t(say(day, ctx.locale, { weekday: small ? "short" : "long" }), { color: day === today ? accent : ink, height: LINE, minScale: 0.8, ...LEFT }), t(about, { weight: "regular", color: muted, height: LINE, minScale: 0.8, ...LEFT }))];
};
const line = (ctx, it, wide) => (it.head ? VStack({ align: "leading", spacing: GAP, ...LEFT }, t(it.more ? "Multi-day" : dayName(ctx, it.day), { height: HEAD, padding: { leading: PAD }, ...LEFT }), strip(ctx, it, wide)) : strip(ctx, it, wide));
// A tap needs 32 points. Dense rows are half that, so neighbors share one, which opens the first of them; the arrow there goes on to the next.
const taps = (ctx, rows, wide) => {
  const tall = g => g.reduce((n, r) => n + r.h + GAP + (r.head ? HEAD + GAP : 0), -GAP), groups = [];
  for (const r of rows) if (groups.length && tall(groups.at(-1)) < 32) groups.at(-1).push(r); else groups.push([r]);
  if (groups.length > 1 && tall(groups.at(-1)) < 32) groups.at(-2).push(...groups.pop());
  return groups.map(g => Button({ action: "open", args: { n: ctx.state.events.indexOf(g[0].e) }, minHeight: 32, ...LEFT }, VStack({ align: "leading", spacing: GAP, minHeight: 32, maxWidth: "infinity", frameAlign: "topLeading" }, g.map(r => line(ctx, r, wide)))));
};
const chunk = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
// The calendar's labels, as in the app: names first, then plain colors.
const choices = (ctx, e, width, most) => {
  const all = e.w ? ctx.state.labels?.[e.k] ?? [] : [], named = all.filter(l => l.n), per = Math.floor((width + 8) / 40), tight = most === 1 && named.length > 3, gap = tight ? 6 : 8;
  // More names than 1 row holds: their initials, on their colors.
  const rows = [...chunk(named, tight ? 4 : Math.ceil(named.length / Math.ceil(named.length / Math.max(3, Math.floor((width + 8) / 84))))), ...chunk(all.filter(l => !l.n), per)].slice(0, most);
  return rows.map(row => HStack({ spacing: gap, height: 32, ...LEFT }, row.map(l => {
    const on = l.i === e.s, w = row[0].n && !tight ? (width - 8 * (row.length - 1)) / row.length : 32;
    return Button({ action: "paint", args: { label: l.i }, width: w, height: 32, background: l.c, cornerRadius: 8, border: { color: on ? ink : l.c, width: 2 }, label: (l.n || "Color " + l.c) + (on ? ", chosen" : "") },
      l.n ? t(tight ? [...l.n][0] : l.n, { color: inkOn(l.c), minScale: 0.7, padding: { horizontal: 3 } }) : on ? Icon("check", { font: 15, style: "bold", color: inkOn(l.c), label: "Chosen" }) : Rectangle({ fill: l.c, width: 12, height: 12 }));
  })));
};
const range = (ctx, a, b) => clockOf(a, ctx) + (b > a ? "–" + clockOf(b, ctx) : "");
const detail = (ctx, e, following) => {
  const { width: W, height: H, family: f } = ctx, cols = { medium: 2, extraWide: 2 }[f] ?? 1, full = W - 2 * EDGE, w = cols > 1 ? (full - EDGE) / 2 : full, fore = inkOn(e.c), big = H > 200, date = day => say(day, ctx.locale, { month: "short", day: "numeric" });
  const picks = choices(ctx, e, w, cols > 1 ? Math.floor((H - 2 * EDGE - 32) / 40) : big ? 5 : 1), below = cols > 1 ? 0 : picks.length * 40, h = H - 2 * EDGE - 36 - below;
  const inner = w - PAD - 8, pad = big ? 12 : 3, roomy = !big && linesOf(e.t, inner, DENSE.up.font) * DENSE.up.line + LINE <= h - 2 * pad, { font: size, line: step } = big ? ROOMY.up : roomy ? DENSE.up : DENSE;
  const facts = [e.a == null ? (e.u - e.d > 1 ? date(e.d) + " – " + date(e.u - 1) : "All day") : range(ctx, e.a, e.b) + (e.q ? " · Tentative" : ""), e.l, e.o && "Google: " + (e.o.length ? range(ctx, ...e.o) : "all day")].filter(Boolean);
  const need = Math.min(linesOf(e.t, inner, size), Math.max(1, Math.floor((h - 2 * pad - LINE) / step)), 4), shown = facts.slice(0, Math.max(1, Math.floor((h - 2 * pad - need * step) / LINE)));
  // Notes show whole or not at all.
  const notes = e.m ? linesOf(e.m, inner, 13) : 0, spare = notes * LINE + 8 <= h - 2 * pad - need * step - shown.length * LINE ? notes : 0;
  const tall = 2 * pad + need * step + shown.length * LINE + (spare ? spare * LINE + 8 : 0);
  const card = VStack({ align: "leading", spacing: 0, padding: { vertical: pad, leading: PAD, trailing: 8 }, width: w, height: big ? tall : h, frameAlign: "leading", background: e.c, cornerRadius: 8 },
    t(e.t, { ...P, font: size, weight: "semibold", color: fore, strikethrough: e.x, lineLimit: need, height: need * step, textAlign: "leading", maxWidth: "infinity", frameAlign: "topLeading" }),
    shown.map((s, i) => t(s, { ...P, color: fore, weight: i ? "regular" : "medium", height: LINE, ...LEFT })),
    spare > 0 ? t(e.m, { ...P, color: fore, weight: "regular", lineLimit: spare, height: spare * LINE + 8, textAlign: "leading", padding: { top: 8 }, maxWidth: "infinity", frameAlign: "topLeading" }) : null);
  const bar = HStack({ spacing: 0, height: 32, ...LEFT },
    Button({ action: "close", height: 32, ...LEFT, label: "Back to the calendar" }, HStack({ spacing: 4, height: 32, padding: { leading: 4 }, ...LEFT }, Icon("caret-left", { font: 15, style: "bold", color: accent, label: "Back" }), t(dayName(ctx, Math.max(e.d, dayOf(ctx.now)), big), { font: 15, weight: "bold", color: accent, minScale: 0.8 }))),
    Button({ action: "step", args: { n: following }, hidden: following < 0, width: 32, height: 32, label: "Next event" }, Icon("caret-right", { font: 17, color: muted, label: "Next event", width: 32, height: 32 })));
  return VStack({ align: "leading", spacing: 4, padding: EDGE, ...FULL, frameAlign: "topLeading" }, bar, cols > 1 ? HStack({ align: "top", spacing: EDGE }, card, VStack({ align: "leading", spacing: 8, width: w, height: h, frameAlign: "topLeading" }, picks)) : [card, picks.length ? VStack({ align: "leading", spacing: 8, padding: { top: 4 } }, picks) : null]);
};
const next = ctx => { const [today, ahead] = agenda(ctx.state.events, ctx.now), e = today.list.find(e => e.a > ctx.now) ?? today.list.find(e => e.a != null) ?? ahead?.list[0] ?? today.list[0]; return e && { e, day: Math.max(e.d, today.day), today: today.day }; };
const when = (ctx, { e, day, today }) => [day > today && say(day, ctx.locale, { weekday: "short" }), timeOf(e, ctx) || "all day"].filter(Boolean).join(" ");

widget = {
  layout: 2,
  initialState: { events: [], at: 0, labels: {}, open: {}, page: {} },
  refreshMinutes: EVERY,
  leftOut: { small: ["refresh"] },
  async load(ctx) {
    const today = dayOf(ctx.now), from = e => e.a ?? atClock(e.d), iso = day => new Date(atClock(day)).toISOString();
    const r = await fetch(API + "widget?start=" + iso(today) + "&end=" + iso(today + DAYS));
    if (!r.ok) throw new Error("HTTP " + r.status + " for the week: " + (await r.text()).slice(0, 200));
    const data = await r.json(), events = rowsOf(data).filter(e => ends(e) > ctx.now && e.d < today + DAYS).sort((a, b) => from(a) - from(b));
    // The labels in use this week lead, since a small widget shows few. The order holds until the next load, so none moves under the finger.
    const used = l => events.filter(e => e.s === l.i).length, order = (a, b) => !!b.n - !!a.n || used(b) - used(a);
    const labels = Object.fromEntries(Object.entries(data.labels ?? {}).map(([id, list]) => [id, list.map(l => ({ i: l.id, n: l.name?.trim() ?? "", c: l.backgroundColor })).sort(order).slice(0, 40)]));
    Object.assign(ctx.state, { events: events.slice(0, KEEP), at: ctx.now, labels, open: {}, page: {} });
  },
  timeline(ctx) {
    const soon = ctx.state.events.flatMap(e => (e.a == null ? [] : [e.a, ends(e)])).filter(at => at > ctx.now && at < ctx.now + DAY);
    const nights = [1, 2].map(n => atClock(dayOf(ctx.now) + n));
    return [...new Set([...soon, ...nights])].sort((a, b) => a - b).slice(0, 16).map(at => ({ at: at + 1000, state: at >= nights[0] ? { open: {}, page: {} } : {} }));
  },
  relevantNow: ctx => ctx.state.events.some(e => e.a != null && ctx.now >= e.a - HOUR / 2 && ctx.now < e.a + HOUR / 6),
  actions: {
    refresh: ctx => widget.load(ctx),
    open: (ctx, { n }) => { ctx.state.open = { ...ctx.state.open, [ctx.family]: n }; },
    turn: (ctx, { by }) => { ctx.state.page = { ...ctx.state.page, [ctx.family]: Math.max(0, (ctx.state.page?.[ctx.family] ?? 0) + by) }; },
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
    const { width: W, height: H, state: s, family: f } = ctx, root = { containerBackground: { linear: [paper, paper] }, tint: accent, color: ink, fullBleed: true, padding: 0, ...FULL };
    const refresh = Button({ action: "refresh" }, Icon("arrow-clockwise", { label: "Refresh", font: 17, color: muted, width: 32, height: TOP }));
    const corner = f === "small" ? null : VStack({ padding: { top: EDGE, trailing: EDGE } }, refresh);
    const flat = agenda(s.events, ctx.now).flatMap(({ list }) => list);
    if (!s.at || !flat.length) return ZStack({ ...root, align: "topTrailing" },
      VStack({ align: "leading", spacing: 4, padding: 20, ...FULL, frameAlign: "leading" }, t(dayName(ctx, dayOf(ctx.now)), { font: 15, weight: "bold", color: accent }), Spacer(),
        t(s.at ? "All clear" : ctx.loadError ? "Can't reach mini" : "Loading", { font: 17, minScale: 0.8 }), t(s.at ? "Next 7 days" : ctx.loadError ? "Check Tailscale" : "Calendar", { weight: "regular", color: muted })), corner);
    const chosen = s.events[s.open?.[f]], place = flat.indexOf(chosen);
    if (chosen && place >= 0) return ZStack({ ...root, align: "topLeading" }, detail(ctx, chosen, s.events.indexOf(flat[place + 1])));
    const cols = { medium: 2, extraWide: 2 }[f] ?? 1, k = ["small", "medium"].includes(f) ? DENSE : ROOMY, lean = f === "medium" ? 8 : 0, w = (W - EDGE * (cols + 1)) / cols, room = H - 2 * EDGE - TOP - GAP, today = dayOf(ctx.now);
    const widths = cols > 1 ? [w - lean, w + lean] : [w], isNext = e => e.a != null && !e.x;
    // A page starts with a day, whose date is its header, and the days after it fill the room that is left. The next page starts with the next day, or with the rest of this one.
    const build = (days, { at, skip }) => {
      let items = days.slice(at).flatMap(({ day, list, more }, i) => list.map((e, j) => ({ e, day, more, head: !j && i > 0 }))).slice(skip);
      const all = items.length, up = skip ? null : items.find(it => isNext(it.e));
      if (up) {
        // What is next goes ahead of its day's all-day events, and takes over the day's name.
        const first = items.findIndex(it => it.day === up.day), { head } = items[first];
        items[first].head = false;
        items.splice(items.indexOf(up), 1);
        items.splice(first, 0, Object.assign(up, { up: true, head }));
      }
      const views = widths.map((width, i) => {
        const [it] = items, name = it && (it.more ? "Multi-day" : dayName(ctx, it.day));
        if (i && items[0]) items[0].head = false;
        const { rows, n, wide } = fit(ctx, items, width, room, k);
        items = items.slice(n);
        return { width, name, rows, wide };
      });
      const used = all - items.length, rest = days[at].list.length - skip - used;
      return { views, day: days[at], left: items.length, next: rest > 0 ? { at, skip: skip + used } : at + 1 < days.length ? { at: at + 1, skip: 0 } : null };
    };
    // Days-long events that do not start today get a page of their own at the end when the first page does not hold everything.
    const every = agenda(s.events, ctx.now).filter(({ list }) => list.length), late = e => e.a == null && e.u - e.d > 1 && e.d !== today, start = { at: 0, skip: 0 }, long = every.flatMap(({ list }) => list.filter(late));
    const days = long.length && build(every, start).left ? [...every.map(({ day, list }) => ({ day, list: list.filter(e => !late(e)) })).filter(({ list }) => list.length), { day: today, list: long, more: true }] : every;
    const pages = [];
    for (let from = start; from && pages.length < 40; from = pages.at(-1).next) pages.push(build(days, from));
    const at = Math.min(s.page?.[f] ?? 0, pages.length - 1), { views, day } = pages[at];
    const turn = (by, icon, label) => Button({ action: "turn", args: { by }, hidden: !pages[at + by], width: 32, height: TOP, label }, Icon(icon, { font: 17, color: muted, label, width: 32, height: TOP }));
    const arrows = pages.length > 1 ? [turn(-1, "caret-left", "Earlier"), turn(1, "caret-right", "Later")] : null;
    return VStack({ ...root, padding: EDGE, align: "leading", spacing: GAP, frameAlign: "topLeading" }, HStack({ align: "top", spacing: EDGE }, views.map(({ width, name, rows, wide }, i) => {
      const last = i === cols - 1, tools = [f === "medium" && !i ? refresh : null, last ? arrows : null, last && f !== "small" && f !== "medium" ? refresh : null];
      return VStack({ align: "leading", spacing: GAP, width, height: H - 2 * EDGE, frameAlign: "topLeading" },
        HStack({ height: TOP, spacing: 0, ...LEFT }, HStack({ spacing: 6, padding: { leading: PAD }, ...LEFT }, i ? (!name ? null : t(name, { font: 15, minScale: 0.85, ...LEFT })) : pageName(ctx, day)), tools),
        taps(ctx, rows, wide));
    })));
  },
  extraWide: ctx => widget.render(ctx),
  lockScreen: {
    circular: ctx => { const n = next(ctx); return VStack({ spacing: 0 }, Icon("calendar", { font: 15, label: "Next event" }), Text(n ? when(ctx, n).split(" ").at(-1) : "Clear", { font: 15, weight: "semibold", lineLimit: 1, minScale: 0.6 })); },
    rectangular: ctx => { const n = next(ctx); return VStack({ align: "leading", spacing: 0, ...LEFT }, Text(n ? when(ctx, n) : "All clear", { font: 15, weight: "semibold", lineLimit: 1, minScale: 0.6 }), Text(n ? n.e.t : "Next 7 days", { font: 15, lineLimit: 2, minScale: 0.8, ...P })); },
    inline: ctx => { const n = next(ctx); return Text(n ? when(ctx, n) + " " + n.e.t : "Calendar clear", { lineLimit: 1, minScale: 0.6, ...P }); },
  },
};
