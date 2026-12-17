/* Pahun operations admin: the page staff use to run the business day to day.
   Modules follow the admin feature template: access and security, dashboard, KPIs, monthly
   numbers, NPS, growth charts, users, custom-order requests, inbox, partners and approvals,
   orders, bookings, agents, push campaigns, monitoring, reminders and settings. */
import { h, fill, icon, toast, num, inr, pct, ago, dateFmt, dateTime, isToday, monthLabel, contactLinks, confirmDialog, formDialog, fold, lazy, table, exportBtn, lineChart, barChart, spark, downloadXlsx } from './ui.js';
import { connect, isoDay } from './data.js';
import { stickerPdf, startScanner, shrinkPhoto, queue, flushQueue, codeFrom, stickerNo, CODE_RE } from './stickers.js';
import { PARTNER_TYPES, PAID_TYPES, PARTNER_STATUS, ORDER_STATUS, BOOKING_STATUS, CLASS_STATUS, INVITE_STATUS, MONTHS, REQUEST_STATUS, SEGMENTS, SCREENS, ACTIVITY, BANDS } from './model.js';

// Refuse to run inside another site's frame (GitHub Pages can't send the header that does this).
if (window.top !== window.self) { document.body.textContent = 'This page can’t be shown inside another site.'; throw new Error('framed'); }
const root = document.getElementById('app');
const S = { api: null, me: null, view: '', timer: null, pulse: null, unseen: 0 };
const go = (hash) => { if (location.hash === `#${hash}`) route(); else location.hash = hash; };
const busy = () => document.querySelector('.dlg') || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
const act = (fn) => async (e) => { const b = e?.currentTarget; if (b) b.disabled = true; try { await fn(e); } catch (x) { if (x.auth) return start(); toast(x.message); } finally { if (b) b.disabled = false; } };
const pill = (text, kind = '') => h('span', { class: `pill ${kind}` }, text);
const statusPill = (s, map) => pill(map[s] || s, { pending: 'tint', new: 'tint', request: 'tint', info: 'line', approved: 'ok', paid_out: 'ok', done: 'ok', booked: 'ok', won: 'ok', replied: 'line', rejected: 'mute', cancelled: 'mute', lost: 'mute', closed: 'mute', suspended: 'red' }[s] || 'line');
const stat = (value, label, extra) => h('div', { class: 'stat' }, h('b', {}, value), h('span', {}, label), extra || null);
const change = (now, before) => {
  if (!before) return null;
  const d = ((now - before) / before) * 100;
  return h('span', { class: `chg ${d >= 0 ? 'up' : 'down'}` }, `${d >= 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(0)}%`);
};
const head = (title, sub, ...right) => h('div', { class: 'head' }, h('div', {}, h('h1', {}, title), sub ? h('div', { class: 'sub' }, sub) : null), h('div', { class: 'grow' }), ...right);
const chips = (opts, cur, onPick, counts = {}) => h('div', { class: 'chips' }, opts.map(([k, l]) => h('button', { class: 'chip', 'aria-pressed': String(cur === k), onclick: () => onPick(k) }, counts[k] != null ? `${l} · ${num(counts[k])}` : l)));
const privacy = () => h('div', { class: 'privacy small' }, 'Personal details here are for support only. Don’t share them or exported files outside the team.');

/* ---------- shell ---------- */
const NAV = [
  ['Overview', [['dashboard', 'Dashboard', 'home'], ['metrics', 'Metrics & numbers', 'chart']]],
  ['People', [['users', 'Users', 'users'], ['partners', 'Partners & approvals', 'partners'], ['agents', 'Agents', 'agents'], ['stickers', 'QR stickers', 'qr']]],
  ['Business', [['orders', 'Orders', 'orders'], ['bookings', 'Bookings', 'bookings'], ['classes', 'Class requests', 'bookings'], ['melas', 'Melas', 'bookings'], ['meets', 'City meets & invites', 'users'], ['titles', 'Patron titles', 'users'], ['requests', 'Custom requests', 'requests'], ['inbox', 'Inbox', 'inbox']]],
  ['Run', [['push', 'Push campaigns', 'push'], ['logs', 'Logs', 'logs'], ['reminders', 'Reminders', 'bell'], ['settings', 'Settings', 'settings']]],
];
function shell(active, content) {
  const p = S.pulse || {};
  const count = { partners: p.partners, inbox: p.contacts, requests: p.requests, orders: p.orders };
  return h('div', { class: 'shell' },
    h('aside', { class: 'side' },
      h('div', { class: 'brand' }, h('img', { src: '../demo/logo.png', alt: 'pahun' }), h('span', {}, 'Ops')),
      NAV.map(([group, items]) => h('div', { class: 'navgroup' }, h('div', { class: 'navlabel' }, group), items.map(([id, label, ic]) =>
        h('button', { class: 'nav', 'aria-current': active === id ? 'page' : null, onclick: () => go(id) }, icon(ic), h('span', { class: 'lbl' }, label), count[id] ? h('span', { class: 'count' }, count[id]) : null)))),
      h('a', { class: 'nav', href: '../' }, icon('craft'), h('span', { class: 'lbl' }, 'Crafts & review')),
      h('div', { class: 'grow' }),
      h('div', { class: 'who' }, h('div', {}, S.me?.name || ''), h('div', { class: 'small mute' }, S.me?.email || ''),
        S.api.mode === 'live' ? h('button', { class: 'btn ghost sm', onclick: act(async () => { await S.api.signOut(); start(); }) }, 'Sign out') : h('span', { class: 'mute small' }, 'Demo mode')),
    ),
    h('main', { class: 'main', id: 'main' },
      S.api.mode === 'demo' ? h('div', { class: 'banner' }, h('b', {}, 'Demo mode.'), 'Sample data, made up for this preview. Changes stay in this browser tab and reset when you reload.') : null,
      content,
    ),
  );
}
function render(view) { root.replaceChildren(view); }

/* ---------- sign-in: password, staff check, then the 6-digit code ---------- */
function loginBox(...kids) { return h('div', { class: 'login' }, h('div', { class: 'card stack' }, h('img', { src: '../demo/logo.png', alt: 'pahun' }), ...kids)); }
function signInView(err) {
  const email = h('input', { class: 'input', type: 'email', autocomplete: 'username', placeholder: 'you@pahun.in' });
  const pw = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
  const msg = h('div', { class: 'warn', role: 'alert' }, err || '');
  return loginBox(h('h1', {}, 'Pahun operations'), h('div', { class: 'small mute' }, 'For Pahun staff. You’ll need your password and the 6-digit code from your authenticator app.'),
    h('form', { class: 'stack', onsubmit: act(async (e) => { e.preventDefault(); msg.textContent = ''; try { await S.api.signIn(email.value, pw.value); start(); } catch (x) { msg.textContent = x.message; } }) },
      h('label', { class: 'f' }, 'Email', email), h('label', { class: 'f' }, 'Password', pw), msg, h('button', { class: 'btn', type: 'submit' }, 'Continue')));
}
function notAdminView(email) {
  return loginBox(h('h1', {}, 'This account isn’t an admin'), h('div', {}, `${email} is not on the staff list. Ask the owner to add it in Supabase, or switch account.`),
    h('button', { class: 'btn', onclick: act(async () => { await S.api.signOut(); start(); }) }, 'Switch account'));
}
function codeView(factorId, intro, qr, secret) {
  const code = h('input', { class: 'input code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 7, placeholder: '123 456' });
  const msg = h('div', { class: 'warn', role: 'alert' });
  return loginBox(h('h1', {}, qr ? 'Set up 2-step sign-in' : 'Enter your code'), h('div', { class: 'small' }, intro),
    qr ? h('div', { class: 'qr' }, h('img', { src: qr, alt: 'QR code to add Pahun to your authenticator app', width: 180, height: 180 })) : null,
    secret ? h('div', { class: 'small mute' }, 'Can’t scan? Type this key: ', h('code', {}, secret)) : null,
    h('form', { class: 'stack', onsubmit: act(async (e) => { e.preventDefault(); msg.textContent = ''; try { await S.api.verify(factorId, code.value); start(); } catch (x) { msg.textContent = x.message.includes('Invalid') ? 'That code didn’t match. Codes change every 30 seconds; try the new one.' : x.message; } }) },
      h('label', { class: 'f' }, '6-digit code', code), msg, h('button', { class: 'btn', type: 'submit' }, 'Sign in')),
    h('button', { class: 'btn ghost sm', onclick: act(async () => { await S.api.signOut(); start(); }) }, 'Use another account'));
}

/* ---------- dashboard: tiles and growth charts ---------- */
let range = Number(localStorage.getItem('ops.range')) || 30;
function dashboardView() {
  const charts = h('div', {});
  const drawCharts = () => fill(charts, lazy(() => S.api.daily(range), (rows) => [
    h('div', { class: 'grid2 charts' },
      h('div', { class: 'card' }, h('h3', {}, 'Total users'), lineChart(rows, [{ name: 'Total users', key: 'total_users', cls: 's1' }], 'Total users by day')),
      h('div', { class: 'card' }, h('h3', {}, 'New users per day'), barChart(rows, 'new_users', 'new users', 'New users per day')),
      h('div', { class: 'card span2' }, h('div', { class: 'row' }, h('h3', {}, 'Active and returning users'), h('div', { class: 'grow' }),
        h('span', { class: 'legend' }, h('span', { class: 'key s1' }), 'Active'), h('span', { class: 'legend' }, h('span', { class: 'key s2' }), 'Returning (seen on an earlier day)')),
        lineChart(rows, [{ name: 'Active', key: 'active', cls: 's1' }, { name: 'Returning', key: 'repeat', cls: 's2' }], 'Active and returning users by day')),
    ),
    fold('dailytable', 'Daily numbers', table([
      { key: 'day', label: 'Day', cell: (r) => dateFmt(`${r.day}T00:00:00`) },
      { key: 'new_users', label: 'New', num: true }, { key: 'total_users', label: 'Total', num: true },
      { key: 'active', label: 'Active', num: true }, { key: 'repeat', label: 'Returning', num: true }, { key: 'orders', label: 'Orders', num: true },
    ], [...rows].reverse()).el, { open: false, extra: exportBtn('pahun-daily', [{ key: 'day', label: 'Day' }, { key: 'new_users', label: 'New users' }, { key: 'total_users', label: 'Total users' }, { key: 'active', label: 'Active' }, { key: 'repeat', label: 'Returning' }, { key: 'orders', label: 'Orders' }], async () => rows) }),
  ]));
  drawCharts();
  return shell('dashboard', [
    head('Dashboard', `Hello ${S.me?.name?.split(' ')[0] || ''}. Numbers refresh every minute.`),
    lazy(async () => [await S.api.tiles(), await S.api.daily(14)], ([t, d]) => {
      const week = d.slice(-7);
      return [
        h('div', { class: 'stats six' },
          stat(num(t.users), 'Total users', h('div', { class: 'sx' }, `+${num(t.usersToday)} today`, change(t.users, t.usersPrev), spark(d.map((x) => x.total_users)))),
          stat(num(t.activeToday), 'Active today', h('div', { class: 'sx' }, `${num(t.repeatToday)} returning`, change(t.activeToday, t.activeYesterday), spark(week.map((x) => x.active)))),
          stat(num(t.active7), 'Active in last 7 days', h('div', { class: 'sx' }, change(t.active7, t.active7Prev), spark(d.map((x) => x.active)))),
          stat(num(t.orders), 'Orders', h('div', { class: 'sx' }, `${num(t.ordersWeek)} this week · ${inr(t.gmv)} paid`, spark(d.map((x) => x.orders)))),
          stat(num(t.requests), 'Custom requests', h('div', { class: 'sx' }, `${num(t.requestsOpen)} open`)),
          stat(`${num(t.patrons)} / ${num(t.artisans)}`, 'Patrons / artisans'),
        ),
        h('div', { class: 'card' }, h('h3', {}, 'Patrons by amount spent'), h('div', { class: 'bands' }, BANDS.map((b) => {
          const n = t.bands?.[b] || 0; const max = Math.max(1, ...Object.values(t.bands || {}));
          return h('div', { class: 'band' }, h('span', { class: 'bl' }, b), h('span', { class: 'bt' }, h('span', { class: 'bf', style: `width:${(n / max) * 100}%` })), h('b', {}, num(n)));
        }))),
      ];
    }),
    h('div', { class: 'row rangebar' }, h('h2', {}, 'Growth'), h('div', { class: 'grow' }),
      chips([[7, '7 days'], [30, '30 days'], [90, '90 days'], [365, '1 year']], range, (k) => { range = k; localStorage.setItem('ops.range', k); route(); })),
    charts,
  ]);
}

/* ---------- metrics: KPIs, monthly numbers, NPS ---------- */
// Last full month by default: the current month's numbers usually aren't typed in yet.
let kpiMonth = isoDay(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1));
function kpiCards(k) {
  const n = k.numbers || {}; const p = k.prevNumbers || {};
  const div = (a, b) => (a != null && b ? a / b : null);
  const cac = div(n.spend, n.new_paying); const cpi = div(n.spend, n.installs);
  const arpu = div(n.revenue, k.mau); const conv = k.mau && n.paying != null ? (100 * n.paying) / k.mau : null;
  const churnM = k.churn != null ? k.churn / 100 : null;
  const revPerPaying = div(n.revenue, n.paying);
  const ltv = revPerPaying != null && churnM ? revPerPaying / churnM : null;
  const payback = cac != null && revPerPaying ? cac / revPerPaying : null;
  const need = (what) => h('span', { class: 'hint' }, `Needs ${what}`);
  const card = (label, value, hint, good) => h('div', { class: `kpi${good === false ? ' low' : ''}` }, h('span', { class: 'kl' }, label), h('b', {}, value ?? '—'), h('span', { class: 'kh' }, hint));
  return h('div', { class: 'kpis' },
    card('Customer acquisition cost', cac != null ? inr(cac) : '—', cac != null ? 'Marketing spend ÷ new paying customers' : need('spend and new paying customers for this month')),
    card('Cost per install', cpi != null ? inr(cpi) : '—', cpi != null ? 'Marketing spend ÷ installs' : need('spend and installs')),
    card('Activation', pct(k.activation), k.activation != null ? 'New patrons (30 days) who ordered within a week' : need('new patrons in the last 30 days')),
    card('Daily active users', num(k.dauToday), `30-day average ${num(k.dauAvg)}`),
    card('Stickiness (DAU / MAU)', k.mau ? pct((100 * k.dauAvg) / k.mau) : '—', '20% or more is good', k.mau ? (100 * k.dauAvg) / k.mau >= 20 : undefined),
    card('Retention D1 / D7 / D30', k.d1 != null ? `${pct(k.d1)} / ${pct(k.d7)} / ${pct(k.d30)}` : '—', k.d1 != null ? 'Came back 1, 7 and 30 days after joining' : need('people who joined 31–90 days ago')),
    card('Churn (30 days)', pct(k.churn), k.churn != null ? 'Active 31–60 days ago, not seen since' : need('60 days of activity')),
    card('Paid conversion', pct(conv, 1), conv != null ? 'Paying customers ÷ monthly active users' : need('paying customers for this month')),
    card('ARPU', arpu != null ? inr(arpu) : '—', arpu != null ? 'Revenue ÷ monthly active users' : need('revenue for this month')),
    card('MRR', n.mrr != null ? inr(n.mrr) : '—', n.mrr != null ? h('span', {}, 'Monthly recurring revenue ', change(n.mrr, p.mrr)) : need('MRR for this month')),
    card('Customer lifetime value', ltv != null ? inr(ltv) : '—', ltv != null ? 'Revenue per paying customer a month ÷ monthly churn' : need('revenue, paying customers and churn')),
    card('LTV / CAC', ltv != null && cac ? `${(ltv / cac).toFixed(1)}×` : '—', '3× or more is healthy', ltv != null && cac ? ltv / cac >= 3 : undefined),
    card('CAC payback', payback != null ? `${payback.toFixed(1)} months` : '—', payback != null ? 'Months to earn back the cost of a customer' : need('CAC and revenue')),
    card('Net Promoter Score', k.nps != null ? num(k.nps) : '—', k.nps != null ? `From ${num(k.npsAnswers)} answers in 90 days` : need('survey answers')),
    card('Referral coefficient', k.viral != null ? k.viral.toFixed(2) : '—', h('span', {}, 'Joined through invites ÷ earlier users', k.topInviters?.length ? h('span', { class: 'block' }, `Top: ${k.topInviters.slice(0, 3).map((t) => `${t.name || t.code} (${t.people})`).join(', ')}`) : null)),
  );
}
function monthForm(months, onSaved) {
  const sel = h('select', { class: 'input' }, months.map((m) => h('option', { value: m.month }, monthLabel(m.month))));
  const F = [['spend', 'Marketing spend (₹)'], ['installs', 'App installs'], ['revenue', 'Revenue (₹)'], ['mrr', 'Recurring revenue (₹)'], ['paying', 'Paying customers'], ['new_paying', 'New paying customers']];
  const inputs = Object.fromEntries(F.map(([k]) => [k, h('input', { class: 'input', type: 'number', min: 0, inputmode: 'decimal' })]));
  const load = () => { const m = months.find((x) => x.month === sel.value); for (const [k] of F) inputs[k].value = m?.numbers?.[k] ?? ''; };
  sel.addEventListener('change', load); load();
  const form = h('form', { class: 'card stack', onsubmit: act(async (e) => {
    e.preventDefault();
    const row = { month: sel.value };
    for (const [k] of F) { const v = inputs[k].value.trim(); if (v !== '' && Number(v) < 0) throw new Error('Numbers can’t be negative'); row[k] = v === '' ? null : Number(v); }
    await S.api.saveMonth(row); toast(`Saved ${monthLabel(row.month)}`); onSaved();
  }) },
  h('div', { class: 'small mute' }, 'Numbers the app can’t see. They feed the money KPIs above.'),
  h('label', { class: 'f' }, 'Month', sel), h('div', { class: 'grid3' }, F.map(([k, l]) => h('label', { class: 'f' }, l, inputs[k]))),
  h('div', { class: 'row' }, h('button', { class: 'btn', type: 'submit' }, 'Save month')));
  form.pick = (m) => { sel.value = m; load(); sel.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
  return form;
}
function metricsView() {
  const monthSel = h('select', { class: 'input sm', onchange: (e) => { kpiMonth = e.target.value; route(); } },
    Array.from({ length: 12 }, (_, i) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i); const v = isoDay(d); return h('option', { value: v, selected: v === kpiMonth }, monthLabel(v)); }));
  const cols = [
    { key: 'month', label: 'Month', cell: (r) => monthLabel(r.month), get: (r) => r.month },
    { key: 'newUsers', label: 'New users', num: true }, { key: 'mau', label: 'MAU', num: true },
    { key: 'spend', label: 'Spend', num: true, get: (r) => r.numbers?.spend ?? null, cell: (r) => inr(r.numbers?.spend) },
    { key: 'installs', label: 'Installs', num: true, get: (r) => r.numbers?.installs ?? null },
    { key: 'revenue', label: 'Revenue', num: true, get: (r) => r.numbers?.revenue ?? null, cell: (r) => inr(r.numbers?.revenue) },
    { key: 'mrr', label: 'MRR', num: true, get: (r) => r.numbers?.mrr ?? null, cell: (r) => inr(r.numbers?.mrr) },
    { key: 'paying', label: 'Paying', num: true, get: (r) => r.numbers?.paying ?? null },
    { key: 'cac', label: 'CAC', num: true, get: (r) => (r.numbers?.spend && r.numbers?.new_paying ? Math.round(r.numbers.spend / r.numbers.new_paying) : null), cell: (r) => (r.numbers?.spend && r.numbers?.new_paying ? inr(r.numbers.spend / r.numbers.new_paying) : '—') },
    { key: 'cpi', label: 'CPI', num: true, get: (r) => (r.numbers?.spend && r.numbers?.installs ? Math.round(r.numbers.spend / r.numbers.installs) : null), cell: (r) => (r.numbers?.spend && r.numbers?.installs ? inr(r.numbers.spend / r.numbers.installs) : '—') },
    { key: 'arpu', label: 'ARPU', num: true, get: (r) => (r.numbers?.revenue && r.mau ? Math.round(r.numbers.revenue / r.mau) : null), cell: (r) => (r.numbers?.revenue && r.mau ? inr(r.numbers.revenue / r.mau) : '—') },
    { key: 'conv', label: 'Paid conv.', num: true, get: (r) => (r.numbers?.paying && r.mau ? +(100 * r.numbers.paying / r.mau).toFixed(1) : null), cell: (r) => (r.numbers?.paying && r.mau ? pct((100 * r.numbers.paying) / r.mau, 1) : '—') },
  ];
  return shell('metrics', [
    head('Metrics & numbers', 'Success measures for a month, the numbers you type in, and what customers tell us.', h('label', { class: 'row small' }, 'Month', monthSel)),
    lazy(() => S.api.kpis(kpiMonth), kpiCards),
    lazy(() => S.api.months(), (months) => {
      const form = monthForm(months, () => route());
      return fold('months', 'Monthly business numbers', h('div', { class: 'stack' }, form,
        h('div', { class: 'small mute' }, 'Click a month to load it into the form.'),
        table(cols, months, { onRow: (r) => form.pick(r.month) }).el), { extra: exportBtn('pahun-months', cols, async () => months) });
    }),
    lazy(() => S.api.nps(), (rows) => {
      const kind = (s) => (s >= 9 ? ['Promoter', 'ok'] : s >= 7 ? ['Passive', 'line'] : ['Detractor', 'red']);
      const cols2 = [
        { key: 'created_at', label: 'Date', cell: (r) => dateFmt(r.created_at) },
        { key: 'score', label: 'Score', num: true, cell: (r) => h('span', { class: 'row' }, h('b', {}, r.score), pill(...kind(r.score))) },
        { key: 'kind', label: 'Group', get: (r) => kind(r.score)[0], sort: false, cell: () => '' },
        { key: 'comment', label: 'Comment', cell: (r) => r.comment || h('span', { class: 'mute' }, '—') },
        { key: 'user_name', label: 'From' },
      ].filter((c) => c.key !== 'kind');
      return fold('nps', `Customer feedback (NPS) · ${num(rows.length)} answers`, table(cols2, rows, { empty: 'No survey answers yet. The app asks after 7 days and 3 visits.' }).el,
        { open: false, extra: exportBtn('pahun-nps', [{ key: 'created_at', label: 'Date' }, { key: 'score', label: 'Score' }, { key: 'kind', label: 'Group', get: (r) => kind(r.score)[0] }, { key: 'comment', label: 'Comment' }, { key: 'user_name', label: 'From' }], async () => rows) });
    }),
  ]);
}

/* ---------- users: paged in the database ---------- */
const U = { q: '', status: '', band: '', role: '', sort: 'newest', page: 0 };
function usersView() {
  const listEl = h('div', {});
  const cols = [
    { key: 'name', label: 'Name', cell: (r) => h('div', {}, h('div', { class: 'name' }, r.name || '—', isToday(r.joined_at) ? pill('New', 'red') : null), h('div', { class: 'meta' }, r.role === 'artisan' ? 'Artisan' : 'Patron', r.city ? ` · ${r.city}` : '')) },
    { key: 'contact', label: 'Contact', sort: false, get: (r) => [r.email, r.phone].filter(Boolean).join(' · '), cell: (r) => h('div', { class: 'row nowrap' }, contactLinks(r), h('span', { class: 'meta' }, r.phone || r.email || '')) },
    { key: 'joined_at', label: 'Joined', get: (r) => r.joined_at?.slice(0, 10), cell: (r) => dateFmt(r.joined_at) },
    { key: 'last_active_at', label: 'Last active', get: (r) => r.last_active_at?.slice(0, 10), cell: (r) => ago(r.last_active_at) },
    { key: 'active_days', label: 'Active days', num: true },
    { key: 'activity', label: 'Status', get: (r) => ACTIVITY[r.activity]?.[0], cell: (r) => pill(ACTIVITY[r.activity]?.[0] || r.activity, { active: 'ok', slowing: 'line', inactive: 'mute', new: 'tint' }[r.activity]) },
    { key: 'band', label: 'Spent', get: (r) => r.spend, num: true, cell: (r) => h('span', { title: r.band }, inr(r.spend)) },
    { key: 'orders', label: 'Orders', num: true },
  ];
  const load = () => fill(listEl, lazy(() => S.api.users({ ...U, size: 50 }), (r) => {
    const pages = Math.max(1, Math.ceil(Math.min(r.total, 10000) / 50));
    return [
      chips([['', 'Everyone'], ['active', 'Active'], ['slowing', 'Slowing down'], ['inactive', 'Inactive'], ['new', 'Getting started'], ['nudge', 'Need a nudge']], U.status, (k) => { U.status = k; U.page = 0; load(); },
        { ...r.counts, '': Object.values(r.counts || {}).reduce((a, b) => a + b, 0), nudge: Object.entries(r.counts || {}).filter(([k]) => k !== 'active').reduce((a, [, b]) => a + b, 0) }),
      h('div', { class: 'list' }, table(cols, r.rows, { empty: 'No one matches. Try clearing the search or filters.' }).el),
      h('div', { class: 'row pager' },
        h('span', { class: 'small mute' }, `${r.totalCapped ? '10,000+' : num(r.total)} people · page ${U.page + 1} of ${r.totalCapped ? `${pages}+` : pages} · updated ${ago(r.updatedAt)}`), h('div', { class: 'grow' }),
        h('button', { class: 'btn out sm', disabled: U.page === 0, onclick: () => { U.page--; load(); } }, 'Previous'),
        h('button', { class: 'btn out sm', disabled: U.page + 1 >= pages, onclick: () => { U.page++; load(); } }, 'Next')),
    ];
  }));
  load();
  let t;
  return shell('users', [
    head('Users', 'Patrons and artisans who use the app. Search, sort and filter run in the database, so it stays quick with many people.',
      exportBtn('pahun-users', cols, async () => { const all = []; for (let page = 0; page < 10; page++) { const r = await S.api.users({ ...U, page, size: 1000 }); all.push(...r.rows); if (r.rows.length < 1000) break; } return all; })),
    h('div', { class: 'tools' },
      h('input', { class: 'input', type: 'search', placeholder: 'Search name, email, phone or city', value: U.q, oninput: (e) => { clearTimeout(t); t = setTimeout(() => { U.q = e.target.value.trim(); U.page = 0; load(); }, 300); } }),
      h('select', { class: 'input', onchange: (e) => { U.role = e.target.value; U.page = 0; load(); } }, [['', 'Patrons and artisans'], ['patron', 'Patrons'], ['artisan', 'Artisans']].map(([v, l]) => h('option', { value: v, selected: U.role === v }, l))),
      h('select', { class: 'input', onchange: (e) => { U.band = e.target.value; U.page = 0; load(); } }, h('option', { value: '' }, 'Any amount spent'), BANDS.map((b) => h('option', { selected: U.band === b }, b))),
      h('select', { class: 'input', onchange: (e) => { U.sort = e.target.value; U.page = 0; load(); } }, [['newest', 'Newest first'], ['value', 'Spent the most'], ['days', 'Most active days'], ['recent', 'Recently active'], ['name', 'Name A–Z']].map(([v, l]) => h('option', { value: v, selected: U.sort === v }, l))),
    ),
    listEl,
    h('div', { class: 'small mute' }, 'New sign-ups and activity arrive from the app as they happen. The app never shows staff what people bought or where they live, only totals.'),
    privacy(),
  ]);
}

/* ---------- partners and approvals ---------- */
const P = { type: '', status: 'pending', q: '' };
function partnersView() {
  return shell('partners', lazy(async () => [await S.api.partners(), await S.api.orders().catch(() => [])], ([all, orders]) => {
    const q = P.q.toLowerCase();
    const shown = all.filter((p) => (!P.type || p.type === P.type) && (!P.status || p.status === P.status) && (!q || [p.name, p.org, p.city, p.phone, p.email].some((v) => String(v || '').toLowerCase().includes(q))));
    const typeCounts = {}; for (const p of all) if (!P.status || p.status === P.status) typeCounts[p.type] = (typeCounts[p.type] || 0) + 1;
    const statusCounts = {}; for (const p of all) if (!P.type || p.type === P.type) statusCounts[p.status] = (statusCounts[p.status] || 0) + 1;
    const appr = (t) => all.filter((p) => p.type === t && p.status === 'approved').length;
    const jobs = (p) => orders.filter((o) => o.artisan_id === p.id || o.delivery_id === p.id);
    const owed = orders.filter((o) => o.status === 'delivered').reduce((s, o) => s + Number(o.artisan_payout || 0), 0);
    const cols = [
      { key: 'name', label: 'Name', cell: (p) => h('div', {}, h('div', { class: 'name' }, p.name, isToday(p.created_at) ? pill('New', 'red') : null), h('div', { class: 'meta' }, PARTNER_TYPES[p.type]?.label, p.org ? ` · ${p.org}` : '')) },
      { key: 'status', label: 'Status', get: (p) => PARTNER_STATUS[p.status], cell: (p) => statusPill(p.status, PARTNER_STATUS) },
      { key: 'city', label: 'City', get: (p) => [p.city, p.state].filter(Boolean).join(', ') },
      { key: 'contact', label: 'Contact', sort: false, get: (p) => [p.phone, p.email].filter(Boolean).join(' · '), cell: (p) => contactLinks(p) },
      { key: 'open', label: 'Open jobs', num: true, get: (p) => jobs(p).filter((o) => ['new', 'packed', 'shipped'].includes(o.status)).length },
      { key: 'done', label: 'Jobs done', num: true, get: (p) => jobs(p).filter((o) => ['delivered', 'paid_out'].includes(o.status)).length },
      { key: 'paid', label: 'Paid out', num: true, get: (p) => orders.filter((o) => o.artisan_id === p.id && o.status === 'paid_out').reduce((s, o) => s + Number(o.artisan_payout || 0), 0), cell: (p) => inr(orders.filter((o) => o.artisan_id === p.id && o.status === 'paid_out').reduce((s, o) => s + Number(o.artisan_payout || 0), 0)) },
      { key: 'created_at', label: 'Applied', get: (p) => p.created_at?.slice(0, 10), cell: (p) => ago(p.created_at) },
    ];
    return [
      head('Partners & approvals', 'Artisans, delivery partners, agents, advertisers, shops and collectives. New applications wait here until someone checks and approves them.',
        exportBtn('pahun-partners', [...cols, { key: 'type', label: 'Type', get: (p) => PARTNER_TYPES[p.type]?.label }, { key: 'code', label: 'Referral code' }], async () => shown),
        h('button', { class: 'btn', onclick: act(addPartner) }, icon('plus'), 'Add applicant')),
      h('div', { class: 'stats six' },
        stat(num(all.filter((p) => p.status === 'pending').length), 'Waiting for review'),
        stat(num(appr('artisan')), 'Approved artisans'), stat(num(appr('delivery')), 'Delivery partners'), stat(num(appr('agent')), 'Agents'),
        stat(num(orders.filter((o) => ['new', 'packed', 'shipped'].includes(o.status)).length), 'Open jobs'),
        stat(inr(owed), 'Owed to artisans', h('div', { class: 'sx' }, 'Delivered, not paid out'))),
      h('div', { class: 'tools' },
        h('input', { class: 'input', type: 'search', placeholder: 'Search name, city or phone', value: P.q, oninput: (e) => { P.q = e.target.value; const pos = e.target.selectionStart; route().then(() => { const i = document.querySelector('.tools input'); i?.focus(); i?.setSelectionRange(pos, pos); }); } })),
      chips([['', 'All types'], ...Object.entries(PARTNER_TYPES).map(([k, v]) => [k, v.plural])], P.type, (k) => { P.type = k; route(); }, { ...typeCounts, '': Object.values(typeCounts).reduce((a, b) => a + b, 0) }),
      h('div', { class: 'gap' }),
      chips([['pending', 'Waiting'], ['info', 'Asked for more'], ['approved', 'Approved'], ['suspended', 'Suspended'], ['rejected', 'Rejected'], ['', 'All']], P.status, (k) => { P.status = k; route(); }, { ...statusCounts, '': Object.values(statusCounts).reduce((a, b) => a + b, 0) }),
      h('div', { class: 'list' }, table(cols, shown, { onRow: (p) => go(`partner-${p.id}`), empty: P.status === 'pending' ? 'Nothing waiting. New applications from the app and website appear here.' : 'No one here.' }).el),
      privacy(),
    ];
  }));
}
async function addPartner() {
  const type = await formDialog('Add an applicant', [{ key: 'type', label: 'Type of partner', options: Object.entries(PARTNER_TYPES).map(([k, v]) => [k, v.label]) }], 'Next', 'For someone who applied by phone, WhatsApp or in person.');
  if (!type) return;
  const T = PARTNER_TYPES[type.type];
  const v = await formDialog(`New ${T.label.toLowerCase()}`, [
    { key: 'name', label: 'Name', required: true }, { key: 'phone', label: 'Phone', type: 'tel', required: true }, { key: 'email', label: 'Email', type: 'email' },
    { key: 'org', label: 'Business or collective' }, { key: 'city', label: 'City' }, { key: 'state', label: 'State' },
    ...T.fields.map(([k, l]) => ({ key: `d_${k}`, label: l })), { key: 'about', label: 'About', type: 'textarea' },
  ], 'Add');
  if (!v) return;
  const details = {}; for (const [k] of T.fields) if (v[`d_${k}`]) details[k] = v[`d_${k}`];
  const row = await S.api.savePartner(null, { type: type.type, name: v.name, phone: v.phone, email: v.email || null, org: v.org || null, city: v.city || null, state: v.state || null, about: v.about || null, details });
  toast('Added. It’s waiting for review.'); go(`partner-${row.id}`);
}
function partnerDetail(id) {
  return shell('partners', lazy(async () => {
    const all = await S.api.partners(); const p = all.find((x) => x.id === id);
    if (!p) throw new Error('That partner was not found.');
    return [p, all, await S.api.partnerExtra(p)];
  }, ([p, all, extra]) => {
    const T = PARTNER_TYPES[p.type];
    const paid = PAID_TYPES.includes(p.type);
    const checks = { ...(p.checks || {}) };
    const need = [...T.checks, ...(paid && p.payout ? [['payout', 'Checked the payout account (₹1 test transfer or bank letter)']] : [])];
    const dupes = all.filter((x) => x.id !== p.id && x.phone && x.phone.replace(/\D/g, '').slice(-10) === String(p.phone || '').replace(/\D/g, '').slice(-10));
    const approveBtn = h('button', { class: 'btn' }, p.status === 'approved' ? 'Approved' : p.status === 'suspended' || p.status === 'rejected' ? 'Re-approve' : 'Approve');
    const ready = () => need.every(([k]) => checks[k]);
    const sync = () => { approveBtn.disabled = p.status === 'approved' || !ready(); approveBtn.title = ready() ? '' : 'Tick every check first'; };
    const set = async (status, note) => {
      const r = await S.api.savePartner(p.id, { status, note: note ?? null, checks });
      toast(status === 'approved' ? `Approved.${r.code ? ` Referral code ${r.code}.` : ''} Let them know on WhatsApp or by phone.` : `Marked ${PARTNER_STATUS[status].toLowerCase()}.`);
      route();
    };
    approveBtn.addEventListener('click', act(async () => {
      if (!ready()) return;
      if (await confirmDialog(`Approve ${p.name}?`, `${T.label}s who are approved ${p.type === 'artisan' ? 'can sell in the app' : p.type === 'agent' ? 'get a referral code and earn commission' : p.type === 'delivery' ? 'can be given orders to deliver' : 'are listed as Pahun partners'}.`, 'Approve')) await set('approved');
    }));
    sync();
    const msg = { approved: `Hello ${p.name}, welcome to Pahun! Your ${T.label.toLowerCase()} account is approved.${p.code ? ` Your referral code is ${p.code}: https://pahun.in/app/?agent=${p.code}` : ''}`, info: `Hello ${p.name}, thank you for applying to Pahun. ${p.note || ''}`, rejected: `Hello ${p.name}, thank you for applying to Pahun. ${p.note || ''}`, suspended: `Hello ${p.name}, your Pahun account is paused. ${p.note || ''}` }[p.status] || `Hello ${p.name}, this is the Pahun team.`;
    const staffNote = h('textarea', { class: 'input', rows: 3, value: p.staff_note || '', placeholder: 'Only staff see this.' });
    const payoutLine = (po) => (po.method === 'UPI' ? `UPI ${po.upi}` : `Bank ${po.holder || ''} · ${'•'.repeat(Math.max(0, String(po.account || '').length - 4))}${String(po.account || '').slice(-4)} · ${po.ifsc || ''}`);
    const payoutEl = h('span', {}, p.payout ? payoutLine(p.payout) : '—');
    return [
      h('div', { class: 'head' }, h('div', {},
        h('button', { class: 'btn ghost sm', onclick: () => go('partners') }, icon('back'), 'Partners'),
        h('h1', {}, p.name), h('div', { class: 'row sub' }, statusPill(p.status, PARTNER_STATUS), pill(T.label, 'line'), `Applied ${ago(p.created_at)} via ${p.source}`, p.reviewed_by ? ` · last change by ${p.reviewed_by}` : '')),
        h('div', { class: 'grow' }), contactLinks(p, msg)),
      p.note ? h('div', { class: 'banner' }, h('b', {}, `${PARTNER_STATUS[p.status]}:`), p.note) : null,
      dupes.length ? h('div', { class: 'banner' }, h('b', {}, 'Same phone number:'), dupes.map((d) => h('a', { href: `#partner-${d.id}` }, `${d.name} (${PARTNER_TYPES[d.type].label}, ${PARTNER_STATUS[d.status].toLowerCase()})`))) : null,
      p.code ? h('div', { class: 'card tint row' }, h('b', {}, 'Referral code'), h('code', {}, p.code), h('span', { class: 'small' }, `Link: https://pahun.in/app/?agent=${p.code}`)) : null,
      h('div', { class: 'detail' },
        h('div', { class: 'stack' },
          h('div', { class: 'card stack' }, h('h2', {}, 'Application'),
            h('dl', { class: 'dl' }, [['Phone', p.phone], ['Email', p.email], ['Business or collective', p.org], ['City', [p.city, p.state].filter(Boolean).join(', ')], ...T.fields.map(([k, l]) => [l, p.details?.[k]])]
              .map(([k, v]) => [h('dt', {}, k), h('dd', {}, v || h('span', { class: 'mute' }, '—'))])),
            p.about ? h('div', {}, h('div', { class: 'small mute' }, 'About'), h('div', { class: 'txt' }, p.about)) : null),
          h('div', { class: 'card stack' }, h('h2', {}, 'Papers and photos'),
            (p.docs || []).length ? h('div', { class: 'docs' }, p.docs.map((d, i) => {
              const url = extra.docUrls[i];
              return h('a', { class: 'doc', href: url, target: '_blank', rel: 'noopener' }, /\.pdf($|\?)/i.test(d.path) ? h('div', { class: 'pdf' }, 'PDF') : h('img', { src: url, alt: '' }), h('span', {}, d.label));
            })) : h('div', { class: 'mute small' }, 'Nothing attached.'),
            h('label', { class: 'btn out sm filebtn' }, icon('plus'), 'Attach a file', h('input', { type: 'file', accept: 'image/*,application/pdf', class: 'hidden', onchange: act(async (e) => {
              const f = e.target.files[0]; if (!f) return;
              if (f.size > 6 * 1024 * 1024) throw new Error('Files must be under 6 MB');
              const path = await S.api.uploadDoc(p.id, f);
              await S.api.savePartner(p.id, { docs: [...(p.docs || []), { path, label: f.name.slice(0, 60) }] }); toast('Attached'); route();
            }) }))),
          paid ? h('div', { class: 'card stack' }, h('h2', {}, 'Payout account'),
            h('div', { class: 'row' }, payoutEl, p.payout?.method === 'Bank' ? h('button', { class: 'btn ghost sm', onclick: (e) => { payoutEl.textContent = `Bank ${p.payout.holder || ''} · ${p.payout.account} · ${p.payout.ifsc || ''}`; e.currentTarget.remove(); } }, 'Show full number') : null,
              p.payout ? pill(checks.payout ? 'Checked' : 'Not checked yet', checks.payout ? 'ok' : 'tint') : null),
            h('button', { class: 'btn out sm', onclick: act(async () => {
              const v = await formDialog('Payout account', [{ key: 'method', label: 'Method', options: ['UPI', 'Bank'], value: p.payout?.method || 'UPI' }, { key: 'upi', label: 'UPI ID', value: p.payout?.upi || '' }, { key: 'holder', label: 'Account holder', value: p.payout?.holder || '' }, { key: 'account', label: 'Account number', value: p.payout?.account || '' }, { key: 'ifsc', label: 'IFSC', value: p.payout?.ifsc || '' }], 'Save', 'A new account must be checked again before any payout.');
              if (!v) return;
              await S.api.savePartner(p.id, { payout: { method: v.method, upi: v.upi, holder: v.holder, account: v.account.replace(/\D/g, ''), ifsc: v.ifsc.toUpperCase() }, checks: { ...checks, payout: false } });
              toast('Payout account saved. Check it before paying.'); route();
            }) }, p.payout ? 'Change account' : 'Add account')) : null,
        ),
        h('div', { class: 'stack' },
          h('div', { class: 'card stack' }, h('h2', {}, 'Before approving'), h('div', { class: 'small mute' }, T.hint),
            need.map(([k, l]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!checks[k], onchange: act(async (e) => {
              checks[k] = e.target.checked; sync();
              if (p.status === 'approved' || k === 'payout') await S.api.savePartner(p.id, { checks });
            }) }), l))),
          h('div', { class: 'card stack' }, h('h2', {}, 'Staff note'), staffNote,
            h('div', { class: 'row' }, h('button', { class: 'btn out sm', onclick: act(async () => { await S.api.savePartner(p.id, { staff_note: staffNote.value.trim() || null }); toast('Note saved'); route(); }) }, 'Save note'))),
          h('div', { class: 'card stack' }, h('h2', {}, 'History'),
            h('ul', { class: 'timeline' }, extra.events.map((e) => h('li', {}, h('b', {}, e.action === 'applied' ? 'Applied' : e.action === 'status' ? `${PARTNER_STATUS[e.from_status] || e.from_status} → ${PARTNER_STATUS[e.to_status] || e.to_status}` : 'Staff note'),
              h('span', { class: 'small mute' }, ` ${dateTime(e.at)} · ${e.by || ''}`), e.note ? h('div', { class: 'small' }, e.note) : null)))),
        ),
      ),
      h('div', { class: 'savebar' },
        approveBtn,
        p.status === 'approved' ? h('button', { class: 'btn out', onclick: act(async () => { const v = await formDialog('Suspend this partner', [{ key: 'note', label: 'Reason (they’ll see it)', type: 'textarea', required: true, presets: ['Paused after late deliveries', 'Paused while we check a complaint', 'Paused at their request'] }], 'Suspend'); if (v) await set('suspended', v.note); }) }, 'Suspend') : null,
        h('div', { class: 'grow' }),
        ['pending', 'info'].includes(p.status) ? h('button', { class: 'btn ghost', onclick: act(async () => { const v = await formDialog('Ask for more', [{ key: 'note', label: 'What do you need? (they’ll see it)', type: 'textarea', required: true, presets: ['Please send a clearer photo of your ID card', 'Please send 3 photos of your recent work', 'Please send your GST certificate'] }], 'Ask'); if (v) await set('info', v.note); }) }, 'Ask for more') : null,
        ['pending', 'info'].includes(p.status) ? h('button', { class: 'btn ghost', onclick: act(async () => { const v = await formDialog('Reject this application', [{ key: 'note', label: 'Reason (they’ll see it)', type: 'textarea', required: true, presets: ['We could not confirm the work is handmade by you', 'We don’t work in your area yet', 'The papers didn’t match'] }], 'Reject'); if (v) await set('rejected', v.note); }) }, 'Reject') : null,
      ),
    ];
  }));
}

/* ---------- agents and commissions ---------- */
function agentsView() {
  return shell('agents', lazy(async () => [await S.api.partners(), await S.api.agents(), await S.api.commissions(), await S.api.settings()], ([partners, stats, comms, settings]) => {
    const agents = partners.filter((p) => p.type === 'agent').map((p) => ({ ...p, ...(stats.find((s) => s.id === p.id) || {}) }));
    const cols = [
      { key: 'name', label: 'Agent', cell: (a) => h('div', {}, h('div', { class: 'name' }, a.name), h('div', { class: 'meta' }, [a.city, a.details?.area].filter(Boolean).join(' · '))) },
      { key: 'status', label: 'Status', get: (a) => PARTNER_STATUS[a.status], cell: (a) => statusPill(a.status, PARTNER_STATUS) },
      { key: 'code', label: 'Code', cell: (a) => (a.code ? h('code', {}, a.code) : '—') },
      { key: 'referred', label: 'Referred', num: true }, { key: 'activeRef', label: 'Active', num: true }, { key: 'payingRef', label: 'Paying', num: true },
      { key: 'earned', label: 'Earned', num: true, cell: (a) => inr(a.earned) }, { key: 'due', label: 'To pay', num: true, cell: (a) => inr(a.due) }, { key: 'paid', label: 'Paid', num: true, cell: (a) => inr(a.paid) },
      { key: 'payout', label: 'Payout account', sort: false, get: (a) => (a.payout ? (a.checks?.payout ? 'Checked' : 'Not checked') : 'None'), cell: (a) => (a.payout ? pill(a.checks?.payout ? 'Checked' : 'Not checked', a.checks?.payout ? 'ok' : 'tint') : '—') },
      { key: 'staff_note', label: 'Note', cell: (a) => a.staff_note || '' },
    ];
    const due = comms.filter((c) => c.status === 'due');
    const ccols = [
      { key: 'created_at', label: 'Date', cell: (c) => dateFmt(c.created_at) },
      { key: 'agent_code', label: 'Agent', cell: (c) => h('span', {}, agents.find((a) => a.code === c.agent_code)?.name || '', ' ', h('code', {}, c.agent_code)) },
      { key: 'amount', label: 'Amount', num: true, cell: (c) => inr(c.amount) }, { key: 'pct', label: '%', num: true },
      { key: 'status', label: 'Status', cell: (c) => pill({ due: 'To pay', paid: 'Paid', reversed: 'Reversed' }[c.status], { due: 'tint', paid: 'ok', reversed: 'mute' }[c.status]) },
      { key: 'paid_ref', label: 'Reference', cell: (c) => c.paid_ref || '' },
      { key: 'act', label: '', sort: false, cell: (c) => (c.status === 'due' ? h('button', { class: 'btn out sm', onclick: act(async () => {
        const v = await formDialog(`Pay ${inr(c.amount)} to ${c.agent_code}`, [{ key: 'ref', label: 'UPI or bank transaction reference', required: true }], 'Mark paid', 'Pay the agent first, then enter the reference. Deduct TDS where it applies.');
        if (!v) return; await S.api.payCommission(c.id, v.ref, c.amount); toast('Marked paid'); route();
      }) }, 'Mark paid') : '') },
    ];
    return [
      head('Agents', 'People who bring artisans and patrons to Pahun. Approving an agent issues their referral code.', exportBtn('pahun-agents', cols, async () => agents),
        h('button', { class: 'btn out', onclick: () => { P.type = 'agent'; P.status = 'pending'; go('partners'); } }, 'Review applications')),
      h('div', { class: 'stats' }, stat(num(agents.filter((a) => a.status === 'approved').length), 'Approved agents'), stat(num(agents.reduce((s, a) => s + (a.referred || 0), 0)), 'People referred'), stat(inr(due.reduce((s, c) => s + Number(c.amount), 0)), 'Commission to pay'),
        h('div', { class: 'stat' }, h('b', {}, `${settings.agent_commission_pct ?? '—'}%`), h('span', {}, 'Commission rate'), h('button', { class: 'btn ghost sm', onclick: act(async () => {
          const v = await formDialog('Agent commission', [{ key: 'v', label: 'Share of Pahun’s income from their customers (%)', type: 'number', value: settings.agent_commission_pct, min: 0, max: 50, required: true }], 'Save', 'Applies to new commissions. Earlier ones keep their rate. Refunds reverse commission automatically.');
          if (v) { await S.api.setSetting('agent_commission_pct', v.v); toast('Saved'); route(); }
        }) }, 'Change'))),
      h('div', { class: 'list' }, table(cols, agents, { onRow: (a) => go(`partner-${a.id}`), empty: 'No agents yet.' }).el),
      fold('commissions', `Commissions · ${num(due.length)} to pay`, h('div', { class: 'list' }, table(ccols, comms, { empty: 'No commissions yet.' }).el), { extra: exportBtn('pahun-commissions', ccols.filter((c) => c.key !== 'act'), async () => comms) }),
    ];
  }));
}

/* ---------- orders: pipeline with payouts ---------- */
let orderTab = 'open';
function ordersView() {
  return shell('orders', lazy(async () => [await S.api.orders(), await S.api.partners(), await S.api.settings()], ([orders, partners, settings]) => {
    const tabs = { open: ['new', 'packed', 'shipped'], delivered: ['delivered'], paid_out: ['paid_out'], cancelled: ['cancelled'], all: null };
    const shown = orders.filter((o) => !tabs[orderTab] || tabs[orderTab].includes(o.status));
    const delivery = partners.filter((p) => p.type === 'delivery' && p.status === 'approved');
    const pname = (id) => partners.find((p) => p.id === id)?.name;
    const cols = [
      { key: 'created_at', label: 'Date', get: (o) => o.created_at?.slice(0, 10), cell: (o) => dateTime(o.created_at) },
      { key: 'status', label: 'Status', get: (o) => ORDER_STATUS[o.status], cell: (o) => h('span', { class: 'row nowrap' }, statusPill(o.status, ORDER_STATUS), o.paid ? null : pill('Not paid', 'red')) },
      { key: 'item', label: 'Item', cell: (o) => h('div', {}, h('div', { class: 'name' }, o.item), h('div', { class: 'meta' }, `by ${o.artisan_name || '—'}`)) },
      { key: 'patron_name', label: 'Patron', cell: (o) => h('div', {}, o.patron_name, h('div', { class: 'meta' }, o.city || '')) },
      { key: 'amount', label: 'Amount', num: true, cell: (o) => inr(o.amount) }, { key: 'platform_fee', label: 'Pahun fee', num: true, cell: (o) => inr(o.platform_fee) },
      { key: 'artisan_payout', label: 'To artisan', num: true, cell: (o) => inr(o.artisan_payout) },
      { key: 'delivery', label: 'Delivery', get: (o) => pname(o.delivery_id) || '', cell: (o) => (o.delivery_id ? h('div', {}, pname(o.delivery_id), h('div', { class: 'meta' }, o.tracking || '')) : '—') },
      { key: 'act', label: '', sort: false, cell: (o) => orderActions(o, delivery) },
    ];
    const sum = (st) => orders.filter((o) => st.includes(o.status));
    return [
      head('Orders', 'Each order moves New → Packed → Shipped → Delivered → Paid out to the artisan, or Cancelled.', exportBtn('pahun-orders', cols.filter((c) => c.key !== 'act'), async () => shown)),
      h('div', { class: 'stats six' },
        stat(num(sum(['new']).length), 'New'), stat(num(sum(['packed', 'shipped']).length), 'On the way'),
        stat(inr(sum(['delivered', 'paid_out', 'shipped', 'packed', 'new']).filter((o) => o.paid).reduce((s, o) => s + Number(o.amount), 0)), 'Patrons paid'),
        stat(inr(sum(['delivered', 'paid_out', 'shipped', 'packed', 'new']).filter((o) => o.paid).reduce((s, o) => s + Number(o.platform_fee), 0)), 'Pahun earned'),
        stat(inr(sum(['delivered']).reduce((s, o) => s + Number(o.artisan_payout), 0)), 'Owed to artisans'),
        h('div', { class: 'stat' }, h('b', {}, `${settings.platform_fee_pct ?? '—'}%`), h('span', {}, 'Pahun fee'), h('button', { class: 'btn ghost sm', onclick: act(async () => {
          const v = await formDialog('Pahun fee', [{ key: 'v', label: 'Share Pahun keeps from each order (%)', type: 'number', value: settings.platform_fee_pct, min: 0, max: 90, required: true }], 'Save', 'Applies to new orders from now on.');
          if (v) { await S.api.setSetting('platform_fee_pct', v.v); toast('Saved'); route(); }
        }) }, 'Change'))),
      chips([['open', 'Open'], ['delivered', 'Delivered, to pay out'], ['paid_out', 'Paid out'], ['cancelled', 'Cancelled'], ['all', 'All']], orderTab, (k) => { orderTab = k; route(); },
        Object.fromEntries(Object.entries(tabs).map(([k, v]) => [k, v ? orders.filter((o) => v.includes(o.status)).length : orders.length]))),
      h('div', { class: 'list' }, table(cols, shown, { empty: 'No orders here.' }).el),
      privacy(),
    ];
  }));
}
function orderActions(o, delivery) {
  const b = (label, fn, cls = 'out') => h('button', { class: `btn ${cls} sm`, onclick: act(fn) }, label);
  const done = async (p, m) => { await S.api.setOrder(o.id, p); toast(m); route(); };
  const out = [];
  if (!o.paid && o.status !== 'cancelled') out.push(b('Mark paid', async () => { const v = await formDialog('Mark as paid', [{ key: 'ref', label: 'Payment reference', required: true }], 'Mark paid', 'For patrons who paid another way (bank transfer, UPI to Pahun).'); if (v) await done({ paid: true, payment_ref: v.ref }, 'Marked paid'); }));
  if (o.status === 'new') out.push(b('Packed', () => done({ status: 'packed' }, 'Marked packed')));
  if (['new', 'packed', 'shipped'].includes(o.status)) out.push(b(o.delivery_id ? 'Reassign delivery' : 'Ship', async () => {
    if (!delivery.length) throw new Error('Approve a delivery partner first (Partners & approvals)');
    const v = await formDialog('Hand to a delivery partner', [{ key: 'd', label: 'Delivery partner', options: delivery.map((p) => [p.id, `${p.name}${p.details?.areas ? ` · ${p.details.areas}` : ''}`]), value: o.delivery_id }, { key: 't', label: 'Tracking number', value: o.tracking || '' }], 'Save');
    if (v && (await confirmDialog('Assign this delivery?', `${delivery.find((p) => p.id === v.d)?.name} will collect from ${o.artisan_name}.`, 'Assign'))) await done({ status: 'shipped', delivery_id: v.d, tracking: v.t || null }, 'Assigned. Let the delivery partner know.');
  }));
  if (o.status === 'shipped') out.push(b('Delivered', () => done({ status: 'delivered' }, 'Marked delivered')));
  if (o.status === 'delivered') out.push(b('Pay out', async () => {
    const v = await formDialog(`Pay ${inr(o.artisan_payout)} to ${o.artisan_name}`, [{ key: 'ref', label: 'UPI or bank transaction reference', required: true }], 'Mark paid out', 'Pay the artisan first (UPI or bank), then enter the reference. Only an approved artisan with a checked payout account can be paid.');
    if (v) await done({ status: 'paid_out', payout_ref: v.ref }, 'Marked paid out');
  }, ''));
  if (!['paid_out', 'cancelled'].includes(o.status)) out.push(b('Cancel', async () => { if (await confirmDialog('Cancel this order?', o.paid ? 'The patron has paid. Refund them in the payment dashboard; any unpaid agent commission is reversed.' : 'The order is cancelled.', 'Cancel order', true)) await done({ status: 'cancelled' }, 'Cancelled'); }, 'ghost'));
  return h('div', { class: 'acts' }, out);
}

/* ---------- bookings (workshops and studio visits) ---------- */
function bookingsView() {
  return shell('bookings', lazy(async () => [await S.api.bookings(), await S.api.partners(), await S.api.settings()], ([rows, partners, settings]) => {
    const artisans = partners.filter((p) => p.type === 'artisan' && p.status === 'approved');
    const host = (b) => partners.find((p) => p.id === b.artisan_id)?.name || b.outside_host;
    const cols = [
      { key: 'created_at', label: 'Asked', get: (b) => b.created_at?.slice(0, 10), cell: (b) => ago(b.created_at) },
      { key: 'status', label: 'Status', get: (b) => BOOKING_STATUS[b.status], cell: (b) => statusPill(b.status, BOOKING_STATUS) },
      { key: 'kind', label: 'What', cell: (b) => h('div', {}, h('div', { class: 'name' }, `${b.kind}: ${b.craft || ''}`), h('div', { class: 'meta' }, `${b.people} ${b.people === 1 ? 'person' : 'people'}${b.note ? ` · ${b.note}` : ''}`)) },
      { key: 'preferred_date', label: 'Preferred date', cell: (b) => dateFmt(b.preferred_date ? `${b.preferred_date}T00:00:00` : null) },
      { key: 'patron_name', label: 'Patron', cell: (b) => h('div', {}, b.patron_name, h('div', { class: 'meta' }, b.city || '')) },
      { key: 'host', label: 'Artisan', get: host, cell: (b) => host(b) || h('span', { class: 'warn' }, 'Needs an artisan') },
      { key: 'fee', label: 'Fee', num: true, cell: (b) => inr(b.fee) },
      { key: 'act', label: '', sort: false, cell: (b) => h('div', { class: 'acts' },
        b.status === 'request' ? h('button', { class: 'btn sm', onclick: act(async () => {
          const v = await formDialog('Find an artisan', [{ key: 'a', label: 'Approved artisan', options: [['', 'Someone outside Pahun'], ...artisans.map((p) => [p.id, `${p.name} · ${p.details?.craft || ''} · ${p.city || ''}`])] }, { key: 'o', label: 'Or outside host (name, phone, address)', placeholder: 'Only if no Pahun artisan is near' }], 'Assign', `${b.patron_name} wants a ${b.kind.toLowerCase()} in ${b.city}.`);
          if (!v) return; if (!v.a && !v.o) throw new Error('Choose an artisan or type an outside host');
          await S.api.setBooking(b.id, { artisan_id: v.a || null, outside_host: v.a ? null : v.o, status: Number(b.fee) ? 'unpaid' : 'booked' }); toast('Assigned. Let the patron know.'); route();
        }) }, 'Assign') : null,
        b.status === 'unpaid' ? h('button', { class: 'btn out sm', onclick: act(async () => { const v = await formDialog('Mark as paid', [{ key: 'ref', label: 'Payment reference', required: true }], 'Mark paid'); if (v) { await S.api.setBooking(b.id, { status: 'booked', payment_ref: v.ref }); toast('Booked'); route(); } }) }, 'Mark paid') : null,
        b.status === 'booked' ? h('button', { class: 'btn out sm', onclick: act(async () => { await S.api.setBooking(b.id, { status: 'done' }); toast('Marked done'); route(); }) }, 'Done') : null,
        !['done', 'cancelled'].includes(b.status) ? h('button', { class: 'btn ghost sm', onclick: act(async () => { if (await confirmDialog('Cancel this booking?', b.payment_ref ? 'They paid. Refund them in the payment dashboard.' : 'The booking is cancelled.', 'Cancel booking', true)) { await S.api.setBooking(b.id, { status: 'cancelled' }); toast('Cancelled'); route(); } }) }, 'Cancel') : null) },
    ];
    return [
      head('Bookings', 'Workshops, studio visits and online classes with artisans.', exportBtn('pahun-bookings', cols.filter((c) => c.key !== 'act'), async () => rows)),
      h('div', { class: 'stats' }, stat(num(rows.filter((b) => b.status === 'request').length), 'Need an artisan'), stat(num(rows.filter((b) => b.status === 'booked').length), 'Booked'),
        stat(inr(rows.filter((b) => ['booked', 'done'].includes(b.status)).reduce((s, b) => s + Number(b.fee), 0)), 'Fees collected'),
        h('div', { class: 'stat' }, h('b', {}, inr(settings.booking_fee)), h('span', {}, 'Booking fee'), h('button', { class: 'btn ghost sm', onclick: act(async () => {
          const v = await formDialog('Booking fee', [{ key: 'v', label: 'Fee patrons pay to book (₹)', type: 'number', value: settings.booking_fee, min: 0, max: 5000, required: true }], 'Save', '0 means free: bookings are confirmed as soon as an artisan is assigned.');
          if (v) { await S.api.setSetting('booking_fee', v.v); toast('Saved'); route(); }
        }) }, 'Change'))),
      h('div', { class: 'list' }, table(cols, rows, { empty: 'No bookings yet.' }).el),
    ];
  }));
}

/* ---------- custom-order requests (leads) ---------- */
function requestsView() {
  return shell('requests', lazy(() => S.api.requests(), (rows) => {
    const cols = [
      { key: 'created_at', label: 'Date', get: (r) => r.created_at?.slice(0, 10), cell: (r) => h('span', {}, dateTime(r.created_at), isToday(r.created_at) ? pill('New', 'red') : null) },
      { key: 'status', label: 'Status', get: (r) => REQUEST_STATUS[r.status], cell: (r) => h('select', { class: 'input sm', onchange: act(async (e) => { await S.api.setRequest(r.id, { status: e.target.value }); toast('Updated'); }) }, Object.entries(REQUEST_STATUS).map(([k, l]) => h('option', { value: k, selected: r.status === k }, l))) },
      { key: 'patron_name', label: 'Patron', cell: (r) => h('div', {}, r.patron_name, h('div', {}, contactLinks({ phone: r.patron_phone, email: r.patron_email }))) },
      { key: 'artisan_name', label: 'Artisan', cell: (r) => h('div', {}, r.artisan_name || '—', h('div', { class: 'meta' }, r.craft || '')) },
      { key: 'budget', label: 'Budget', num: true, cell: (r) => inr(r.budget) },
      { key: 'note', label: 'What they want' },
    ];
    return [
      head('Custom requests', 'Patrons asking an artisan for a made-to-order piece. Follow each one until it’s ordered or closed.', exportBtn('pahun-requests', cols, async () => rows)),
      h('div', { class: 'list' }, table(cols, rows, { empty: 'No requests yet.' }).el),
      privacy(),
    ];
  }));
}

/* ---------- offline classes: artisans asking Pahun to organise a class ---------- */
function classesView() {
  return shell('classes', lazy(() => S.api.classRequests(), (rows) => {
    const setUp = async (r) => {
      const v = await formDialog(`Set up: ${r.title}`, [
        { key: 'venue', label: 'Venue', value: r.venue, placeholder: 'Dilli Haat, INA', required: true },
        { key: 'class_date', label: 'Class date', type: 'date', value: r.class_date || '', required: true },
        { key: 'notes', label: 'Notes (staff only)', type: 'textarea', value: r.notes },
      ], 'Save', `${r.artisan_name} · ${r.city} · ${r.seats} seats · ${r.price_inr ? inr(r.price_inr) + ' a seat (asked)' : 'free'}`);
      if (!v) return;
      await S.api.setClassRequest(r.id, { ...v, status: r.status === 'new' ? 'venue' : r.status });
      toast('Saved'); route();
    };
    const cols = [
      { key: 'created_at', label: 'Asked', get: (r) => r.created_at?.slice(0, 10), cell: (r) => h('span', {}, dateTime(r.created_at), isToday(r.created_at) ? pill('New', 'red') : null) },
      { key: 'status', label: 'Step', get: (r) => CLASS_STATUS[r.status], cell: (r) => h('select', { class: 'input sm', onchange: act(async (e) => { await S.api.setClassRequest(r.id, { status: e.target.value }); toast('Updated'); }) }, Object.entries(CLASS_STATUS).map(([k, l]) => h('option', { value: k, selected: r.status === k }, l))) },
      { key: 'title', label: 'Class', cell: (r) => h('div', {}, h('div', { class: 'name' }, r.title), h('div', { class: 'meta' }, `${r.seats} seats · ${r.price_inr ? `${inr(r.price_inr)} a seat` : 'Free'} · booking ${r.booking_days} days`)) },
      { key: 'artisan_name', label: 'Artisan' },
      { key: 'city', label: 'City' },
      { key: 'venue', label: 'Venue and date', cell: (r) => r.venue ? h('div', {}, r.venue, h('div', { class: 'meta' }, dateFmt(r.class_date ? `${r.class_date}T00:00:00` : null))) : h('span', { class: 'warn' }, 'Find a venue') },
      { key: 'act', label: '', sort: false, cell: (r) => h('button', { class: 'btn out sm', onclick: act(() => setUp(r)) }, r.venue ? 'Edit' : 'Set venue') },
    ];
    return [
      head('Class requests', 'Artisans asking Pahun to organise an offline class. Find the venue, set the date, spread the word, then open seats.', exportBtn('pahun-class-requests', cols, async () => rows)),
      h('div', { class: 'stats' }, stat(num(rows.filter((r) => r.status === 'new').length), 'Need a venue'), stat(num(rows.filter((r) => r.status === 'open').length), 'Seats open')),
      h('div', { class: 'list' }, table(cols, rows, { empty: 'No class requests yet.' }).el),
    ];
  }));
}

/* ---------- QR stickers: printed before a mela, linked to an artisan at their stall ---------- */
const QS = { show: 'all' };
const stickerPill = (r) => (r.artisan_id ? pill('Linked', 'ok') : pill('Not linked yet', 'line'));
async function downloadStickers(codes, batch) {
  if (!codes.length) return toast('No stickers to print');
  toast(`Making the print file for ${codes.length} sticker${codes.length > 1 ? 's' : ''}…`);
  const blob = await stickerPdf([...codes].sort((a, b) => a.number - b.number), { batch });
  const nums = codes.map((c) => c.number);
  const a = h('a', { href: URL.createObjectURL(blob), download: `pahun-qr-stickers-${stickerNo(Math.min(...nums)).slice(1)}-${stickerNo(Math.max(...nums)).slice(1)}.pdf` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  toast('Print file ready. Print at actual size (100%), 4 stickers to an A4 page, cut on the dashed lines.');
}
function queueCard() {
  const el = h('div', {});
  queue.all().then((items) => {
    if (!items.length) return fill(el);
    const waiting = items.filter((i) => !i.problem), stuck = items.filter((i) => i.problem);
    fill(el, h('div', { class: 'card stack qcard' },
      h('div', { class: 'row' }, h('h3', {}, `${items.length} link${items.length > 1 ? 's' : ''} saved on this phone`), h('div', { class: 'grow' }),
        waiting.length ? h('button', { class: 'btn sm', onclick: act(async () => { await sendQueued(true); route(); }) }, 'Send now') : null),
      waiting.length ? h('div', { class: 'small mute' }, 'Made with no signal. They send by themselves when the signal comes back; keep this page open.') : null,
      ...items.map((i) => h('div', { class: 'row small' }, h('b', {}, i.number ? stickerNo(i.number) : i.code), ` ${i.name}${i.stall ? ` · stall ${i.stall}` : ''}`, h('div', { class: 'grow' }),
        i.problem ? h('span', { class: 'warn' }, i.problem) : h('span', { class: 'mute' }, `waiting since ${dateTime(i.queuedAt)}`),
        i.problem ? h('button', { class: 'btn out sm', onclick: act(async () => { await queue.retry(i.code, i.conflict); await sendQueued(true); route(); }) }, i.conflict ? `Move it to ${i.name}` : 'Try again') : null,
        i.problem ? h('button', { class: 'btn ghost sm', onclick: act(async () => { if (await confirmDialog('Remove this saved link?', `${i.name}’s details typed at the stall will be deleted from this phone.`, 'Remove', true)) { await queue.remove(i.code); route(); } }) }, 'Remove') : null)),
      stuck.length ? h('div', { class: 'small mute' }, 'A sticker already on another stall is only moved when you say so.') : null));
  });
  return el;
}
let sending = false;
async function sendQueued(loud) {
  if (sending || !S.api || !navigator.onLine) return;
  sending = true;
  try {
    const { done, failed } = await flushQueue((it) => S.api.linkStall(it));
    if (done.length) toast(`${done.length} saved link${done.length > 1 ? 's' : ''} sent: ${done.map((d) => d.name).join(', ')}`);
    else if (failed.length && loud) toast(`${failed.length} link${failed.length > 1 ? 's' : ''} need fixing`);
  } catch (e) { if (loud) toast(e.message); } finally { sending = false; }
}
window.addEventListener('online', () => { sendQueued(false).then(() => { if (S.view === 'stickers') route(); }); });

function stickersView() {
  return shell('stickers', [lazy(() => S.api.stallCodes(), (rows) => {
    const linked = rows.filter((r) => r.artisan_id);
    const shown = QS.show === 'linked' ? linked : QS.show === 'unused' ? rows.filter((r) => !r.artisan_id) : rows;
    const make = async () => {
      const v = await formDialog('Make QR codes', [
        { key: 'n', label: 'How many stickers', type: 'number', value: 150, min: 1, max: 500, required: true },
        { key: 'batch', label: 'Printed on each sticker (small)', value: rows[0]?.batch || '', placeholder: 'Surajkund 2027', presets: ['Surajkund 2027'] },
      ], 'Make and download', 'Each sticker gets the next number and its own random link. Make a few more than you need: spares cover mistakes and new stalls.');
      if (!v) return;
      const n = Math.round(v.n || 0);
      if (n < 1 || n > 500) return toast('Make 1 to 500 at a time');
      const made = await S.api.makeStallCodes(n, v.batch);
      await downloadStickers(made, v.batch);
      route();
    };
    const reprint = async () => {
      const top = Math.max(0, ...rows.map((r) => r.number));
      const v = await formDialog('Print stickers again', [
        { key: 'from', label: 'From sticker number', type: 'number', value: 1, min: 1, required: true },
        { key: 'to', label: 'To sticker number', type: 'number', value: top, min: 1, required: true },
      ], 'Download', 'Same codes as before, for a sticker that was lost or damaged. A reprinted sticker opens the same artisan.');
      if (!v) return;
      await downloadStickers(rows.filter((r) => r.number >= v.from && r.number <= v.to), rows[0]?.batch || '');
    };
    const unlink = async (r) => {
      if (!(await confirmDialog(`Unlink sticker ${stickerNo(r.number)}?`, `It is linked to ${r.artisan_name}${r.stall ? ` (stall ${r.stall})` : ''}. After unlinking, a scan shows “This stall is joining Pahun soon” until you link it again. ${r.artisan_name}’s account and page stay.`, 'Unlink', true))) return;
      await S.api.unlinkStall(r.code); toast(`Sticker ${stickerNo(r.number)} unlinked`); route();
    };
    const cols = [
      { key: 'number', label: 'Sticker', num: true, cell: (r) => h('div', {}, h('b', {}, stickerNo(r.number)), h('div', { class: 'meta' }, h('code', {}, r.code))) },
      { key: 'status', label: 'Status', get: (r) => (r.artisan_id ? 'Linked' : 'Not linked yet'), cell: stickerPill },
      { key: 'artisan_name', label: 'Artisan', cell: (r) => (r.artisan_id ? h('div', {}, h('div', { class: 'name' }, r.artisan_name), h('div', { class: 'meta' }, r.artisan_craft || '')) : h('span', { class: 'mute' }, '—')) },
      { key: 'stall', label: 'Stall', cell: (r) => r.stall || '—' },
      { key: 'scans', label: 'Scans', num: true },
      { key: 'linked_at', label: 'Linked', get: (r) => r.linked_at || '', cell: (r) => (r.linked_at ? h('div', { class: 'small' }, dateTime(r.linked_at), h('div', { class: 'meta' }, r.linked_by || '')) : '—') },
      { key: 'act', label: '', sort: false, cell: (r) => h('div', { class: 'row nowrap' },
        h('button', { class: 'btn out sm', onclick: act(() => go(`link-${r.code}`)) }, r.artisan_id ? 'Move' : 'Link'),
        r.artisan_id ? h('button', { class: 'btn ghost sm', onclick: act(() => unlink(r)) }, 'Unlink') : null,
        h('button', { class: 'btn ghost sm', title: 'Download this sticker again', onclick: act(() => downloadStickers([r], r.batch)) }, 'Print')) },
    ];
    return [
      head('QR stickers', 'Print stickers before a mela. At the stall, scan one and fill in the artisan’s details: their account and page are made and the sticker opens their page. Visitors who scan it can follow them.',
        h('div', { class: 'row' }, h('button', { class: 'btn', onclick: act(() => go('link')) }, icon('plus'), 'Link a QR code'), h('button', { class: 'btn out', onclick: act(make) }, 'Make QR codes'),
          rows.length ? h('button', { class: 'btn ghost', onclick: act(reprint) }, 'Print again') : null)),
      queueCard(),
      h('div', { class: 'stats' }, stat(num(rows.length), 'Stickers made'), stat(num(linked.length), 'Linked to an artisan'), stat(num(rows.length - linked.length), 'Not linked yet'), stat(num(rows.reduce((s, r) => s + (r.scans || 0), 0)), 'Scans by visitors')),
      h('div', { class: 'row' }, chips([['all', 'All'], ['unused', 'Not linked yet'], ['linked', 'Linked']], QS.show, (k) => { QS.show = k; route(); }, { all: rows.length, unused: rows.length - linked.length, linked: linked.length }),
        h('div', { class: 'grow' }), exportBtn('pahun-qr-stickers', cols.filter((c) => c.key !== 'act').concat([{ key: 'batch', label: 'Batch' }, { key: 'link', label: 'Link', get: (r) => `pahun.in/q/${r.code}` }]), async () => shown)),
      h('div', { class: 'list' }, table(cols, shown, { empty: 'No stickers yet. Press “Make QR codes” to print the first batch.' }).el),
      privacy(),
    ];
  })]);
}

/* Link a sticker at the stall: scan, fill in, done. Made for a phone held in one hand. */
let stopScan = null;
function linkView(preset, offline) {
  if (stopScan) { stopScan(); stopScan = null; }
  const box = h('div', { class: 'linkflow stack' });
  const scanStep = () => {
    const video = h('video', { class: 'scanvid', autoplay: true, muted: true, playsinline: true });
    const status = h('div', { class: 'small mute' }, 'Point the camera at the sticker’s QR code.');
    const typed = h('input', { class: 'input code', maxlength: 6, autocapitalize: 'characters', autocomplete: 'off', placeholder: '7KQ2X9', 'aria-label': 'Code under the QR' });
    const useTyped = () => { const c = codeFrom(typed.value); if (!c) { status.textContent = 'Type the 6 letters and numbers after pahun.in/q/ on the sticker.'; return; } if (stopScan) stopScan(); formStep(c); };
    fill(box, h('h2', {}, '1. Scan the sticker'), h('div', { class: 'scanframe' }, video), status,
      h('form', { class: 'row', onsubmit: (e) => { e.preventDefault(); useTyped(); } }, h('label', { class: 'f grow' }, 'Or type the code under the QR', typed), h('button', { class: 'btn out', type: 'submit' }, 'Use code')));
    startScanner(video, (code) => { stopScan = null; if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(60); formStep(code); })
      .then((stop) => { stopScan = stop; })
      .catch((e) => { status.textContent = /denied|allowed|Permission/i.test(e.message) ? 'The camera is blocked for this page. Allow it in the browser’s site settings, or type the code below.' : e.message; });
  };
  const formStep = async (code) => {
    let known = null;
    try { if (navigator.onLine && !offline) known = await S.api.stallCode(code); } catch { /* no signal: check when it sends */ }
    if (navigator.onLine && !offline && !known) {
      fill(box, h('h2', {}, 'Not one of our stickers'), h('div', {}, `No sticker has the code ${code}. Check it is a Pahun sticker, or scan again.`), h('button', { class: 'btn', onclick: scanStep }, 'Scan again'));
      return;
    }
    const f = (key, label, attrs = {}) => { const el = h('input', { class: 'input', ...attrs }); return [key, el, h('label', { class: 'f' }, label, el)]; };
    const fields = [
      f('name', 'Artisan’s name *', { autocomplete: 'off', autocapitalize: 'words', placeholder: 'Kamla Devi' }),
      f('phone', 'Mobile number *', { type: 'tel', inputmode: 'tel', autocomplete: 'off', placeholder: '98765 43210' }),
      f('craft', 'Craft', { autocapitalize: 'sentences', placeholder: 'Madhubani painting', list: 'craftlist' }),
      f('stall', 'Stall number', { inputmode: 'numeric', placeholder: '42', value: known?.stall || '' }),
      f('village', 'Village or town', { autocapitalize: 'words', placeholder: 'Ranti, Madhubani' }),
      f('state', 'State', { autocapitalize: 'words', placeholder: 'Bihar', list: 'statelist' }),
    ];
    const el = Object.fromEntries(fields.map(([k, e]) => [k, e]));
    let photo = null;
    const preview = h('div', { class: 'photoprev' }, icon('users'));
    const file = h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'hidden', onchange: act(async (e) => {
      const fl = e.target.files?.[0]; if (!fl) return;
      photo = await shrinkPhoto(fl);
      fill(preview, h('img', { src: photo, alt: 'Artisan photo' }));
    }) });
    const err = h('div', { class: 'warn', role: 'alert' });
    const submit = async (move = false) => {
      err.textContent = '';
      const v = Object.fromEntries(Object.entries(el).map(([k, e]) => [k, e.value.trim()]));
      if (!v.name) { err.textContent = 'Add the artisan’s name'; return el.name.focus(); }
      const digits = v.phone.replace(/\D/g, '').replace(/^0/, '').replace(/^91(?=\d{10}$)/, '');
      if (!/^[6-9]\d{9}$/.test(digits)) { err.textContent = 'Add their 10-digit mobile number'; return el.phone.focus(); }
      const item = { code, number: known?.number ?? null, ...v, phone: digits, photo, move };
      try {
        const r = await S.api.linkStall(item);
        doneStep(r.number ?? item.number, r.artisan?.name || v.name, v.stall, false);
      } catch (e) {
        if (e.auth) throw e;
        if (e.offline) { await queue.add(item); doneStep(item.number, v.name, v.stall, true); return; }
        if (e.conflict) {
          if (await confirmDialog('Move this sticker?', `${e.message} Move it to ${v.name}${v.stall ? ` at stall ${v.stall}` : ''}? Scans will then open ${v.name}’s page.`, 'Move sticker')) return submit(true);
          return;
        }
        err.textContent = e.message;
      }
    };
    fill(box,
      h('h2', {}, '2. The artisan'),
      h('div', { class: 'row card stickerid' }, h('b', {}, known ? `Sticker ${stickerNo(known.number)}` : `Sticker ${code}`), h('code', {}, code), h('div', { class: 'grow' }),
        known?.artisan_id ? pill(`Now on ${known.artisan_name}${known.stall ? `, stall ${known.stall}` : ''}`, 'red') : known ? pill('Not linked yet', 'line') : pill('Will check when it sends', 'line')),
      h('form', { class: 'stack', onsubmit: act(async (e) => { e.preventDefault(); await submit(); }) },
        h('div', { class: 'row photorow' }, preview, h('div', { class: 'stack' }, h('button', { class: 'btn out', type: 'button', onclick: () => file.click() }, photo ? 'Take again' : 'Take their photo'), h('div', { class: 'small mute' }, 'Becomes their profile picture. Ask first.'))), file,
        fields.map(([, , label]) => label),
        h('datalist', { id: 'statelist' }, STATES.map((s) => h('option', { value: s }))),
        h('datalist', { id: 'craftlist' }, CRAFT_HINTS.map((s) => h('option', { value: s }))),
        h('div', { class: 'small mute' }, 'This makes their Pahun account with this mobile number. They sign in later with the code we text them. Their page shows at once; the verified badge comes after the usual checks.'),
        err,
        h('button', { class: 'btn big', type: 'submit' }, 'Link sticker'),
        h('button', { class: 'btn ghost', type: 'button', onclick: scanStep }, 'Scan a different sticker')));
    el.name.focus();
  };
  const doneStep = (number, name, stall, saved) => {
    fill(box, h('div', { class: 'card stack donecard' },
      h('h2', {}, saved ? 'Saved on this phone' : 'Linked'),
      h('div', {}, saved
        ? `No signal right now. ${number ? `Sticker ${stickerNo(number)}` : 'The sticker'} will be linked to ${name} as soon as the signal comes back. Keep this page open.`
        : `${number ? `Sticker ${stickerNo(number)}` : 'The sticker'} now opens ${name}’s page${stall ? ` (stall ${stall})` : ''}. Ask them to scan it with their own phone to see it work.`),
      h('button', { class: 'btn big', onclick: scanStep }, 'Link the next sticker'),
      h('button', { class: 'btn ghost', onclick: () => go('stickers') }, 'See all stickers')));
  };
  if (preset && CODE_RE.test(preset)) formStep(preset); else scanStep();
  return shell('stickers', [
    offline ? h('div', { class: 'banner' }, h('b', {}, 'No signal.'), 'Links you make now are saved on this phone and sent when the signal comes back.') : null,
    h('div', { class: 'row' }, h('button', { class: 'btn ghost sm', onclick: () => go('stickers') }, icon('back'), 'QR stickers')),
    queueCard(), box,
  ]);
}
const STATES = ['Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal', 'Delhi', 'Jammu and Kashmir', 'Ladakh', 'Puducherry'];
const CRAFT_HINTS = ['Madhubani painting', 'Blue pottery', 'Gond painting', 'Ajrakh block print', 'Dhokra metal craft', 'Pattachitra', 'Kalamkari', 'Chikankari', 'Phulkari', 'Bandhani', 'Banarasi weaving', 'Channapatna toys', 'Warli painting', 'Pashmina', 'Terracotta', 'Bamboo and cane', 'Wood carving', 'Brass and copper work', 'Jute craft', 'Kantha embroidery'];

/* ---------- melas: the yearly list of craft fairs; staff keep next year's dates up to date ---------- */
function melaDates(r) {
  if (!r.starts_on) return h('span', { class: 'warn' }, `Usually ${MONTHS[(r.usual_month || 1) - 1]} · add dates`);
  const d = (x) => new Date(`${x}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  const past = (r.ends_on || r.starts_on) < isoDay(new Date());
  return h('div', {}, `${d(r.starts_on)}${r.ends_on ? ` – ${d(r.ends_on)}` : ''}`, ' ',
    past ? pill('Over · add next year', 'red') : r.dates_confirmed ? pill('Confirmed', 'green') : pill('Expected', 'line'));
}
function melasView() {
  return shell('melas', lazy(() => S.api.melas(), (rows) => {
    const edit = async (r) => {
      const v = await formDialog(r ? `Edit: ${r.name}` : 'Add a mela', [
        { key: 'name', label: 'Name', value: r?.name, placeholder: 'Surajkund International Crafts Mela', required: true },
        { key: 'place', label: 'Town or city', value: r?.place, placeholder: 'Faridabad', required: true },
        { key: 'state', label: 'State', value: r?.state, placeholder: 'Haryana' },
        { key: 'usual_month', label: 'Usually held in', value: r?.usual_month ?? '', options: [['', '—'], ...MONTHS.map((m, i) => [i + 1, m])] },
        { key: 'starts_on', label: 'Next start date', type: 'date', value: r?.starts_on || '' },
        { key: 'ends_on', label: 'Next end date', type: 'date', value: r?.ends_on || '' },
        { key: 'dates_confirmed', label: 'Dates', value: r?.dates_confirmed ? '1' : '', options: [['', 'Expected (not confirmed yet)'], ['1', 'Confirmed by the organiser']] },
        { key: 'recurs', label: 'Repeats', value: r?.recurs || 'yearly', options: [['yearly', 'Every year'], ['once', 'One time only']] },
        { key: 'pahun_artisans', label: 'Pahun artisans there', type: 'number', value: r?.pahun_artisans ?? 0, min: 0 },
        { key: 'link', label: 'Official website', value: r?.link, placeholder: 'https://…', hint: 'Must start with https://' },
        { key: 'about', label: 'One line about it', type: 'textarea', value: r?.about },
        { key: 'visible', label: 'Show in the app', value: r?.visible === false ? '' : '1', options: [['1', 'Yes'], ['', 'No, hide it']] },
      ], 'Save', 'Look up the dates on the organiser’s website or by phone, then mark them confirmed.');
      if (!v) return;
      if (v.ends_on && v.starts_on && v.ends_on < v.starts_on) return toast('The end date is before the start date');
      if (v.link && !/^https:\/\//.test(v.link)) return toast('The website must start with https://');
      await S.api.saveMela(r?.id, { ...v, usual_month: v.usual_month ? Number(v.usual_month) : null, starts_on: v.starts_on || null, ends_on: v.ends_on || null,
        dates_confirmed: v.dates_confirmed === '1', visible: v.visible === '1', pahun_artisans: Math.max(0, Math.round(v.pahun_artisans || 0)) });
      toast('Saved'); route();
    };
    const today = isoDay(new Date());
    const needs = rows.filter((r) => r.visible && r.recurs === 'yearly' && (!r.starts_on || (r.ends_on || r.starts_on) < today || !r.dates_confirmed));
    const cols = [
      { key: 'name', label: 'Mela', cell: (r) => h('div', {}, h('div', { class: 'name' }, r.name), h('div', { class: 'meta' }, [r.place, r.state].filter(Boolean).join(', '))) },
      { key: 'usual_month', label: 'Usually', get: (r) => r.usual_month || 13, cell: (r) => (r.usual_month ? MONTHS[r.usual_month - 1] : '—') },
      { key: 'starts_on', label: 'Next dates', get: (r) => r.starts_on || '9999', cell: melaDates },
      { key: 'pahun_artisans', label: 'Pahun artisans', num: true, cell: (r) => num(r.pahun_artisans) },
      { key: 'visible', label: 'In app', get: (r) => (r.visible ? 'Yes' : 'No'), cell: (r) => (r.visible ? 'Yes' : h('span', { class: 'mute' }, 'Hidden')) },
      { key: 'updated_by', label: 'Last updated', get: (r) => r.updated_at, cell: (r) => h('div', { class: 'small' }, dateTime(r.updated_at), h('div', { class: 'meta' }, r.updated_by || '')) },
      { key: 'act', label: '', sort: false, cell: (r) => h('button', { class: 'btn out sm', onclick: act(() => edit(r)) }, r.starts_on ? 'Edit' : 'Add dates') },
    ];
    return [
      head('Melas', 'Craft fairs across India. Most come back every year: once one ends, look up next year’s dates and update them here. The app shows them straight away.',
        h('div', { class: 'row' }, h('button', { class: 'btn', onclick: act(() => edit(null)) }, icon('plus'), 'Add a mela'), exportBtn('pahun-melas', cols.filter((c) => c.key !== 'act'), async () => rows))),
      h('div', { class: 'stats' }, stat(num(rows.filter((r) => r.visible).length), 'In the app'), stat(num(needs.length), 'Need dates checked')),
      h('div', { class: 'list' }, table(cols, rows, { empty: 'No melas yet.' }).el),
    ];
  }));
}

/* ---------- city meets organised by patrons, and their invites to named artisans ---------- */
let meetsTab = 'invites';
function meetsView() {
  return shell('meets', lazy(() => Promise.all([S.api.cityMeets(), S.api.invites()]), ([meets, invites]) => {
    const note = async (r) => {
      const v = await formDialog(`Invite: ${r.artisan_name} to ${r.city}`, [{ key: 'staff_notes', label: 'Notes (staff only)', type: 'textarea', value: r.staff_notes }], 'Save',
        `From ${r.patron_name || 'a patron'} · covers ${[r.covers_travel && 'travel', r.covers_stay && 'stay'].filter(Boolean).join(' and ') || 'nothing yet'}${r.note ? ` · “${r.note}”` : ''}`);
      if (!v) return;
      await S.api.setInvite(r.id, v); toast('Saved'); route();
    };
    const inviteCols = [
      { key: 'created_at', label: 'Asked', get: (r) => r.created_at?.slice(0, 10), cell: (r) => h('span', {}, dateTime(r.created_at), isToday(r.created_at) ? pill('New', 'red') : null) },
      { key: 'status', label: 'Step', get: (r) => INVITE_STATUS[r.status], cell: (r) => h('select', { class: 'input sm', onchange: act(async (e) => { await S.api.setInvite(r.id, { status: e.target.value }); toast('Updated'); }) }, Object.entries(INVITE_STATUS).map(([k, l]) => h('option', { value: k, selected: r.status === k }, l))) },
      { key: 'artisan_name', label: 'Artisan', cell: (r) => h('div', { class: 'name' }, r.artisan_name) },
      { key: 'city', label: 'To city' },
      { key: 'patron_name', label: 'Patron' },
      { key: 'covers', label: 'Patrons cover', get: (r) => [r.covers_travel && 'Travel', r.covers_stay && 'Stay'].filter(Boolean).join(', '), cell: (r) => [r.covers_travel && 'Travel', r.covers_stay && 'Stay'].filter(Boolean).join(', ') || h('span', { class: 'mute' }, '—') },
      { key: 'act', label: '', sort: false, cell: (r) => h('button', { class: 'btn out sm', onclick: act(() => note(r)) }, 'Notes') },
    ];
    const meetCols = [
      { key: 'starts_at', label: 'When', cell: (r) => dateTime(r.starts_at) },
      { key: 'title', label: 'Meet', cell: (r) => h('div', {}, h('div', { class: 'name' }, r.title), h('div', { class: 'meta' }, [r.venue, r.artisan_name && `with ${r.artisan_name}`].filter(Boolean).join(' · '))) },
      { key: 'city', label: 'City' },
      { key: 'host_name', label: 'Organised by' },
      { key: 'going', label: 'Going', num: true, cell: (r) => `${num(r.going)} / ${num(r.seats)}` },
      { key: 'pass_inr', label: 'Pass', num: true, cell: (r) => (r.pass_inr ? inr(r.pass_inr) : 'Free') },
      { key: 'status', label: 'Status', cell: (r) => (r.status === 'open' ? h('button', { class: 'btn ghost sm', onclick: act(async () => { if (!(await confirmDialog('Cancel this meet?', 'It disappears from the app. People going are not told automatically.', 'Cancel meet', true))) return; await S.api.setCityMeet(r.id, { status: 'cancelled' }); toast('Cancelled'); route(); }) }, 'Cancel meet') : h('span', { class: 'mute' }, r.status === 'done' ? 'Done' : 'Cancelled')) },
    ];
    const openInv = invites.filter((r) => ['new', 'asked', 'accepted'].includes(r.status));
    return [
      head('City meets & invites', 'Patrons organise meets in their own city. When they want an artisan to come, they invite one by name and say which costs they cover; call the artisan and arrange the visit.'),
      h('div', { class: 'stats' }, stat(num(invites.filter((r) => r.status === 'new').length), 'New invites'), stat(num(meets.filter((r) => r.status === 'open').length), 'Meets coming up')),
      chips([['invites', 'Artisan invites'], ['meets', 'City meets']], meetsTab, (k) => { meetsTab = k; route(); }, { invites: openInv.length, meets: meets.length }),
      meetsTab === 'invites'
        ? h('div', { class: 'list' }, table(inviteCols, invites, { empty: 'No invites yet.' }).el)
        : h('div', { class: 'list' }, table(meetCols, meets, { empty: 'No city meets yet.' }).el),
    ];
  }));
}

/* ---------- patron titles: held words of support, artisans patrons brought in, point values ---------- */
const REFERRAL_STATUS = { invited: 'Invited', signed_up: 'Applied', verified: 'Approved', first_sale: 'First sale', expired: 'Expired', rejected: 'Not real' };
let titlesTab = 'words';
function titlesView() {
  return shell('titles', lazy(() => Promise.all([S.api.heldWords(), S.api.referrals(), S.api.pointRules(), S.api.reports()]), ([words, refs, rules, reports]) => {
    const decide = (r, status, label) => act(async () => { await S.api.setWords(r.id, status); toast(label); route(); });
    const wordCols = [
      { key: 'updated_at', label: 'Written', cell: (r) => dateTime(r.updated_at) },
      { key: 'body', label: 'Words of support', cell: (r) => h('div', {}, h('div', {}, r.body), h('div', { class: 'meta' }, `${r.patron_name || 'A patron'} about ${r.artisan_name || 'an artisan'} · held for: ${r.hold_reason || 'check'}`)) },
      { key: 'act', label: '', sort: false, cell: (r) => h('div', { class: 'row' },
        h('button', { class: 'btn sm', onclick: decide(r, 'pending', 'Sent to the artisan to approve') }, 'Allow'),
        h('button', { class: 'btn ghost sm', onclick: decide(r, 'removed', 'Removed') }, 'Remove')) },
    ];
    const REPORT_KIND = { artisan: 'Artisan page', work: 'Work', support: 'Words of support', thanks: 'Thank-you note', ask: 'Request', user: 'Person' };
    const REPORT_REASON = { spam: 'Spam or selling elsewhere', abuse: 'Rude or bullying', inappropriate: 'Not suitable', fake: 'Fake or pretending', other: 'Something else' };
    const handle = (r, status, label) => act(async () => { await S.api.setReport(r.id, status); toast(label); route(); });
    const reportCols = [
      { key: 'created_at', label: 'Reported', cell: (r) => dateTime(r.created_at) },
      { key: 'kind', label: 'What', get: (r) => REPORT_KIND[r.kind], cell: (r) => h('div', {}, h('div', { class: 'name' }, REPORT_KIND[r.kind] || r.kind), h('div', { class: 'meta' }, `${r.target_name || 'Someone'} · ${r.target_id}`)) },
      { key: 'reason', label: 'Why', get: (r) => REPORT_REASON[r.reason], cell: (r) => h('div', {}, h('div', {}, REPORT_REASON[r.reason] || r.reason), r.note ? h('div', { class: 'meta' }, r.note) : null, h('div', { class: 'meta' }, `from ${r.reporter_name || 'a user'}`)) },
      { key: 'act', label: '', sort: false, cell: (r) => h('div', { class: 'row' },
        h('button', { class: 'btn sm', onclick: handle(r, 'acted', 'Marked as dealt with') }, 'Dealt with'),
        h('button', { class: 'btn ghost sm', onclick: handle(r, 'dismissed', 'Dismissed') }, 'Nothing wrong')) },
    ];
    const refCols = [
      { key: 'created_at', label: 'Invited', get: (r) => r.created_at?.slice(0, 10), cell: (r) => dateFmt(r.created_at) },
      { key: 'name', label: 'Artisan', cell: (r) => h('div', {}, h('div', { class: 'name' }, r.name), h('div', { class: 'meta' }, [r.craft, r.village].filter(Boolean).join(' · '))) },
      { key: 'patron_name', label: 'Brought by' },
      { key: 'status', label: 'Step', get: (r) => REFERRAL_STATUS[r.status], cell: (r) => statusPill(r.status, REFERRAL_STATUS) },
    ];
    const ruleCols = [
      { key: 'kind', label: 'Action', cell: (r) => h('div', {}, h('div', { class: 'name' }, r.kind.replace(/_/g, ' ')), r.about ? h('div', { class: 'meta' }, r.about) : null) },
      { key: 'points', label: 'Points', num: true },
      { key: 'daily_cap', label: 'Daily limit', num: true, cell: (r) => (r.daily_cap == null ? h('span', { class: 'mute' }, 'None') : num(r.daily_cap)) },
      { key: 'act', label: '', sort: false, cell: (r) => h('button', { class: 'btn out sm', onclick: act(async () => {
        const v = await formDialog(`Points for: ${r.kind.replace(/_/g, ' ')}`, [{ key: 'points', label: 'Points', type: 'number', value: r.points }, { key: 'daily_cap', label: 'Daily limit per patron (empty = none)', type: 'number', value: r.daily_cap ?? '' }], 'Save', 'Patrons never see points, only their title. Changes apply to new actions from now on.');
        if (!v) return;
        await S.api.setPointRule(r.kind, { points: Number(v.points), daily_cap: v.daily_cap === '' || v.daily_cap == null ? null : Number(v.daily_cap) }); toast('Saved'); route();
      }) }, 'Edit') },
    ];
    return [
      head('Patron titles', 'Patrons earn titles by following, sharing and bringing artisans onto Pahun. Words of support with links, numbers, prices or rude words wait here before the artisan sees them. An invited artisan whose application you reject in Partners counts as not real, and its points are taken back.'),
      h('div', { class: 'stats' }, stat(num(reports.length), 'Open reports'), stat(num(words.length), 'Words to check'), stat(num(refs.filter((r) => r.status === 'invited' || r.status === 'signed_up').length), 'Artisans on the way'), stat(num(refs.filter((r) => r.status === 'verified' || r.status === 'first_sale').length), 'Artisans brought in')),
      chips([['reports', 'Reports'], ['words', 'Words to check'], ['refs', 'Brought artisans'], ['rules', 'Point values']], titlesTab, (k) => { titlesTab = k; route(); }, { reports: reports.length, words: words.length, refs: refs.length }),
      titlesTab === 'reports' ? [h('p', { class: 'small mute' }, 'Look at each report within a day. To act: hide the work or words (Partners / Words to check), or pause the account. Then mark it dealt with.'), h('div', { class: 'list' }, table(reportCols, reports, { empty: 'No open reports.' }).el)]
        : titlesTab === 'words' ? h('div', { class: 'list' }, table(wordCols, words, { empty: 'Nothing to check.' }).el)
        : titlesTab === 'refs' ? h('div', { class: 'list' }, table(refCols, refs, { empty: 'No artisans brought in yet.' }).el)
          : h('div', { class: 'list' }, table(ruleCols, rules, { empty: 'No point values.' }).el),
    ];
  }));
}

/* ---------- inbox (website contact form) ---------- */
let inboxTab = 'open';
function inboxView() {
  return shell('inbox', lazy(() => Promise.all([S.api.contacts(), S.api.privacyRequests()]), ([rows, privacyRows]) => {
    if (inboxTab === 'privacy') return [head('Inbox', 'Privacy requests from the app (India’s DPDP Act). Answer each one before its due date.'), inboxChips(rows, privacyRows), privacyList(privacyRows)];
    const shown = rows.filter((m) => (inboxTab === 'open' ? m.status !== 'closed' : inboxTab === 'new' ? m.status === 'new' : true));
    const reply = (m) => {
      const quoted = m.message.split('\n').map((l) => `> ${l}`).join('\n');
      return `mailto:${encodeURIComponent(m.email).replace(/%40/g, '@')}?subject=${encodeURIComponent(`Re: ${m.topic} · Pahun`)}&body=${encodeURIComponent(`Hello ${m.name || ''},\n\n\n\n${quoted}\n\nPahun team`)}`;
    };
    return [
      head('Inbox', 'Messages from the website’s contact form.', exportBtn('pahun-inbox', [{ key: 'created_at', label: 'Date' }, { key: 'status', label: 'Status' }, { key: 'topic', label: 'Topic' }, { key: 'name', label: 'Name' }, { key: 'email', label: 'Email' }, { key: 'phone', label: 'Phone' }, { key: 'message', label: 'Message' }], async () => shown)),
      inboxChips(rows, privacyRows),
      h('div', { class: 'msgs' }, shown.length ? shown.map((m) => h('div', { class: `card msg ${m.status}` },
        h('div', { class: 'row' }, h('b', {}, m.name || 'No name'), pill(m.topic, 'line'), statusPill(m.status, { new: 'New', replied: 'Replied', closed: 'Closed' }), h('div', { class: 'grow' }), h('span', { class: 'small mute' }, dateTime(m.created_at))),
        h('div', { class: 'txt' }, m.message),
        h('div', { class: 'row' }, h('span', { class: 'small mute' }, [m.email, m.phone].filter(Boolean).join(' · ')), h('div', { class: 'grow' }),
          m.email ? h('a', { class: 'btn sm', href: reply(m), onclick: () => { S.api.setContact(m.id, { status: 'replied' }).then(() => setTimeout(route, 300)).catch((x) => toast(x.message)); } }, icon('mail'), 'Reply by email') : null,
          m.phone ? contactLinks({ phone: m.phone }) : null,
          m.status !== 'closed' ? h('button', { class: 'btn out sm', onclick: act(async () => { await S.api.setContact(m.id, { status: 'closed' }); toast('Closed'); route(); }) }, 'Close')
            : h('button', { class: 'btn ghost sm', onclick: act(async () => { await S.api.setContact(m.id, { status: 'new' }); toast('Reopened'); route(); }) }, 'Reopen')))) : h('div', { class: 'empty card' }, 'Inbox is clear.')),
      privacy(),
    ];
  }));
}

function inboxChips(rows, privacyRows) {
  return chips([['open', 'New and replied'], ['new', 'New only'], ['all', 'All'], ['privacy', 'Privacy requests']], inboxTab, (k) => { inboxTab = k; route(); },
    { open: rows.filter((m) => m.status !== 'closed').length, new: rows.filter((m) => m.status === 'new').length, all: rows.length, privacy: privacyRows.filter((r) => r.status === 'open').length });
}
const PRIVACY_KIND = { correct: 'Correct my data', erase: 'Erase my data', withdraw: 'Withdraw consent', nominate: 'Nominee', complain: 'Complaint' };
function privacyList(rows) {
  const answer = (r, status) => act(async () => {
    const v = await formDialog(status === 'done' ? 'Mark as done' : 'Refuse the request', [{ key: 'answer', label: 'What you did, or why not (the person sees this in the app)', type: 'textarea', value: r.answer || '' }], status === 'done' ? 'Done' : 'Refuse', 'Correct or erase what was asked in Users first. A nominee is noted on the person’s record.');
    if (!v) return;
    if (!String(v.answer || '').trim()) { toast('Write a short answer'); return; }
    await S.api.setPrivacyRequest(r.id, { status, answer: String(v.answer).trim().slice(0, 1000) }); toast('Saved'); route();
  });
  const cols = [
    { key: 'due_at', label: 'Due', cell: (r) => { const late = r.status === 'open' && new Date(r.due_at) < new Date(); return h('span', { class: late ? 'chg down' : '' }, dateFmt(r.due_at), late ? ' · late' : ''); } },
    { key: 'kind', label: 'Request', get: (r) => PRIVACY_KIND[r.kind], cell: (r) => h('div', {}, h('div', { class: 'name' }, PRIVACY_KIND[r.kind] || r.kind), h('div', { class: 'meta' }, `${r.user_name || 'A user'} · sent ${dateFmt(r.created_at)}`)) },
    { key: 'note', label: 'Details', cell: (r) => h('div', {}, r.note || (r.kind === 'nominate' ? '' : h('span', { class: 'mute' }, 'No note')), r.kind === 'nominate' ? h('div', { class: 'meta' }, `Nominee: ${r.nominee_name} · ${r.nominee_contact}`) : null, r.answer ? h('div', { class: 'meta' }, `Answer: ${r.answer}`) : null) },
    { key: 'status', label: 'Status', cell: (r) => statusPill(r.status, { open: 'Open', done: 'Done', refused: 'Refused' }) },
    { key: 'act', label: '', sort: false, cell: (r) => (r.status === 'open' ? h('div', { class: 'row' },
      h('button', { class: 'btn sm', onclick: answer(r, 'done') }, 'Done'),
      h('button', { class: 'btn ghost sm', onclick: answer(r, 'refused') }, 'Refuse')) : null) },
  ];
  return [h('p', { class: 'small mute' }, 'Downloads of “my data” are answered by the app at once and are not listed here. Account deletion is done by the person in the app.'), h('div', { class: 'list' }, table(cols, rows, { empty: 'No privacy requests.' }).el)];
}

/* ---------- push campaigns ---------- */
function phonePreview(t) {
  return h('div', { class: 'pushphone' }, h('div', { class: 'lock' }, h('div', { class: 'time' }, new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })),
    h('div', { class: 'notif' }, h('div', { class: 'nh' }, h('img', { src: '../demo/mark.png', alt: '' }), h('span', {}, 'PAHUN'), h('span', { class: 'mute' }, 'now')),
      h('b', {}, t.title || 'Title'), h('div', {}, t.body || 'Message'), t.image && /^(https:|demo\/)/.test(t.image) ? h('img', { class: 'nimg', src: t.image.startsWith('demo/') ? `../${t.image}` : t.image, alt: '' }) : null)));
}
async function editTemplate(t0, sizes) {
  const t = { name: '', title: '', body: '', segment: 'everyone', screen: 'home', image: '', active: true, ...(t0 || {}) };
  return new Promise((done) => {
    const prev = h('div', {});
    const cnt = (el, max) => { const c = h('span', { class: 'count-ok' }); const u = () => { c.textContent = `${el.value.length} / ${max}`; c.className = el.value.length > max ? 'count-bad' : 'count-ok'; }; el.addEventListener('input', u); u(); return c; };
    const draw = () => fill(prev, phonePreview(t));
    const inp = (k, attrs = {}) => { const el = h(attrs.tag || 'input', { class: 'input', value: t[k] ?? '', ...attrs, tag: null, oninput: (e) => { t[k] = e.target.value; draw(); } }); return el; };
    const title = inp('title', { maxlength: 80 }); const body = inp('body', { tag: 'textarea', rows: 3, maxlength: 220 });
    const seg = h('select', { class: 'input', onchange: (e) => { t.segment = e.target.value; } }, Object.entries(SEGMENTS).map(([k, l]) => h('option', { value: k, selected: t.segment === k }, `${l}${sizes?.[k] != null ? ` · ${num(sizes[k])} people` : ''}`)));
    const scr = h('select', { class: 'input', onchange: (e) => { t.screen = e.target.value; } }, Object.entries(SCREENS).map(([k, l]) => h('option', { value: k, selected: t.screen === k }, l)));
    const err = h('div', { class: 'warn', role: 'alert' });
    const close = (v) => { box.remove(); done(v); };
    const box = h('div', { class: 'dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Push template' }, h('div', { class: 'box' },
      h('h2', {}, t0?.id ? 'Edit template' : 'New template'),
      h('div', { class: 'pe' },
        h('div', { class: 'stack' },
          h('label', { class: 'f' }, 'Name (staff only)', inp('name', { maxlength: 60 })),
          h('label', { class: 'f' }, h('span', { class: 'row' }, 'Title', h('div', { class: 'grow' }), cnt(title, 65)), title),
          h('label', { class: 'f' }, h('span', { class: 'row' }, 'Message', h('div', { class: 'grow' }), cnt(body, 180)), body),
          h('div', { class: 'grid2' }, h('label', { class: 'f' }, 'Who gets it', seg), h('label', { class: 'f' }, 'Opens on tap', scr)),
          h('label', { class: 'f' }, 'Picture link (optional)', inp('image', { placeholder: 'https://…' })), err),
        h('div', {}, prev)),
      h('div', { class: 'row' }, h('div', { style: 'flex:1' }), h('button', { class: 'btn out', onclick: () => close(null) }, 'Cancel'), h('button', { class: 'btn', onclick: () => {
        if (!t.name.trim() || !t.title.trim() || !t.body.trim()) { err.textContent = 'Add a name, title and message'; return; }
        if (t.title.length > 65 || t.body.length > 180) { err.textContent = 'Title up to 65 and message up to 180 characters'; return; }
        close({ ...t, image: t.image || null });
      } }, 'Save'))));
    draw(); document.body.append(box); box.querySelector('input').focus();
  });
}
function pushView() {
  let poll;
  const view = shell('push', lazy(async () => [await S.api.templates(), await S.api.segmentSizes(), await S.api.sends()], ([temps, sizes, sends]) => {
    if (sends.some((s) => s.status === 'sending')) poll = setTimeout(() => { if (S.view === 'push' && !busy()) route(); }, 15000);
    const scols = [
      { key: 'at', label: 'When', cell: (s) => dateTime(s.at) }, { key: 'template_name', label: 'Template' },
      { key: 'segment', label: 'Audience', get: (s) => (s.test ? 'Test to me' : SEGMENTS[s.segment] || s.segment) },
      { key: 'people', label: 'People', num: true }, { key: 'delivered', label: 'Delivered', num: true },
      { key: 'status', label: 'Progress', get: (s) => ({ waiting: 'Waiting', sending: 'Sending', done: 'Done', stopped: 'Stopped' }[s.status]), cell: (s) => pill({ waiting: 'Waiting', sending: 'Sending…', done: 'Done', stopped: 'Stopped' }[s.status], { done: 'ok', stopped: 'red', sending: 'tint' }[s.status]) },
      { key: 'by', label: 'By' },
    ];
    return [
      head('Push campaigns', 'Messages to people’s phones. Only people who allowed notifications get them; nobody gets more than one every 3 days, and at most 3 sends go out a day.',
        h('button', { class: 'btn', onclick: act(async () => { const t = await editTemplate(null, sizes); if (t) { await S.api.saveTemplate(t); toast('Template saved'); route(); } }) }, icon('plus'), 'New template')),
      h('div', { class: 'templates' }, temps.map((t) => h('div', { class: `card tpl${t.active ? '' : ' off'}` },
        phonePreview(t),
        h('div', { class: 'stack' },
          h('div', { class: 'row' }, h('b', {}, t.name), t.builtin ? pill('Built-in', 'line') : null, t.active ? null : pill('Off', 'mute')),
          h('div', { class: 'small' }, `${SEGMENTS[t.segment] || t.segment} · ${num(sizes[t.segment])} people now · opens ${SCREENS[t.screen] || t.screen}`),
          h('div', { class: 'acts' },
            h('button', { class: 'btn out sm', onclick: act(async () => { const r = await S.api.sendPush(t.id, true); toast(r.people ? 'Sent to your phone' : 'Sent'); route(); }) }, 'Test to me'),
            h('button', { class: 'btn sm', disabled: !t.active, onclick: act(async () => {
              if (await confirmDialog(`Send to ${num(sizes[t.segment])} people?`, `“${t.title}” goes to ${SEGMENTS[t.segment]}. This can’t be undone.`, 'Send now')) { const r = await S.api.sendPush(t.id, false); toast(`Sending to ${num(r.people)} people`); route(); }
            }) }, 'Send'),
            h('button', { class: 'btn ghost sm', onclick: act(async () => { const n = await editTemplate(t, sizes); if (n) { await S.api.saveTemplate(n); toast('Saved'); route(); } }) }, 'Edit'),
            h('button', { class: 'btn ghost sm', onclick: act(async () => { await S.api.saveTemplate({ ...t, active: !t.active }); toast(t.active ? 'Switched off' : 'Switched on'); route(); }) }, t.active ? 'Switch off' : 'Switch on'),
            t.builtin ? null : h('button', { class: 'btn ghost sm', onclick: act(async () => { if (await confirmDialog('Delete this template?', t.name, 'Delete', true)) { await S.api.deleteTemplate(t.id); toast('Deleted'); route(); } }) }, 'Delete')))))),
      fold('sends', 'Sent history (last 30)', h('div', { class: 'list' }, table(scols, sends, { empty: 'Nothing sent yet.' }).el), { extra: exportBtn('pahun-push-history', scols, async () => sends) }),
    ];
  }));
  return view;
}

/* ---------- logs: app errors and staff actions ---------- */
let logTab = 'errors';
function logsView() {
  const ecols = [
    { key: 'at', label: 'Time', cell: (e) => dateTime(e.at) }, { key: 'platform', label: 'Platform' }, { key: 'page', label: 'Page' }, { key: 'version', label: 'Version' },
    { key: 'message', label: 'Message', cell: (e) => h('details', {}, h('summary', {}, e.message), h('pre', { class: 'small' }, e.details || '')) , get: (e) => e.message },
    { key: 'details', label: 'Details', get: (e) => e.details, sort: false, cell: () => '' },
  ].filter((c) => c.key !== 'details');
  const WHAT = { settings: 'Settings', admins: 'Staff', partners: 'Partner', orders: 'Order', bookings: 'Booking', requests: 'Request', class_requests: 'Class request', melas: 'Mela', city_meets: 'City meet', artisan_invites: 'Artisan invite', point_rules: 'Point value', support_messages: 'Words of support', reports: 'Report', privacy_requests: 'Privacy request', artisan_referrals: 'Brought artisan', commissions: 'Commission', push_templates: 'Push template', push_sends: 'Push send', monthly_numbers: 'Monthly numbers', reminders: 'Reminder', contact_messages: 'Inbox', crafts: 'Craft' };
  const diff = (a) => {
    if (!a.old || !a.new) return a.action === 'insert' ? 'Added' : 'Deleted';
    const keys = Object.keys(a.new).filter((k) => !['updated_at', 'reviewed_at', 'reviewed_by', 'handled_at', 'handled_by', 'paid_at', 'paid_out_at'].includes(k) && JSON.stringify(a.old[k]) !== JSON.stringify(a.new[k]));
    return keys.length ? keys.map((k) => `${k}: ${JSON.stringify(a.old[k]) ?? '—'} → ${JSON.stringify(a.new[k])}`).join('; ') : 'No visible change';
  };
  const acols = [
    { key: 'at', label: 'Time', cell: (a) => dateTime(a.at) }, { key: 'by', label: 'Who' },
    { key: 'what', label: 'What', get: (a) => WHAT[a.what] || a.what }, { key: 'action', label: 'Action' },
    { key: 'change', label: 'Old → new', sort: false, get: diff, cell: (a) => h('span', { class: 'small mono' }, diff(a)) },
  ];
  return shell('logs', [
    head('Logs', 'What went wrong for users, and every change staff made.'),
    chips([['errors', 'App errors'], ['audit', 'Staff actions']], logTab, (k) => { logTab = k; route(); }),
    h('div', { class: 'gap' }),
    logTab === 'errors'
      ? lazy(() => S.api.errors(), (rows) => [
          h('div', { class: 'row' }, h('div', { class: 'stats one' }, stat(num(rows.filter((e) => Date.parse(e.at) > Date.now() - 86_400_000).length), 'Errors in the last 24 hours')), h('div', { class: 'grow' }),
            exportBtn('pahun-errors', [...ecols, { key: 'details', label: 'Details' }], async () => rows)),
          h('div', { class: 'list' }, table(ecols, rows, { empty: 'No errors reported.' }).el),
          h('div', { class: 'small mute' }, 'Email addresses and phone numbers are removed before errors are saved. Crashes also show in the app stores’ crash reports.')])
      : lazy(() => S.api.audit(), (rows) => [
          h('div', { class: 'row' }, h('div', { class: 'small mute' }, 'Written by the database for every change. Nobody can edit or delete it.'), h('div', { class: 'grow' }), exportBtn('pahun-staff-actions', acols, async () => rows)),
          h('div', { class: 'list' }, table(acols, rows, { empty: 'No staff changes yet.' }).el)]),
  ]);
}

/* ---------- owner reminders ---------- */
function remindersView() {
  return shell('reminders', lazy(async () => [await S.api.reminders(), await S.api.tiles()], ([rows, tiles]) => {
    const state = (r) => (r.done ? 'done' : (r.due_date && Date.parse(`${r.due_date}T00:00:00`) <= Date.now()) || (r.due_users && tiles.users >= r.due_users) ? 'due' : 'waiting');
    const order = { due: 0, waiting: 1, done: 2 };
    const sorted = [...rows].sort((a, b) => order[state(a)] - order[state(b)] || String(a.due_date || '9').localeCompare(String(b.due_date || '9')));
    return [
      head('Reminders', 'To-dos for the owner, due on a date or when sign-ups reach a number.',
        h('button', { class: 'btn', onclick: act(async () => {
          const v = await formDialog('New reminder', [{ key: 'title', label: 'Title', required: true }, { key: 'details', label: 'Details', type: 'textarea' }, { key: 'due_date', label: 'Due on', type: 'date' }, { key: 'due_users', label: 'Or when users reach', type: 'number', placeholder: 'e.g. 10000' }], 'Add');
          if (!v) return; if (!v.due_date && !v.due_users) throw new Error('Choose a date or a number of users');
          await S.api.saveReminder({ title: v.title, details: v.details || null, due_date: v.due_date || null, due_users: v.due_users || null }); toast('Added'); route();
        }) }, icon('plus'), 'Add reminder')),
      h('div', { class: 'msgs' }, sorted.length ? sorted.map((r) => { const s = state(r); return h('div', { class: `card msg rem ${s}` },
        h('div', { class: 'row' }, pill({ due: 'Due', waiting: 'Waiting', done: 'Done' }[s], { due: 'red', waiting: 'line', done: 'ok' }[s]), h('b', {}, r.title), h('div', { class: 'grow' }),
          h('span', { class: 'small mute' }, r.due_date ? `Due ${dateFmt(`${r.due_date}T00:00:00`)}` : `At ${num(r.due_users)} users (now ${num(tiles.users)})`)),
        r.details ? h('div', { class: 'small' }, r.details) : null,
        h('div', { class: 'row' }, h('div', { class: 'grow' }),
          r.done ? h('button', { class: 'btn ghost sm', onclick: act(async () => { await S.api.saveReminder({ id: r.id, done: false, done_at: null }); route(); }) }, 'Undo')
            : h('button', { class: 'btn out sm', onclick: act(async () => { await S.api.saveReminder({ id: r.id, done: true, done_at: new Date().toISOString() }); toast('Done'); route(); }) }, 'Done'),
          h('button', { class: 'btn ghost sm', onclick: act(async () => { if (await confirmDialog('Delete this reminder?', r.title, 'Delete', true)) { await S.api.deleteReminder(r.id); route(); } }) }, 'Delete'))); }) : h('div', { class: 'empty card' }, 'No reminders.')),
      h('div', { class: 'small mute' }, 'Due reminders show here and in the alert when you open the page. Emails need an email service; see Settings.'),
    ];
  }));
}

/* ---------- settings ---------- */
function settingsView() {
  const theme = document.documentElement.dataset.theme || 'light';
  return shell('settings', [
    head('Settings'),
    h('div', { class: 'stack narrowcol' },
      h('div', { class: 'card stack' }, h('h2', {}, 'This computer'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: theme === 'dark', onchange: (e) => setTheme(e.target.checked ? 'dark' : 'light') }), 'Dark theme'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: localStorage.getItem('ops.notify') === '1', onchange: async (e) => {
          if (e.target.checked && 'Notification' in window) { const p = await Notification.requestPermission(); if (p !== 'granted') { e.target.checked = false; toast('The browser blocked notifications. Allow them in the site settings.'); return; } }
          localStorage.setItem('ops.notify', e.target.checked ? '1' : '0');
        } }), 'Desktop alerts for new applications, messages and requests'),
        S.api.mode === 'demo' ? h('button', { class: 'btn out sm', onclick: () => { S.api.simulate(); toast('A new message will be noticed at the next check'); checkPulse(); } }, 'Demo: pretend a message arrived') : null),
      h('div', { class: 'card stack' }, h('h2', {}, 'Sign-in and access'),
        h('ul', { class: 'small' },
          h('li', {}, 'Only staff on the admins list can open this page, and only after their password and a 6-digit authenticator code. The database checks both on every read and change; hiding buttons is not what keeps data safe.'),
          h('li', {}, 'Sign out signs out this browser only.'),
          h('li', {}, 'The page won’t run inside another site, only talks to Pahun’s own Supabase, is hidden from search engines and sends no referrer.'),
          h('li', {}, 'Add or remove staff in Supabase: Authentication → Users, then the admins table. Every staff change is in Logs → Staff actions.'))),
      h('div', { class: 'card stack' }, h('h2', {}, 'Where the numbers come from'),
        h('ul', { class: 'small' },
          h('li', {}, 'Users, daily activity, orders, bookings, requests, commissions and push tokens: written by the Pahun API (server) as they happen.'),
          h('li', {}, 'Contact form, NPS answers and app errors: the collect function. Partner applications: the apply function.'),
          h('li', {}, 'Marketing spend, installs and revenue: typed in under Metrics & numbers.'),
          h('li', {}, 'Dashboard numbers are counted in the database, so the page stays quick as Pahun grows.'))),
      h('div', { class: 'card panel stack' }, h('h2', {}, 'Not switched on yet'),
        h('ul', { class: 'small' },
          h('li', {}, 'Emails to partners and patrons (approval, assignment, payout, reminders): needs an email service such as Resend. Until then use the WhatsApp, call and email buttons.'),
          h('li', {}, 'Sign in with Google: needs a Google Cloud sign-in client added in Supabase.'),
          h('li', {}, 'Staff roles (owner, support, finance): today every staff member can do everything.'))),
    ),
  ]);
}
function setTheme(t) { document.documentElement.dataset.theme = t; localStorage.setItem('ops.theme', t); }

/* ---------- auto-refresh and new-activity alerts ---------- */
async function checkPulse() {
  try {
    const p = await S.api.pulse();
    const prev = S.pulse; S.pulse = p;
    if (prev) {
      const news = [];
      if (p.partners > prev.partners) news.push(`${p.partners - prev.partners} new application${p.partners - prev.partners > 1 ? 's' : ''}`);
      if (p.contacts > prev.contacts) news.push(`${p.contacts - prev.contacts} new message${p.contacts - prev.contacts > 1 ? 's' : ''}`);
      if (p.requests > prev.requests) news.push(`${p.requests - prev.requests} new request${p.requests - prev.requests > 1 ? 's' : ''}`);
      if (p.users > prev.users) news.push(`${p.users - prev.users} new sign-up${p.users - prev.users > 1 ? 's' : ''}`);
      if (news.length) {
        toast(`New: ${news.join(', ')}`);
        if (document.hidden) { S.unseen += 1; document.title = `● ${BASE_TITLE}`; }
        if (localStorage.getItem('ops.notify') === '1' && 'Notification' in window && Notification.permission === 'granted') new Notification('Pahun ops', { body: news.join(', '), icon: '../demo/mark.png' });
      }
    }
  } catch (e) { if (e.auth) start(); }
}
const BASE_TITLE = 'Pahun operations';
document.addEventListener('visibilitychange', () => { if (!document.hidden) { S.unseen = 0; document.title = BASE_TITLE; } });

/* ---------- routing ---------- */
const VIEWS = { stickers: stickersView, link: () => linkView(), dashboard: dashboardView, metrics: metricsView, users: usersView, partners: partnersView, agents: agentsView, orders: ordersView, bookings: bookingsView, classes: classesView, melas: melasView, meets: meetsView, titles: titlesView, requests: requestsView, inbox: inboxView, push: pushView, logs: logsView, reminders: remindersView, settings: settingsView };
async function route() {
  const hash = location.hash.slice(1) || 'dashboard';
  S.view = hash.split('-')[0];
  try {
    if (stopScan && !hash.startsWith('link')) { stopScan(); stopScan = null; }   // leaving the scanner: camera off
    if (hash.startsWith('partner-')) render(partnerDetail(hash.slice(8)));
    else if (hash.startsWith('link-')) render(linkView(hash.slice(5).toUpperCase()));
    else render((VIEWS[hash] || dashboardView)());
    if (!hash.startsWith('partner-')) window.scrollTo(0, 0);
  } catch (e) { if (e.auth) return start(); toast(e.message); }
}
async function start() {
  clearInterval(S.timer);
  fill(root, h('div', { class: 'login' }, h('div', { class: 'row mute' }, h('span', { class: 'spin' }), 'Opening…')));
  S.api = S.api || (await connect());
  let st;
  try { st = await S.api.state(); } catch (e) {
    // No signal at the fairground: the link screen still works and saves links on this phone.
    if (!navigator.onLine && location.hash.startsWith('#link')) { S.me = S.me || { name: '', email: '' }; S.view = 'link'; const c = location.hash.slice(6).toUpperCase(); return render(linkView(c, true)); }
    return render(signInView(e.message));
  }
  if (st.step === 'signin') return render(signInView());
  if (st.step === 'notadmin') return render(notAdminView(st.email));
  if (st.step === 'enroll') {
    try { const e = await S.api.enroll(); return render(codeView(e.factorId, 'Scan this with Google Authenticator, Microsoft Authenticator or Authy, then type the 6-digit code it shows. You’ll need a code each time you sign in.', e.qr, e.secret)); } catch (x) { return render(signInView(x.message)); }
  }
  if (st.step === 'code') return render(codeView(st.factorId, 'Open your authenticator app and type the 6-digit code for Pahun.'));
  // Came from the craft catalogue to finish the 2-step sign-in: go back there.
  const next = new URLSearchParams(location.search).get('next');
  if (next && /^\/[a-z0-9/_-]*$/i.test(next) && !next.startsWith('//')) { location.replace(next); return; }
  S.me = await S.api.me();
  await checkPulse();
  route();
  // Every minute: new-activity check, then reload the page's numbers unless someone is typing.
  S.timer = setInterval(async () => { await checkPulse(); if (!busy() && !location.hash.startsWith('#partner-') && !location.hash.startsWith('#link')) route(); }, 60_000);
  sendQueued(false);
}
window.addEventListener('hashchange', route);
window.addEventListener('online', () => { if (location.hash.startsWith('#link') && !S.me?.email) start(); });
// Keeps this page and its scanner on the phone, so it opens again with no signal (see sw.js).
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('./sw.js').catch(() => {});
setTheme(localStorage.getItem('ops.theme') || 'light');
start();
