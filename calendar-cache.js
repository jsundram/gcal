const open = new Promise((resolve, reject) => {
  const request = indexedDB.open("gcal-private", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("calendar");
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
open.catch(() => {});

async function use(mode, readOrWrite) {
  const database = await open;
  return new Promise((resolve, reject) => {
    const transaction = database.transaction("calendar", mode);
    const result = readOrWrite(transaction.objectStore("calendar"));
    transaction.oncomplete = () => resolve(typeof result === "function" ? result() : undefined);
    transaction.onabort = () => reject(transaction.error);
  });
}

export function read(keys) {
  return use("readonly", store => {
    const requests = keys.map(key => store.get(key));
    return () => requests.map(request => request.result);
  });
}

export function replace(days, info, before = Date.now() - 90 * 86400000) {
  return use("readwrite", store => {
    for (const [key, value] of days) store.put({ ...value, saved: info.saved }, key);
    if (info.calendars) store.put(info, "info");
    const cursor = store.openCursor();
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (!row) return;
      if (row.key !== "info" && row.value.saved < before) row.delete();
      row.continue();
    };
  });
}

export function clear() {
  return use("readwrite", store => { store.clear(); });
}

export function updateEvent(id, changes) {
  return use("readwrite", store => {
    const cursor = store.openCursor();
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (!row) return;
      const day = row.value;
      if (day.events?.some(event => event.id === id)) {
        row.update({ ...day, events: day.events.map(event => event.id === id ? { ...event, ...changes } : event) });
      }
      row.continue();
    };
  });
}
