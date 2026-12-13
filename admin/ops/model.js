/* Words and rules shared by the ops page and its demo data. */

export const PARTNER_TYPES = {
  artisan: {
    label: 'Artisan', plural: 'Artisans',
    fields: [['craft', 'Craft'], ['years', 'Years of practice'], ['collective', 'Collective or SHG'], ['artisanCard', 'Artisan ID (Pehchan) card no.'], ['languages', 'Languages'], ['makes', 'What they make and price range']],
    checks: [['seen', 'Saw their work on a video call or in person'], ['id', 'Checked the Artisan ID card or a collective’s letter'], ['handmade', 'The work is made by them, not bought and resold']],
    hint: 'Check the Artisan ID (Pehchan) card or ask their collective, and see the work being made on a video call.',
  },
  delivery: {
    label: 'Delivery partner', plural: 'Delivery partners',
    fields: [['company', 'Company'], ['vehicle', 'Vehicle'], ['areas', 'Cities or PIN codes served'], ['licence', 'Driving licence no.'], ['vehicleReg', 'Vehicle registration'], ['gstin', 'GSTIN'], ['fragile', 'Handles fragile goods']],
    checks: [['papers', 'Checked the licence and vehicle papers (or the courier’s GSTIN)'], ['areas', 'Agreed areas served and rates'], ['fragile', 'Agreed how fragile craft is packed and handled']],
    hint: 'Check the licence and vehicle papers, or the courier company’s GSTIN, and agree rates per kg and area.',
  },
  agent: {
    label: 'Agent', plural: 'Agents',
    fields: [['area', 'Area covered'], ['occupation', 'Occupation'], ['idProof', 'ID checked (type, last 4)'], ['languages', 'Languages'], ['plan', 'How they will find artisans and patrons']],
    checks: [['id', 'Checked identity (Aadhaar last 4 or PAN)'], ['call', 'Spoke to them on a call'], ['rules', 'Explained commission and rules']],
    hint: 'Check identity before approving. Approval issues their referral code.',
  },
  advertiser: {
    label: 'Advertising partner', plural: 'Advertisers',
    fields: [['brand', 'Brand'], ['website', 'Website'], ['gstin', 'GSTIN'], ['adType', 'What they want'], ['budget', 'Budget a month'], ['category', 'Category']],
    checks: [['gstin', 'Checked GSTIN and the brand’s website'], ['fit', 'The ads fit Pahun (craft and culture, no misleading claims)'], ['rates', 'Agreed rates in writing']],
    hint: 'Check the GSTIN and website, and that the brand fits Pahun’s craft and culture.',
  },
  retailer: {
    label: 'Shop or gallery', plural: 'Shops & galleries',
    fields: [['shop', 'Shop name'], ['address', 'Address'], ['gstin', 'GSTIN'], ['stocks', 'Wants to stock'], ['website', 'Website']],
    checks: [['gstin', 'Checked GSTIN'], ['visit', 'Visited or video-called the shop'], ['terms', 'Agreed margins and returns']],
    hint: 'Visit or video-call the shop and check the GSTIN first.',
  },
  collective: {
    label: 'Collective or NGO', plural: 'Collectives & NGOs',
    fields: [['regNo', 'Registration no. (society, trust or SHG)'], ['members', 'Members'], ['crafts', 'Crafts'], ['role', 'Contact person’s role'], ['website', 'Website']],
    checks: [['reg', 'Checked the registration certificate'], ['call', 'Spoke to the contact person'], ['members', 'Members are artisans of the listed crafts']],
    hint: 'Check the registration certificate and speak to the contact person.',
  },
};
/** Types that get paid by Pahun need a checked payout account. */
export const PAID_TYPES = ['artisan', 'delivery', 'agent', 'collective'];
export const PARTNER_STATUS = { pending: 'Waiting', info: 'Asked for more', approved: 'Approved', suspended: 'Suspended', rejected: 'Rejected' };

export const ORDER_STATUS = { new: 'New', packed: 'Packed', shipped: 'Shipped', delivered: 'Delivered', paid_out: 'Paid out', cancelled: 'Cancelled' };
export const BOOKING_STATUS = { request: 'Request (find an artisan)', unpaid: 'Not paid yet', booked: 'Paid / booked', done: 'Done', cancelled: 'Cancelled' };
export const CLASS_STATUS = { new: 'New request', venue: 'Venue found', open: 'Seats open', done: 'Class done', declined: 'Declined' };
export const INVITE_STATUS = { new: 'New', asked: 'Asked the artisan', accepted: 'Artisan said yes', declined: 'Artisan said no', done: 'Visit done' };
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const REQUEST_STATUS = { new: 'New', with_artisan: 'With artisan', quoted: 'Quoted', won: 'Ordered', lost: 'Closed' };
export const CONTACT_TOPICS = ['General', 'Account help', 'Orders', 'Become a partner', 'Advertising', 'Press', 'Privacy'];

export const SEGMENTS = {
  everyone: 'Everyone',
  patrons: 'All patrons',
  artisans: 'All artisans',
  new7: 'Joined in the last 7 days',
  no_orders: 'Patrons with no order yet',
  one_two: 'Patrons with 1–2 orders',
  no_city: 'Missing their city',
  inactive14: 'Not seen for 14 days',
  big_spenders: 'Spent ₹25,000 or more',
};
export const SCREENS = { home: 'Home', explore: 'Explore crafts', upload: 'Upload (artisans)', orders: 'My orders', profile: 'Profile' };

export const ACTIVITY = {
  active: ['Active', 'Used the app in the last 7 days'],
  slowing: ['Slowing down', 'Last seen 8–30 days ago'],
  inactive: ['Inactive', 'Not seen for 30+ days'],
  new: ['Getting started', 'No order yet'],
};
export const BANDS = ['Under ₹1,000', '₹1,000–5,000', '₹5,000–25,000', '₹25,000+'];
export const bandOf = (spend) => (spend < 1000 ? BANDS[0] : spend < 5000 ? BANDS[1] : spend < 25000 ? BANDS[2] : BANDS[3]);
