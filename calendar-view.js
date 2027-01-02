import { bands, compactTime, fullTime, localDate, dateKey, keysBetween, addDays, birthdayGroups, isAppointment, plainTitle, shortTitle, yearSummary, elasticDay, sideBySide } from "./calendar-model.js";

const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const dateTitle = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const dayTitle = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "long", day: "numeric" });
const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const monthName = new Intl.DateTimeFormat(undefined, { month: "short" });
const monthTitle = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
const dateTime = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });

function node(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content != null) element.textContent = content;
  return element;
}

const strikePattern = /~~([\s\S]+?)~~/g;

function appendTitle(target, title, prefix = "") {
  const parts = title.split(strikePattern);
  parts.forEach((part, index) => target.append(index % 2 ? node("s", "", part)
    : document.createTextNode((index === 0 ? prefix : "") + part)));
}

function displayEvents(events = []) {
  const birthdays = birthdayGroups(events);
  return events.flatMap(event => {
    const group = birthdays.get(event);
    if (!group) return event;
    return group.events[0] === event ? { ...event, birthdayName: group.first, birthdayCopies: group.events.slice(1) } : [];
  });
}

function appendEventName(target, event, prefix = "", whole = false) {
  if (!event.birthdayName) {
    appendTitle(target, whole ? event.title : shortTitle(event.title), prefix);
    return;
  }
  const name = node("span", "birthday-name");
  appendTitle(name, plainTitle(event.title) === event.title ? event.birthdayName : `~~${event.birthdayName}~~`);
  const cupcake = node("span", "birthday-mark", "🧁");
  cupcake.setAttribute("aria-hidden", "true");
  const birthday = node("span", "birthday-label");
  birthday.append(name, cupcake);
  target.append(document.createTextNode(prefix), birthday);
}

// A label's color shows exactly as chosen, and the words on it turn dark or white.
// The WCAG ratio favors dark words down to a luminance of .19, but on saturated mid-tones such as red, teal and blue
// white reads better. So words are white wherever white has a ratio of 3 or more, which is a luminance up to .3.
function inkOn(color) {
  const [r, g, b] = [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16) / 255)
    .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  return .2126 * r + .7152 * g + .0722 * b > .3 ? "#14181a" : "#fff";
}

function setEventColor(element, event) {
  element.style.setProperty("--event-color", event.color);
  element.style.setProperty("--event-ink", inkOn(event.color));
}

const appointments = events => events.filter(isAppointment).length;
function countText(events) {
  const count = appointments(events);
  return `${count} ${count === 1 ? "appointment" : "appointments"}`;
}

export function heading(mode, selected, { start, end }) {
  if (mode === "day") return dayTitle.format(localDate(selected));
  if (mode === "year") return selected.slice(0, 4);
  if (mode === "month") return monthTitle.format(localDate(selected));
  const days = [start, addDays(end, -1)].map(localDate);
  // Across New Year the range would spell out both years and take a second line. The period above it names them.
  return days[0].getFullYear() === days[1].getFullYear() ? shortDate.formatRange(...days) : days.map(day => shortDate.format(day)).join(" – ");
}
export function period(mode, selected, { start, end }) {
  const years = mode === "week" ? [...new Set([start, addDays(end, -1)].map(day => day.slice(0, 4)))].join("–") : mode === "day" ? selected.slice(0, 4) : "";
  return `${mode[0].toUpperCase()}${mode.slice(1)} view${years && " · " + years}`;
}

function eventTime(event, compact = false) {
  const start = compact ? compactTime(event.minutes, event.tentative) : fullTime(event.minutes);
  if (event.titleEndMinutes == null) return start;
  const end = event.titleEndMinutes % 1440;
  return start + "–" + (compact ? compactTime(end) : fullTime(end));
}

function timeDescription(event) {
  if (event.allDay) return event.continuation ? "All day, continued" : "All day";
  if (event.continuation) return "Continues from previous day";
  return eventTime(event) + (event.tentative ? ", tentative" : "");
}

function card(event, onEvent, agenda = false) {
  const button = node("button", "event");
  button.dataset.event = event.id;
  button.type = "button";
  setEventColor(button, event);
  const title = plainTitle(event.title);
  const status = title === event.title ? "" : ", cancelled";
  button.setAttribute("aria-label", `${timeDescription(event)}, ${title}${status}`);
  const text = node("span", "event-text");
  const time = event.allDay ? (event.continuation ? "↳ All day" : "All day")
    : event.continuation ? "↳"
    : agenda ? eventTime(event) + (event.tentative ? "?" : "") : eventTime(event, true);
  if (!event.birthdayName) text.append(node("span", "event-time", time));
  appendEventName(text, event, event.birthdayName ? "" : "\u00a0", agenda);
  button.append(text);
  if (agenda) {
    const info = [event.location];
    const end = event.displayEnd || event.end?.dateTime;
    const start = event.displayStart || event.start?.dateTime;
    if (end && start) {
      const duration = (Date.parse(end) - Date.parse(start)) / 60000;
      if (duration > 0) {
        const hours = Math.floor(duration / 60), minutes = Math.floor(duration % 60);
        info.unshift([hours && hours + "h", minutes && minutes + "m"].filter(Boolean).join(" "));
      }
    }
    if (info.some(Boolean)) button.append(node("span", "event-meta", info.filter(Boolean).join(" · ")));
  }
  button.onclick = () => onEvent(event);
  return button;
}

// The background of a day tells its time and nothing else, in every view.
export const timeOf = (day, today) => day < today ? "past" : day === today ? "now" : "ahead";

function dayButton(key, today, onDay, className) {
  const button = node("button", className + (key === today ? " current" : ""));
  button.type = "button";
  button.setAttribute("aria-label", dateTitle.format(localDate(key)));
  if (key === today) button.setAttribute("aria-current", "date");
  button.onclick = () => onDay(key);
  return button;
}

function weekView({ range, today, groups, onDay, onEvent }) {
  const matrix = node("div", "matrix");
  const labels = node("div", "matrix-head");
  labels.append(node("span", "band"));
  for (const band of bands) {
    const label = node("div", "band", band.label);
    label.append(node("span", "band-hours", band.hours));
    labels.append(label);
  }
  matrix.append(labels);
  for (const key of keysBetween(range.start, range.end)) {
    const date = localDate(key);
    const row = node("div", "week-row " + timeOf(key, today));
    row.dataset.day = key;
    const label = dayButton(key, today, onDay, "day-label");
    const events = displayEvents(groups.get(key));
    label.append(node("span", "dow", weekday.format(date)), node("span", "day-number", date.getDate()));
    if (appointments(events)) {
      label.append(node("span", "event-count", appointments(events)));
      label.setAttribute("aria-label", `${dateTitle.format(date)}, ${countText(events)}`);
    }
    row.append(label);
    const schedule = node("div", "schedule");
    const allDay = events.filter(event => event.allDay);
    if (allDay.length) {
      const lane = node("div", "all-day");
      lane.append(...allDay.map(event => card(event, onEvent)));
      schedule.append(lane);
    }
    const cells = node("div", "cells");
    for (const [index, band] of bands.entries()) {
      const eventsInBand = events.filter(event => event.band === index);
      const cell = node("div", eventsInBand.length ? "cell" : "cell empty");
      if (eventsInBand.length) {
        cell.setAttribute("role", "group");
        cell.setAttribute("aria-label", band.label);
      }
      cell.append(...eventsInBand.map(event => card(event, onEvent)));
      cells.append(cell);
    }
    schedule.append(cells);
    row.append(schedule);
    matrix.append(row);
  }
  return matrix;
}

function daySpan(event, day) {
  const from = event.minutes, end = event.displayEnd && new Date(event.displayEnd);
  const to = !end ? from + 60 : dateKey(end) > day ? 1440 : end.getHours() * 60 + end.getMinutes();
  return { event, from, to: Math.min(1440, to > from ? to : from + 60) };
}

export function dayView({ selected, groups, today, onEvent, loaded, preview }) {
  // A day's page carries its own time, so a swipe moves the day's color with its events.
  const agenda = node("div", "agenda " + timeOf(selected, today)), head = node("div", "day-head"), plot = node("div", "day-plot"), field = node("div", "day-field");
  const events = displayEvents(groups.get(selected)), timeless = event => event.allDay || event.continuation;
  const spans = sideBySide(events.filter(event => !timeless(event)).map(event => daySpan(event, selected)));
  const position = elasticDay(spans);
  head.append(...events.filter(timeless).map(event => card(event, onEvent, true)));
  bands.forEach(({ label }, index) => {
    const top = index ? position(bands[index - 1].endMinutes) : 0, name = node("b", "day-band", label);
    name.setAttribute("aria-hidden", "true");
    name.style.top = `${100 * top}%`;
    plot.append(name);
    if (!index) return;
    const rule = node("i", "day-rule");
    rule.style.top = name.style.top;
    plot.append(rule);
  });
  for (const { event, from, to, lane, lanes } of spans) {
    const button = card(event, onEvent, true), top = position(from), height = position(to) - top;
    Object.assign(button.style, { top: `${100 * top}%`, height: `calc(${100 * height}% - 1px)`, insetInlineStart: `${100 * lane / lanes}%`, width: `calc(${100 / lanes}% - ${lane < lanes - 1 ? 1 : 0}px)` });
    button.dataset.share = height;
    field.append(button);
  }
  plot.append(field);
  agenda.append(node("i", "day-rail"), head, plot);
  if (!events.length && (loaded || preview)) agenda.append(node("p", "unseen", "No events scheduled."));
  return agenda;
}

function fitDay(agenda, budget) {
  const plot = agenda.querySelector(".day-plot"), cards = [...plot.querySelectorAll(".event")];
  // The page scrolls only when the smallest event could not hold its line.
  const least = Math.max(240, ...cards.map(card => 26 / card.dataset.share));
  plot.style.height = `${Math.max(least, budget - agenda.querySelector(".day-head").offsetHeight)}px`;
  for (const card of cards) {
    const text = card.querySelector(".event-text"), meta = card.querySelector(".event-meta"), room = card.clientHeight - 6;
    text.style.maxHeight = "";
    if (meta) meta.hidden = false;
    const beside = meta?.offsetHeight ?? 0;
    if (meta) meta.hidden = text.scrollHeight + beside > room;
    text.style.maxHeight = `${Math.max(1, Math.floor((room - (meta?.hidden ? 0 : beside)) / 19)) * 19}px`;
  }
}

const mapStart = 8 * 60;
const mapEnd = bands.at(-1).endMinutes;
const mapPosition = time => (time - mapStart) / (mapEnd - mapStart);
const labelOffsets = [0, -3, 3, -6, 6, -9, 9];
const inMonthHeader = event => event.allDay || event.continuation || event.minutes < mapStart;

function monthClock() {
  const axis = node("div", "month-axis");
  axis.setAttribute("aria-hidden", "true");
  const clock = node("div", "month-clock");
  clock.append(...bands.map(({ label }) => node("span", "", label)));
  axis.append(clock);
  return axis;
}

function monthPlot(day, events) {
  const plot = node("span", "month-plot");
  const lanes = [];
  const placements = [];
  for (const event of events) {
    if (event.allDay) continue;
    const start = event.continuation ? 0 : event.minutes;
    const displayedEnd = event.displayEnd && new Date(event.displayEnd);
    const end = !displayedEnd ? start : dateKey(displayedEnd) > day ? mapEnd
      : displayedEnd.getHours() * 60 + displayedEnd.getMinutes();
    if (start < mapStart && end <= mapStart) continue;
    const from = Math.max(mapStart, start);
    const to = Math.max(from, end);
    const free = lanes.findIndex(ending => ending <= from);
    const lane = free < 0 ? lanes.length : free;
    lanes[lane] = to;
    placements.push({ event, from, to, lane });
  }
  placements.forEach(({ event, from, to, lane }) => {
    const block = node("span", "month-block");
    block.dataset.event = event.id;
    setEventColor(block, event);
    block.style.top = `${mapPosition(from) * 100}%`;
    block.style.height = `${(mapPosition(to) - mapPosition(from)) * 100}%`;
    block.style.insetInlineStart = `${100 * lane / lanes.length}%`;
    block.style.width = `${100 / lanes.length}%`;
    plot.append(block);
  });
  placements.sort((a, b) => (b.to - b.from) - (a.to - a.from));
  for (const { event, from } of placements) {
    const name = node("span", "month-event-name");
    name.dataset.event = event.id;
    setEventColor(name, event);
    appendEventName(name, event);
    name.dataset.position = mapPosition(from);
    plot.append(name);
  }
  return plot;
}

function monthView({ selected, range, groups, today, onDay }) {
  const month = node("div", "month");
  month.style.setProperty("--am-end", `${100 * mapPosition(bands[0].endMinutes)}%`);
  month.style.setProperty("--pm-end", `${100 * mapPosition(bands[1].endMinutes)}%`);
  const days = keysBetween(range.start, range.end);
  const weekdays = node("div", "month-weekdays");
  weekdays.append(node("span", "band"));
  const column = days.indexOf(today) % 7;
  for (const [index, day] of days.slice(0, 7).entries()) {
    weekdays.append(node("span", "band" + (index === column ? " this-weekday" : ""), weekday.format(localDate(day))));
  }
  month.append(weekdays);
  for (let start = 0; start < days.length; start += 7) {
    const dates = days.slice(start, start + 7).map(day => ({ day, events: displayEvents(groups.get(day)) }));
    const headerLines = Math.max(...dates.map(({ events }) => events.filter(inMonthHeader).length));
    const week = node("div", "month-week");
    week.style.setProperty("--header-lines", headerLines);
    week.append(monthClock());
    for (const { day, events } of dates) {
      const outside = selected.slice(0, 7) === day.slice(0, 7) ? "" : " outside";
      const button = dayButton(day, today, onDay, "month-date" + outside + " " + timeOf(day, today));
      button.dataset.day = day;
      const early = events.filter(event => !event.allDay && inMonthHeader(event)).length;
      const earlyLabel = early ? `, ${early} before 8 AM` : "";
      button.setAttribute("aria-label", `${dateTitle.format(localDate(day))}, ${countText(events)}${earlyLabel}`);
      const heading = node("span", "month-day-heading");
      heading.append(node("b", "", localDate(day).getDate()), node("span", "event-count", appointments(events) || ""));
      const header = node("span", "month-day-header");
      header.append(heading);
      for (const event of events.filter(inMonthHeader)) {
        const name = node("span", "month-header-event");
        name.dataset.event = event.id;
        setEventColor(name, event);
        const prefix = event.allDay ? "" : event.continuation ? "↳ " : fullTime(event.minutes).replace(" AM", "a") + " ";
        appendEventName(name, event, prefix);
        header.append(name);
      }
      button.append(header, monthPlot(day, events));
      week.append(button);
    }
    month.append(week);
  }
  return month;
}

function colorRing(colors) {
  const svg = tag => document.createElementNS("http://www.w3.org/2000/svg", tag);
  const ring = svg("svg");
  ring.setAttribute("class", "year-ring");
  ring.setAttribute("viewBox", "-10 -10 20 20");
  ring.setAttribute("aria-hidden", "true");
  colors.forEach((color, index) => {
    const arc = svg("circle");
    for (const [name, value] of Object.entries({
      r: 7.4, fill: "none", stroke: color, "stroke-width": 5.2, transform: "rotate(-90)",
      pathLength: colors.length, "stroke-dasharray": `1 ${colors.length - 1}`, "stroke-dashoffset": -index,
    })) arc.setAttribute(name, value);
    ring.append(arc);
  });
  return ring;
}

function yearView({ selected, range, groups, today, onWeek }) {
  const year = selected.slice(0, 4);
  const { spans, colors, members } = yearSummary(groups, today);
  const first = year + "-01-01", stop = `${+year + 1}-01-01`;
  const days = keysBetween(range.start, range.end);
  const weeks = [];
  for (let index = 0; index < days.length; index += 7) {
    const week = days.slice(index, index + 7), next = addDays(week[6], 1);
    const lanes = [];
    const bars = spans.flatMap(span => {
      const from = [span.from, week[0], first].sort().at(-1), to = [span.to, next, stop].sort()[0];
      if (from >= to) return [];
      const free = lanes.findIndex(end => end <= from);
      const lane = free < 0 ? lanes.length : free;
      lanes[lane] = to;
      return [{ span, from, to, lane, column: week.indexOf(from), length: keysBetween(from, to).length }];
    });
    weeks.push({ week, bars, lines: Math.max(1, lanes.length) });
  }
  const widest = new Map();
  for (const bar of weeks.flatMap(({ bars }) => bars)) {
    if (!(widest.get(bar.span)?.length >= bar.length)) widest.set(bar.span, bar);
  }

  const view = node("div", "year");
  const head = node("div", "year-head");
  head.append(node("span"), ...days.slice(0, 7).map(day => node("span", "", weekday.format(localDate(day)))));
  view.append(head);
  for (const { week, bars, lines } of weeks) {
    const row = node("button", "year-week");
    row.type = "button";
    row.style.setProperty("--lines", lines);
    row.onclick = () => onWeek(week.includes(today) ? today : week[0]);
    const busy = week.filter(day => day.startsWith(year) && colors.get(day)?.length).length;
    row.setAttribute("aria-label", [`Week of ${dateTitle.format(localDate(week[0]))}`,
      ...new Set(bars.map(({ span }) => plainTitle(span.title))), busy && `other events on ${busy} ${busy === 1 ? "day" : "days"}`].filter(Boolean).join(", "));
    const label = node("span", "year-month", +week[0].slice(8) <= 7 ? monthName.format(localDate(week[0])) : "");
    row.append(label);
    for (const [column, day] of week.entries()) {
      const date = +day.slice(8), inside = day.startsWith(year);
      const cell = node("span", ["year-day", inside && timeOf(day, today), day >= first && date <= 7 && "month-top", day >= first && date === 1 && column && "month-side", inside && addDays(day, 7) > days.at(-1) && "year-foot"].filter(Boolean).join(" "));
      cell.style.gridColumn = column + 2;
      cell.dataset.day = day;
      const covered = bars.some(({ from, to }) => day >= from && day < to);
      if (inside && !covered && colors.get(day)?.length) {
        const ring = colorRing(colors.get(day));
        ring.dataset.members = JSON.stringify(members.get(day));
        cell.append(ring);
      }
      row.append(cell);
    }
    for (const bar of bars) {
      const { span, from, to, lane, column, length } = bar;
      const element = node("span", ["year-bar", from === span.from && "begins", to === span.to && "ends"].filter(Boolean).join(" "));
      element.style.gridArea = `${lane + 1} / ${column + 2} / auto / span ${length}`;
      setEventColor(element, span.event);
      Object.assign(element.dataset, { event: span.event.id, from, to });
      if (widest.get(span) === bar) {
        const title = node("span", "year-title");
        appendTitle(title, shortTitle(span.title));
        element.append(title);
      }
      row.append(element);
    }
    if (week.includes(today) && today.startsWith(year)) {
      const mark = node("span", "year-today");
      mark.style.gridColumn = week.indexOf(today) + 2;
      row.append(mark);
    }
    view.append(row);
  }
  return view;
}

const views = { week: weekView, day: dayView, month: monthView, year: yearView };
export function renderCalendar(container, mode, options) {
  container.replaceChildren(views[mode](options));
}

// Week and Month draw more rows than the screen shows, so a scroll can run on. The rows on screen are fitted.
function onScreen(app, rows) {
  const { start, end } = app.dataset;
  return start ? rows.filter(row => { const day = (row.dataset.day ? row : row.querySelector("[data-day]")).dataset.day; return day >= start && day < end; }) : rows;
}

export function fitCalendar(app, scroll) {
  const status = scroll.querySelector(".status-row").offsetHeight, budget = scroll.clientHeight - status;
  scroll.style.setProperty("--status", `${status}px`);
  const month = app.querySelector(".month");
  if (month) fitMonth(month, budget, onScreen(app, [...month.querySelectorAll(".month-week")]));
  const year = app.querySelector(".year");
  if (year) {
    const lines = [...year.querySelectorAll(".year-week")].reduce((sum, row) => sum + Number(row.style.getPropertyValue("--lines")), 0);
    const line = Math.max(10, (budget - year.querySelector(".year-head").offsetHeight) / lines);
    // Whole device pixels keep every row, bar and ring the same height.
    year.style.setProperty("--line", `${Math.floor(line * devicePixelRatio) / devicePixelRatio}px`);
  }
  for (const agenda of app.querySelectorAll(".agenda")) fitDay(agenda, budget);
  const grid = app.querySelector(".matrix");
  if (!grid) return;
  const rows = onScreen(app, [...grid.querySelectorAll(".week-row")]), head = grid.querySelector(".matrix-head").offsetHeight;
  const height = () => head + rows.reduce((sum, row) => sum + row.offsetHeight, 0);
  grid.style.setProperty("--row", "0px");
  grid.classList.remove("tight");
  grid.style.setProperty("--lines", "2");
  if (height() > budget) grid.classList.add("tight");
  let previous = 2;
  for (const count of [3, 4, 5, 6, 8, 12, 1000]) {
    grid.style.setProperty("--lines", count);
    if (height() > budget) {
      grid.style.setProperty("--lines", previous);
      break;
    }
    previous = count;
    if (!rows.some(row => [...row.querySelectorAll(".event-text")].some(text => text.scrollHeight > text.clientHeight + 1))) break;
  }
  // The days on screen fill it. A fuller day keeps the height it needs, and the others share the rest equally, so an empty day stays empty.
  const needs = rows.map(row => row.offsetHeight);
  let share = (budget - head) / rows.length;
  for (let pass = 0; pass < rows.length; pass++) {
    const full = needs.filter(need => need > share);
    const next = (budget - head - full.reduce((sum, need) => sum + need, 0)) / (rows.length - full.length || 1);
    if (Math.abs(next - share) < .5) break;
    share = next;
  }
  grid.style.setProperty("--row", `${Math.max(0, Math.floor(share))}px`);
}

function fitMonth(month, budget, rows) {
  const headerHeight = month.querySelector(".month-weekdays").offsetHeight
    + rows.reduce((height, row) => height + row.querySelector(".month-day-header").offsetHeight + 1, 0);
  const height = Math.max(26, Math.floor((budget - headerHeight) / rows.length));
  month.style.setProperty("--plot-height", `${height}px`);
  month.classList.toggle("compact-clock", height < 30);
  const lineHeight = 10;
  const widths = [...month.querySelectorAll(".month-plot")].map(plot => [plot, plot.clientWidth]);
  for (const [plot, width] of widths) {
    const labels = [...plot.querySelectorAll(".month-event-name")];
    const columns = width >= 66 && labels.length >= 4 ? 2 : 1;
    const occupied = Array.from({ length: columns }, () => []);
    for (const label of labels) {
      const ideal = Math.min(height - lineHeight, Math.round(height * Number(label.dataset.position)));
      let placement;
      for (const offset of labelOffsets) {
        const y = ideal + offset;
        if (y < 0 || y + lineHeight > height) continue;
        const column = occupied.findIndex(positions => positions.every(other => Math.abs(y - other) >= lineHeight));
        if (column < 0) continue;
        placement = { y, column };
        break;
      }
      label.hidden = !placement;
      if (placement) {
        const { y, column } = placement;
        occupied[column].push(y);
        label.style.top = `${y}px`;
        label.style.insetInlineStart = `${100 * column / columns}%`;
        label.style.width = `${100 / columns}%`;
      }
    }
  }
}

const markup = /<(html|body|div|p|br|a|b|strong|i|em|u|s|span|font|h[1-6]|ul|ol|li|table|blockquote|img|meta)[\s/>]|&(nbsp|amp|lt|gt|quot|#\d+);/i;
const kept = { B: "b", STRONG: "b", I: "i", EM: "i", U: "u", S: "s", BR: "br", UL: "ul", OL: "ol", LI: "li", P: "p",
  DIV: "div", TR: "div", BLOCKQUOTE: "div", ...Object.fromEntries([1, 2, 3, 4, 5, 6].map(level => ["H" + level, "b"])) };
const dropped = "head,title,style,script,noscript,template,iframe,object,embed,svg,math,img,video,audio,form,[hidden]";

// Anyone who sends an invitation writes its description. So its markup is read in a document that runs and loads nothing,
// and only its text, plain formatting and links are made anew here. No attribute comes along but the address of a link.
function describe(source) {
  const result = node("div", "description");
  if (!markup.test(source)) { result.textContent = source.trim(); return result.textContent && result; }
  const page = new DOMParser().parseFromString(source, "text/html");
  page.querySelectorAll(dropped).forEach(element => element.remove());
  // Without blocks or breaks, the line ends of the source are the only ones there are.
  const isFlowed = Boolean(page.body.querySelector("div,p,br,ul,ol,table,blockquote,h1,h2,h3,h4,h5,h6"));
  result.classList.toggle("flowed", isFlowed);
  const copy = (from, to) => {
    for (const child of from.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) { to.append(isFlowed ? child.data.replace(/\s+/g, " ") : child.data); continue; }
      if (child.nodeType !== Node.ELEMENT_NODE || child.style?.display === "none") continue;
      const made = child.tagName === "A" ? outside(child.getAttribute("href")) : kept[child.tagName] && node(kept[child.tagName]);
      copy(child, made || to);
      if (!made) continue;
      if (made.tagName !== "BR" && !made.textContent.trim() && !made.querySelector("br")) continue;
      if (/^H\d$/.test(child.tagName)) { const line = node("p"); line.append(made); to.append(line); }
      else to.append(made);
    }
  };
  copy(page.body, result);
  // Mail programs pad a note with empty lines.
  for (const end of ["firstChild", "lastChild"]) {
    while (result[end] && !result[end].textContent.trim()) result[end].remove();
  }
  result.querySelectorAll("br").forEach(line => { if (line.previousSibling?.nodeName === "BR" && line.previousSibling.previousSibling?.nodeName === "BR") line.remove(); });
  return result.textContent.trim() && result;
}
function outside(address) {
  let url;
  try { url = new URL(address); } catch { return null; }
  if (!["https:", "http:", "mailto:", "tel:"].includes(url.protocol)) return null;
  const link = node("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

export function showDetails(dialog, event, labels, onEvent) {
  const body = dialog.querySelector("#detail-body");
  const title = node("h2");
  appendTitle(title, event.originalTitle);
  title.id = "detail-title";
  title.tabIndex = -1;
  const color = node("span", "calendar-tag");
  color.style.setProperty("--event-color", event.color);
  color.append(document.createTextNode(event.calendar));
  const lines = [];
  if (event.start.date) {
    const start = dateTitle.format(localDate(event.start.date));
    const last = event.end?.date ? addDays(event.end.date, -1) : event.start.date;
    lines.push(last === event.start.date ? start : start + " – " + dateTitle.format(localDate(last)));
    lines.push(event.inferred ? `Time in title · ${eventTime(event)}` : "All day");
    if (event.inferred) lines.push("Google Calendar · All day");
  } else {
    const formatRange = (start, end) => dateTime.format(new Date(start))
      + (end ? " – " + dateTime.format(new Date(end)) : "");
    if (event.titleTime) {
      lines.push("Displayed · " + formatRange(event.displayStart, event.displayEnd));
      lines.push("Google Calendar · " + formatRange(event.start.dateTime, event.end?.dateTime));
    } else {
      lines.push(formatRange(event.start.dateTime, event.end?.dateTime));
    }
  }
  if (event.tentative) lines.push("Tentative");
  body.replaceChildren(title, color);
  if (labels) body.append(labels);
  body.append(...lines.map(line => node("p", "detail-time", line)));
  if (event.location) body.append(node("p", "detail-location", event.location));
  const description = event.description && describe(event.description);
  if (description) body.append(description);
  const alsoListed = [event.birthdayCopies, event.copies].flatMap(copies => copies || []);
  if (alsoListed.length) {
    const copies = node("section", "birthday-copies");
    copies.append(node("h3", "", "Also listed as"));
    for (const copy of alsoListed) {
      const button = node("button");
      button.type = "button";
      appendTitle(button, copy.originalTitle);
      button.append(document.createTextNode(` · ${copy.calendar}`));
      button.onclick = () => onEvent(copy);
      copies.append(button);
    }
    body.append(copies);
  }
  try {
    const url = new URL(event.link);
    if (url.protocol === "https:" && url.hostname === "calendar.google.com") {
      const link = node("a", "original", "Open in Google Calendar ↗");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      body.append(link);
    }
  } catch { /* Google sometimes omits a link. */ }
  if (dialog.open) title.focus();
  else dialog.showModal();
}

export function labelPanel(schedule) {
  const panel = node("section", "label-panel");
  const title = node("h3", "", schedule.recurring ? "Color label for this occurrence" : "Color label");
  const status = node("p", "label-status");
  status.setAttribute("role", "status");
  const choices = node("div", "label-choices");
  panel.append(title, choices, status);
  return {
    panel, choices, status,
    show(labels, current, choose) {
      const named = node("div", "named-labels");
      const swatches = node("div", "label-swatches");
      swatches.setAttribute("role", "group");
      swatches.setAttribute("aria-label", "Other colors");

      for (const label of labels) {
        const name = label.name?.trim();
        const button = node("button", name ? "label-choice" : "label-choice label-swatch");
        const dot = node("i");
        dot.style.backgroundColor = label.backgroundColor;
        dot.setAttribute("aria-hidden", "true");
        button.type = "button";
        button.setAttribute("aria-pressed", String(label.id === current));
        button.append(dot);
        if (name) button.append(document.createTextNode(name));
        else button.setAttribute("aria-label", `Color swatch ${swatches.childElementCount + 1} (${label.backgroundColor})`);
        button.onclick = () => choose(label, button);
        (name ? named : swatches).append(button);
      }

      choices.replaceChildren();
      if (named.childElementCount) choices.append(named);
      if (swatches.childElementCount) {
        if (named.childElementCount) choices.append(node("p", "swatch-heading", "Other colors"));
        choices.append(swatches);
      }
    },
  };
}
