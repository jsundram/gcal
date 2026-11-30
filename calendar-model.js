export const bands = [
  { label: "AM", hours: "before noon" },
  { label: "PM", hours: "noon – 5" },
  { label: "EVE", hours: "5 – midnight" },
];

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

export function parseTimePrefix(title) {
  const match = /^(\d{1,2})(?::?(\d{2}))?\s*(\?)?\s*(am|pm)(\?)?(?=\s|$|[:–—])(?:\s*[:–—]\s*|\s*)/i.exec(title);
  if (!match) return null;
  const [, hourText, minuteText, before, meridiem, after] = match;
  const hour = Number(hourText), minute = Number(minuteText || 0);
  if (hour < 1 || hour > 12 || minute > 59) return null;
  const minutes = (hour % 12 + (meridiem.toLowerCase() === "pm" ? 12 : 0)) * 60 + minute;
  return { minutes, tentative: Boolean(before || after), title: title.slice(match[0].length).trim() };
}

export function compactTime(minutes, tentative = false) {
  const hour = Math.floor(minutes / 60) % 12 || 12;
  return `${hour}${minutes % 60 ? pad(minutes % 60) : ""}${tentative ? "?" : ""}`;
}

export const bandOf = minutes => minutes < 720 ? 0 : minutes < 1020 ? 1 : 2;

export function fullTime(minutes) {
  const hour = Math.floor(minutes / 60) % 12 || 12;
  return `${hour}:${pad(minutes % 60)} ${minutes < 720 ? "AM" : "PM"}`;
}

const clockMinutes = date => date.getHours() * 60 + date.getMinutes();
const hex = color => typeof color === "string" && /^#[\da-f]{6}$/i.test(color);

export function eventColor(event, calendar, colors) {
  return [
    event.labelColor,
    colors?.event?.[event.colorId]?.background,
    calendar.backgroundColor,
    colors?.calendar?.[calendar.colorId]?.background,
  ].find(hex) || "#647786";
}

export function normalize(events, calendars, colors, range) {
  const byId = new Map(calendars.map(calendar => [calendar.id, calendar]));
  const groups = new Map(keysBetween(range.start, range.end).map(day => [day, []]));
  const distinct = new Map();
  for (const event of events) {
    if (event.id && byId.has(event.calendarId)) distinct.set(JSON.stringify([event.calendarId, event.id]), event);
  }
  for (const [id, event] of distinct) {
    const attending = event.attendees?.find(person => person.self);
    if (event.status === "cancelled" || attending?.responseStatus === "declined") continue;
    const calendar = byId.get(event.calendarId);
    const originalTitle = event.summary?.trim() || "(Untitled event)";
    const parsed = parseTimePrefix(originalTitle);
    const isDate = Boolean(event.start?.date);
    let first, until, minutes, inferred = false;
    if (isDate) {
      first = event.start.date;
      until = event.end?.date || addDays(first, 1);
      if (parsed && until === addDays(first, 1)) {
        inferred = true;
        minutes = parsed.minutes;
      }
    } else {
      const start = new Date(event.start?.dateTime);
      const end = new Date(event.end?.dateTime);
      if (!Number.isFinite(+start)) continue;
      first = dateKey(start);
      minutes = clockMinutes(start);
      until = addDays(first, 1);
      if (end > start) until = addDays(dateKey(new Date(+end - 1)), 1);
    }
    const match = inferred || (!isDate && parsed?.minutes === minutes);
    const title = match && parsed.title ? parsed.title : originalTitle;
    const tentative = event.status === "tentative" || attending?.responseStatus === "tentative" || Boolean(match && parsed?.tentative);
    const base = {
      id, calendarId: event.calendarId, title, originalTitle, tentative, inferred, minutes, first,
      sourceId: event.id, etag: event.etag, labelId: event.eventLabelId,
      colorEditable: Boolean(event.etag && !event.locked && (!event.eventType || event.eventType === "default")),
      recurring: Boolean(event.recurringEventId),
      start: event.start, end: event.end, allDay: isDate && !inferred,
      color: eventColor(event, calendar, colors), calendar: calendar.summaryOverride || calendar.summary || "Calendar",
      location: event.location, description: event.description, link: event.htmlLink,
    };
    const start = first < range.start ? range.start : first;
    const end = until > range.end ? range.end : until;
    for (const day of keysBetween(start, end)) {
      const continuation = day !== first;
      groups.get(day).push({ ...base, continuation, band: base.allDay ? -1 : continuation ? 0 : bandOf(minutes) });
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
