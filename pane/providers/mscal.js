// Outlook calendars through Microsoft Graph (delegated Calendars.Read).
// Reads every calendar in the mailbox for the requested window.

import { getJson, pool } from './http.js';
import { DAY, parseDateTime, findJoinUrl } from '../calendar.js';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const FIELDS = 'id,iCalUId,subject,start,end,isAllDay,location,webLink,onlineMeeting,onlineMeetingUrl,organizer,bodyPreview,isCancelled,showAs,responseStatus,isOrganizer';

function localZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

const call = (token, url) => getJson(url.startsWith('http') ? url : GRAPH + url, token, {
  label: 'Outlook calendar',
  headers: { Prefer: `outlook.timezone="${localZone()}"` },
});

/** All-day events are midnight-to-midnight in some zone; get the calendar date right. */
function allDayStart(dt) {
  const day = dt.dateTime.slice(0, 10);
  if (!/^(utc|etc\/utc|gmt)$/i.test(dt.timeZone || '')) return new Date(`${day}T00:00:00`).getTime();
  // Returned in UTC: the original midnight was within 14 hours of a UTC
  // midnight, so round to the nearest one to recover the date.
  const ms = parseDateTime(dt.dateTime, 'UTC');
  const rounded = new Date(Math.round(ms / DAY) * DAY);
  return new Date(rounded.getUTCFullYear(), rounded.getUTCMonth(), rounded.getUTCDate()).getTime();
}

function normalize(account, cal, e) {
  const allDay = !!e.isAllDay;
  const start = allDay ? allDayStart(e.start) : parseDateTime(e.start?.dateTime, e.start?.timeZone);
  let end = allDay ? allDayStart(e.end) : parseDateTime(e.end?.dateTime, e.end?.timeZone);
  if (!(end > start)) end = start;
  const resp = e.responseStatus?.response;
  return {
    key: `${account.id}|${cal.id}|${e.id}`,
    uid: e.iCalUId || e.id,
    account: account.id,
    provider: 'outlook',
    calendar: cal.name || '',
    title: e.subject || '(no title)',
    start,
    end,
    allDay,
    location: e.location?.displayName || '',
    organizer: e.isOrganizer ? '' : (e.organizer?.emailAddress?.name || e.organizer?.emailAddress?.address || ''),
    description: (e.bodyPreview || '').trim(),
    joinUrl: e.onlineMeeting?.joinUrl || e.onlineMeetingUrl || findJoinUrl(e.location?.displayName, e.bodyPreview),
    link: e.webLink || '',
    status: e.isCancelled ? 'cancelled' : e.showAs === 'free' ? 'free' : 'confirmed',
    declined: resp === 'declined',
    tentative: resp === 'tentativelyAccepted' || resp === 'notResponded' || e.showAs === 'tentative',
  };
}

export async function loadEvents(account, token, from, to) {
  const cals = (await call(token, '/me/calendars?$select=id,name&$top=50')).value || [];
  const range = `startDateTime=${encodeURIComponent(new Date(from).toISOString())}&endDateTime=${encodeURIComponent(new Date(to).toISOString())}`;
  const perCal = await pool(cals, 4, async (cal) => {
    const events = [];
    let url = `/me/calendars/${encodeURIComponent(cal.id)}/calendarView?${range}&$top=250&$select=${FIELDS}&$orderby=start/dateTime`;
    while (url && events.length < 1000) {
      const page = await call(token, url);
      events.push(...(page.value || []).map((e) => normalize(account, cal, e)));
      url = page['@odata.nextLink'];
    }
    return events;
  });
  return perCal.flat();
}
