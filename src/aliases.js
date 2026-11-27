// Pure alias-detection logic. No Chrome or network APIs here, so it can be
// unit tested with plain Node.

// Public mailbox providers: matching on the domain alone would treat every
// stranger's address on them as "yours", so these only match exact addresses
// (or plus-address variants of an address you own).
export const PUBLIC_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com',
  'yahoo.com', 'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com',
]);

// Headers that can carry the address a message was actually delivered to.
// Delivered-To and X-Original-To are set by the receiving server, so they
// survive BCC and mailing lists where To/Cc do not.
export const RECIPIENT_HEADERS = ['Delivered-To', 'X-Original-To', 'To', 'Cc'];

const EMAIL_RE = /[A-Z0-9._%+'-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

/** Extract lowercased email addresses from a raw header value. */
export function parseAddresses(headerValue) {
  if (!headerValue) return [];
  const found = headerValue.match(EMAIL_RE) || [];
  return [...new Set(found.map((a) => a.toLowerCase()))];
}

export function domainOf(address) {
  return address.slice(address.lastIndexOf('@') + 1);
}

/** "me+news@x.com" -> "me@x.com" */
export function stripPlus(address) {
  const at = address.lastIndexOf('@');
  const local = address.slice(0, at);
  const plus = local.indexOf('+');
  return plus === -1 ? address : local.slice(0, plus) + address.slice(at);
}

/**
 * Build a matcher that decides whether an address belongs to the user.
 * @param {string[]} knownAddresses primary address + send-as aliases
 */
export function makeOwnershipMatcher(knownAddresses) {
  const known = new Set(knownAddresses.map((a) => a.toLowerCase()));
  const ownDomains = new Set(
    [...known].map(domainOf).filter((d) => !PUBLIC_DOMAINS.has(d)),
  );
  return (address) => {
    const a = address.toLowerCase();
    if (known.has(a) || known.has(stripPlus(a))) return true;
    return ownDomains.has(domainOf(a));
  };
}

/**
 * Decide which of the user's addresses a message was sent to.
 * @param {Record<string,string>} headers header name -> raw value
 * @param {(addr:string)=>boolean} isOwn
 * @param {string} primary the account's primary address
 * @returns {string[]} the user's addresses this message was addressed to
 */
export function aliasesForMessage(headers, isOwn, primary) {
  const primaryLc = primary.toLowerCase();
  const hits = new Set();
  for (const name of RECIPIENT_HEADERS) {
    for (const addr of parseAddresses(headers[name])) {
      if (isOwn(addr)) hits.add(addr);
    }
  }
  // Delivered-To for alias mail is often rewritten to the primary address.
  // If a more specific alias is present, credit only that.
  if (hits.size > 1) hits.delete(primaryLc);
  if (hits.size === 0) hits.add(primaryLc);
  return [...hits];
}

/**
 * Tally messages per alias and group them by domain.
 * @param {Array<Record<string,string>>} messages header maps
 * @param {string[]} knownAddresses primary + send-as addresses
 * @param {string} primary
 */
export function summarize(messages, knownAddresses, primary) {
  // Anything the receiving server stamped as Delivered-To is ours, even if it
  // is not set up as a send-as alias (e.g. a Workspace secondary domain).
  const delivered = messages.flatMap((h) => [
    ...parseAddresses(h['Delivered-To']), ...parseAddresses(h['X-Original-To']),
  ]);
  const isOwn = makeOwnershipMatcher([primary, ...knownAddresses, ...delivered]);
  const counts = new Map();
  for (const headers of messages) {
    for (const alias of aliasesForMessage(headers, isOwn, primary)) {
      counts.set(alias, (counts.get(alias) || 0) + 1);
    }
  }
  const domains = new Map();
  for (const [address, count] of counts) {
    const d = domainOf(address);
    if (!domains.has(d)) domains.set(d, { domain: d, count: 0, aliases: [] });
    const group = domains.get(d);
    group.count += count;
    group.aliases.push({ address, count });
  }
  const groups = [...domains.values()];
  for (const g of groups) g.aliases.sort((a, b) => b.count - a.count || a.address.localeCompare(b.address));
  groups.sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain));
  return groups;
}

/** Gmail search query that shows mail sent to one address. */
export function queryForAddress(address) {
  const a = `"${address}"`;
  return `{deliveredto:${a} to:${a} cc:${a}}`;
}

/** Gmail search query that shows mail sent to any address on a domain. */
export function queryForDomain(domain) {
  return `{deliveredto:${domain} to:${domain} cc:${domain}}`;
}

/**
 * Attach a Gmail search query to every group and alias row.
 *
 * Workspace rewrites Delivered-To on alias mail to the primary address, so a
 * plain query for the primary (or its domain) would also match everything
 * sent to the aliases. Rows that cover the primary therefore exclude mail
 * addressed to the user's other aliases, matching how messages are credited.
 */
export function attachQueries(groups, primary) {
  const p = primary.toLowerCase();
  const all = groups.flatMap((g) => g.aliases.map((a) => a.address));
  const exclude = (keep) => {
    const others = all.filter((a) => !keep.includes(a));
    if (!others.length) return '';
    return ' -{' + others.map((a) => `to:"${a}" cc:"${a}"`).join(' ') + '}';
  };
  for (const g of groups) {
    const members = g.aliases.map((a) => a.address);
    g.query = queryForDomain(g.domain) + (members.includes(p) ? exclude(members) : '');
    for (const a of g.aliases) {
      a.query = queryForAddress(a.address) + (a.address === p ? exclude([p]) : '');
    }
  }
  return groups;
}
