export const scopes = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/calendar.readonly",
];

export const recolorScope = "https://www.googleapis.com/auth/calendar.events.owned";

const oauth = "https://oauth2.googleapis.com";
const calendar = "https://www.googleapis.com/calendar/v3";

export class ApiError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

export function googleClient(config, fetcher = fetch, now = Date.now) {
  let access;
  let pending;
  const unavailable = () => new ApiError(502, "google_unavailable");

  async function fetchGoogle(url, options) {
    try {
      return await fetcher(url, { ...options, signal: AbortSignal.timeout(10000) });
    } catch {
      throw unavailable();
    }
  }

  async function tokenRequest(fields) {
    const response = await fetchGoogle(oauth + "/token", {
      method: "POST",
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        ...fields,
      }),
    });
    const body = await response.json().catch(() => ({}));
    if (body.error === "invalid_grant") throw new ApiError(401, "reconnect");
    if (!response.ok || !body.access_token) throw unavailable();
    return body;
  }

  async function accessToken(refreshToken) {
    if (access?.refresh === refreshToken && access.expires > now()) return access.value;
    if (pending?.refresh === refreshToken) return pending.promise;
    const promise = tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken })
      .then(token => {
        access = {
          refresh: refreshToken, value: token.access_token,
          expires: now() + Math.max(0, (+token.expires_in || 3600) - 60) * 1000,
        };
        return access.value;
      });
    pending = { refresh: refreshToken, promise };
    try { return await promise; } finally { if (pending?.promise === promise) pending = null; }
  }

  async function pages(path, args, refreshToken, paginate = true) {
    let pageToken;
    const items = [];
    for (let page = 0; page < 100; page++) {
      const query = new URLSearchParams(args);
      if (pageToken) query.set("pageToken", pageToken);
      const url = new URL(path + (query.size ? "?" + query : ""), calendar + "/");
      const get = async () => fetchGoogle(url, { headers: { Authorization: "Bearer " + await accessToken(refreshToken) } });
      let response = await get();
      if (response.status === 401) {
        access = undefined;
        response = await get();
      }
      if (!response.ok) throw unavailable();
      const body = await response.json();
      if (!paginate) return body;
      items.push(...(body.items || []));
      pageToken = body.nextPageToken;
      if (!pageToken) return items;
    }
    throw unavailable();
  }

  const calendarPath = id => `calendars/${encodeURIComponent(id)}`;
  const labelList = async (refresh, id) => {
    const calendar = await pages(calendarPath(id), {
      fields: "labelProperties(eventLabels(id,backgroundColor,name))",
    }, refresh, false);
    return calendar.labelProperties?.eventLabels || [];
  };

  return {
    authorize(state, codeChallenge, recolor = false) {
      return "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({
        client_id: config.clientId, redirect_uri: config.redirectUri,
        response_type: "code", scope: (recolor ? [...scopes, recolorScope] : scopes).join(" "), access_type: "offline",
        prompt: "consent", login_hint: config.owner, state,
        code_challenge: codeChallenge, code_challenge_method: "S256",
      });
    },
    async exchange(code, verifier, recolor = false) {
      const token = await tokenRequest({
        code, code_verifier: verifier, redirect_uri: config.redirectUri, grant_type: "authorization_code",
      });
      const identity = await fetchGoogle("https://openidconnect.googleapis.com/v1/userinfo", {
        headers: { Authorization: "Bearer " + token.access_token },
      });
      if (!identity.ok) throw unavailable();
      const person = await identity.json();
      if (!person.sub || !person.email_verified || person.email?.toLowerCase() !== config.owner) {
        throw new ApiError(403, "wrong_account");
      }
      const granted = token.scope?.split(" ") || [];
      if (!granted.includes(scopes[2])) throw new ApiError(403, "calendar_scope_missing");
      if (recolor && !granted.includes(recolorScope)) throw new ApiError(403, "color_scope_missing");
      return { refresh: token.refresh_token, subject: person.sub };
    },
    async revoke(refreshToken) {
      const response = await fetchGoogle(oauth + "/revoke", {
        method: "POST", body: new URLSearchParams({ token: refreshToken }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        if (body.error !== "invalid_token") throw unavailable();
      }
      access = undefined;
    },
    calendars: refresh => pages("users/me/calendarList", {
      maxResults: "250", showHidden: "true",
      fields: "nextPageToken,items(id,summary,summaryOverride,colorId,backgroundColor,primary,selected,accessRole)",
    }, refresh),
    colors: refresh => pages("colors", {}, refresh, false),
    labelList,
    async recolor(refresh, calendarId, eventId, labelId, etag) {
      const path = calendarPath(calendarId) + "/events/" + encodeURIComponent(eventId);
      const event = await pages(path, { fields: "etag,recurrence,status,locked,eventType" }, refresh, false);
      if (event.etag !== etag) throw new ApiError(409, "event_changed");
      if (event.recurrence?.length || event.status === "cancelled" || event.locked
          || (event.eventType && event.eventType !== "default")) throw new ApiError(403, "color_unavailable");
      const query = new URLSearchParams({ eventLabelVersion: "1", sendUpdates: "none", fields: "etag,eventLabelId" });
      const response = await fetchGoogle(new URL(path + "?" + query, calendar + "/"), {
        method: "PATCH",
        headers: {
          Authorization: "Bearer " + await accessToken(refresh),
          "Content-Type": "application/json",
          "If-Match": etag,
        },
        body: JSON.stringify({ eventLabelId: labelId }),
      });
      if (response.status === 412) throw new ApiError(409, "event_changed");
      if (response.status === 403) throw new ApiError(403, "color_permission");
      if (!response.ok) throw unavailable();
      return response.json();
    },
    async events(refresh, id, start, end) {
      const path = calendarPath(id);
      const events = await pages(path + "/events", {
        maxResults: "2500", timeMin: start, timeMax: end, singleEvents: "true", showDeleted: "false",
        fields: "nextPageToken,items(id,etag,summary,start,end,status,locked,eventType,recurringEventId,colorId,eventLabelId,attendees(self,responseStatus),location,description,htmlLink)",
      }, refresh);
      if (!events.some(event => event.eventLabelId)) return events;

      const labels = new Map((await labelList(refresh, id)).map(label => [label.id, label.backgroundColor]));
      return events.map(event => ({ ...event, labelColor: labels.get(event.eventLabelId) }));
    },
  };
}
