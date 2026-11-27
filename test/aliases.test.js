import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseAddresses, stripPlus, makeOwnershipMatcher, aliasesForMessage,
  summarize, queryForAddress, queryForDomain, attachQueries,
} from '../src/aliases.js';

const PRIMARY = 'me@primary.example';

test('parseAddresses handles names, quotes and commas', () => {
  assert.deepEqual(
    parseAddresses('"Doe, Jane" <Jane@Example.com>, bob@x.io, Jane@example.com'),
    ['jane@example.com', 'bob@x.io'],
  );
  assert.deepEqual(parseAddresses(undefined), []);
});

test('stripPlus removes the +tag', () => {
  assert.equal(stripPlus('me+news@gmail.com'), 'me@gmail.com');
  assert.equal(stripPlus('me@gmail.com'), 'me@gmail.com');
});

test('ownership: own domains match any address, public domains only exact/plus', () => {
  const isOwn = makeOwnershipMatcher([PRIMARY, 'me@gmail.com']);
  assert.ok(isOwn('sales@primary.example'));
  assert.ok(isOwn('me+shop@gmail.com'));
  assert.ok(!isOwn('stranger@gmail.com'));
  assert.ok(!isOwn('someone@other.example'));
});

test('secondary-domain alias is credited instead of the rewritten primary', () => {
  const isOwn = makeOwnershipMatcher([PRIMARY, 'me@second.example']);
  const got = aliasesForMessage(
    { 'Delivered-To': PRIMARY, To: 'Me <me@second.example>' }, isOwn, PRIMARY,
  );
  assert.deepEqual(got, ['me@second.example']);
});

test('BCC / list mail with no own address in To falls back to Delivered-To', () => {
  const isOwn = makeOwnershipMatcher([PRIMARY]);
  assert.deepEqual(
    aliasesForMessage({ 'Delivered-To': 'info@primary.example', To: 'list@lists.example' }, isOwn, PRIMARY),
    ['info@primary.example'],
  );
  assert.deepEqual(aliasesForMessage({ To: 'list@lists.example' }, isOwn, PRIMARY), [PRIMARY]);
});

test('summarize groups by domain and sorts by volume', () => {
  const msgs = [
    { 'Delivered-To': PRIMARY, To: 'admin@second.example' },
    { 'Delivered-To': PRIMARY, To: 'admin@second.example' },
    { 'Delivered-To': PRIMARY, To: 'hello@second.example' },
    { 'Delivered-To': PRIMARY, To: PRIMARY },
  ];
  const groups = summarize(msgs, ['x@second.example'], PRIMARY);
  assert.equal(groups[0].domain, 'second.example');
  assert.equal(groups[0].count, 3);
  assert.deepEqual(groups[0].aliases.map((a) => a.address), ['admin@second.example', 'hello@second.example']);
  assert.equal(groups[1].domain, 'primary.example');
});

test('queries', () => {
  assert.equal(queryForAddress('a@b.co'), '{deliveredto:"a@b.co" to:"a@b.co" cc:"a@b.co"}');
  assert.equal(queryForDomain('b.co'), '{deliveredto:b.co to:b.co cc:b.co}');
});

test('domains seen in Delivered-To count as own even without send-as', () => {
  const msgs = [
    { 'Delivered-To': 'admin@third.example', To: 'admin@third.example' },
    { 'Delivered-To': PRIMARY, To: 'sales@third.example' },
  ];
  const groups = summarize(msgs, [], PRIMARY);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].domain, 'third.example');
  assert.equal(groups[0].count, 2);
});

test('primary rows exclude mail sent to the other aliases', () => {
  const groups = summarize([
    { 'Delivered-To': PRIMARY, To: PRIMARY },
    { 'Delivered-To': PRIMARY, To: 'admin@second.example' },
    { 'Delivered-To': PRIMARY, To: 'sales@primary.example' },
  ], ['x@second.example'], PRIMARY);
  attachQueries(groups, PRIMARY);
  const prim = groups.find((g) => g.domain === 'primary.example');
  const me = prim.aliases.find((a) => a.address === PRIMARY);
  assert.match(me.query, /-\{.*to:"admin@second\.example"/);
  assert.match(me.query, /-\{.*to:"sales@primary\.example"/);
  assert.ok(!/-\{[^}]*to:"me@primary/.test(me.query));
  // primary's domain group excludes only other-domain aliases
  assert.match(prim.query, /-\{to:"admin@second\.example" cc:"admin@second\.example"\}$/);
  // a non-primary alias gets no exclusion
  const second = groups.find((g) => g.domain === 'second.example');
  assert.equal(second.aliases[0].query, queryForAddress('admin@second.example'));
  assert.equal(second.query, queryForDomain('second.example'));
});
