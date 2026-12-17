/* Sample data for the ops page's demo mode. Generated in the browser from a fixed seed, so the
   numbers are the same on every visit. None of it is real; it resets when the page reloads. */
import { PARTNER_TYPES, bandOf } from './model.js';

const DAY = 86_400_000;
const today0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const isoDay = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const R = rng(20261211);
const pick = (a) => a[Math.floor(R() * a.length)];
const int = (a, b) => a + Math.floor(R() * (b - a + 1));
const uid = () => Array.from({ length: 4 }, () => Math.floor(R() * 0xffff).toString(16).padStart(4, '0')).join('') + '-demo';

const FIRST = ['Aarav', 'Priya', 'Rohan', 'Ananya', 'Kabir', 'Meera', 'Arjun', 'Sana', 'Vikram', 'Isha', 'Dev', 'Kavya', 'Nikhil', 'Tara', 'Farhan', 'Lakshmi', 'Rahul', 'Nisha', 'Imran', 'Pooja', 'Suresh', 'Anjali', 'Karan', 'Divya', 'Manoj', 'Ritu', 'Aditya', 'Zoya', 'Harish', 'Neha'];
const LAST = ['Sharma', 'Iyer', 'Das', 'Khan', 'Patel', 'Reddy', 'Nair', 'Singh', 'Mehta', 'Bose', 'Gupta', 'Menon', 'Joshi', 'Rao', 'Kaur', 'Mishra', 'Pillai', 'Chatterjee', 'Shah', 'Verma'];
const CITIES = [['Mumbai', 'Maharashtra'], ['Delhi', 'Delhi'], ['Bengaluru', 'Karnataka'], ['Kolkata', 'West Bengal'], ['Chennai', 'Tamil Nadu'], ['Hyderabad', 'Telangana'], ['Pune', 'Maharashtra'], ['Jaipur', 'Rajasthan'], ['Ahmedabad', 'Gujarat'], ['Lucknow', 'Uttar Pradesh'], ['Bhubaneswar', 'Odisha'], ['Kochi', 'Kerala'], ['Guwahati', 'Assam'], ['Shimla', 'Himachal Pradesh']];
const CRAFTS = ['Madhubani painting', 'Blue pottery', 'Pattachitra', 'Kantha embroidery', 'Dhokra', 'Channapatna toys', 'Kinnauri shawl', 'Bidriware', 'Pashmina', 'Chikankari', 'Warli painting', 'Banarasi weaving'];
const ITEMS = ['Madhubani painting, 18×18 in', 'Blue pottery vase set', 'Pattachitra scroll', 'Kantha stole', 'Dhokra horse', 'Channapatna toy set', 'Kinnauri shawl', 'Bidri box', 'Chikankari kurta', 'Warli wall art'];
const name = () => `${pick(FIRST)} ${pick(LAST)}`;
const fakePhone = () => `+91 90000 ${String(int(10000, 99999))}`;
const mailOf = (n) => `${n.toLowerCase().replace(/[^a-z]/g, '.')}@example.com`;

export function makeDemo() {
  const t0 = today0();
  /* users and activity (about 400 days of growth) */
  const users = []; const activity = new Map(); // day -> Set(userId)
  const N = 2400;
  for (let i = 0; i < N; i++) {
    const age = Math.floor(400 * (1 - Math.sqrt(R()))); // more recent sign-ups than old ones
    const joined = t0 - age * DAY + int(8, 21) * 3_600_000;
    const role = R() < 0.15 ? 'artisan' : 'patron';
    const n = name(); const [city, state] = R() < 0.9 ? pick(CITIES) : ['', ''];
    const keen = R() ** 2 * 0.6; // chance of coming back on a given day
    const life = R() < 0.35 ? int(1, 20) : int(30, 400); // days until they drift away
    const days = [];
    for (let d = 0; d <= age; d++) {
      if (d === 0 || (d <= life && R() < keen * (d < 7 ? 1.5 : 1))) {
        const dayT = joined - (joined % DAY) + d * DAY;
        if (dayT > t0) break;
        days.push(dayT);
        const k = isoDay(dayT);
        if (!activity.has(k)) activity.set(k, new Set());
        activity.get(k).add(`u${i}`);
      }
    }
    const orders = role === 'patron' ? (R() < 0.4 ? int(1, 6) : 0) : int(0, 30);
    users.push({
      id: `u${i}`, role, name: n, phone: fakePhone(), email: R() < 0.8 ? mailOf(n) : null, city, state,
      joined_at: new Date(joined).toISOString(), last_active_at: new Date(days.at(-1) + int(9, 22) * 3_600_000).toISOString(),
      active_days: days.length, spend: orders ? orders * int(900, 9000) : 0, orders,
      referred_by: R() < 0.12 ? pick(['PAH7Q2KD', 'PAHM3X9A', 'PAHT4R8B']) : null, push_opt_in: R() < 0.7,
      firstDay: isoDay(days[0]),
    });
  }

  /* partners */
  const partners = [];
  const statuses = ['pending', 'pending', 'pending', 'info', 'approved', 'approved', 'approved', 'approved', 'rejected', 'suspended'];
  const detailsFor = (type) => ({
    artisan: { craft: pick(CRAFTS), years: String(int(4, 40)), collective: pick(['', 'Mithila Kala SHG', 'Raghurajpur Chitrakar Samiti']), artisanCard: `AC-${int(100000, 999999)}`, languages: pick(['Hindi, Maithili', 'Odia', 'Bengali', 'Rajasthani, Hindi']), makes: pick(['Paintings on canvas, ₹2,000–15,000', 'Vases and plates, ₹600–4,000', 'Stoles and sarees, ₹1,500–12,000']) },
    delivery: { company: pick(['SwiftShip Logistics', 'Gati Local', 'Own bike']), vehicle: pick(['Bike', 'Tempo', 'Courier network']), areas: pick(['Mumbai, Thane, Navi Mumbai', 'All Delhi NCR', 'Pan-India (air and surface)']), licence: `MH01 2019${int(1000000, 9999999)}`, vehicleReg: `MH 01 AB ${int(1000, 9999)}`, gstin: R() < 0.5 ? `27ABCDE${int(1000, 9999)}F1Z5` : '', fragile: pick(['Yes, with bubble wrap and crates', 'Only small parcels']) },
    agent: { area: pick(['Madhubani district', 'Kutch', 'Raghurajpur and Puri', 'Channapatna']), occupation: pick(['Teacher', 'NGO field worker', 'Student', 'Shop owner']), idProof: `Aadhaar ••••${int(1000, 9999)}`, languages: pick(['Hindi, Maithili', 'Gujarati, Kutchi', 'Odia, Hindi']), plan: 'Visits villages weekly and helps artisans upload their work.' },
    advertiser: { brand: pick(['Kora Home', 'Nila Textiles', 'Indigo Trails Travel']), website: pick(['https://example.com/kora', 'https://example.com/nila']), gstin: `29ABCDE${int(1000, 9999)}F1Z5`, adType: pick(['Banner in Explore', 'Sponsored craft story', 'Newsletter']), budget: pick(['₹25,000', '₹60,000', '₹1,50,000']), category: pick(['Home décor', 'Travel', 'Fashion']) },
    retailer: { shop: pick(['The Craft Room', 'Haat Gallery', 'Dastkar Corner']), address: `${int(1, 120)} MG Road`, gstin: `07ABCDE${int(1000, 9999)}F1Z5`, stocks: pick(['Textiles and stoles', 'Paintings', 'Pottery and metal']), website: '' },
    collective: { regNo: `SHG/${int(2010, 2024)}/${int(100, 999)}`, members: String(int(12, 140)), crafts: pick(['Kantha embroidery', 'Dhokra', 'Bamboo and cane']), role: pick(['Secretary', 'President', 'Field coordinator']), website: '' },
  })[type];
  const typeMix = ['artisan', 'artisan', 'artisan', 'artisan', 'artisan', 'delivery', 'delivery', 'agent', 'agent', 'agent', 'advertiser', 'advertiser', 'retailer', 'retailer', 'collective'];
  for (let i = 0; i < 46; i++) {
    const type = typeMix[i % typeMix.length];
    const status = i < 8 ? 'pending' : pick(statuses);
    const n = name(); const [city, state] = pick(CITIES);
    const created = t0 - int(0, 120) * DAY - int(0, 20) * 3_600_000 + (i < 8 ? DAY * 0.9 : 0);
    const approvedLike = status === 'approved' || status === 'suspended';
    const checks = approvedLike ? Object.fromEntries(PARTNER_TYPES[type].checks.map(([k]) => [k, true])) : {};
    const paid = ['artisan', 'delivery', 'agent', 'collective'].includes(type);
    if (approvedLike && paid) checks.payout = R() < 0.85;
    partners.push({
      id: uid(), type, status, name: n, org: type === 'artisan' ? null : detailsFor(type).company || detailsFor(type).brand || detailsFor(type).shop || null,
      phone: fakePhone(), email: R() < 0.7 ? mailOf(n) : null, city, state,
      about: pick(['Third-generation artisan, works with family members.', 'Wants to reach buyers outside the state.', 'Recommended by a field agent.', 'Has supplied craft fairs for ten years.', '']),
      details: detailsFor(type), docs: R() < 0.7 ? [{ path: 'demo/c_dhokra.jpg', label: type === 'artisan' ? 'Work sample' : 'ID or registration' }] : [],
      payout: paid ? (R() < 0.6 ? { method: 'UPI', upi: `${n.split(' ')[0].toLowerCase()}@okbank` } : { method: 'Bank', holder: n, account: String(int(10000000, 99999999)) + String(int(1000, 9999)), ifsc: `SBIN000${int(1000, 9999)}` }) : null,
      checks, code: type === 'agent' && approvedLike ? ['PAH7Q2KD', 'PAHM3X9A', 'PAHT4R8B'][i % 3] : null,
      note: status === 'rejected' ? 'Could not confirm the work is handmade by the applicant.' : status === 'suspended' ? 'Paused after two late deliveries. Call before re-approving.' : status === 'info' ? 'Please send a clearer photo of your ID card.' : null,
      staff_note: R() < 0.3 ? 'Met at Dilli Haat craft fair.' : null, source: pick(['app', 'app', 'website', 'staff']),
      reviewed_by: status === 'pending' ? null : 'asha@pahun.in', reviewed_at: status === 'pending' ? null : new Date(created + DAY * 2).toISOString(),
      created_at: new Date(created).toISOString(),
    });
  }
  // two applications with the same phone, so the duplicate warning shows
  partners[1].phone = partners[20].phone;
  const events = partners.flatMap((p) => [
    { partner_id: p.id, at: p.created_at, by: 'applicant', action: 'applied', to_status: 'pending' },
    ...(p.status !== 'pending' ? [{ partner_id: p.id, at: p.reviewed_at, by: p.reviewed_by, action: 'status', from_status: 'pending', to_status: p.status, note: p.note }] : []),
  ]);
  const approved = (type) => partners.filter((p) => p.type === type && p.status === 'approved');

  /* orders, commissions */
  const orders = []; const commissions = [];
  const oStatus = ['new', 'new', 'packed', 'shipped', 'shipped', 'delivered', 'delivered', 'paid_out', 'paid_out', 'paid_out', 'cancelled'];
  const patrons = users.filter((u) => u.role === 'patron' && u.orders > 0);
  for (let i = 0; i < 320; i++) {
    const p = pick(patrons); const a = pick(approved('artisan')); const created = t0 - int(0, 90) * DAY + int(8, 22) * 3_600_000;
    const amount = int(6, 120) * 100; const fee = Math.round(amount * 0.12);
    const status = created > t0 - 3 * DAY ? pick(['new', 'new', 'packed']) : pick(oStatus);
    const o = {
      id: uid(), created_at: new Date(created).toISOString(), status, patron_id: p.id, patron_name: p.name, patron_phone: p.phone, city: p.city || 'Mumbai',
      artisan_id: a?.id, artisan_name: a?.name, item: pick(ITEMS), amount, platform_fee: fee, artisan_payout: amount - fee,
      paid: status !== 'new' || R() < 0.5, payment_ref: status !== 'new' ? `pay_${uid().slice(0, 10)}` : null,
      delivery_id: ['shipped', 'delivered', 'paid_out'].includes(status) ? approved('delivery')[0]?.id : null, tracking: ['shipped', 'delivered', 'paid_out'].includes(status) ? `AWB${int(1000000, 9999999)}` : null,
      payout_ref: status === 'paid_out' ? `UTR${int(100000000, 999999999)}` : null, paid_out_at: status === 'paid_out' ? new Date(created + 9 * DAY).toISOString() : null,
      agent_code: p.referred_by, note: null,
    };
    orders.push(o);
    if (o.agent_code && status !== 'new') commissions.push({ id: uid(), created_at: o.created_at, agent_code: o.agent_code, order_id: o.id, amount: Math.round(fee * 0.2), pct: 20, status: status === 'cancelled' ? 'reversed' : R() < 0.5 ? 'paid' : 'due', paid_ref: null, paid_at: null });
  }
  commissions.filter((c) => c.status === 'paid').forEach((c) => { c.paid_ref = `UTR${int(100000000, 999999999)}`; c.paid_at = new Date(Date.parse(c.created_at) + 20 * DAY).toISOString(); });

  /* bookings, requests, inbox, nps, errors */
  const bookings = Array.from({ length: 26 }, (_, i) => {
    const status = i < 4 ? 'request' : pick(['unpaid', 'booked', 'booked', 'done', 'done', 'cancelled']);
    const n = name(); const [city] = pick(CITIES); const a = status === 'request' ? null : pick(approved('artisan'));
    return { id: uid(), created_at: new Date(t0 - int(0, 60) * DAY + 3_600_000 * int(8, 20)).toISOString(), status, kind: pick(['Workshop', 'Studio visit', 'Online class']), craft: pick(CRAFTS), patron_name: n, patron_phone: fakePhone(), city, preferred_date: isoDay(t0 + int(-20, 40) * DAY), people: int(1, 6), note: pick(['', 'Two children in the group', 'Would like to buy pieces after']), artisan_id: a?.id || null, outside_host: null, fee: 199, payment_ref: ['booked', 'done'].includes(status) ? `pay_${uid().slice(0, 10)}` : null };
  });
  const requests = Array.from({ length: 22 }, (_, i) => {
    const n = name();
    return { id: uid(), created_at: new Date(t0 - int(0, 70) * DAY + 3_600_000 * int(8, 20)).toISOString(), status: i < 5 ? 'new' : pick(['with_artisan', 'quoted', 'won', 'won', 'lost']), patron_name: n, patron_phone: fakePhone(), patron_email: mailOf(n), artisan_name: pick(approved('artisan'))?.name, craft: pick(CRAFTS), budget: int(3, 60) * 1000, note: pick(['Wedding gift, needs it in 3 weeks', 'Large wall piece for a hotel lobby', 'Set of 12 for corporate gifting', 'Custom colours to match a room']) };
  });
  const classTitles = ['Madhubani for beginners', 'Paint a blue pottery tile', 'Warli on a clay wall', 'Block printing a scarf', 'Dhokra casting demo'];
  const classRequests = Array.from({ length: 7 }, (_, i) => {
    const a = pick(approved('artisan'));
    const status = i < 3 ? 'new' : pick(['venue', 'open', 'done', 'declined']);
    return { id: uid(), created_at: new Date(t0 - int(0, 40) * DAY + 3_600_000 * int(8, 20)).toISOString(), artisan_id: a?.id || null, artisan_name: a?.name || 'Artisan', title: pick(classTitles), city: pick(['Delhi', 'Mumbai', 'Bengaluru', 'Pune', 'Jaipur', 'Kolkata']), seats: pick([10, 15, 20, 30]), price_inr: pick([0, 0, 800, 1200]), booking_days: pick([7, 14, 21]), status, venue: status === 'new' ? '' : pick(['Dilli Haat, INA', 'Artisans Centre, Kala Ghoda', 'Community hall, Koregaon Park']), class_date: status === 'new' ? null : isoDay(t0 + int(5, 40) * DAY), notes: '', handled_by: null, handled_at: null };
  });
  const mela = (name, place, state, usual_month, starts_on, ends_on, dates_confirmed, pahun_artisans) => ({ id: uid(), name, place, state, recurs: 'yearly', usual_month, starts_on, ends_on, dates_confirmed, about: '', link: '', image: '', pahun_artisans, visible: true, updated_by: null, updated_at: new Date(t0 - int(1, 90) * DAY).toISOString() });
  const melas = [
    mela('Surajkund International Crafts Mela', 'Faridabad', 'Haryana', 2, '2027-02-01', '2027-02-15', false, 38),
    mela('Shilpgram Utsav', 'Udaipur', 'Rajasthan', 12, '2026-12-21', '2026-12-30', true, 18),
    mela('Dilli Haat Crafts Bazaar', 'Delhi', 'Delhi', 12, '2026-12-01', '2026-12-20', true, 12),
    mela('Kala Ghoda Arts Festival', 'Mumbai', 'Maharashtra', 2, null, null, false, 0),
    mela('Taj Mahotsav', 'Agra', 'Uttar Pradesh', 2, '2027-02-18', '2027-02-27', false, 0),
    mela('Hornbill Festival', 'Kisama', 'Nagaland', 12, '2027-12-01', '2027-12-10', false, 0),
    mela('Rann Utsav', 'Dhordo, Kutch', 'Gujarat', 11, null, null, false, 0),
    mela('Pushkar Fair', 'Pushkar', 'Rajasthan', 11, null, null, false, 24),
    mela('India International Trade Fair', 'Delhi', 'Delhi', 11, '2027-11-14', '2027-11-27', false, 0),
    mela('Bali Jatra', 'Cuttack', 'Odisha', 11, null, null, false, 0),
    mela('Lucknow Mahotsav', 'Lucknow', 'Uttar Pradesh', 11, null, null, false, 0),
    mela('Hampi Utsav', 'Hampi', 'Karnataka', 1, null, null, false, 0),
    mela('Dastkar Nature Bazaar', 'Delhi', 'Delhi', 10, null, null, false, 0),
    mela('Kullu Dussehra', 'Kullu', 'Himachal Pradesh', 10, null, null, false, 0),
  ];
  const meetTitles = ['Madhubani evening with Ananya', 'Blue pottery chai meet', 'Weavers and patrons brunch', 'Warli on the terrace'];
  const cityMeets = Array.from({ length: 6 }, (_, i) => {
    const host = name(); const a = pick(approved('artisan'));
    return { id: uid(), created_at: new Date(t0 - int(1, 20) * DAY).toISOString(), host_id: null, host_name: host, city: pick(['Mumbai', 'Bengaluru', 'Delhi', 'Pune', 'Hyderabad']), title: pick(meetTitles), venue: pick(['Prithvi Café, Juhu', 'Cubbon Park bandstand', 'India Habitat Centre', '']), starts_at: new Date(t0 + int(-5, 40) * DAY + 17 * 3_600_000).toISOString(), pass_inr: pick([0, 0, 500, 1000]), seats: pick([20, 30, 50]), artisan_id: i % 2 ? a?.id || null : null, artisan_name: i % 2 ? a?.name || '' : '', about: '', going: int(3, 28), status: i === 5 ? 'done' : 'open', reminded: false };
  });
  const invites = Array.from({ length: 5 }, (_, i) => {
    const n = name(); const a = pick(approved('artisan'));
    return { id: uid(), created_at: new Date(t0 - int(0, 25) * DAY + 3_600_000 * int(8, 20)).toISOString(), patron_id: null, patron_name: n, artisan_id: a?.id || null, artisan_name: a?.name || 'Artisan', city: pick(['Mumbai', 'Bengaluru', 'Pune', 'Chennai']), meet_id: null, covers_travel: R() < 0.7, covers_stay: R() < 0.5, note: pick(['', 'About 20 of us will chip in', 'Would love a live demo']), status: i < 2 ? 'new' : pick(['asked', 'accepted', 'declined']), staff_notes: '', handled_by: null, handled_at: null };
  });
  const msgs = ['How do I track my order?', 'I want to sell my paintings on Pahun. How do I join?', 'Can you deliver to Singapore?', 'We are a design magazine and would like to feature three artisans.', 'Please delete my account and data.', 'My payment went through but the order shows pending.', 'Do you offer corporate gifting?'];
  const contacts = Array.from({ length: 16 }, (_, i) => {
    const n = name(); const m = pick(msgs);
    return { id: uid(), created_at: new Date(t0 - int(0, 30) * DAY + 3_600_000 * int(8, 20) + (i < 3 ? DAY * 0.95 : 0)).toISOString(), name: n, email: mailOf(n), phone: R() < 0.5 ? fakePhone() : null, topic: m.includes('sell') ? 'Become a partner' : m.includes('magazine') ? 'Press' : m.includes('delete') ? 'Privacy' : m.includes('order') || m.includes('payment') ? 'Orders' : 'General', message: m, status: i < 6 ? 'new' : pick(['replied', 'closed']), handled_by: i < 6 ? null : 'asha@pahun.in', handled_at: null };
  });
  const comments = ['Beautiful pieces, delivery was quick.', 'Love knowing who made it.', 'App is a bit slow on my phone.', 'Wish there were more sizes.', 'Payment failed once.', '', '', 'Gifted a shawl to my mother, she loved it.'];
  const nps = Array.from({ length: 74 }, () => { const u = pick(users); const score = R() < 0.55 ? int(9, 10) : R() < 0.6 ? int(7, 8) : int(2, 6); return { id: uid(), created_at: new Date(t0 - int(0, 89) * DAY).toISOString(), score, comment: pick(comments) || null, user_id: u.id, user_name: u.name }; });
  const errMsgs = [['ios', 'Explore', 'Network request failed'], ['android', 'Checkout', 'Payment sheet closed before success'], ['web', '/app/craft/kinnaurishawl', 'Image failed to load'], ['android', 'Upload', 'Photo too large'], ['ios', 'Orders', 'Cannot read property total of undefined']];
  const errors = Array.from({ length: 34 }, (_, i) => { const [platform, page, message] = pick(errMsgs); return { id: i + 1, at: new Date(Date.now() - int(0, 72 * 60) * 60_000).toISOString(), platform, page, version: pick(['1.0.3', '1.0.4', '1.1.0']), message, details: `at ${page.replace(/\W/g, '')}Screen (bundle.js:${int(1000, 9999)}:${int(10, 99)})` }; });

  /* monthly numbers (typed in by staff) for the last 11 months */
  const monthly = [];
  for (let k = 1; k <= 11; k++) {
    const d = new Date(t0); d.setDate(1); d.setMonth(d.getMonth() - k);
    const g = (12 - k) / 11;
    monthly.push({ month: isoDay(d), spend: Math.round((40000 + 90000 * g) / 100) * 100, installs: Math.round(150 + 420 * g), revenue: Math.round((30000 + 260000 * g) / 100) * 100, mrr: Math.round(4000 + 22000 * g), paying: Math.round(30 + 240 * g), new_paying: Math.round(12 + 60 * g), updated_by: 'navneet@pahun.in' });
  }

  const templates = [
    { id: '00000000-0000-4000-8000-000000000001', name: 'Welcome: explore crafts', title: 'Meet the makers of India', body: 'Open Explore to see 47 GI crafts and the artisans who keep them alive.', segment: 'new7', screen: 'explore', image: null, active: true, builtin: true },
    { id: '00000000-0000-4000-8000-000000000002', name: 'Nudge: first order', title: 'Something handmade for you', body: 'Every piece on Pahun is made by hand. Find one you love today.', segment: 'no_orders', screen: 'explore', image: null, active: true, builtin: true },
    { id: '00000000-0000-4000-8000-000000000003', name: 'Win-back: inactive', title: 'New pieces from your artisans', body: 'Artisans you follow have added new work since your last visit.', segment: 'inactive14', screen: 'home', image: null, active: true, builtin: true },
    { id: '00000000-0000-4000-8000-000000000004', name: 'Artisans: upload tip', title: 'Good light sells your work', body: 'Take photos near a window in daylight. Patrons buy what they can see clearly.', segment: 'artisans', screen: 'upload', image: null, active: true, builtin: true },
    { id: uid(), name: 'Diwali gifting', title: 'Handmade gifts for Diwali', body: 'Diyas, toys and textiles from 40 crafts. Order by 25 Oct for delivery in time.', segment: 'patrons', screen: 'explore', image: 'demo/c_channa.jpg', active: false, builtin: false },
  ];
  const sends = [
    { id: uid(), at: new Date(t0 - 2 * DAY + 11 * 3_600_000).toISOString(), template_name: 'Win-back: inactive', segment: 'inactive14', test: false, people: 812, delivered: 790, status: 'done', by: 'asha@pahun.in' },
    { id: uid(), at: new Date(t0 - 6 * DAY + 10 * 3_600_000).toISOString(), template_name: 'Welcome: explore crafts', segment: 'new7', test: false, people: 64, delivered: 63, status: 'done', by: 'asha@pahun.in' },
    { id: uid(), at: new Date(t0 - 6 * DAY + 9 * 3_600_000).toISOString(), template_name: 'Welcome: explore crafts', segment: 'test', test: true, people: 1, delivered: 1, status: 'done', by: 'asha@pahun.in' },
  ];
  const reminders = [
    { id: uid(), created_at: new Date(t0 - 30 * DAY).toISOString(), title: 'Renew the GI Registry checks for all crafts', details: 'Open each GI number on the Registry and tick it again.', due_date: isoDay(t0 + 5 * DAY), due_users: null, done: false },
    { id: uid(), created_at: new Date(t0 - 60 * DAY).toISOString(), title: 'Apply for the Craft Council grant', details: null, due_date: isoDay(t0 - 2 * DAY), due_users: null, done: false },
    { id: uid(), created_at: new Date(t0 - 90 * DAY).toISOString(), title: 'Move Supabase to the Pro plan', details: 'Daily backups and no pausing.', due_date: null, due_users: 5000, done: false },
    { id: uid(), created_at: new Date(t0 - 120 * DAY).toISOString(), title: 'Register the Pahun trademark', details: null, due_date: isoDay(t0 - 40 * DAY), due_users: null, done: true, done_at: new Date(t0 - 41 * DAY).toISOString() },
  ];
  const audit = [
    { id: 3, at: new Date(t0 - DAY + 15 * 3_600_000).toISOString(), by: 'asha@pahun.in', what: 'partners', row_id: partners[10].id, action: 'update', old: { status: 'pending' }, new: { status: partners[10].status } },
    { id: 2, at: new Date(t0 - 3 * DAY + 12 * 3_600_000).toISOString(), by: 'navneet@pahun.in', what: 'settings', row_id: 'platform_fee_pct', action: 'update', old: { value: 10 }, new: { value: 12 } },
    { id: 1, at: new Date(t0 - 9 * DAY + 10 * 3_600_000).toISOString(), by: 'navneet@pahun.in', what: 'admins', row_id: 'asha@pahun.in', action: 'insert', old: null, new: { email: 'asha@pahun.in', name: 'Asha' } },
  ];
  const settings = { platform_fee_pct: 12, booking_fee: 199, agent_commission_pct: 20 };
  // Patron titles: words of support held by the automatic check, artisans patrons brought in, point values.
  const heldWords = [
    ['Her Madhubani work changed how I see my own home. Call me on 98765 43210 for a bulk order of twenty paintings, I can pay well.', 'phone number'],
    ['Lovely work, visit www.example-shop.com for more like this, we resell these at a discount every week for collectors.', 'link'],
  ].map(([body, why], i) => ({ id: uid(), artisan_id: null, artisan_name: pick(approved('artisan'))?.name || 'Artisan', patron_name: name(), body, status: 'held', hold_reason: why, updated_at: new Date(t0 - i * DAY).toISOString() }));
  const referrals = Array.from({ length: 7 }, (_, i) => ({ id: uid(), created_at: new Date(t0 - int(0, 60) * DAY).toISOString(), patron_id: null, patron_name: name(), name: name(), craft: pick(['Kantha embroidery', 'Dhokra metal casting', 'Blue pottery', 'Pattachitra', 'Chikankari']), village: pick(['Shantiniketan', 'Bastar', 'Jaipur', 'Raghurajpur', 'Lucknow']), status: ['invited', 'invited', 'signed_up', 'verified', 'first_sale', 'expired', 'rejected'][i], expires_at: new Date(t0 + int(5, 80) * DAY).toISOString() }));
  const pointRules = [['follow', 10, 10], ['share', 5, 10], ['click', 2, 100], ['signup', 50, 10], ['purchase', 100, null], ['watch', 3, 20], ['lesson', 15, 5], ['event', 50, 2], ['invite_signup', 100, null], ['artisan_verified', 400, null], ['artisan_first_sale', 500, null], ['thanks_received', 25, null], ['support_message', 20, 3]]
    .map(([kind, points, daily_cap]) => ({ kind, points, daily_cap, about: '' }));
  const reports = [
    { id: 'rp1', created_at: '2026-12-15T09:12:00Z', reporter: 'u1', reporter_name: 'Maya Iyer', kind: 'support', target_id: 'w9', target_user: 'u7', target_name: 'Arjun S.', reason: 'spam', note: 'Asks people to pay on another site', status: 'open' },
    { id: 'rp2', created_at: '2026-12-16T06:40:00Z', reporter: 'a3', reporter_name: 'Ananya Devi', kind: 'user', target_id: 'u8', target_user: 'u8', target_name: 'R. Kumar', reason: 'abuse', note: '', status: 'open' },
  ];
  const privacy = [
    { id: 'pr1', created_at: '2026-12-14T10:05:00Z', user_id: 'u3', user_name: 'Kavya Rao', kind: 'correct', note: 'My city shows Pune, I moved to Bengaluru.', status: 'open', due_at: '2027-01-13T10:05:00Z', answer: '' },
    { id: 'pr2', created_at: '2026-12-16T18:30:00Z', user_id: 'a5', user_name: 'Ramesh Kumhar', kind: 'nominate', note: '', nominee_name: 'Sita Kumhar', nominee_contact: '+91 9xxxx xxxxx', status: 'open', due_at: '2027-01-15T18:30:00Z', answer: '' },
  ];
  return { users, activity, partners, events, orders, commissions, bookings, requests, classRequests, melas, cityMeets, invites, contacts, nps, errors, monthly, templates, sends, reminders, audit, settings, heldWords, referrals, pointRules, reports, privacy };
}

/* ---------- the same numbers the database functions return, computed from the demo data ---------- */
export function computeDaily(D, days) {
  const t0 = today0(); const out = [];
  const joinedByDay = new Map(); for (const u of D.users) { const k = u.joined_at.slice(0, 10); joinedByDay.set(k, (joinedByDay.get(k) || 0) + 1); }
  const firstByUser = new Map(D.users.map((u) => [u.id, u.firstDay]));
  const ordersByDay = new Map(); for (const o of D.orders) if (o.status !== 'cancelled') { const k = isoDay(Date.parse(o.created_at)); ordersByDay.set(k, (ordersByDay.get(k) || 0) + 1); }
  const start = t0 - (days - 1) * DAY;
  let total = D.users.filter((u) => Date.parse(u.joined_at) < start).length;
  for (let t = start; t <= t0; t += DAY) {
    const k = isoDay(t); const nu = D.users.filter((u) => isoDay(Date.parse(u.joined_at)) === k).length;
    total += nu;
    const act = D.activity.get(k) || new Set();
    let rep = 0; for (const id of act) if (firstByUser.get(id) < k) rep++;
    out.push({ day: k, new_users: nu, total_users: total, active: act.size, repeat: rep, orders: ordersByDay.get(k) || 0 });
  }
  return out;
}
export function computeTiles(D) {
  const k = isoDay(today0()); const ky = isoDay(today0() - DAY);
  const first = new Map(D.users.map((u) => [u.id, u.firstDay]));
  const act7 = new Set(); const act7p = new Set();
  for (let i = 0; i < 14; i++) for (const id of D.activity.get(isoDay(today0() - i * DAY)) || []) (i < 7 ? act7 : act7p).add(id);
  const today = D.activity.get(k) || new Set();
  const bands = {}; for (const u of D.users) if (u.role === 'patron') { const b = bandOf(u.spend); bands[b] = (bands[b] || 0) + 1; }
  const live = D.orders.filter((o) => o.status !== 'cancelled');
  return {
    users: D.users.length, usersToday: D.users.filter((u) => u.joined_at.slice(0, 10) === k || isoDay(Date.parse(u.joined_at)) === k).length,
    usersPrev: D.users.filter((u) => Date.parse(u.joined_at) < Date.now() - 7 * DAY).length,
    patrons: D.users.filter((u) => u.role === 'patron').length, artisans: D.users.filter((u) => u.role === 'artisan').length,
    activeToday: today.size, activeYesterday: (D.activity.get(ky) || new Set()).size,
    repeatToday: [...today].filter((id) => first.get(id) < k).length, active7: act7.size, active7Prev: act7p.size,
    orders: live.length, ordersWeek: live.filter((o) => Date.parse(o.created_at) > Date.now() - 7 * DAY).length,
    gmv: live.filter((o) => o.paid).reduce((s, o) => s + o.amount, 0),
    requests: D.requests.length, requestsOpen: D.requests.filter((r) => ['new', 'with_artisan', 'quoted'].includes(r.status)).length,
    bands, updatedAt: new Date().toISOString(),
  };
}
export function computeKpis(D, month) {
  const m0 = new Date(`${month.slice(0, 7)}-01T00:00:00`).getTime(); const m1 = new Date(m0); m1.setMonth(m1.getMonth() + 1);
  const inMonth = (t) => t >= m0 && t < m1.getTime();
  const t0 = today0();
  const mau = new Set(); for (const [k, s] of D.activity) if (inMonth(new Date(`${k}T00:00:00`).getTime())) for (const id of s) mau.add(id);
  const dauSizes = []; for (let i = 0; i < 30; i++) dauSizes.push((D.activity.get(isoDay(t0 - i * DAY)) || new Set()).size);
  const seen = (fromDays, toDays) => { const s = new Set(); for (let i = fromDays; i <= toDays; i++) for (const id of D.activity.get(isoDay(t0 - i * DAY)) || []) s.add(id); return s; };
  const old = seen(31, 60); const recent = seen(0, 29);
  const churn = old.size ? (100 * [...old].filter((id) => !recent.has(id)).length) / old.size : null;
  const newbies = D.users.filter((u) => u.role === 'patron' && Date.parse(u.joined_at) > Date.now() - 30 * DAY);
  const ordered = new Set(D.orders.map((o) => o.patron_id));
  const activation = newbies.length ? (100 * newbies.filter((u) => ordered.has(u.id)).length) / newbies.length : null;
  const cohort = D.users.filter((u) => { const a = (Date.now() - Date.parse(u.joined_at)) / DAY; return a >= 31 && a <= 90; });
  const back = (n) => (cohort.length ? (100 * cohort.filter((u) => (D.activity.get(isoDay(Date.parse(`${u.firstDay}T00:00:00`) + n * DAY)) || new Set()).has(u.id)).length) / cohort.length : null);
  const n90 = D.nps.filter((x) => Date.parse(x.created_at) > Date.now() - 90 * DAY);
  const nps = n90.length ? (100 * (n90.filter((x) => x.score >= 9).length - n90.filter((x) => x.score <= 6).length)) / n90.length : null;
  const organicBefore = D.users.filter((u) => !u.referred_by && Date.parse(u.joined_at) < m0).length;
  const invited = D.users.filter((u) => u.referred_by && inMonth(Date.parse(u.joined_at))).length;
  const inviters = {}; for (const u of D.users) if (u.referred_by) inviters[u.referred_by] = (inviters[u.referred_by] || 0) + 1;
  const prev = new Date(m0); prev.setMonth(prev.getMonth() - 1);
  return {
    month: isoDay(m0), numbers: D.monthly.find((x) => x.month === isoDay(m0)) || null, prevNumbers: D.monthly.find((x) => x.month === isoDay(prev)) || null,
    mau: mau.size, dauToday: dauSizes[0], dauAvg: dauSizes.reduce((a, b) => a + b, 0) / 30, churn, activation,
    d1: back(1), d7: back(7), d30: back(30), nps, npsAnswers: n90.length, viral: organicBefore ? invited / organicBefore : null,
    topInviters: Object.entries(inviters).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([code, people]) => ({ code, people, name: D.partners.find((p) => p.code === code)?.name || null })),
    newUsers: D.users.filter((u) => inMonth(Date.parse(u.joined_at))).length,
  };
}
export function computeMonths(D) {
  const out = [];
  for (let k = 0; k < 12; k++) {
    const d = new Date(today0()); d.setDate(1); d.setMonth(d.getMonth() - k);
    const m0 = d.getTime(); const e = new Date(d); e.setMonth(e.getMonth() + 1);
    const mau = new Set(); for (const [day, s] of D.activity) { const t = new Date(`${day}T00:00:00`).getTime(); if (t >= m0 && t < e.getTime()) for (const id of s) mau.add(id); }
    out.push({ month: isoDay(m0), newUsers: D.users.filter((u) => { const t = Date.parse(u.joined_at); return t >= m0 && t < e.getTime(); }).length, mau: mau.size, numbers: D.monthly.find((x) => x.month === isoDay(m0)) || null });
  }
  return out;
}
export function activityOf(u) {
  const last = Date.parse(u.last_active_at || u.joined_at); const a = (Date.now() - last) / DAY;
  if (u.orders === 0 && u.role === 'patron' && a <= 30) return 'new';
  if (a <= 7) return 'active';
  if (a <= 30) return 'slowing';
  return 'inactive';
}
export function segmentIds(D, s) {
  const ok = {
    everyone: () => true, patrons: (u) => u.role === 'patron', artisans: (u) => u.role === 'artisan',
    new7: (u) => Date.parse(u.joined_at) > Date.now() - 7 * DAY, no_orders: (u) => u.role === 'patron' && u.orders === 0,
    one_two: (u) => u.role === 'patron' && u.orders >= 1 && u.orders <= 2, no_city: (u) => !u.city,
    inactive14: (u) => Date.parse(u.last_active_at || u.joined_at) < Date.now() - 14 * DAY, big_spenders: (u) => u.spend >= 25000,
  }[s] || (() => false);
  return D.users.filter((u) => u.push_opt_in && ok(u)).map((u) => u.id);
}
