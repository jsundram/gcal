export const scopes = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/calendar.readonly",
];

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

  return {
    authorize(state, codeChallenge) {
      return "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({
        client_id: config.clientId, redirect_uri: config.redirectUri,
        response_type: "code", scope: scopes.join(" "), access_type: "offline",
        prompt: "consent", login_hint: config.owner, state,
        code_challenge: codeChallenge, code_challenge_method: "S256",
      });
    },
    async exchange(code, verifier) {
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
      if (!token.scope?.split(" ").includes(scopes[2])) throw new ApiError(403, "calendar_scope_missing");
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
    async events(refresh, id, start, end) {
      const path = `calendars/${encodeURIComponent(id)}`;
      const events = await pages(path + "/events", {
        maxResults: "2500", timeMin: start, timeMax: end, singleEvents: "true", showDeleted: "false",
        fields: "nextPageToken,items(id,summary,start,end,status,colorId,eventLabelId,attendees(self,responseStatus),location,description,htmlLink)",
      }, refresh);
      if (!events.some(event => event.eventLabelId)) return events;

      const calendar = await pages(path, {
        fields: "labelProperties(eventLabels(id,backgroundColor))",
      }, refresh, false);
      const labels = new Map(calendar.labelProperties?.eventLabels?.map(label => [label.id, label.backgroundColor]));
      return events.map(event => ({ ...event, labelColor: labels.get(event.eventLabelId) }));
    },
  };
}
