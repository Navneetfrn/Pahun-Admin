/**
 * Sample data for demo mode only: four artisan uploads and the AI results the server would
 * return for them. The Kinnauri shawl research result was checked by hand against the sources
 * it lists (GI Registry application 149).
 */
const H = 3600_000;

export function demoSubmissions() {
  const now = Date.now();
  const list = [
    {
      id: 'd1', kind: 'work', artisanId: 'ananya', artisanName: 'Ananya Devi', avatar: 'demo/ananya_av.jpg', craft: 'Madhubani painting', lang: 'Hindi',
      original: {
        title: 'राधा कृष्ण पेंटिंग नया',
        story: 'ये राधा कृष्ण की पेंटिंग है। हाथ से बनाई है, बांस की कलम से। रंग हल्दी, नील और फूल से बनाए। 9 दिन लगे। साइज 18 x 18 इंच। कैनवास पर है',
        price: 8500, mode: 'Ready to ship', photos: ['demo/radha.jpg'],
      },
      tell: true, status: 'pending', at: now - 2 * H,
    },
    {
      id: 'd2', kind: 'work', artisanId: 'rameshwar', artisanName: 'Rameshwar Lal', avatar: 'demo/rameshwar_av.jpg', craft: 'Blue pottery', lang: 'English',
      original: {
        title: 'BLUE POTTERY VASE 2 PCS!!!',
        story: 'HANDMADE BLUE POTTERY VASE SET OF 2 BIG AND SMALL. QUARTZ NOT CLAY. COBALT BLUE FLOWER DESIGN. FOR BULK ORDER CALL 98290 00000',
        price: 3750, mode: 'Ready to ship', photos: ['demo/rameshwar_pottery.jpg', 'demo/c_blue.jpg'],
      },
      tell: true, status: 'pending', at: now - 5 * H,
    },
    {
      id: 'd3', kind: 'work', artisanId: 'gopal', artisanName: 'Gopal Mohapatra', avatar: 'demo/c_patta.jpg', craft: 'Pattachitra', lang: 'Hinglish',
      original: {
        title: 'jagannath pattachitra',
        story: 'jagannath balabhadra subhadra painting. cotton kapda pe chalk aur imli gond ka coating. natural colour patthar aur shankh se. 3 week laga',
        price: 900, mode: 'Made to order', photos: ['demo/c_patta.jpg'],
      },
      tell: false, status: 'pending', at: now - 26 * H,
    },
    {
      id: 'd4', kind: 'work', artisanId: 'farida', artisanName: 'Farida Begum', avatar: 'demo/stole.jpg', craft: 'Chikankari', lang: 'Urdu',
      original: { title: 'Chikan stole', story: 'Hand embroidered stole', price: 4200, photos: ['demo/stole.jpg'] },
      tell: true, status: 'published', at: now - 72 * H, reviewedBy: 'Pahun team', reviewedAt: now - 60 * H,
    },
  ];
  const map = {};
  for (const s of list) map[s.id] = { ...s, clean: s.status === 'published' ? { title: 'Hand-embroidered chikankari stole', story: 'I embroidered this stole by hand in Lucknow.', price: 4200, photos: [...s.original.photos] } : { ...s.original, photos: [...s.original.photos] } };
  return map;
}

export const DEMO_CLEAN = {
  d1: {
    title: 'Radha Krishna Madhubani painting',
    story: 'I painted Radha and Krishna by hand with a bamboo pen. The colours come from turmeric, indigo and flowers, which I prepare myself. It took me nine days. The painting is on canvas and measures 18 × 18 inches.',
    category: 'Painting', language: 'Hindi',
    issues: ['Size is given (18 × 18 in). Weight for shipping is missing.', '“Natural colours” is the artisan’s own claim. Keep it as their words.'],
  },
  d2: {
    title: 'Blue pottery vase pair',
    story: 'A set of two handmade blue pottery vases, one large and one small. Like all Jaipur blue pottery, they are made from quartz paste, not clay, and painted with cobalt blue flowers.',
    category: 'Clay & pottery', language: 'English',
    issues: ['Removed a phone number for bulk orders. Patrons should order through Pahun.', 'Sizes of each vase are missing. Ask the artisan.', 'Second photo looks like a different piece. Check before publishing.'],
  },
  d3: {
    title: 'Jagannath, Balabhadra and Subhadra pattachitra',
    story: 'This pattachitra shows Jagannath with Balabhadra and Subhadra. I prepare the cotton cloth with chalk and tamarind gum, and grind my colours from stone and conch shell. It takes me about three weeks.',
    category: 'Painting', language: 'Hindi and English (Hinglish)',
    issues: ['Price of ₹900 looks low for three weeks of work. Confirm with the artisan.', 'Size is missing.'],
  },
};

export const DEMO_DRAFTS = {
  kinnaurishawl: {
    name: 'Kinnauri shawl',
    state: 'Himachal Pradesh',
    region: 'Kinnaur district, Himachal Pradesh',
    category: 'Textile',
    status: 'Practised',
    summary: 'Woollen shawls from Kinnaur with bright geometric borders.',
    story: 'Kinnauri shawls are woven in Kinnaur, a high valley in Himachal Pradesh near the Tibetan border. Weavers make each shawl in two halves with matching patterns and stitch them together at the centre. The bold geometric bands show the influence of Central Asia, with religious symbols woven in, and each colour is said to stand for one of the five elements. A single shawl can take around 45 days. Shawls for home use are still woven on pit looms, while those for sale are mostly made on frame looms.',
    steps: ['Coloured yarn is set up on the loom', 'Two matching halves are woven on the loom', 'Geometric motifs are woven into each border', 'The halves are stitched together at the centre'],
    materials: ['Wool yarn', 'Pit loom or frame loom'],
    tags: [],
    wiki: 'Kinnauri_Shawl',
    sources: [
      { label: 'GI Registry: Kinnauri Shawl, application 149', url: 'https://search.ipindia.gov.in/GIRPublicSearch/Application/Details/149' },
      { label: 'Wikipedia: Kinnauri Shawl', url: 'https://en.wikipedia.org/wiki/Kinnauri_Shawl' },
      { label: 'HIMCOSTE: GIs of Himachal Pradesh', url: 'https://himcoste.hp.gov.in/Patent%20Information%20Centre/Pdf/GIs%20of%20H.P.pdf' },
    ],
    gi: {
      registered: 'yes',
      applicationNumber: '149',
      registeredName: 'Kinnauri Shawl',
      year: null,
      sourceUrl: 'https://search.ipindia.gov.in/GIRPublicSearch/Application/Details/149',
      confidence: 'high',
      note: 'The GI Registry lists application 149 as registered (class 24, handicraft). Sources disagree on the year (2008 or 2010), so it is left blank.',
    },
  },
};
