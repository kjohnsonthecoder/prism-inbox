import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAgenda, markClashes, cleanEvents, parseDateTime, parseDateOnly, timeLabel, startOfDay, addDays, findJoinUrl, plainText,
} from '../pane/calendar.js';

const base = new Date(2026, 10, 28).getTime(); // local midnight, Nov 28 2026
const hr = (h, m = 0) => base + (h * 60 + m) * 60_000;
const ev = (key, start, end, extra = {}) => ({ key, account: extra.account || 'a', title: key, start, end, allDay: false, status: 'confirmed', ...extra });

test('parseDateTime handles offsets, UTC and local Graph times', () => {
  assert.equal(parseDateTime('2026-11-28T09:00:00-05:00'), Date.UTC(2026, 10, 28, 14));
  assert.equal(parseDateTime('2026-11-28T14:00:00.0000000', 'UTC'), Date.UTC(2026, 10, 28, 14));
  assert.equal(parseDateTime('2026-11-28T09:00:00.0000000', 'America/New_York'), new Date(2026, 10, 28, 9).getTime());
  assert.equal(parseDateOnly('2026-11-28'), base);
});

test('clashes across accounts are flagged; free and all-day events never clash', () => {
  const evs = markClashes([
    ev('g1', hr(9), hr(10), { account: 'gmail' }),
    ev('o1', hr(9, 30), hr(10, 15), { account: 'outlook' }),
    ev('o2', hr(10, 15), hr(11), { account: 'outlook' }),
    ev('free', hr(9), hr(11), { status: 'free' }),
    ev('allday', base, addDays(base, 1), { allDay: true }),
  ]);
  const by = Object.fromEntries(evs.map((e) => [e.key, e.clashes]));
  assert.deepEqual(by.g1, ['o1']);
  assert.deepEqual(by.o1, ['g1']);
  assert.deepEqual(by.o2, []);
  assert.deepEqual(by.free, []);
  assert.deepEqual(by.allday, []);
});

test('agenda: multi-day events show on each day, all-day first', () => {
  const evs = [
    ev('trip', addDays(base, 1), addDays(base, 3), { allDay: true }),
    ev('late', hr(18), hr(19)),
    ev('early', hr(8), hr(9)),
    ev('holiday', base, addDays(base, 1), { allDay: true }),
  ];
  const days = buildAgenda(evs, base, 4);
  assert.deepEqual(days.map((d) => d.items.map((e) => e.key)), [['holiday', 'early', 'late'], ['trip'], ['trip'], []]);
});

test('overnight event labels', () => {
  const e = ev('night', hr(22), addDays(hr(2), 1));
  assert.match(timeLabel(e, base), /^From /);
  assert.match(timeLabel(e, addDays(base, 1)), /^Until /);
  assert.equal(timeLabel({ ...e, allDay: true }, base), 'All day');
});

test('cleanEvents drops declined, cancelled and duplicates', () => {
  const out = cleanEvents([
    ev('a', hr(1), hr(2), { uid: 'x' }),
    ev('b', hr(1), hr(2), { uid: 'x' }),
    ev('c', hr(3), hr(4), { declined: true }),
    ev('d', hr(5), hr(6), { status: 'cancelled' }),
  ]);
  assert.deepEqual(out.map((e) => e.key), ['a']);
});

test('join links and plain text', () => {
  assert.equal(findJoinUrl('', 'Join: https://us02web.zoom.us/j/123456?pwd=abc.'), 'https://us02web.zoom.us/j/123456?pwd=abc');
  assert.equal(findJoinUrl('https://meet.google.com/abc-defg-hij'), 'https://meet.google.com/abc-defg-hij');
  assert.equal(plainText('<p>Hi&nbsp;there</p><p>Bye</p>'), 'Hi there\nBye');
  assert.equal(startOfDay(hr(13)), base);
});
