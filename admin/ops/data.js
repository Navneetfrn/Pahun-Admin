/* Data layer for the ops page. Live mode talks to Supabase (tables and functions in
   supabase/migrations/*_ops.sql); demo mode runs on generated sample data in this browser.
   Both return the same shapes, so the page doesn't care which one it has. */
import { makeDemo, computeDaily, computeTiles, computeKpis, computeMonths, activityOf, segmentIds, isoDay } from './demo.js';
import { bandOf, PARTNER_TYPES, PAID_TYPES } from './model.js';

const SUPABASE_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';
const authErr = (m) => Object.assign(new Error(m), { auth: true });

/* ---------- live ---------- */
async function live({ supabaseUrl, supabaseAnonKey }) {
  const { createClient } = await import(SUPABASE_JS);
  const sb = createClient(supabaseUrl, supabaseAnonKey);
  let session = (await sb.auth.getSession()).data.session;
  const must = ({ data, error }) => {
    if (error) {
      if (error.code === '42501' || /JWT|authenticator|permission denied/i.test(error.message)) throw authErr(error.message);
      throw new Error(error.message);
    }
    return data;
  };
  // Newest 500 rows of a list. Lists that need action also load every open row (up to 2,000),
  // so nothing waiting is missed however long the history grows.
  const all = (t, order = 'created_at') => sb.from(t).select('*').order(order, { ascending: false }).limit(500).then(must);
  const openAndRecent = async (t, col, open) => {
    const [a, b] = await Promise.all([
      sb.from(t).select('*').in(col, open).order('created_at', { ascending: true }).limit(2000).then(must),
      all(t),
    ]);
    const seen = new Set(a.map((r) => r.id));
    return [...a, ...b.filter((r) => !seen.has(r.id))];
  };
  const patch = (t, id, p, key = 'id') => sb.from(t).update(p).eq(key, id).select().single().then(must);
  const rpc = (f, a) => sb.rpc(f, a).then(must);
  const signed = async (paths) => {
    if (!paths.length) return [];
    const r = must(await sb.storage.from('uploads').createSignedUrls(paths, 3600));
    return r.map((x) => x.signedUrl);
  };

  return {
    mode: 'live',
    base: supabaseUrl,
    /* sign-in: password, staff check, then the 6-digit code */
    async state() {
      session = (await sb.auth.getSession()).data.session;
      if (!session) return { step: 'signin' };
      if (!must(await sb.rpc('is_admin'))) return { step: 'notadmin', email: session.user.email };
      const aal = must(await sb.auth.mfa.getAuthenticatorAssuranceLevel());
      if (aal.currentLevel === 'aal2') return { step: 'in', email: session.user.email };
      const f = must(await sb.auth.mfa.listFactors());
      const totp = (f.totp || []).find((x) => x.status === 'verified');
      return totp ? { step: 'code', factorId: totp.id } : { step: 'enroll' };
    },
    async signIn(email, password) { session = must(await sb.auth.signInWithPassword({ email: email.trim(), password })).session; },
    async enroll() {
      const f = must(await sb.auth.mfa.listFactors());
      for (const x of f.all || []) if (x.status !== 'verified') await sb.auth.mfa.unenroll({ factorId: x.id });
      const r = must(await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: `Pahun ops ${new Date().toISOString().slice(0, 10)}` }));
      return { factorId: r.id, qr: r.totp.qr_code, secret: r.totp.secret };
    },
    async verify(factorId, code) {
      const c = must(await sb.auth.mfa.challenge({ factorId }));
      must(await sb.auth.mfa.verify({ factorId, challengeId: c.id, code: code.replace(/\D/g, '') }));
      session = (await sb.auth.getSession()).data.session;
    },
    async signOut() { await sb.auth.signOut({ scope: 'local' }); session = null; },
    async me() {
      const rows = must(await sb.from('admins').select('name').ilike('email', session.user.email));
      return { name: rows[0]?.name || session.user.email, email: session.user.email };
    },

    tiles: () => rpc('ops_tiles'),
    daily: (days) => rpc('ops_daily', { p_days: days }),
    kpis: (month) => rpc('ops_kpis', { p_month: month }),
    months: () => rpc('ops_months'),
    saveMonth: (row) => sb.from('monthly_numbers').upsert({ ...row, updated_by: session.user.email, updated_at: new Date().toISOString() }).select().single().then(must),
    users: (o) => rpc('ops_users', { p_q: o.q || '', p_status: o.status || '', p_band: o.band || '', p_role: o.role || '', p_sort: o.sort || 'newest', p_page: o.page || 0, p_size: o.size || 50 }),
    nps: () => all('nps'),

    partners: () => openAndRecent('partners', 'status', ['pending', 'info']),
    async partnerExtra(p) {
      const events = must(await sb.from('partner_events').select('*').eq('partner_id', p.id).order('at', { ascending: false }));
      const urls = await signed((p.docs || []).map((d) => d.path));
      return { events, docUrls: urls };
    },
    savePartner: (id, p) => (id ? patch('partners', id, p) : sb.from('partners').insert({ ...p, source: 'staff' }).select().single().then(must)),
    async uploadDoc(partnerId, file) {
      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
      const path = `partners/${partnerId}/staff-${Date.now()}.${ext}`;
      must(await sb.storage.from('uploads').upload(path, file, { contentType: file.type }));
      return path;
    },
    agents: () => rpc('ops_agents'),
    commissions: () => openAndRecent('commissions', 'status', ['due']),
    payCommission: (id, ref, amount) => patch('commissions', id, { status: 'paid', paid_ref: ref, amount }),

    orders: async () => (await openAndRecent('orders', 'status', ['new', 'packed', 'shipped'])).filter((r) => r.status !== 'awaiting_payment'),
    setOrder: (id, p) => patch('orders', id, p),
    bookings: () => all('bookings'),
    setBooking: (id, p) => patch('bookings', id, p),
    requests: () => openAndRecent('requests', 'status', ['new', 'with_artisan', 'quoted']),
    setRequest: (id, p) => patch('requests', id, p),
    classRequests: () => openAndRecent('class_requests', 'status', ['new', 'venue', 'open']),
    setClassRequest: (id, p) => patch('class_requests', id, { ...p, handled_by: session.user.email, handled_at: new Date().toISOString() }),
    melas: () => sb.from('melas').select('*').order('usual_month', { ascending: true, nullsFirst: false }).order('name').limit(500).then(must),
    saveMela: (id, p) => (id ? patch('melas', id, { ...p, updated_by: session.user.email, updated_at: new Date().toISOString() })
      : sb.from('melas').insert({ ...p, updated_by: session.user.email }).select().single().then(must)),
    cityMeets: () => sb.from('city_meets').select('*').order('starts_at', { ascending: false }).limit(500).then(must),
    setCityMeet: (id, p) => patch('city_meets', id, p),
    invites: () => openAndRecent('artisan_invites', 'status', ['new', 'asked', 'accepted']),
    setInvite: (id, p) => patch('artisan_invites', id, { ...p, handled_by: session.user.email, handled_at: new Date().toISOString() }),
    contacts: () => openAndRecent('contact_messages', 'status', ['new']),
    heldWords: async () => {
      const rows = await sb.from('support_messages').select('id, artisan_id, patron_id, body, status, hold_reason, updated_at').eq('status', 'held').order('updated_at').limit(500).then(must);
      const [as, ps] = await Promise.all([
        rows.length ? sb.from('artisans').select('id, name').in('id', [...new Set(rows.map((r) => r.artisan_id))]).then(must) : [],
        rows.length ? sb.from('app_users').select('id, name').in('id', [...new Set(rows.map((r) => r.patron_id))]).then(must) : [],
      ]);
      const an = new Map(as.map((a) => [a.id, a.name])); const pn = new Map(ps.map((p) => [p.id, p.name]));
      return rows.map((r) => ({ ...r, artisan_name: an.get(r.artisan_id) || '', patron_name: pn.get(r.patron_id) || '' }));
    },
    setWords: (id, status) => patch('support_messages', id, { status, updated_at: new Date().toISOString() }),
    reports: async () => {
      const rows = await sb.from('reports').select('id, created_at, reporter, kind, target_id, target_user, reason, note, status').eq('status', 'open').order('created_at').limit(500).then(must);
      const ids = [...new Set(rows.flatMap((r) => [r.reporter, r.target_user]).filter(Boolean))];
      const ps = ids.length ? await sb.from('app_users').select('id, name').in('id', ids).then(must) : [];
      const pn = new Map(ps.map((p) => [p.id, p.name]));
      return rows.map((r) => ({ ...r, reporter_name: pn.get(r.reporter) || '', target_name: pn.get(r.target_user) || '' }));
    },
    setReport: (id, status) => patch('reports', id, { status, handled_by: session.user.email, handled_at: new Date().toISOString() }),
    privacyRequests: async () => {
      const rows = await sb.from('privacy_requests').select('id, created_at, user_id, kind, note, nominee_name, nominee_contact, status, due_at, answer, handled_by, handled_at').neq('kind', 'access').order('due_at').limit(500).then(must);
      const ps = rows.length ? await sb.from('app_users').select('id, name').in('id', [...new Set(rows.map((r) => r.user_id).filter(Boolean))]).then(must) : [];
      const pn = new Map(ps.map((p) => [p.id, p.name]));
      return rows.map((r) => ({ ...r, user_name: pn.get(r.user_id) || '' }));
    },
    setPrivacyRequest: (id, p) => patch('privacy_requests', id, { ...p, handled_by: session.user.email, handled_at: new Date().toISOString() }),
    referrals: async () => {
      const rows = await sb.from('artisan_referrals').select('id, patron_id, name, craft, village, status, created_at, expires_at').order('created_at', { ascending: false }).limit(500).then(must);
      const ps = rows.length ? await sb.from('app_users').select('id, name').in('id', [...new Set(rows.map((r) => r.patron_id))]).then(must) : [];
      const pn = new Map(ps.map((p) => [p.id, p.name]));
      return rows.map((r) => ({ ...r, patron_name: pn.get(r.patron_id) || '' }));
    },
    /* QR stickers for stalls (supabase/migrations/*_stall_qr.sql, api function POST /ops/stall-link) */
    stallCodes: () => sb.from('stall_codes_list').select('*').order('number', { ascending: false }).limit(500).then(must),
    stallCode: (code) => sb.from('stall_codes_list').select('*').eq('code', code).maybeSingle().then(must),
    makeStallCodes: (n, batch) => rpc('stall_codes_make', { p_count: n, p_batch: batch }),
    unlinkStall: (code) => rpc('stall_code_unlink', { p_code: code }),
    async linkStall(item) {
      if (!navigator.onLine) throw Object.assign(new Error('No signal'), { offline: true });
      const { code, name, phone, craft, village, state, stall, photo, move } = item;
      const { data, error } = await sb.functions.invoke('api/ops/stall-link', { body: { code, name, phone, craft, village, state, stall, photo, move } });
      if (!error) return data;
      if (/Fetch|Relay/.test(error.name)) throw Object.assign(new Error('No signal'), { offline: true });
      let m = error.message, status = error.context?.status, body = {};
      try { body = await error.context.json(); m = body.error || m; } catch {}
      if (status === 401) throw authErr(m);
      throw Object.assign(new Error(m), { conflict: status === 409, linkedTo: body.linkedTo });
    },
    pointRules: () => sb.from('point_rules').select('kind, points, daily_cap, about').order('kind').then(must),
    setPointRule: (kind, p) => patch('point_rules', kind, p, 'kind'),
    setContact: (id, p) => patch('contact_messages', id, { ...p, handled_by: session.user.email, handled_at: new Date().toISOString() }),

    async settings() { return Object.fromEntries(must(await sb.from('settings').select('*')).map((r) => [r.key, Number(r.value)])); },
    setSetting: (key, value) => sb.from('settings').upsert({ key, value }).select().single().then(must),

    templates: () => sb.from('push_templates').select('*').order('builtin', { ascending: false }).order('name').then(must),
    saveTemplate: (t) => (t.id ? patch('push_templates', t.id, { ...t, updated_at: new Date().toISOString() }) : sb.from('push_templates').insert(t).select().single().then(must)),
    deleteTemplate: (id) => sb.from('push_templates').delete().eq('id', id).eq('builtin', false).then(must),
    segmentSizes: () => rpc('ops_segment_sizes'),
    async sendPush(templateId, test) {
      const { data, error } = await sb.functions.invoke('push', { body: { templateId, test } });
      if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch {} throw new Error(m); }
      return data;
    },
    sends: () => sb.from('push_sends').select('*').order('at', { ascending: false }).limit(30).then(must),

    errors: () => sb.from('app_errors').select('*').order('at', { ascending: false }).limit(200).then(must),
    audit: () => sb.from('audit_log').select('*').order('at', { ascending: false }).limit(200).then(must),
    reminders: () => all('reminders'),
    saveReminder: (r) => (r.id ? patch('reminders', r.id, r) : sb.from('reminders').insert(r).select().single().then(must)),
    deleteReminder: (id) => sb.from('reminders').delete().eq('id', id).then(must),
    /** Counts used for new-activity alerts. */
    async pulse() {
      const c = async (t, col, v) => (await sb.from(t).select('id', { count: 'exact', head: true }).eq(col, v)).count ?? 0;
      const [partners, contacts, requests, orders, users] = await Promise.all([c('partners', 'status', 'pending'), c('contact_messages', 'status', 'new'), c('requests', 'status', 'new'), c('orders', 'status', 'new'), sb.from('app_users').select('id', { count: 'exact', head: true }).then((r) => r.count ?? 0)]);
      return { partners, contacts, requests, orders, users };
    },
  };
}

/* ---------- demo ---------- */
function demo() {
  const D = makeDemo();
  const me = 'demo@pahun.in';
  const later = (v) => new Promise((r) => setTimeout(() => r(structuredClone(v)), 120));
  const log = (what, row_id, action, old, nw) => D.audit.unshift({ id: (D.audit[0]?.id || 0) + 1, at: new Date().toISOString(), by: me, what, row_id: String(row_id), action, old, new: nw });
  const find = (list, id) => { const r = list.find((x) => x.id === id); if (!r) throw new Error('Not found'); return r; };
  const update = (what, list, id, p) => { const r = find(list, id); const old = structuredClone(r); Object.assign(r, p); log(what, id, 'update', old, structuredClone(r)); return later(r); };
  // QR stickers: twelve made for the mela, a few already on stalls.
  const demoCode = () => Array.from({ length: 6 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join('');
  const stalls = () => (D.stallCodes ||= Array.from({ length: 12 }, (_, i) => {
    const on = [['Kamla Devi', 'Madhubani painting', '42', 31], ['Rameshwar Prajapati', 'Blue pottery', '17', 12], ['Sita Bai', 'Gond painting', '108', 5], ['Imran Khatri', 'Ajrakh block print', '63', 0]][i];
    const at = new Date(Date.now() - (12 - i) * 3_600_000).toISOString();
    return { code: demoCode(), number: i + 1, batch: 'Surajkund 2027', artisan_id: on ? crypto.randomUUID() : null, artisan_name: on?.[0] ?? null, artisan_craft: on?.[1] ?? null,
      stall: on?.[2] ?? null, linked_at: on ? at : null, linked_by: on ? me : null, scans: on?.[3] ?? 0, created_at: new Date(Date.now() - 6 * 86_400_000).toISOString(), created_by: me };
  }));

  return {
    mode: 'demo',
    base: '',
    state: async () => ({ step: 'in', email: me }),
    async signIn() {}, async enroll() {}, async verify() {}, async signOut() {},
    me: async () => ({ name: 'You (demo)', email: me }),

    tiles: () => later(computeTiles(D)),
    daily: (days) => later(computeDaily(D, days)),
    kpis: (month) => later(computeKpis(D, month)),
    months: () => later(computeMonths(D)),
    async saveMonth(row) {
      for (const k of ['spend', 'installs', 'revenue', 'mrr', 'paying', 'new_paying']) if (row[k] != null && row[k] < 0) throw new Error('Numbers can’t be negative');
      const i = D.monthly.findIndex((x) => x.month === row.month);
      const old = i >= 0 ? structuredClone(D.monthly[i]) : null;
      const nw = { ...row, updated_by: me };
      if (i >= 0) D.monthly[i] = nw; else D.monthly.push(nw);
      log('monthly_numbers', row.month, old ? 'update' : 'insert', old, nw);
      return later(nw);
    },
    async users(o) {
      const q = (o.q || '').toLowerCase();
      const withA = D.users.map((u) => ({ ...u, activity: activityOf(u), band: bandOf(u.spend) }));
      const counts = {}; for (const u of withA) counts[u.activity] = (counts[u.activity] || 0) + 1;
      let f = withA.filter((u) => (!q || [u.name, u.email, u.phone, u.city].some((v) => String(v || '').toLowerCase().includes(q)))
        && (!o.status || u.activity === o.status || (o.status === 'nudge' && u.activity !== 'active'))
        && (!o.band || u.band === o.band) && (!o.role || u.role === o.role));
      const by = { value: (u) => -u.spend, days: (u) => -u.active_days, recent: (u) => -Date.parse(u.last_active_at), name: (u) => u.name, newest: (u) => -Date.parse(u.joined_at) }[o.sort || 'newest'];
      f = f.sort((a, b) => { const x = by(a); const y = by(b); return typeof x === 'string' ? x.localeCompare(y) : x - y; });
      const size = o.size || 50;
      return later({ total: f.length, counts, rows: f.slice((o.page || 0) * size, (o.page || 0) * size + size), updatedAt: new Date().toISOString() });
    },
    nps: () => later([...D.nps].sort((a, b) => b.created_at.localeCompare(a.created_at))),

    partners: () => later([...D.partners].sort((a, b) => b.created_at.localeCompare(a.created_at))),
    partnerExtra: (p) => later({ events: D.events.filter((e) => e.partner_id === p.id).sort((a, b) => b.at.localeCompare(a.at)), docUrls: (p.docs || []).map((d) => (d.path.startsWith('data:') ? d.path : `../${d.path}`)) }),
    async savePartner(id, p) {
      if (!id) {
        const row = { id: crypto.randomUUID(), status: 'pending', details: {}, docs: [], checks: {}, payout: null, code: null, note: null, staff_note: null, reviewed_by: null, reviewed_at: null, ...p, source: 'staff', created_at: new Date().toISOString() };
        D.partners.unshift(row);
        D.events.push({ partner_id: row.id, at: row.created_at, by: me, action: 'applied', to_status: 'pending' });
        log('partners', row.id, 'insert', null, row);
        return later(row);
      }
      const r = find(D.partners, id); const old = structuredClone(r);
      if (p.status && p.status !== r.status) {
        if (p.status === 'approved' && r.type === 'agent' && !r.code) p.code = `PAH${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
        Object.assign(p, { reviewed_by: me, reviewed_at: new Date().toISOString() });
        D.events.push({ partner_id: id, at: new Date().toISOString(), by: me, action: 'status', from_status: r.status, to_status: p.status, note: p.note ?? r.note });
      } else if ('staff_note' in p && p.staff_note !== r.staff_note) D.events.push({ partner_id: id, at: new Date().toISOString(), by: me, action: 'staff note', note: p.staff_note });
      Object.assign(r, p);
      log('partners', id, 'update', old, structuredClone(r));
      return later(r);
    },
    async uploadDoc(partnerId, file) { return new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(file); }); },
    agents: () => later(D.partners.filter((p) => p.type === 'agent').map((p) => {
      const refs = D.users.filter((u) => p.code && u.referred_by === p.code);
      const cs = D.commissions.filter((c) => c.agent_code === p.code);
      const sum = (s) => cs.filter((c) => (s ? c.status === s : c.status !== 'reversed')).reduce((a, c) => a + c.amount, 0);
      return { id: p.id, code: p.code, referred: refs.length, activeRef: refs.filter((u) => activityOf(u) === 'active').length, payingRef: refs.filter((u) => u.orders > 0).length, earned: sum(), due: sum('due'), paid: sum('paid') };
    })),
    commissions: () => later([...D.commissions].sort((a, b) => b.created_at.localeCompare(a.created_at))),
    async payCommission(id, ref, amount) {
      const c = find(D.commissions, id);
      if (c.amount !== amount) throw new Error('The amount changed. Reload and check before paying.');
      const a = D.partners.find((p) => p.code === c.agent_code && p.type === 'agent');
      if (!a || a.status !== 'approved') throw new Error('Pay only approved agents');
      if (!a.checks?.payout) throw new Error('Check the agent’s payout account on their partner page first');
      if (!ref) throw new Error('Add the payment reference');
      return update('commissions', D.commissions, id, { status: 'paid', paid_ref: ref, paid_at: new Date().toISOString() });
    },

    orders: () => later([...D.orders].sort((a, b) => b.created_at.localeCompare(a.created_at))),
    async setOrder(id, p) {
      const o = find(D.orders, id);
      if (p.status === 'paid_out' && o.status !== 'paid_out') {
        const a = D.partners.find((x) => x.id === o.artisan_id);
        if (!a || a.status !== 'approved') throw new Error('Pay out only to an approved artisan');
        if (!a.checks?.payout) throw new Error('Check the artisan’s payout account on their partner page first');
        if (!p.payout_ref) throw new Error('Add the payout transaction reference');
        p.paid_out_at = new Date().toISOString();
      }
      if (p.status === 'shipped' && p.delivery_id && !D.partners.some((x) => x.id === p.delivery_id && x.type === 'delivery' && x.status === 'approved')) throw new Error('Choose an approved delivery partner');
      if (p.status === 'cancelled') D.commissions.filter((c) => c.order_id === id && c.status === 'due').forEach((c) => { c.status = 'reversed'; });
      return update('orders', D.orders, id, p);
    },
    bookings: () => later([...D.bookings].sort((a, b) => b.created_at.localeCompare(a.created_at))),
    setBooking: (id, p) => update('bookings', D.bookings, id, p),
    requests: () => later([...D.requests].sort((a, b) => b.created_at.localeCompare(a.created_at))),
    setRequest: (id, p) => update('requests', D.requests, id, p),
    classRequests: () => later([...D.classRequests].sort((a, b) => b.created_at.localeCompare(a.created_at))),
    setClassRequest: (id, p) => update('class_requests', D.classRequests, id, { ...p, handled_by: me, handled_at: new Date().toISOString() }),
    melas: () => later([...D.melas].sort((a, b) => (a.usual_month || 13) - (b.usual_month || 13) || a.name.localeCompare(b.name))),
    saveMela: (id, p) => {
      if (id) return update('melas', D.melas, id, { ...p, updated_by: me, updated_at: new Date().toISOString() });
      const r = { id: crypto.randomUUID(), recurs: 'yearly', visible: true, pahun_artisans: 0, about: '', link: '', image: '', ...p, updated_by: me, updated_at: new Date().toISOString() };
      D.melas.push(r); log('melas', r.id, 'insert', null, r); return later(r);
    },
    cityMeets: () => later([...D.cityMeets].sort((a, b) => b.starts_at.localeCompare(a.starts_at))),
    setCityMeet: (id, p) => update('city_meets', D.cityMeets, id, p),
    invites: () => later([...D.invites].sort((a, b) => b.created_at.localeCompare(a.created_at))),
    setInvite: (id, p) => update('artisan_invites', D.invites, id, { ...p, handled_by: me, handled_at: new Date().toISOString() }),
    contacts: () => later([...D.contacts].sort((a, b) => b.created_at.localeCompare(a.created_at))),
    heldWords: () => later(D.heldWords.filter((r) => r.status === 'held')),
    setWords: (id, status) => update('support_messages', D.heldWords, id, { status }),
    reports: () => later(D.reports.filter((r) => r.status === 'open')),
    setReport: (id, status) => update('reports', D.reports, id, { status, handled_by: me, handled_at: new Date().toISOString() }),
    privacyRequests: () => later([...D.privacy].sort((a, b) => a.due_at.localeCompare(b.due_at))),
    setPrivacyRequest: (id, p) => update('privacy_requests', D.privacy, id, { ...p, handled_by: me, handled_at: new Date().toISOString() }),
    referrals: () => later([...D.referrals].sort((a, b) => b.created_at.localeCompare(a.created_at))),
    stallCodes: () => later([...stalls()].sort((a, b) => b.number - a.number)),
    stallCode: (code) => later(stalls().find((r) => r.code === code) || null),
    makeStallCodes(n, batch) {
      if (!(n >= 1 && n <= 500)) throw new Error('Make 1 to 500 codes at a time');
      const top = Math.max(0, ...stalls().map((r) => r.number));
      const made = Array.from({ length: n }, (_, i) => ({ code: demoCode(), number: top + i + 1, batch, artisan_id: null, artisan_name: null, artisan_craft: null, stall: null, linked_at: null, linked_by: null, scans: 0, created_at: new Date().toISOString(), created_by: me }));
      D.stallCodes.push(...made); log('stall_codes', made[0].code, 'insert', null, { batch, count: n });
      return later(made);
    },
    unlinkStall(code) { const r = stalls().find((x) => x.code === code); if (!r) throw new Error('No sticker with that code'); const old = structuredClone(r); Object.assign(r, { artisan_id: null, artisan_name: null, artisan_craft: null, stall: null, linked_at: null, linked_by: null }); log('stall_codes', code, 'update', old, r); return later(r); },
    async linkStall(item) {
      if (!navigator.onLine) throw Object.assign(new Error('No signal'), { offline: true });
      const r = stalls().find((x) => x.code === item.code);
      if (!r) throw new Error('No sticker with that code. Is it one of ours?');
      if (r.artisan_id && r.artisan_name !== item.name && !item.move) throw Object.assign(new Error(`Sticker #${String(r.number).padStart(3, '0')} is already linked to ${r.artisan_name}.`), { conflict: true, linkedTo: r.artisan_name });
      const old = structuredClone(r);
      Object.assign(r, { artisan_id: crypto.randomUUID(), artisan_name: item.name, artisan_craft: item.craft || null, stall: item.stall || null, linked_at: new Date().toISOString(), linked_by: me });
      log('stall_codes', r.code, 'update', old, r);
      return later({ code: r.code, number: r.number, artisan: { id: r.artisan_id, slug: item.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: item.name }, created: true });
    },
    pointRules: () => later(D.pointRules),
    setPointRule: (kind, p) => { const r = D.pointRules.find((x) => x.kind === kind); Object.assign(r, p); log('point_rules', kind, 'update', null, r); return later(r); },
    setContact: (id, p) => update('contact_messages', D.contacts, id, { ...p, handled_by: me, handled_at: new Date().toISOString() }),

    settings: () => later(D.settings),
    async setSetting(key, value) {
      const lim = { platform_fee_pct: [0, 90, 'Platform fee must be 0 to 90%'], booking_fee: [0, 5000, 'Booking fee must be ₹0 to ₹5,000'], agent_commission_pct: [0, 50, 'Agent commission must be 0 to 50%'] }[key];
      if (lim && (value < lim[0] || value > lim[1])) throw new Error(lim[2]);
      log('settings', key, 'update', { value: D.settings[key] }, { value });
      D.settings[key] = value;
      return later({ key, value });
    },

    templates: () => later(D.templates),
    async saveTemplate(t) {
      if (t.title.length > 65 || t.body.length > 180) throw new Error('Title up to 65 and message up to 180 characters');
      if (t.id) return update('push_templates', D.templates, t.id, t);
      const row = { ...t, id: crypto.randomUUID(), builtin: false };
      D.templates.push(row); log('push_templates', row.id, 'insert', null, row);
      return later(row);
    },
    async deleteTemplate(id) { const t = find(D.templates, id); if (t.builtin) throw new Error('Built-in templates can’t be deleted'); D.templates = D.templates.filter((x) => x.id !== id); log('push_templates', id, 'delete', t, null); return later(true); },
    segmentSizes: () => later(Object.fromEntries(['everyone', 'patrons', 'artisans', 'new7', 'no_orders', 'one_two', 'no_city', 'inactive14', 'big_spenders'].map((s) => [s, segmentIds(D, s).length]))),
    async sendPush(templateId, test) {
      const t = find(D.templates, templateId);
      if (!test && !t.active) throw new Error('Switch this template on first');
      if (!test && D.sends.filter((s) => !s.test && Date.parse(s.at) > Date.now() - 86_400_000).length >= 3) throw new Error('Already 3 sends today. Try again tomorrow.');
      const people = test ? 1 : segmentIds(D, t.segment).length;
      const s = { id: crypto.randomUUID(), at: new Date().toISOString(), template_name: t.name, segment: test ? 'test' : t.segment, test, people, delivered: 0, status: 'sending', by: me };
      D.sends.unshift(s); log('push_sends', s.id, 'insert', null, s);
      const tick = setInterval(() => { s.delivered = Math.min(people, s.delivered + Math.ceil(people / 4)); if (s.delivered >= people) { s.delivered = Math.round(people * 0.97) || people; s.status = 'done'; clearInterval(tick); } }, 1500);
      return later({ id: s.id, people });
    },
    sends: () => later(D.sends),

    errors: () => later(D.errors.sort((a, b) => b.at.localeCompare(a.at))),
    audit: () => later(D.audit),
    reminders: () => later(D.reminders),
    async saveReminder(r) {
      if (r.id) return update('reminders', D.reminders, r.id, r);
      const row = { ...r, id: crypto.randomUUID(), created_at: new Date().toISOString(), done: false };
      D.reminders.unshift(row); log('reminders', row.id, 'insert', null, row);
      return later(row);
    },
    async deleteReminder(id) { const r = find(D.reminders, id); D.reminders = D.reminders.filter((x) => x.id !== id); log('reminders', id, 'delete', r, null); return later(true); },
    pulse: () => later({ partners: D.partners.filter((p) => p.status === 'pending').length, contacts: D.contacts.filter((c) => c.status === 'new').length, requests: D.requests.filter((r) => r.status === 'new').length, orders: D.orders.filter((o) => o.status === 'new').length, users: D.users.length }),
    /** demo only: pretend something new arrived, to show the alerts */
    simulate() {
      const n = { id: crypto.randomUUID(), created_at: new Date().toISOString(), name: 'Test Sender', email: 'test@example.com', phone: null, topic: 'General', message: 'Hello from the demo. This message just arrived.', status: 'new' };
      D.contacts.unshift(n);
    },
  };
}

export async function connect() {
  let cfg = {};
  try { cfg = (await import('../config.js')).default || {}; } catch {}
  if (cfg.supabaseUrl && cfg.supabaseAnonKey) return live(cfg);
  return demo();
}
export { PARTNER_TYPES, PAID_TYPES, isoDay };
