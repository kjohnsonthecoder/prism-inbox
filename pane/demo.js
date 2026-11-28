// Sample data for ?demo: lets you (and the screenshots) see Prism Pane
// without signing in. Every name and address here is made up.

const GMAIL = { id: 'gmail:alex@example.com', provider: 'gmail', email: 'alex@example.com', color: '#ff6b6b' };
const OUTLOOK = { id: 'outlook:alex@example.net', provider: 'outlook', email: 'alex@example.net', color: '#5aa9ff' };

export function demoConfig() {
  return { googleClientId: 'demo', microsoftClientId: 'demo', accounts: [GMAIL, OUTLOOK], perAccount: 100 };
}

const now = Date.now();
const H = 3600_000;

const SAMPLES = [
  [GMAIL, 'hello@acme.example', 'Jordan Lee', 'jordan@clientco.example', 'Quote request for the spring order', 'Hi! Could you send pricing for 40 units by Friday? We are hoping to lock this in before the end of the month.', 0.3, true],
  [OUTLOOK, 'alex@example.net', 'City Library', 'notices@library.example', 'Your hold is ready for pickup', 'The book you reserved is waiting at the front desk until Saturday.', 0.8, true],
  [GMAIL, 'billing@acme.example', 'Northwind Supply', 'ar@northwind.example', 'Invoice #4821 is due next week', 'Attached is invoice #4821 for $1,240.00. Payment is due on the 5th.', 1.6, true],
  [GMAIL, 'alex+shop@example.com', 'Contoso Store', 'orders@contoso.example', 'Your order has shipped', 'Good news: your order is on its way and should arrive Tuesday.', 2.4, false],
  [OUTLOOK, 'alex.side@example.net', 'Fabrikam Events', 'team@fabrikam.example', 'Volunteer schedule for Saturday', 'Thanks for signing up! Here is the plan for the morning shift.', 3.1, true],
  [GMAIL, 'alex@example.com', 'Sam Rivera', 'sam@example.org', 'Dinner Thursday?', 'Are we still on for Thursday? I can book the table for 7.', 4.5, false],
  [OUTLOOK, 'alex@example.net', 'Tailspin Bank', 'alerts@tailspin.example', 'Your monthly statement is ready', 'Your statement for this month is now available to view online.', 7, false],
  [GMAIL, 'hello@acme.example', 'Priya Shah', 'priya@partner.example', 'Re: Partnership next steps', 'Sounds great. I looped in our ops lead so we can get the pilot started.', 9, false],
  [GMAIL, 'billing@acme.example', 'Payments', 'receipts@payments.example', 'Receipt for your payment', 'We received your payment of $89.00. Thanks!', 20, false],
  [OUTLOOK, 'alex.side@example.net', 'Fabrikam Events', 'team@fabrikam.example', 'Photos from last weekend', 'We put the photo album online. Thanks again for helping out.', 26, false],
  [GMAIL, 'alex+shop@example.com', 'Contoso Store', 'deals@contoso.example', 'Weekend sale: 20% off', 'Our biggest sale of the season starts now.', 30, false],
  [OUTLOOK, 'alex@example.net', 'Wide World Travel', 'trips@wideworld.example', 'Your trip itinerary', 'Here are the details for your upcoming trip.', 50, false],
  [GMAIL, 'alex@example.com', 'Taylor Kim', 'taylor@example.org', 'Book club pick', 'I vote for the mystery one. Thoughts?', 70, false],
];

export function demoData() {
  const data = new Map();
  for (const acc of [GMAIL, OUTLOOK]) data.set(acc.id, { messages: new Map(), known: [], status: 'ok', error: null });
  data.get(GMAIL.id).known = ['hello@acme.example', 'billing@acme.example'];
  data.get(OUTLOOK.id).known = ['alex.side@example.net'];
  SAMPLES.forEach(([acc, to, fromName, fromAddress, subject, snippet, hoursAgo, unread], i) => {
    const id = `demo${i}`;
    data.get(acc.id).messages.set(id, {
      key: `${acc.id}|${id}`, id, account: acc.id, provider: acc.provider,
      headers: { To: to, ...(acc.provider === 'gmail' ? { 'Delivered-To': to.includes('acme') ? acc.email : to } : {}) },
      fromName, fromAddress, to, cc: '', subject, snippet, date: now - hoursAgo * H, unread,
      link: acc.provider === 'gmail' ? 'https://mail.google.com/' : 'https://outlook.live.com/',
    });
  });
  return data;
}

export function demoBody(m) {
  return {
    html: true,
    body: `<p>Hi Alex,</p><p>${m.snippet}</p><p>Thanks,<br>${m.fromName}</p>`
      + '<p style="color:#888;font-size:12px">This is sample mail from Prism Pane\'s demo mode.</p>',
  };
}

// ---------- calendar ----------

function at(dayOffset, hour, minute = 0) {
  const d = new Date();
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, minute, 0, 0);
  return d.getTime();
}

function day(dayOffset) { return at(dayOffset, 0); }

const EVENTS = [
  // [account, title, start, end, extra]
  [GMAIL, 'Quarterly planning with Acme team', at(0, 9), at(0, 10), { location: 'Google Meet', joinUrl: 'https://meet.google.com/abc-defg-hij', calendar: 'Acme', description: 'Agenda:\n1. Spring order\n2. Pricing\n3. Hiring' }],
  [OUTLOOK, 'Dentist', at(0, 9, 30), at(0, 10, 15), { location: '12 Main St', description: 'Bring insurance card.' }],
  [GMAIL, 'Lunch with Sam', at(0, 12, 30), at(0, 13, 30), { location: 'Corner Cafe' }],
  [OUTLOOK, 'Volunteer call: Fabrikam Events', at(0, 16), at(0, 16, 30), { joinUrl: 'https://teams.live.com/meet/0000000000', organizer: 'Fabrikam Events', tentative: true }],
  [GMAIL, 'Invoice #4821 due', day(1), day(2), { allDay: true, calendar: 'Acme' }],
  [OUTLOOK, 'Gym', at(1, 7), at(1, 8), { status: 'free' }],
  [GMAIL, 'Client demo: Northwind', at(1, 14), at(1, 15), { joinUrl: 'https://meet.google.com/xyz-abcd-efg', organizer: 'Priya Shah', calendar: 'Acme' }],
  [OUTLOOK, 'Weekend trip', day(2), day(4), { allDay: true, location: 'Lake cabin' }],
  [GMAIL, 'Book club', at(3, 19), at(3, 20, 30), { location: "Taylor's place" }],
  [OUTLOOK, 'Car service', at(5, 8, 30), at(5, 9, 30), { location: 'Contoso Auto' }],
  [GMAIL, 'Acme weekly sync', at(5, 9), at(5, 9, 30), { joinUrl: 'https://meet.google.com/aaa-bbbb-ccc', calendar: 'Acme' }],
];

export function demoEvents() {
  const data = new Map();
  for (const acc of [GMAIL, OUTLOOK]) data.set(acc.id, { events: [], status: 'ok', error: null });
  EVENTS.forEach(([acc, title, start, end, extra = {}], i) => {
    data.get(acc.id).events.push({
      key: `${acc.id}|cal|ev${i}`, uid: `ev${i}`, account: acc.id, provider: acc.provider,
      calendar: acc.email, title, start, end, allDay: false, location: '', organizer: '', description: '',
      joinUrl: '', link: acc.provider === 'gmail' ? 'https://calendar.google.com/' : 'https://outlook.live.com/calendar/',
      status: 'confirmed', declined: false, tentative: false, ...extra,
    });
  });
  return data;
}
