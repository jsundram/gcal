async function checkVer(appVersion, versionPrefix){
  const tag = document.getElementById("ver");
  if(!tag) return;
  // Is a worker installed AT ALL? That is the only question cache keys can answer honestly, and
  // it exists purely to keep the tag hidden in a plain browser tab. What this device is RUNNING
  // is APP_V; see the comparison below.
  //
  // This block used to rank the keys — highest version, non-empty only — and treat the winner as
  // the installed version. A key cannot report that. sw.js calls skipWaiting()/clients.claim()
  // and topUpThenCollect() drops older generations, so the key set flips to the new version the
  // instant a worker activates, while this page keeps executing the bundle it parsed at launch:
  // clients.claim() reloads nothing. The comparison then found installed === latest and hid the
  // affordance on a device stranded one release back, with no way out — the tag did not believe
  // an update existed, so there was nothing to tap. (#17)
  //
  // The ranking and the non-empty filter went with it. Both existed to stop the KEY from lying
  // about currency, which APP_V now settles at the source; keeping the filter would do active
  // harm, hiding the tag on a device whose new cache is still the empty placeholder
  // ensureShellOnce() opens — precisely the stranded device it was written to protect.
  let installed = false;
  try{ installed = (await caches.keys()).some(k => k.startsWith(versionPrefix)); }catch{}
  if(!installed){ tag.hidden = true; return; }

  let latest = "";
  try{   // ?_= + no-store dodges both the SW cache and the HTTP cache → the live sw.js on the server
    const src = await (await fetch("./sw.js?_=" + Date.now(), {cache:"no-store"})).text();
    // Read the DECLARATION, not the first prefix-shaped string anywhere in the file: sw.js's
    // comments cite version names as examples, so an unanchored /app-v\d+/ scan can match a
    // comment and pin a permanent "tap to update" tag that does nothing when tapped
    // (forceUpdate() clears caches, reloads, and re-reads the same comment). Same expression as
    // scripts/sw-lint.py's ver(); keep the two in agreement.
    latest = (src.match(/const V\s*=\s*"([^"]*)"/) || ["", ""])[1];
  }catch{}   // offline: leave latest empty → neutral tag, never a false "behind"

  // Compare what is RUNNING against the server. APP_V is baked into this bundle, so a page still
  // executing an old app.js reports the old version no matter how current the cache is.
  const behind = latest && latest !== appVersion;
  tag.hidden = !behind;
  tag.className = "ver" + (behind ? " behind" : "");
  tag.textContent = behind ? `${appVersion} → ${latest}` : appVersion;
  tag.title = behind ? "New version available — tap to update" : "Up to date";
  tag.onclick = behind ? () => forceUpdate(versionPrefix) : null;
}

async function forceUpdate(versionPrefix){   // the hammer: drop every cache, reload → SW reinstalls the latest shell
  try{ await Promise.all((await caches.keys()).filter(key => key.startsWith(versionPrefix)).map(k => caches.delete(k))); }catch{}
  location.reload();
}

// Ask the active SW to top up any missing precache entries. iOS can reclaim Cache API contents
// (storage pressure, ~7 idle days) while leaving the registration in place, and sw.js only
// precaches on install — i.e. on a V bump. Without this nudge a device whose cache got evicted
// stays broken offline indefinitely; with it, one online launch repairs it.
function requestShellTopUp(){
  if(!("serviceWorker" in navigator) || !navigator.onLine) return;
  // getRegistration() resolves undefined when there's nothing registered; .ready would just
  // never settle, leaving a pending promise behind on every foreground.
  navigator.serviceWorker.getRegistration()
    .then(reg => { if(reg && reg.active) reg.active.postMessage("ensure-shell"); })
    .catch(() => {});
}

export function startShell(appVersion, versionPrefix, refresh, resume) {
  function checkShell() { checkVer(appVersion, versionPrefix); requestShellTopUp(); }
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
    navigator.serviceWorker.addEventListener("controllerchange", checkShell);
  }
  checkShell();
  window.InstallHint?.init({ auto: false });
  if (window.PullToRefresh) new PullToRefresh({ onRefresh: refresh }).init();
  addEventListener("visibilitychange", () => {
    if (!document.hidden) { checkShell(); resume(); }
  });
}
