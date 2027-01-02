// One scene for a change of view. Every day, event and word exists once; the clock p runs from the larger view (0) to the smaller one (1).
// A change is told in poses. Between 2 poses only 1 kind of thing happens, and at each pose everything rests long enough to be read.
const STORY = {
  "month-week": { moves: [.27, .33], holds: [.22], length: 1 }, // row, staircase, column
  "year-week": { moves: [.42, .33], holds: [.22], length: 1 }, // rings, staircase, column
  "year-month": { moves: [.42, .42], holds: [.16], length: .85 }, // rings, rings apart, events
  "year-day": { moves: [.42, .42], holds: [.16], length: .85 }, // ring, ring close, events
  // Nothing turns or changes its kind here, so a day opens in 1 move.
  "month-day": { moves: [1], holds: [], length: .42 },
  "week-day": { moves: [1], holds: [], length: .42 },
};
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = t => Math.min(1, Math.max(0, t));
const ramp = (p, from, to) => { const t = clamp((p - from) / (to - from)); return t * t * (3 - 2 * t); };
const TURN = 2 * Math.PI, UP = -Math.PI / 2;
const rank = { day: 0, week: 1, month: 2, year: 3 };

const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
const seen = new Map();
function rgba(color) {
  if (!seen.has(color)) {
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = color;
    probe.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
    seen.set(color, [r, g, b, a / 255]);
  }
  return seen.get(color);
}
const mix = (a, b, t) => `rgba(${a.map((value, index) => index < 3 ? Math.round(lerp(value, b[index], t)) : lerp(value, b[index], t)).join()})`;

// ---- What stands where in a view, read while it is on the page ----
export function read({ shell, scroll, app, title, period, mode, selected, range }) {
  const base = shell.getBoundingClientRect(), port = scroll.getBoundingClientRect(), view = app.firstElementChild;
  const box = element => { const r = element.getBoundingClientRect(); return { x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height }; };
  const styles = new Map();
  const styleOf = element => {
    if (!styles.has(element)) {
      const style = getComputedStyle(element);
      styles.set(element, { size: parseFloat(style.fontSize), weight: +style.fontWeight, color: rgba(style.color), upper: style.textTransform === "uppercase", struck: Boolean(element.closest("s")) });
    }
    return styles.get(element);
  };
  const wordsIn = element => {
    const words = [], walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT), span = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const style = styleOf(node.parentElement);
      for (const match of node.data.matchAll(/[^\s\u200b]+/g)) {
        span.setStart(node, match.index);
        span.setEnd(node, match.index + match[0].length);
        const r = span.getBoundingClientRect();
        if (r.width) words.push({ text: style.upper ? match[0].toUpperCase() : match[0], x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height, ...style, time: Boolean(node.parentElement.closest(".event-time")), meta: node.parentElement.matches(".event-meta") });
      }
    }
    return words;
  };
  // Lines that a card cuts off are not on the page.
  const wordsOn = card => { const text = card.querySelector(".event-text"), end = text ? box(text).y + box(text).h : Infinity; return wordsIn(card).filter(word => word.meta || word.y + word.h / 2 < end); };
  const paper = rgba(getComputedStyle(document.body).backgroundColor);
  const back = element => { const [r, g, b, a] = rgba(getComputedStyle(element).backgroundColor); return [r, g, b].map((value, index) => value * a + paper[index] * (1 - a)).concat(1); };
  const top = port.top - base.top, state = { mode, selected, range, top, scrolled: scroll.scrollTop, W: port.width, H: port.height, days: new Map(), words: new Map(), events: new Map(), rings: new Map(), bars: [], lines: [], head: { h: 0, color: paper } };
  const word = (key, items, more) => { if (items[0]) state.words.set(key, { ...items[0], ...more }); };
  const event = (day, id, element, words) => {
    const key = `${day}|${id}`, place = box(element), had = state.events.get(key);
    const from = had ? { x: Math.min(had.x, place.x), y: Math.min(had.y, place.y) } : place;
    const to = had ? { x: Math.max(had.x + had.w, place.x + place.w), y: Math.max(had.y + had.h, place.y + place.h) } : { x: place.x + place.w, y: place.y + place.h };
    state.events.set(key, { day, id, color: rgba(element.style.getPropertyValue("--event-color")), order: had?.order ?? state.events.size, words: [...(had?.words || []), ...words], x: from.x, y: from.y, w: to.x - from.x, h: to.y - from.y });
  };

  // Week and Month draw rows past the screen. A move shows only the days on screen.
  const { start, end } = app.dataset, shows = day => !start || day >= start && day < end;
  const weekdayOf = day => (new Date(...day.split("-").map((part, index) => part - (index === 1))).getDay() + 6) % 7;
  for (const cell of view.querySelectorAll("[data-day]")) {
    const day = cell.dataset.day, now = cell.matches(".now");
    if (!shows(day)) continue;
    state.days.set(day, { ...box(cell), color: back(cell), now, edges: ["month-top", "month-side", "year-foot"].map(name => cell.classList.contains(name)) });
    const date = cell.querySelector(".month-day-heading b, .day-number"), name = cell.querySelector(".dow"), count = cell.querySelector(".event-count");
    if (date) word("date|" + day, wordsIn(date), { day, disc: cell.matches(".month-date.current") ? back(date) : null });
    if (name) word("weekday|" + weekdayOf(day), wordsIn(name), { day });
    if (count?.textContent) word("count|" + day, wordsIn(count), { day });
    const plot = cell.querySelector(".month-plot"), ring = cell.querySelector(".year-ring");
    if (plot) { const { y, h } = box(plot); state.lines.push({ day, at: [y, y + h * .25, y + h * .5625] }); }
    if (ring) state.rings.set(day, { ...box(ring), members: JSON.parse(ring.dataset.members), colors: [...ring.children].map(arc => rgba(arc.getAttribute("stroke"))) });
  }
  for (const element of view.querySelectorAll("[data-event]")) {
    if (element.hidden || !shows(element.closest("[data-day]")?.dataset.day ?? selected)) continue;
    const { event: id, from, to } = element.dataset;
    if (from) { state.bars.push({ id, from, to, ...box(element), color: rgba(element.style.getPropertyValue("--event-color")), words: wordsIn(element), round: [element.matches(".begins"), element.matches(".ends")] }); continue; }
    event(element.closest("[data-day]")?.dataset.day ?? selected, id, element, element.matches(".month-block") ? [] : wordsOn(element));
  }
  const month = new Date(+selected.slice(0, 4), +selected.slice(5, 7) - 1, 1), names = ["short", "long"].map(form => new Intl.DateTimeFormat(undefined, { month: form }).format(month));
  const heads = wordsIn(title), weekday = (new Date(...selected.split("-").map((part, index) => part - (index === 1))).getDay() + 6) % 7;
  let monthly = false;
  heads.forEach((item, index) => {
    if (!monthly && names.includes(item.text)) { monthly = true; state.words.set("month", { ...item, head: true }); }
    else if (mode === "day" && index === 0) state.words.set("weekday|" + weekday, { ...item, head: true, day: selected });
    else if (mode === "day" && +item.text === +selected.slice(8)) state.words.set("date|" + selected, { ...item, head: true, day: selected });
    else state.words.set(/^20\d\d$/.test(item.text) && (mode === "month" || mode === "year") ? "year" : "title|" + item.text + index, { ...item, head: true });
  });
  wordsIn(period).forEach((item, index) => state.words.set(/^20\d\d$/.test(item.text) && !state.words.has("year") ? "year" : ["mode", "view", "dot"][index] || "period|" + index, { ...item, head: true }));

  if (mode === "month" || mode === "year") {
    const strip = view.querySelector(".month-weekdays, .year-head"), cells = [...strip.children].slice(1);
    state.head = { h: box(strip).h, color: back(cells[0]) };
    cells.forEach((cell, index) => word("weekday|" + index, wordsIn(cell), { strip: true }));
  }
  if (mode === "month") for (const row of view.querySelectorAll(".month-week")) {
    const days = [...row.querySelectorAll("[data-day]")].map(cell => cell.dataset.day), mine = days.includes(selected);
    if (!shows(days[0])) continue;
    [...row.querySelectorAll(".month-clock span")].forEach((label, index) => word(mine ? "band|" + index : `band|${index}|${days[0]}`, wordsIn(label)));
  }
  if (mode === "year") view.querySelectorAll(".year-month").forEach((label, index) => { if (label.textContent) word(names.includes(label.textContent) ? "month" : "gutter|" + index, wordsIn(label)); });
  if (mode === "week") {
    const strip = view.querySelector(".matrix-head"), labels = [...strip.children].slice(1);
    state.head = { h: box(strip).h, color: back(labels[0]) };
    labels.forEach((label, index) => wordsIn(label).forEach((item, place) => state.words.set(place ? `hours|${index}|${place}` : "band|" + index, item)));
    state.columns = labels.map(label => box(label).x);
    state.label = box(view.querySelector(".day-label")).w;
  }
  if (mode === "day") {
    state.days.set(selected, { x: 0, y: top, w: port.width, h: Math.max(port.height, box(view).h), color: back(view), now: view.matches(".now") });
    const plot = box(view.querySelector(".day-plot"));
    state.lines.push({ day: selected, at: [plot.y - 1, ...[...view.querySelectorAll(".day-rule")].map(rule => box(rule).y)] });
    state.rail = box(view.querySelector(".day-rail"));
    view.querySelectorAll(".day-band").forEach((band, index) => word("band|" + index, wordsIn(band)));
  }
  return state;
}

// ---- An event's shape: a strip that can bend. Straight it is a block, bent it is its arc of the day's ring ----
const inDay = (item, day, clock) => ({ wide: item.w / day.w, len: 0, h: item.h, fx: day.w - item.w > 1 ? (item.x - day.x) / (day.w - item.w) : 0, fy: clock && day.h - item.h > 1 ? (item.y - day.y) / (day.h - item.h) : 0, ox: 0, oy: clock ? 0 : item.y - day.y, bend: 0, face: UP });
const nearer = (ring, k) => ({ ...ring, len: ring.len * k, h: ring.h * k, ox: ring.ox * k, oy: ring.oy * k });
function onRing(ring, day, item) {
  const color = ring.colors.findIndex(value => value.join() === item.color.join());
  const peers = ring.members.filter(member => rgba(member.color).join() === item.color.join()), place = peers.findIndex(member => member.id === item.id);
  if (color < 0 || place < 0) return null;
  const share = TURN / ring.colors.length, size = share / peers.length, face = UP + color * share + (place + .5) * size, radius = ring.w * .37;
  return { wide: 0, len: size * radius, h: ring.w * .26, fx: .5, fy: (ring.y + ring.h / 2 - ring.w * .13 - day.y) / Math.max(1, day.h - ring.w * .26), ox: Math.cos(face) * radius, oy: Math.sin(face) * radius, bend: size, face, ring: true };
}
const onBar = (bar, day) => ({ wide: 1, len: 0, h: bar.h, fx: 0, fy: day.h - bar.h > 1 ? (bar.y - day.y) / (day.h - bar.h) : 0, ox: 0, oy: 0, bend: 0, face: UP });
function between(a, b, { x = 0, y = 0, turn = 0, tall = y }) {
  const goal = Math.abs(a.face - Math.PI / 2) < Math.abs(a.face - UP) && b.face === UP ? Math.PI / 2 : b.face;
  return { wide: lerp(a.wide, b.wide, x), len: lerp(a.len, b.len, x), fx: lerp(a.fx, b.fx, x), ox: lerp(a.ox, b.ox, turn), oy: lerp(a.oy, b.oy, turn), h: lerp(a.h, b.h, tall), fy: lerp(a.fy, b.fy, y), bend: lerp(a.bend, b.bend, turn), face: lerp(a.face, goal, turn) };
}
function shape(strip, day) {
  const w = strip.wide * day.w + strip.len;
  return { cx: day.x + strip.fx * (day.w - w) + w / 2 + strip.ox, cy: day.y + strip.fy * (day.h - strip.h) + strip.h / 2 + strip.oy, w, h: strip.h, bend: strip.bend, face: strip.face };
}

// ---- The plan of one change ----
export function plan(from, to) {
  const kind = from.mode + "-" + to.mode, turning = to.mode === "week" && from.mode !== "week";
  const kept = [...to.days.keys()].filter(day => from.days.has(day));
  const hull = (state, days) => { const all = days.map(day => state.days.get(day)); const x = Math.min(...all.map(d => d.x)), y = Math.min(...all.map(d => d.y)); return { x, y, w: Math.max(...all.map(d => d.x + d.w)) - x, h: Math.max(...all.map(d => d.y + d.h)) - y }; };
  const source = hull(from, kept), goal = hull(to, kept);
  const story = STORY[kind], count = story.moves.length;
  // How far move number i has come at p. The clock eases each move, so inside one things run evenly.
  const beat = (p, i) => clamp(p * count - i), last = p => beat(p, count - 1), step = p => turning ? beat(p, 0) : 0;
  const full = turning ? { y: goal.y, h: Math.max(goal.h, to.top + to.H - goal.y) } : goal;
  const band = p => { const t = beat(p, 0), end = turning ? full : goal; return { y: lerp(source.y, end.y, t), h: lerp(source.h, end.h, t) }; };
  const camera = p => {
    const t = turning ? 0 : beat(p, 0), now = band(p), sx = lerp(1, goal.w / source.w, t), sy = now.h / source.h, x = lerp(source.x, goal.x, t);
    return { x: value => x + (value - source.x) * sx, y: value => now.y + (value - source.y) * sy, sx, sy };
  };
  const place = (day, p, cam = camera(p)) => {
    const a = from.days.get(day), b = to.days.get(day);
    if (!a) return b;
    if (!b) return { x: cam.x(a.x), y: cam.y(a.y), w: a.w * cam.sx, h: a.h * cam.sy };
    const t = beat(p, 0);
    if (!turning) return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), w: lerp(a.w, b.w, t), h: lerp(a.h, b.h, t) };
    // Each day steps down to its own height, then widens into its row.
    const w = last(p);
    return { x: lerp(a.x, b.x, w), w: lerp(a.w, b.w, w), y: lerp(a.y, b.y, t), h: lerp(a.h, b.h, t) };
  };

  // Events that both views show, and those that only one does.
  const events = [], used = new Set();
  const stateIn = (state, key, item) => {
    const day = state.days.get(item.day);
    if (!day) return null;
    if (state.events.has(key)) return { strip: inDay(state.events.get(key), day, state.mode === "month"), words: state.events.get(key).words, box: state.events.get(key) };
    const bar = state.bars.find(bar => bar.id === item.id && item.day >= bar.from && item.day < bar.to);
    if (bar) { used.add(bar); const lead = [...state.days.keys()].find(day => day >= bar.from && to.days.has(day)) === item.day; return { strip: onBar(bar, day), words: lead ? bar.words : [], box: { x: day.x, y: bar.y } }; }
    const ring = state.rings.get(item.day), arc = ring && onRing(ring, day, item);
    return arc && { strip: arc, words: [], box: { x: day.x, y: day.y } };
  };
  for (const [key, item] of to.events) {
    const a = stateIn(from, key, item), b = stateIn(to, key, item);
    events.push({ key, ...item, a, b, words: pair(a?.words || [], b.words, a?.box, b.box) });
  }
  // On the staircase a day is its row of the week, squeezed: the same heights and order, so nothing moves inside it while it widens.
  const LABEL = 26;
  if (turning) for (const event of events) {
    const a = from.days.get(event.day), b = to.days.get(event.day), end = to.events.get(event.key), room = (a.w - LABEL - 1) / (b.w - to.label);
    event.squeezed = { x: a.x + LABEL + (end.x - b.x - to.label) * room, y: end.y, w: end.w * room, h: end.h };
    event.middle = inDay(event.squeezed, { x: a.x, y: b.y, w: a.w, h: b.h });
  }
  const others = [...from.events].filter(([, item]) => !to.days.has(item.day)).map(([key, item]) => ({ key, ...item, strip: inDay(item, from.days.get(item.day), from.mode === "month") }));
  const lost = [...from.events].filter(([key, item]) => to.days.has(item.day) && !to.events.has(key)).map(([key, item]) => ({ key, ...item, strip: inDay(item, from.days.get(item.day), from.mode === "month"), lost: true }));
  // The arcs that open into an event. The rest of a ring has nowhere to go and fades.
  const arcs = new Set(events.filter(({ a }) => a?.strip.ring).map(({ day, color }) => day + color));
  const size = state => ({ day: 15, week: 13, month: 8, year: 9 })[state.mode];
  const keys = new Set([...from.words.keys(), ...to.words.keys()]);
  return { from, to, kind, turning, story, beat, last, step, camera, place, events, others: [...others, ...lost], used, arcs, keys, kept: new Set(kept), scale: Math.min(1.9, size(to) / size(from)) };
}

// Pairs the words of a title across 2 views, in order. A longer form keeps the letters that both share.
function pair(a, b, boxA, boxB) {
  const list = [], rest = [...b];
  const alike = (x, y) => x.text === y.text || x.time && y.time && x.text[0] === y.text[0];
  for (const word of a) {
    const index = rest.findIndex(other => alike(word, other));
    if (index < 0) { list.push({ a: word, ax: word.x - boxA.x, ay: word.y - boxA.y }); continue; }
    for (const skipped of rest.splice(0, index)) list.push({ b: skipped, bx: skipped.x - boxB.x, by: skipped.y - boxB.y });
    const other = rest.shift();
    list.push({ a: word, b: other, ax: word.x - boxA.x, ay: word.y - boxA.y, bx: other.x - boxB.x, by: other.y - boxB.y });
  }
  for (const other of rest) list.push({ b: other, bx: other.x - boxB.x, by: other.y - boxB.y });
  return list;
}

// All parts of a move start together and stop together, at even speeds. Where events must pass, they go around on an arc instead of waiting.
const ARC = 2.5, soon = t => 1 - (1 - t) ** ARC, late = t => t ** ARC;
const block = (a, b, x, y = x) => { const w = lerp(a.w, b.w, x), h = lerp(a.h, b.h, y); return { cx: lerp(a.x, b.x, x) + w / 2, cy: lerp(a.y, b.y, y) + h / 2, w, h, bend: 0, face: UP }; };
function eventAt(scene, event, p, day) {
  const { a, b, middle, squeezed } = event, { from, to } = scene, first = scene.beat(p, 0), last = scene.last(p), step = scene.step(p);
  const start = from.events.get(event.key), end = to.events.get(event.key);
  // An event's height in its day changes on an arc; the day itself carries it.
  const carried = (a, b, homeA, homeB, x, y) => { const s = block({ ...a, y: a.y - homeA.y }, { ...b, y: b.y - homeB.y }, x, y); s.cy += day.y; return s; };
  const home = from.days.get(event.day), goal = to.days.get(event.day);
  // An arc straightens before it thickens.
  const unroll = (ring, goal, t) => shape(between(ring, goal, { x: t, y: soon(t), turn: 1 - (1 - t) ** 3, tall: late(t) }), day);
  if (scene.turning) {
    if (last > 0) return block(squeezed, end, last);
    if (!a) return shape(middle, day);
    if (start) return carried(start, squeezed, home, goal, soon(step), late(step));
    return a.strip.ring ? unroll(a.strip, middle, step) : shape(between(a.strip, middle, { x: step, y: step, turn: step }), day);
  }
  if (!a) return shape(b.strip, day);
  if (a.strip.ring) return unroll(nearer(a.strip, lerp(1, scene.kind === "year-day" ? 4 : 1.7, first)), b.strip, last);
  if (!start) return shape(between(a.strip, b.strip, { x: last, y: last, turn: last }), day);
  // The page of a day spreads its events by time. Those that end side by side step apart first, and heights come last, so neighbors pass clear.
  const within = (x, y, tall) => {
    const w = lerp(start.w / home.w, end.w / goal.w, x) * day.w, h = lerp(start.h, end.h, tall);
    return { cx: day.x + lerp((start.x - home.x) / home.w, (end.x - goal.x) / goal.w, x) * day.w + w / 2, cy: day.y + lerp((start.y - home.y) / home.h, (end.y - goal.y) / goal.h, y) * day.h + h / 2, w, h, bend: 0, face: UP };
  };
  return scene.kind === "week-day" ? within(end.w < goal.w * .8 ? soon(p) : late(p), soon(p), late(p)) : within(soon(p), p, p * p);
}

// ---- Today's light, the same in every view: a lamp behind the date and a halo past the edges ----
const LIGHT = {
  day: { rx: 480, ry: 400, cx: () => 20, cy: () => 0, blur: 40, spread: 0, inward: 1 },
  week: { rx: 230, ry: 110, cx: () => 16, cy: () => 24, blur: 16, spread: 4, inward: 0 },
  month: { rx: 75, ry: 100, cx: () => 13, cy: () => 13, blur: 16, spread: 4, inward: 0 },
  year: { rx: 26, ry: 10, cx: w => w / 2, cy: (w, h) => h / 2, blur: 7, spread: 3, inward: 0 },
};
function shine(ctx, r, a, b, t, { color, halo, lamp }) {
  const of = name => lerp(a[name], b[name], t), at = name => lerp(a[name](r.w, r.h), b[name](r.w, r.h), t), tint = alpha => `rgb(${color} / ${Math.max(0, alpha)})`;
  if (lamp > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    ctx.translate(r.x + at("cx"), r.y + at("cy"));
    ctx.scale(of("rx"), of("ry"));
    const beam = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    beam.addColorStop(0, tint(lamp));
    beam.addColorStop(1, tint(0));
    ctx.fillStyle = beam;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  // A soft edge, falling off as a blurred shadow does.
  const edge = (blur, spread, strength, side) => {
    if (strength < .01) return;
    const reach = blur + spread, fall = d => strength / (1 + Math.exp((d - spread) / (blur / 2) * 1.7)), stops = Array.from({ length: 9 }, (_, i) => [i / 8, i === 8 ? 0 : fall(reach * i / 8)]);
    const fill = (gradient, x, y, w, h) => { for (const [stop, alpha] of stops) gradient.addColorStop(stop, tint(alpha)); ctx.fillStyle = gradient; ctx.fillRect(x, y, w, h); };
    const { x, y, w, h } = r, X = x + w, Y = y + h, d = reach * side;
    if (side > 0) {
      fill(ctx.createLinearGradient(0, y, 0, y - d), x, y - d, w, d);
      fill(ctx.createLinearGradient(0, Y, 0, Y + d), x, Y, w, d);
      fill(ctx.createLinearGradient(x, 0, x - d, 0), x - d, y, d, h);
      fill(ctx.createLinearGradient(X, 0, X + d, 0), X, y, d, h);
      for (const [cx, cy, left, up] of [[x, y, 1, 1], [X, y, 0, 1], [x, Y, 1, 0], [X, Y, 0, 0]]) fill(ctx.createRadialGradient(cx, cy, 0, cx, cy, d), left ? cx - d : cx, up ? cy - d : cy, d, d);
    } else {
      fill(ctx.createLinearGradient(0, y, 0, y + reach), x, y, w, reach);
      fill(ctx.createLinearGradient(0, Y, 0, Y - reach), x, Y - reach, w, reach);
      fill(ctx.createLinearGradient(x, 0, x + reach, 0), x, y, reach, h);
      fill(ctx.createLinearGradient(X, 0, X - reach, 0), X - reach, y, reach, h);
    }
  };
  const inward = of("inward");
  edge(lerp(a.inward ? b.blur : a.blur, b.inward ? a.blur : b.blur, t), lerp(a.inward ? b.spread : a.spread, b.inward ? a.spread : b.spread, t), halo * (1 - ramp(inward, .85, 1)), 1);
  edge(LIGHT.day.blur, LIGHT.day.spread, halo * ramp(inward, .3, 1), -1);
}

// ---- Drawing ----
export function draw(ctx, scene, p, family, paper, line) {
  const { from, to } = scene, W = to.W, top = to.top, bottom = top + to.H, cam = scene.camera(p);
  const first = scene.beat(p, 0), last = scene.last(p), ringed = from.mode === "year", hue = ringed && !scene.turning ? first : last;
  const fonts = new Map();
  const letters = (text, x, y, size, weight, color, alpha, width, struck) => {
    if (alpha <= .01 || size < 2) return;
    const set = Math.round(weight / 50) * 50, key = set + text;
    ctx.font = `${set} 16px ${family}`;
    if (!scene.widths.has(key)) { const m = ctx.measureText(text); scene.widths.set(key, [m.width, m.fontBoundingBoxAscent]); }
    const [natural, ascent] = scene.widths.get(key), sy = size / 16, sx = width ? width / natural : sy;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(x, y);
    ctx.scale(sx, sy);
    ctx.fillStyle = color;
    ctx.fillText(text, 0, ascent);
    if (struck) ctx.fillRect(0, ascent * .68, natural, 1.2);
    ctx.restore();
  };
  // A word that both views show is 1 word. Where its form changes, the letters in common stay.
  const morph = (a, b, x, y, t, color, alpha = 1) => {
    const one = a && b ? null : a || b, size = one ? one.size : lerp(a.size, b.size, t), weight = one ? one.weight : lerp(a.weight, b.weight, t);
    if (one || a.text === b.text) return letters((one || a).text, x, y, size, weight, color, alpha, one ? one.w : lerp(a.w, b.w, t), (one || b).struck);
    let n = 0;
    while (n < a.text.length && a.text[n] === b.text[n]) n++;
    const lead = a.text.slice(0, n);
    ctx.font = `${Math.round(weight / 50) * 50} 16px ${family}`;
    const tight = lerp(a.w / a.size / ctx.measureText(a.text).width, b.w / b.size / ctx.measureText(b.text).width, t) * size, part = text => ctx.measureText(text).width * tight;
    const [leadW, aW, bW] = [lead, a.text.slice(n), b.text.slice(n)].map(part);
    if (lead) letters(lead, x, y, size, weight, color, alpha, leadW);
    letters(a.text.slice(n), x + leadW, y, size, weight, color, alpha * (1 - ramp(t, .2, .6)), aW);
    letters(b.text.slice(n), x + leadW, y, size, weight, color, alpha * ramp(t, .4, .8), bW);
  };

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, top, W, to.H);
  ctx.clip();
  ctx.fillStyle = paper;
  ctx.fillRect(0, top, W, to.H);
  const places = new Map(), visible = r => r.y < bottom && r.y + r.h > top && r.x < W && r.x + r.w > 0;
  const days = [...from.days.keys()].filter(day => !scene.kept.has(day)).concat([...to.days.keys()]);
  for (const day of days) {
    const r = scene.place(day, p, cam);
    places.set(day, r);
    if (!visible(r)) continue;
    const a = from.days.get(day), b = to.days.get(day);
    ctx.fillStyle = a && b ? mix(a.color, b.color, hue) : mix((a || b).color, (a || b).color, 0);
    ctx.fillRect(r.x, r.y, r.w, r.h);
    if (from.mode === "year" && from.days.get(day)?.now) {
      ctx.globalAlpha = 1 - ramp(first, 0, .5);
      ctx.strokeStyle = scene.accent;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(r.x + .75, r.y + .75, r.w - 1.5, r.h - 1.5);
      ctx.strokeStyle = paper;
      ctx.lineWidth = 1;
      ctx.strokeRect(r.x - .5, r.y - .5, r.w + 1, r.h + 1);
      ctx.strokeRect(r.x + 2, r.y + 2, r.w - 4, r.h - 4);
      ctx.globalAlpha = 1;
    }
    if (ringed && a) {
      ctx.globalAlpha = b ? 1 - ramp(first, .2, .6) : 1;
      ctx.fillStyle = scene.edge;
      const [head, side, foot] = a.edges;
      if (head) ctx.fillRect(r.x, r.y, r.w, 1);
      if (side) ctx.fillRect(r.x, r.y, 1, r.h);
      if (foot) ctx.fillRect(r.x, r.y + r.h - 1, r.w, 1);
      ctx.globalAlpha = 1;
    }
    if (ringed && !b) continue;
    ctx.fillStyle = line;
    ctx.globalAlpha = ringed ? ramp(first, .1, .5) : 1;
    ctx.fillRect(r.x + r.w - 1, r.y, 1, r.h);
    ctx.fillRect(r.x, r.y + r.h - 1, r.w, 1);
    ctx.globalAlpha = 1;
  }
  for (const day of days) {
    const a = from.days.get(day), b = to.days.get(day);
    if ((a || b).now && visible({ x: places.get(day).x - 24, y: places.get(day).y - 24, w: places.get(day).w + 48, h: places.get(day).h + 48 })) shine(ctx, places.get(day), LIGHT[a ? from.mode : to.mode], LIGHT[b ? to.mode : from.mode], p, scene.light);
  }
  const ruled = scene.kind === "month-day" && from.lines.find(({ day }) => day === to.selected);
  for (const [state, alpha] of [[from, 1 - ramp(scene.turning ? first : last, 0, .6)], [to, ramp(first, .5, 1)]]) for (const { day, at } of state.lines) {
    const r = places.get(day), own = state.days.get(day);
    if (!r || !visible(r) || state === from && ruled && to.days.has(day)) continue;
    ctx.globalAlpha = state === to && ruled ? 1 : to.days.has(day) || state === to ? alpha : 1;
    ctx.fillStyle = line;
    at.forEach((y, index) => {
      // The lines of a square in Month are the lines of its page in Day.
      const was = ruled && state === to && ruled.at[index], home = from.days.get(day);
      ctx.fillRect(r.x, r.y + (was ? lerp((was - home.y) / home.h, (y - own.y) / own.h, p) : (y - own.y) / own.h) * r.h, r.w, 1);
    });
  }
  ctx.globalAlpha = 1;
  const weekly = to.mode === "week" ? [to, ramp(last, .7, 1)] : from.mode === "week" ? [from, 1 - ramp(last, 0, .3)] : null;
  if (weekly && weekly[1]) for (const day of weekly[0].days.keys()) {
    const r = places.get(day);
    ctx.globalAlpha = weekly[1];
    ctx.fillStyle = line;
    for (const x of weekly[0].columns) ctx.fillRect(r.x + (x - 1) / W * r.w, r.y, 1, r.h);
    ctx.globalAlpha = 1;
  }

  if (to.rail) {
    // The edge of the dates in Week is the edge of the parts of the day.
    const r = places.get(to.selected), weekly = from.mode === "week";
    ctx.globalAlpha = weekly ? 1 : ramp(last, .5, 1);
    ctx.fillStyle = line;
    ctx.fillRect(r.x + to.rail.x / W * r.w, r.y, 1, lerp(from.days.get(to.selected).h, to.rail.h, p));
    ctx.globalAlpha = 1;
  }

  const strip = s => {
    if (Math.abs(s.bend) < .02) { ctx.fillRect(s.cx - s.w / 2, s.cy - s.h / 2, s.w, s.h); return; }
    const radius = s.w / s.bend;
    ctx.lineWidth = s.h;
    ctx.beginPath();
    ctx.arc(s.cx - Math.cos(s.face) * radius, s.cy - Math.sin(s.face) * radius, radius, s.face - s.bend / 2, s.face + s.bend / 2);
    ctx.stroke();
  };
  const paint = color => { ctx.fillStyle = ctx.strokeStyle = `rgb(${color.slice(0, 3).join()})`; };
  const held = lerp(1, scene.scale, first);
  for (const [day, ring] of from.rings) {
    const r = places.get(day), own = from.days.get(day);
    if (!visible(r)) continue;
    const share = TURN / ring.colors.length, size = ring.w * held;
    ctx.globalAlpha = scene.kept.has(day) ? 1 - ramp(first, 0, .5) : 1;
    ring.colors.forEach((color, index) => {
      if (scene.arcs.has(day + color)) return;
      paint(color);
      ctx.lineWidth = size * .26;
      ctx.beginPath();
      ctx.arc(r.x + r.w / 2, r.y + (ring.y + ring.h / 2 - own.y) / own.h * r.h, size * .37, UP + index * share, UP + (index + 1) * share);
      ctx.stroke();
    });
  }
  ctx.globalAlpha = 1;
  const beside = scene.others.flatMap(item => {
    const r = places.get(item.day);
    if (!r || !visible(r)) return [];
    const strip = shape({ ...item.strip, h: item.strip.h * held }, r);
    return [{ item, s: strip, x: strip.cx - strip.w / 2, y: strip.cy - strip.h / 2, alpha: item.lost ? 1 - ramp(first, 0, .5) : 1 }];
  });
  for (const { item, s, x, y, alpha } of beside) { ctx.globalAlpha = alpha; paint(item.color); ctx.fillRect(x, y, s.w, s.h); }
  for (const { item, s, x, y, alpha } of beside) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.rect(x, y, s.w, s.h);
    ctx.clip();
    for (const w of item.words) letters(w.text, x + (w.x - item.x) * held, y + (w.y - item.y) * held, w.size * held, w.weight, mix(w.color, w.color, 0), 1, w.w * held, w.struck);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
  for (const bar of from.bars) {
    if (scene.used.has(bar)) continue;
    const run = [...from.days.keys()].filter(day => day >= bar.from && day < bar.to), a = places.get(run[0]), b = places.get(run.at(-1)), own = from.days.get(run[0]);
    if (!a || !visible({ ...a, w: b.x + b.w - a.x })) continue;
    const h = bar.h * held, y = a.y + (bar.y - own.y) / Math.max(1, own.h) * a.h, x = a.x, w = b.x + b.w - a.x - 1;
    paint(bar.color);
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, [bar.round[0] ? 5 : 0, bar.round[1] ? 5 : 0, bar.round[1] ? 5 : 0, bar.round[0] ? 5 : 0]);
    ctx.fill();
    ctx.save();
    ctx.clip();
    for (const word of bar.words) letters(word.text, x + w / 2 + (word.x - bar.x - bar.w / 2) * held, y + (word.y - bar.y) * held, word.size * held, word.weight, mix(word.color, word.color, 0), 1, word.w * held);
    ctx.restore();
  }
  const written = [];
  for (const event of scene.events) {
    const r = places.get(event.day);
    if (!visible(r)) continue;
    const s = eventAt(scene, event, p, r);
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x - 1, r.y, r.w + 2, r.h);
    ctx.clip();
    ctx.globalAlpha = event.a ? 1 : ramp(last, .3, 1);
    paint(event.color);
    scene.log?.events.push({ id: event.key, day: event.day, x: s.cx - s.w / 2, y: Math.max(r.y, s.cy - s.h / 2), w: s.w, whole: s.h, h: Math.min(r.y + r.h, s.cy + s.h / 2) - Math.max(r.y, s.cy - s.h / 2), bend: s.bend, alpha: ctx.globalAlpha });
    strip(s);
    ctx.restore();
    ctx.globalAlpha = 1;
    written.push([event, r, s]);
  }
  for (const [event, r, s] of written) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x - 1, r.y, r.w + 2, r.h);
    ctx.clip();
    ctx.globalAlpha = event.a ? 1 : ramp(last, .3, 1);
    const settle = scene.turning ? event.a?.words.length ? scene.step(p) : 1 : scene.kind === "week-day" ? late(p) : last;
    if (Math.abs(s.bend) < .3 && s.h > 5) {
      const x = s.cx - s.w / 2, y = s.cy - s.h / 2;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, s.w, s.h);
      ctx.clip();
      for (const w of event.words) {
        const color = mix((w.a || w.b).color, (w.b || w.a).color, last);
        if (w.a && w.b) {
          // A word that changes lines goes around its neighbors, never through them: along the lower line, up or down at its end.
          const down = w.by - w.ay - (w.b.size - w.a.size) > w.a.size * .7, up = w.ay - w.by > w.a.size * .7;
          const sx = up ? ramp(settle, 0, .65) : down ? ramp(settle, .35, 1) : settle, sy = up ? ramp(settle, .55, 1) : down ? ramp(settle, 0, .45) : settle;
          morph(w.a, w.b, x + lerp(w.ax, w.bx, sx), y + lerp(w.ay, w.by, sy), settle, color);
        }
        else if (w.a) morph(w.a, null, x + w.ax, y + w.ay, 0, color, 1 - ramp(last, 0, .4));
        else morph(null, w.b, x + w.bx, y + w.by, 1, color, ramp(last, .3, 1));
      }
      ctx.restore();
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  const open = scene.story.moves.length === 1, strips = scene.turning ? scene.step(p) : open ? ramp(p, .5, .8) : first, h = lerp(from.head.h, to.head.h, strips);
  if (h > .5) { ctx.fillStyle = mix(from.head.color, to.head.color, strips); ctx.fillRect(0, top, W, h); ctx.fillStyle = line; ctx.fillRect(0, top + h - 1, W, 1); }
  const free = [];
  for (const key of scene.keys) {
    const a = from.words.get(key), b = to.words.get(key), day = (b || a).day || a?.day;
    const ride = word => word.head || word.strip ? { x: word.strip ? cam.x(word.x + word.w / 2) - word.w / 2 : word.x, y: word.y } : { x: cam.x(word.x + word.w / 2) - word.w / 2, y: cam.y(word.y + word.h / 2) - word.h / 2 };
    let x, y, t = hue, alpha = 1;
    const sign = scene.turning && (key.startsWith("band") || key.startsWith("count") && (!day || scene.kept.has(day)));
    if (sign) { free.push({ a, x: a?.x, y: a ? cam.y(a.y) : 0, t: 0, alpha: a ? 1 - ramp(p, 0, .12) : 0, color: mix((a || b).color, (a || b).color, 0) }); if (!a) free.pop(); if (b) free.push({ b, x: b.x, y: b.y, t: 1, alpha: ramp(p, .9, 1), color: mix(b.color, b.color, 0) }); continue; }
    if (a && b) {
      const at = day && places.get(day);
      if (at && from.days.get(day) && to.days.get(day)) {
        // What belongs to a day travels with it.
        const own = from.days.get(day), next = to.days.get(day);
        t = scene.turning ? scene.step(p) : hue;
        const wasX = a.strip && !scene.turning ? Math.min(30, (at.w - a.w) / 2) : a.x - own.x, goX = b.x - next.x;
        // The title of a day fills in order: the year leaves, the month makes room, and then the weekday and the date rise into it from their day.
        const up = b.head, weekday = key.startsWith("weekday");
        const wasY = a.strip ? a.y : at.y + (a.y - own.y);
        if (up) {
          // The top of a day is a clear lane: the date goes along it, and only then up.
          const lane = at.y + 3;
          x = lerp(at.x + wasX, b.x, weekday ? ramp(p, .1, .5) : ramp(p, .6, .82));
          if (weekday && !a.strip) t = ramp(p, .42, .57);
          if (!weekday) t = ramp(p, .82, 1);
          y = weekday ? lerp(wasY, b.y, ringed ? ramp(p, .74, .92) : a.strip ? ramp(p, .6, .8) : ramp(p, .42, .57)) : lerp(lerp(wasY, lane, ramp(p, .52, .62)), b.y, ramp(p, .82, 1));
        } else {
          x = at.x + lerp(wasX, goX, t);
          y = lerp(wasY, at.y + (b.y - next.y), t);
        }
      } else {
        // A heading changes in order: what goes leaves, what stays makes room, what comes arrives. Nothing crosses.
        const start = ride(a);
        let tx = t, ty = t;
        if (key.startsWith("band")) t = tx = ty = open ? ramp(p, .78, 1) : last;
        else if (key === "year") {
          // From the large line to the small one: clear of the words above it, then up, then into its place.
          const away = Math.max(a.x, 118), under = a.x < 118;
          t = ty = under ? ramp(p, .22, .42) : ramp(p, 0, .3);
          if (a.size === b.size || b.size > 20) { t = ty = tx = ramp(p, 0, .4); x = lerp(a.x, b.x, tx); }
          else x = p < .42 ? lerp(a.x, away, under ? ramp(p, 0, .22) : 0) : lerp(away, b.x, ramp(p, .42, .6));
          y = lerp(a.y, b.y, ty);
        } else if (key === "month") {
          if (a.head) { t = tx = ringed ? t : from.mode === "week" ? ramp(p, .14, .42) : ramp(p, .3, .6); ty = t; }
          else { ty = ramp(p, .1, .5); tx = t = ramp(p, .5, .72); }
        } else if (a.head) t = tx = ty = ramp(p, 0, .3);
        if (key !== "year") {
          x = lerp(start.x, b.x, tx);
          y = lerp(start.y, b.y, ty);
          if (key === "month" && !a.head) y = Math.max(b.y, y);
        }
      }
    } else if (a) {
      ({ x, y } = ride(a));
      const at = day && places.get(day), own = day && from.days.get(day);
      if (at) { x = at.x + (a.x - own.x) / own.w * at.w; y = at.y + (a.y - own.y); if (key.startsWith("count")) x = at.x + at.w - (own.x + own.w - a.x); }
      alpha = a.head ? 1 - ramp(p, 0, .12) : a.strip || day && scene.kept.has(day) || key.startsWith("band") && key.split("|").length === 2 ? 1 - ramp(first, 0, .5) : 1;
    } else {
      const at = day && places.get(day), next = day && to.days.get(day);
      x = at ? at.x + (b.x - next.x) / next.w * at.w : b.x;
      y = at ? at.y + (b.y - next.y) : b.y;
      alpha = key.startsWith("hours") ? ramp(last, .8, 1) : b.head ? ramp(p, .88, 1) : ramp(last, .5, 1);
    }
    const color = mix((a || b).color, (b || a).color, t), out = scene.turning ? scene.step(p) : last;
    const disc = (a?.disc || b?.disc) && { color: a?.disc || b.disc, alpha: a?.disc && b?.disc ? 1 : a?.disc ? 1 - ramp(out, .1, .7) : ramp(last, .3, .9) };
    free.push({ a, b, x, y, t, alpha, color, disc, loose: Boolean(a?.head || b?.head) });
  }
  const write = ({ a, b, x, y, t, color, alpha, disc, loose }) => {
    scene.log?.words.push({ text: (a || b).text + (a && b && a.text !== b.text ? ">" + b.text : ""), x, y, w: a && b ? lerp(a.w, b.w, t) : (a || b).w, h: (a && b ? lerp(a.size, b.size, t) : (a || b).size) * 1.1, alpha, loose });
    const size = a && b ? lerp(a.size, b.size, t) : (a || b).size, w = a && b ? lerp(a.w, b.w, t) : (a || b).w;
    if (disc) { ctx.save(); ctx.globalAlpha = disc.alpha; paint(disc.color); ctx.beginPath(); ctx.arc(x + w / 2, y + size * .61, size * .875, 0, TURN); ctx.fill(); ctx.restore(); }
    morph(a, b, x, y, t, color, alpha);
  };
  for (const item of free) if (!item.loose) write(item);
  ctx.restore();
  for (const item of free) if (item.loose) write(item);
}

// ---- The clock: it keeps its speed when it is sent another way ----
export function run({ canvas, scene, start, goal, duration, family, paper, line, onend }) {
  const ctx = canvas.getContext("2d"), dpr = Math.min(3, devicePixelRatio);
  scene.widths = new Map();
  canvas.width = Math.round(scene.to.W * dpr);
  canvas.height = Math.round((scene.to.top + scene.to.H) * dpr);
  let leg, frame;
  const state = { p: start, v: 0, goal };
  const { moves, holds, length } = scene.story, count = moves.length, total = duration / 1000 * length;
  const leave = (target, T) => {
    const d = target - state.p, v = state.v;
    // A path of the 5th degree from the place and speed of this moment to rest.
    leg = { p: state.p, v, T, target, a: 10 * d / T ** 3 - 6 * v / T ** 2, b: -15 * d / T ** 4 + 8 * v / T ** 3, c: 6 * d / T ** 5 - 3 * v / T ** 4, at: undefined };
  };
  const aim = (target, time) => {
    state.goal = target;
    if (time) { leave(target, time); return; }
    const at = state.p * count, near = target > state.p ? Math.floor(at + 1.0001) : Math.ceil(at - 1.0001), index = target > state.p ? near - 1 : near;
    leave(near / count, Math.max(.15, total * (moves[index] ?? .3) * Math.max(.45, Math.abs(near - at))));
  };
  const show = () => { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); draw(ctx, scene, clamp(state.p), family, paper, line); };
  const tick = time => {
    leg.at ??= time;
    const past = (time - leg.at) / 1000, t = Math.min(leg.T, past);
    state.p = leg.p + leg.v * t + leg.a * t ** 3 + leg.b * t ** 4 + leg.c * t ** 5;
    state.v = leg.v + 3 * leg.a * t ** 2 + 4 * leg.b * t ** 3 + 5 * leg.c * t ** 4;
    if (past >= leg.T) {
      state.p = leg.target;
      state.v = 0;
      if (leg.target === state.goal) { show(); onend(); return; }
      if (past >= leg.T + total * holds[Math.round(leg.target * count) - 1]) aim(state.goal);
    }
    show();
    frame = requestAnimationFrame(tick);
  };
  aim(goal);
  show();
  frame = requestAnimationFrame(tick);
  return { state, scene, aim, stop: () => cancelAnimationFrame(frame) };
}
export const inward = (from, to) => rank[to] < rank[from];
