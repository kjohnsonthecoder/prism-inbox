// Pure calendar logic for Prism Pane: turn events from every account into
// one agenda, grouped by day, with clashes between events flagged. No DOM or
// network here, so it runs under plain Node tests.
//
// An event looks like:
//   { key, account, title, start: ms, end: ms, allDay, location, link,
//     joinUrl, organizer, calendar, status: 'confirmed'|'tentative'|'free' }
// All-day events use local midnight for start and an exclusive end.

export const DAY = 86_400_000;

/** Local midnight of the day containing `ms`. */
export function startOfDay(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Add whole calendar days (safe across daylight-saving changes). */
export function addDays(ms, n) {
  const d = new Date(ms);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

/** "2026-11-28" -> local midnight in ms. */
export function parseDateOnly(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
}

/**
 * Parse a provider date-time. Google sends RFC 3339 with an offset. Graph
 * sends "2026-11-28T09:00:00.0000000" plus a separate time zone, which we
 * ask to be either UTC or the browser's own zone.
 */
export function parseDateTime(value, timeZone) {
  if (!value) return NaN;
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(value)) return Date.parse(value);
  const trimmed = value.replace(/(\.\d{3})\d+$/, '$1');
  if (!timeZone || /^(utc|etc\/utc|gmt)$/i.test(timeZone)) return Date.parse(`${trimmed}Z`);
  return Date.parse(trimmed); // no offset: the browser reads it as local time
}

/** Two events clash when they overlap in time and neither is free/all-day. */
function busy(e) {
  return !e.allDay && e.status !== 'free' && e.status !== 'cancelled' && e.end > e.start;
}

/**
 * Mark events that overlap another busy event, and list what they clash
 * with. Clashes inside one account count too: a double booking is a double
 * booking, wherever it lives.
 */
export function markClashes(events) {
  const timed = events.filter(busy).sort((a, b) => a.start - b.start);
  for (const e of events) e.clashes = [];
  for (let i = 0; i < timed.length; i++) {
    for (let j = i + 1; j < timed.length && timed[j].start < timed[i].end; j++) {
      timed[i].clashes.push(timed[j].key);
      timed[j].clashes.push(timed[i].key);
    }
  }
  return events;
}

/**
 * Group events into days from `from` (local midnight) for `days` days.
 * Multi-day events appear on every day they touch. All-day events first,
 * then by start time.
 */
export function buildAgenda(events, from, days) {
  const out = [];
  for (let i = 0; i < days; i++) {
    const dayStart = addDays(from, i);
    const dayEnd = addDays(from, i + 1);
    const items = events
      .filter((e) => e.start < dayEnd && (e.end > dayStart || (e.end === e.start && e.start >= dayStart)))
      .sort((a, b) => (b.allDay - a.allDay) || a.start - b.start || a.title.localeCompare(b.title));
    out.push({ date: dayStart, items });
  }
  return out;
}

/** Drop declined and cancelled events, and duplicates of the same event. */
export function cleanEvents(events) {
  const seen = new Set();
  return events.filter((e) => {
    if (e.status === 'cancelled' || e.declined) return false;
    const sig = `${e.account}|${e.uid || e.key}|${e.start}`;
    if (seen.has(sig)) return false;
    seen.add(sig);
    return true;
  });
}

/** Human time range for one day's row: "9:00 – 9:30 AM", "All day", "Until 11 AM". */
export function timeLabel(e, dayStart, fmt = defaultFmt) {
  if (e.allDay) return 'All day';
  const dayEnd = addDays(dayStart, 1);
  const startsToday = e.start >= dayStart;
  const endsToday = e.end <= dayEnd;
  if (startsToday && endsToday) return `${fmt(e.start)} – ${fmt(e.end)}`;
  if (startsToday) return `From ${fmt(e.start)}`;
  if (endsToday) return `Until ${fmt(e.end)}`;
  return 'All day';
}

function defaultFmt(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** "Today", "Tomorrow", or "Mon, Dec 1". */
export function dayLabel(dayStart, now = Date.now()) {
  const today = startOfDay(now);
  if (dayStart === today) return 'Today';
  if (dayStart === addDays(today, 1)) return 'Tomorrow';
  if (dayStart === addDays(today, -1)) return 'Yesterday';
  return new Date(dayStart).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

/** Find a video-call link in free text (Meet, Teams, Zoom, Webex). */
export function findJoinUrl(...texts) {
  const re = /https:\/\/(?:meet\.google\.com\/[a-z-]+|teams\.microsoft\.com\/l\/meetup-join\/[^\s"'<>]+|teams\.live\.com\/meet\/[^\s"'<>]+|[\w.-]*zoom\.us\/[jw]\/[^\s"'<>]+|[\w.-]*webex\.com\/[^\s"'<>]+)/i;
  for (const t of texts) {
    const m = t && re.exec(t);
    if (m) return m[0].replace(/[).,;]+$/, '');
  }
  return '';
}

/** Strip tags from an event description for a plain-text preview. */
export function plainText(html) {
  if (!html) return '';
  return html
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n').trim();
}
