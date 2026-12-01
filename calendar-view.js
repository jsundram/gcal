import { bands, compactTime, fullTime, localDate, keysBetween, addDays } from "./calendar-model.js";

const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const dateTitle = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const monthTitle = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
const dateTime = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });

function node(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content != null) element.textContent = content;
  return element;
}

export function heading(mode, selected, { start, end }) {
  if (mode === "day") return dateTitle.format(localDate(selected));
  if (mode === "month") return monthTitle.format(localDate(selected));
  return shortDate.formatRange(localDate(start), localDate(addDays(end, -1)));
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
  button.type = "button";
  button.style.setProperty("--event-color", event.color);
  // Use an alpha hex color so card backgrounds render without color-mix() support.
  button.style.setProperty("--event-tint", event.color + "52");
  button.setAttribute("aria-label", `${timeDescription(event)}, ${event.title}`);
  const text = node("span", "event-text");
  const time = event.allDay ? (event.continuation ? "↳ All day" : "All day")
    : event.continuation ? "↳"
    : agenda ? eventTime(event) + (event.tentative ? "?" : "") : eventTime(event, true);
  text.append(node("span", "event-time", time), document.createTextNode("\u00a0" + event.title));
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
    const row = node("div", "week-row" + (key === today ? " today-row" : ""));
    const label = dayButton(key, today, onDay, "day-label");
    label.append(node("span", "dow", weekday.format(date)), node("span", "day-number", date.getDate()));
    row.append(label);
    const schedule = node("div", "schedule");
    const events = groups.get(key) || [];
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

function dayView({ selected, groups, onEvent, loaded, preview }) {
  const agenda = node("div", "agenda");
  const events = groups.get(selected) || [];
  for (const [index, label] of ["All day", ...bands.map(band => band.label)].entries()) {
    const group = events.filter(event => event.band === index - 1);
    if (!group.length) continue;
    const section = node("section", "agenda-band");
    section.append(node("h2", "", label), ...group.map(event => card(event, onEvent, true)));
    agenda.append(section);
  }
  if (!events.length && (loaded || preview)) agenda.append(node("p", "empty-agenda", "No events scheduled."));
  return agenda;
}

function monthView({ selected, range, groups, today, onDay }) {
  const month = node("div", "month");
  const days = keysBetween(range.start, range.end);
  for (const day of days.slice(0, 7)) month.append(node("span", "band", weekday.format(localDate(day))));
  for (const day of days) {
    const date = localDate(day);
    const button = dayButton(day, today, onDay, "month-date" + (selected.slice(0, 7) === day.slice(0, 7) ? "" : " outside"));
    const events = groups.get(day) || [];
    button.append(node("span", "", date.getDate()));
    if (events.length) {
      button.setAttribute("aria-label", `${dateTitle.format(date)}, ${events.length} ${events.length === 1 ? "event" : "events"}`);
      const dots = node("span", "dots");
      dots.setAttribute("aria-hidden", "true");
      for (const event of events.slice(0, 6)) {
        const dot = node("i");
        dot.style.setProperty("--event-color", event.color);
        dots.append(dot);
      }
      if (events.length > 6) dots.append(node("span", "dot-more", `+${events.length - 6}`));
      button.append(dots);
    }
    month.append(button);
  }
  return month;
}

const views = { week: weekView, day: dayView, month: monthView };
export function renderCalendar(container, mode, options) {
  container.replaceChildren(views[mode](options));
}

export function fitWeek(app, scroll) {
  const grid = app.querySelector(".matrix");
  if (!grid) return;
  const budget = scroll.clientHeight - scroll.querySelector(".status-row").offsetHeight;
  grid.classList.remove("tight");
  grid.style.setProperty("--lines", "2");
  if (grid.offsetHeight > budget) grid.classList.add("tight");
  let previous = 2;
  for (const count of [3, 4, 5, 6, 8, 12, 1000]) {
    grid.style.setProperty("--lines", count);
    if (grid.offsetHeight > budget) {
      grid.style.setProperty("--lines", previous);
      break;
    }
    previous = count;
    if (![...grid.querySelectorAll(".event-text")].some(text => text.scrollHeight > text.clientHeight + 1)) break;
  }
}

export function showDetails(dialog, event, labels) {
  const body = dialog.querySelector("#detail-body");
  const title = node("h2", "", event.originalTitle);
  title.id = "detail-title";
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
  if (event.description) body.append(node("p", "description", event.description));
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
  dialog.showModal();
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
