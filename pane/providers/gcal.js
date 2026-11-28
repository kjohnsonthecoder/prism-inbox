// Google Calendar (read-only scope). Reads every calendar you have ticked in
// Google Calendar's own sidebar, for the requested window.

import { getJson, pool } from './http.js';
import { parseDateOnly, parseDateTime, findJoinUrl, plainText } from '../calendar.js';

const API = 'https://www.googleapis.com/calendar/v3';

const call = (token, path, params = {}) => {
  const url = new URL(API + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return getJson(url, token, { label: 'Google Calendar' });
};

function normalize(account, cal, e) {
  const allDay = !!e.start?.date;
  const start = allDay ? parseDateOnly(e.start.date) : parseDateTime(e.start?.dateTime);
  const end = allDay ? parseDateOnly(e.end?.date || e.start.date) : parseDateTime(e.end?.dateTime || e.start?.dateTime);
  const me = (e.attendees || []).find((a) => a.self);
  const video = (e.conferenceData?.entryPoints || []).find((p) => p.entryPointType === 'video')?.uri;
  const link = e.htmlLink ? `${e.htmlLink}${e.htmlLink.includes('?') ? '&' : '?'}authuser=${encodeURIComponent(account.email)}` : '';
  return {
    key: `${account.id}|${cal.id}|${e.id}`,
    uid: e.iCalUID || e.id,
    account: account.id,
    provider: 'gmail',
    calendar: cal.summaryOverride || cal.summary || '',
    title: e.summary || '(no title)',
    start,
    end: end > start ? end : start,
    allDay,
    location: e.location || '',
    organizer: e.organizer?.self ? '' : (e.organizer?.displayName || e.organizer?.email || ''),
    description: plainText(e.description || ''),
    joinUrl: e.hangoutLink || video || findJoinUrl(e.location, e.description),
    link,
    status: e.status === 'cancelled' ? 'cancelled' : e.transparency === 'transparent' ? 'free' : e.status || 'confirmed',
    declined: me?.responseStatus === 'declined',
    tentative: me?.responseStatus === 'tentative' || me?.responseStatus === 'needsAction',
  };
}

export async function loadEvents(account, token, from, to) {
  const list = await call(token, '/users/me/calendarList', { minAccessRole: 'reader', maxResults: '100' });
  const cals = (list.items || []).filter((c) => (c.selected || c.primary) && !c.hidden && !c.deleted);
  const perCal = await pool(cals, 4, async (cal) => {
    const events = [];
    let pageToken;
    do {
      const r = await call(token, `/calendars/${encodeURIComponent(cal.id)}/events`, {
        timeMin: new Date(from).toISOString(),
        timeMax: new Date(to).toISOString(),
        singleEvents: 'true',
        orderBy: 'startTime',
        maxResults: '250',
        ...(pageToken ? { pageToken } : {}),
      });
      events.push(...(r.items || []).map((e) => normalize(account, cal, e)));
      pageToken = r.nextPageToken;
    } while (pageToken && events.length < 1000);
    return events;
  });
  return perCal.flat();
}
