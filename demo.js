import { addDays, localDate, weekStart } from "./calendar-model.js";

const demoTitles = [
  ["Read through the chamber music program for the upcoming recital", "Field notes review", "Neighborhood supper"],
  ["Physical therapy", "Library pickup", "Ensemble rehearsal"],
  ["Project sync", "Send the revised parts to the players", "Dinner with friends"],
  ["Studio time", "Design review", "Community orchestra"],
  ["Weekly planning", "Pick up the repaired music stand", "Winter concert"],
  ["Market and coffee", "Practice session", "Board games at the library"],
  ["Brunch", "Quartet reading", "Film society screening"],
];

export function demoData(selected, fixture = "typical", range = null) {
  if (range) {
    const { calendars, events } = demoData(addDays(range.start, -7), fixture);
    for (let day = range.start; day < range.end; day = addDays(day, 7)) {
      events.push(...demoData(day, fixture).events);
    }
    return { calendars, events };
  }
  const start = weekStart(selected);
  const calendars = [
    { id: "studio", summary: "Studio", backgroundColor: "#396b94" },
    { id: "music", summary: "Music", backgroundColor: "#7753ae" },
    { id: "plans", summary: "Plans", backgroundColor: "#ae463b" },
    { id: "personal", summary: "Personal", backgroundColor: "#387663" },
  ];
  const events = [];
  function add(day, summary, hour, calendarId, minute = 0, length = 1) {
    const date = addDays(start, day);
    const startTime = localDate(date);
    startTime.setHours(hour ?? 0, minute);
    events.push({
      id: `${start}/${events.length}`, calendarId, summary,
      start: hour == null ? { date } : { dateTime: startTime.toISOString() },
      end: hour == null ? { date: addDays(date, length) } : { dateTime: new Date(+startTime + length * 3600000).toISOString() },
      location: hour == null ? undefined : "Cedar Community Center",
    });
  }
  if (fixture === "empty") {
    add(2, demoTitles[0][0], 19, "music");
    return { calendars, events };
  }
  for (let day = 0; day < 7; day++) {
    const [morning, afternoon, evening] = demoTitles[day];
    if (day !== 1 && day !== 2) add(day, morning, 9 + day % 3, "studio", day % 2 ? 30 : 0);
    if (day !== 1 && day !== 4 && day !== 5) add(day, afternoon, 13 + day % 3, day % 2 ? "studio" : "music");
    add(day, evening, 18 + day % 2, day % 2 ? "plans" : "music", 30);
  }
  add(0, "String trio reading", 20, "plans");
  add(2, "5pm? Meet the concert organizer", null, "plans");
  add(2, "Contemporary chamber music workshop with visiting performers", 19, "music");
  add(2, "Set up the recital space", 19, "studio");
  add(3, "Community arts festival", null, "personal", 0, 2);
  add(4, "Out-of-town guest", null, "plans");
  add(5, "Overnight recording session", 23, "music", 30, 2);
  add(6, "Spring registration opens", null, "personal");
  if (fixture === "busy") {
    add(0, "Jen Example (1990)", null, "personal");
    add(0, "Jennifer Example’s birthday", null, "plans");
    add(0, "~~6:30 am Early train~~", 9, "studio");
    for (let day = 0; day < 7; day++) {
      for (let index = 0; index < 4; index++) add(day, demoTitles[day][index % 3], 17 + index, calendars[index].id, 15);
    }
  }
  return { calendars, events };
}
