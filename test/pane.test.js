import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assignAliases, buildTree, filterMessages, inferConsumerAliases, parseFrom, emailDocument, hasRemoteImages,
} from '../pane/model.js';

const msg = (account, id, headers, extra = {}) => ({
  key: `${account}|${id}`, id, account, headers, fromName: '', fromAddress: '', subject: '', snippet: '', date: 0, unread: false, ...extra,
});

test('Gmail: plus addresses and Delivered-To aliases are credited', () => {
  const acc = { provider: 'gmail', email: 'me@gmail.com', known: [] };
  const ms = [
    msg('g', 1, { 'Delivered-To': 'me+shop@gmail.com', To: 'me+shop@gmail.com' }),
    msg('g', 2, { 'Delivered-To': 'me@gmail.com', To: 'Friend <friend@gmail.com>' }),
    msg('g', 3, { 'Delivered-To': 'me@gmail.com', To: 'Me <me@gmail.com>' }),
  ];
  assignAliases(acc, ms);
  assert.deepEqual(ms.map((m) => m.aliases), [['me+shop@gmail.com'], ['me@gmail.com'], ['me@gmail.com']]);
});

test('Outlook: consumer alias in To is inferred, strangers on other domains are not', () => {
  const known = ['me@outlook.com'];
  const ms = [
    msg('o', 1, { To: 'me.alias@hotmail.com' }),
    msg('o', 2, { To: 'list@lists.example' }),
    msg('o', 3, { To: 'me@outlook.com, other@outlook.com' }),
  ];
  assert.deepEqual(inferConsumerAliases(ms, known), ['me.alias@hotmail.com']);
  assignAliases({ provider: 'outlook', email: 'me@outlook.com', known: [] }, ms);
  assert.deepEqual(ms.map((m) => m.aliases), [['me.alias@hotmail.com'], ['me@outlook.com'], ['me@outlook.com']]);
});

test('Outlook: sent-from addresses seed custom-domain aliases', () => {
  const ms = [msg('o', 1, { To: 'hello@acme.example' }), msg('o', 2, { To: 'sales@acme.example' })];
  assignAliases({ provider: 'outlook', email: 'me@outlook.com', known: ['hello@acme.example'] }, ms);
  assert.deepEqual(ms.map((m) => m.aliases), [['hello@acme.example'], ['sales@acme.example']]);
});

test('buildTree groups per account and domain with unread counts', () => {
  const accounts = [{ id: 'g', provider: 'gmail', email: 'me@gmail.com' }, { id: 'o', provider: 'outlook', email: 'me@outlook.com' }];
  const ms = [
    { ...msg('g', 1, {}), aliases: ['hello@acme.example'], unread: true },
    { ...msg('g', 2, {}), aliases: ['billing@acme.example'] },
    { ...msg('g', 3, {}), aliases: ['me@gmail.com'], unread: true },
    { ...msg('o', 4, {}), aliases: ['me@outlook.com'] },
  ];
  const [g, o] = buildTree(accounts, ms);
  assert.equal(g.total, 3);
  assert.equal(g.unread, 2);
  assert.equal(g.groups[0].domain, 'acme.example');
  assert.equal(g.groups[0].total, 2);
  assert.equal(g.groups[0].unread, 1);
  assert.equal(o.groups[0].addresses[0].address, 'me@outlook.com');
});

test('filterMessages: selection, unread, search, newest first', () => {
  const ms = [
    { ...msg('g', 1, {}), aliases: ['hello@acme.example'], subject: 'Quote', date: 1, unread: true },
    { ...msg('o', 2, {}), aliases: ['me@outlook.com'], subject: 'Library hold', date: 3 },
    { ...msg('g', 3, {}), aliases: ['billing@acme.example'], subject: 'Invoice', date: 2 },
  ];
  assert.deepEqual(filterMessages(ms).map((m) => m.id), [2, 3, 1]);
  assert.deepEqual(filterMessages(ms, { domain: 'acme.example' }).map((m) => m.id), [3, 1]);
  assert.deepEqual(filterMessages(ms, { address: 'hello@acme.example' }).map((m) => m.id), [1]);
  assert.deepEqual(filterMessages(ms, { account: 'o' }).map((m) => m.id), [2]);
  assert.deepEqual(filterMessages(ms, {}, '', true).map((m) => m.id), [1]);
  assert.deepEqual(filterMessages(ms, {}, 'invoice').map((m) => m.id), [3]);
});

test('parseFrom', () => {
  assert.deepEqual(parseFrom('"Doe, Jane" <Jane@X.com>'), { name: 'Doe, Jane', address: 'jane@x.com' });
  assert.deepEqual(parseFrom('bob@x.com'), { name: '', address: 'bob@x.com' });
});

test('email document blocks remote images unless allowed and escapes plain text', () => {
  const blocked = emailDocument('<img src="https://t.example/p.gif">', { html: true });
  assert.match(blocked, /img-src data:;/);
  assert.match(emailDocument('x', { html: true, remoteImages: true }), /img-src data: https: http:;/);
  assert.match(emailDocument('<script>x</script>', { html: false }), /&lt;script&gt;/);
  assert.ok(hasRemoteImages('<img alt="" src="https://t.example/p.gif">'));
  assert.ok(!hasRemoteImages('<img src="data:image/png;base64,AA">'));
});
