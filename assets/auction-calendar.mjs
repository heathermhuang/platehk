import { isEstimatedAuctionEvent, readAuctionEventRange, trustedAuctionEventUrl } from './auction-event-range.mjs';

const HOUR = 60 * 60 * 1000;

function escapeIcs(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function calendarUtc(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error('Invalid event date');
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

export function matchesCalendarEvent(snapshot, event) {
  const shown = readAuctionEventRange(snapshot);
  const current = readAuctionEventRange(event);
  return !!(shown && current && shown.startMs === current.startMs && shown.endMs === current.endMs
    && snapshot.type === event.type && isEstimatedAuctionEvent(snapshot) === isEstimatedAuctionEvent(event));
}

export function calendarTiming(event, stamp = new Date()) {
  const range = readAuctionEventRange(event);
  if (!range) throw new Error('Invalid event range');
  const { startMs: start, endMs: end } = range;
  if (end <= stamp) return { state: 'ended' };
  if (isEstimatedAuctionEvent(event)) return { state: 'expected' };

  if (!(start <= stamp)) {
    const reminderAt = start - 24 * HOUR;
    return { state: 'upcoming', reminderAt: reminderAt > stamp ? reminderAt : null };
  }
  // Physical-session bounds describe the day or session, not a published closing time.
  if (event.type !== 'tvrm_eauction') return { state: 'scheduled', reminderAt: null };
  const reminderAt = end - HOUR;
  return { state: 'open', reminderAt: reminderAt > stamp ? reminderAt : null };
}

function foldCalendarLine(line, encoder) {
  let folded = '';
  let size = 0;
  for (const character of line) {
    const bytes = encoder.encode(character).length;
    if (size + bytes > 73) {
      folded += '\r\n ';
      size = 1;
    }
    folded += character;
    size += bytes;
  }
  return folded;
}

export function calendarEvent(event, title, source, stamp = new Date()) {
  if (!trustedAuctionEventUrl(source)) throw new Error('Invalid event source');
  const timing = calendarTiming(event, stamp);
  const description = 'Check the official source before applying or bidding. This is a saved snapshot, not a live subscription. ' + source;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Plate.hk//Auction calendar//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${escapeIcs(event.id)}@plate.hk`,
    `DTSTAMP:${calendarUtc(stamp)}`,
    `DTSTART:${calendarUtc(event.start_at)}`,
    `DTEND:${calendarUtc(event.end_at)}`,
    `SUMMARY:${escapeIcs(title)}`,
    `DESCRIPTION:${escapeIcs(description)}`,
    `URL:${escapeIcs(source)}`,
  ];
  if (timing.reminderAt) {
    const trigger = timing.state === 'open'
      ? `TRIGGER;VALUE=DATE-TIME:${calendarUtc(timing.reminderAt)}`
      : 'TRIGGER:-P1D';
    lines.push('BEGIN:VALARM', trigger, 'ACTION:DISPLAY', 'DESCRIPTION:Check the official auction details', 'END:VALARM');
  }
  lines.push('END:VEVENT', 'END:VCALENDAR');

  const encoder = new TextEncoder();
  return lines.map((line) => foldCalendarLine(line, encoder)).join('\r\n') + '\r\n';
}
