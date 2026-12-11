/**
 * AI helpers for the admin panel (Supabase Edge Function `ai`). Needs the ANTHROPIC_API_KEY
 * secret. Only signed-in staff listed in public.admins may call it.
 *
 *   { action: "status" }                         -> { ai: boolean }
 *   { action: "draft-craft", name, state?, notes? } -> research + draft with sources and a
 *        suggested GI application number (a person must check it before it is published)
 *   { action: "clean-submission", id }          -> English title and story in the artisan's
 *        voice, plus problems for the reviewer to check
 */
import Anthropic from 'npm:@anthropic-ai/sdk@1.18.0';
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { corsHeaders, fail, json, serve } from '../_shared/http.ts';

const MODEL = Deno.env.get('AI_MODEL') || 'claude-opus-5-5';
let client: Anthropic | null = null;
const ai = () => {
  if (!Deno.env.get('ANTHROPIC_API_KEY')) throw new Error('AI is off: add the ANTHROPIC_API_KEY secret in Supabase');
  return (client ??= new Anthropic({ apiKey: Deno.env.get('ANTHROPIC_API_KEY') }));
};

/** The voice every Pahun text follows (matches the copy already in the app). */
const STYLE = `Pahun's writing style:
- Plain, warm English for patrons around the world. Short sentences. No marketing words ("exquisite", "timeless", "rich heritage").
- Write everything in your own words. Never copy a sentence from a source.
- Facts only when a source supports them. If sources disagree or are unclear, leave it out.
- Indian English spelling (colour, jewellery).`;

type CraftDraft = {
  name: string;
  state: string;
  region: string;
  category: string;
  status: 'Widely practised' | 'Practised' | 'Declining' | 'Endangered';
  summary: string;
  story: string;
  steps: string[];
  materials: string[];
  tags: string[];
  wiki: string;
  sources: { label: string; url: string }[];
  gi: {
    registered: 'yes' | 'no' | 'unsure';
    applicationNumber: string | null;
    registeredName: string | null;
    year: string | null;
    sourceUrl: string | null;
    confidence: 'high' | 'medium' | 'low';
    note: string;
  };
};

// Same list as the admin panel's category menu (admin/js/app.js).
const CATEGORIES = ['Painting', 'Textile', 'Embroidery', 'Metal', 'Clay & pottery', 'Wood & toys', 'Grass & cane', 'Stone', 'Jewellery', 'Leather', 'Paper', 'Other'];
const TAGS = ['women', 'tribal', 'endangered', 'eco'];

const draftSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'state', 'region', 'category', 'status', 'summary', 'story', 'steps', 'materials', 'tags', 'wiki', 'sources', 'gi'],
  properties: {
    name: { type: 'string', description: 'Common English name, e.g. "Madhubani painting"' },
    state: { type: 'string', description: 'Indian state or union territory' },
    region: { type: 'string', description: 'Towns or districts, then state, e.g. "Raghurajpur, Puri, Odisha"' },
    category: { type: 'string', enum: CATEGORIES },
    status: { type: 'string', enum: ['Widely practised', 'Practised', 'Declining', 'Endangered'] },
    summary: { type: 'string', description: 'One line, at most 12 words' },
    story: { type: 'string', description: '70 to 110 words, one paragraph' },
    steps: { type: 'array', items: { type: 'string' }, description: '4 steps of how it is made, each at most 10 words' },
    materials: { type: 'array', items: { type: 'string' }, description: '2 to 4 materials' },
    tags: { type: 'array', items: { type: 'string', enum: TAGS } },
    wiki: { type: 'string', description: 'English Wikipedia article title, or empty' },
    sources: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['label', 'url'], properties: { label: { type: 'string' }, url: { type: 'string' } } },
    },
    gi: {
      type: 'object',
      additionalProperties: false,
      required: ['registered', 'applicationNumber', 'registeredName', 'year', 'sourceUrl', 'confidence', 'note'],
      properties: {
        registered: { type: 'string', enum: ['yes', 'no', 'unsure'] },
        applicationNumber: { type: ['string', 'null'], description: 'GI Registry application number, digits only' },
        registeredName: { type: ['string', 'null'], description: 'Name exactly as registered' },
        year: { type: ['string', 'null'] },
        sourceUrl: { type: ['string', 'null'] },
        confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
        note: { type: 'string', description: 'One sentence: how sure, and what to check' },
      },
    },
  },
} as const;

/** Text of the final answer, after any server-side tool turns. */
function textOf(m: Anthropic.Beta.BetaMessage) {
  return m.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n').trim();
}
function checkStop(m: Anthropic.Beta.BetaMessage) {
  if (m.stop_reason === 'refusal') throw new Error('The AI declined this request. Write this one by hand.');
}

async function draftCraft(input: { name: string; state?: string; notes?: string }): Promise<CraftDraft> {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new Error('Type the name of the craft');

  // 1) Research with web search and fetch (runs on Anthropic's servers).
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    {
      role: 'user',
      content: `Research the Indian craft "${name}"${input.state ? ` from ${input.state}` : ''}.${input.notes ? `\nNotes from our team: ${input.notes.slice(0, 500)}` : ''}

Find:
1. Where it is made (towns, districts, state), the communities who make it, and its history.
2. How it is made, step by step, and the materials.
3. Whether it is registered as a Geographical Indication (GI) in India. If it is, the GI Registry application number, the exact registered name and the year. Prefer the GI Registry (search.ipindia.gov.in), GI Journals, PIB or the Wikipedia "List of Geographical Indications in India". Check the number against at least one source.
4. How widely it is practised today.

Read 3 to 6 good sources (government, museums, craft councils, reputable press, Wikipedia). Then write research notes: the facts, each with the URL it came from, and the GI details with where you found them. Say plainly what you could not confirm.`,
    },
  ];
  let research: Anthropic.Beta.BetaMessage | null = null;
  for (let turn = 0; turn < 4; turn++) {
    research = await ai().beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium' },
      tools: [
        { type: 'web_search_20260318', name: 'web_search', max_uses: 6 },
        { type: 'web_fetch_20260318', name: 'web_fetch', max_uses: 6 },
      ],
      messages,
    });
    checkStop(research);
    if (research.stop_reason !== 'pause_turn') break;
    messages.push({ role: 'assistant', content: research.content });
  }
  const notes = research ? textOf(research) : '';
  if (!notes) throw new Error('The research came back empty. Try again.');

  // 2) Write the entry from the notes, as JSON that matches the editor's fields.
  const out = await ai().beta.messages.create({
    model: MODEL,
    max_tokens: 8000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: draftSchema as unknown as Record<string, unknown> } },
    system: `You write craft entries for Pahun, an app that connects Indian artisans with patrons.\n${STYLE}\nOnly list sources that appear in the research notes. For the GI number, copy it only if the notes give it with a source; otherwise null with low confidence.`,
    messages: [{ role: 'user', content: `Craft: ${name}\n\nResearch notes:\n${notes}` }],
  });
  checkStop(out);
  const d = JSON.parse(textOf(out)) as CraftDraft;
  d.sources = d.sources.filter((s) => /^https?:\/\//.test(s.url)).slice(0, 6);
  if (d.gi.applicationNumber) d.gi.applicationNumber = d.gi.applicationNumber.replace(/\D/g, '') || null;
  return d;
}

type CleanResult = { title: string; story: string; category: string; language: string; issues: string[] };

const cleanSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'story', 'category', 'language', 'issues'],
  properties: {
    title: { type: 'string', description: 'At most 6 words, sentence case' },
    story: { type: 'string', description: '40 to 90 words, first person, in the artisan’s voice' },
    category: { type: 'string', enum: CATEGORIES },
    language: { type: 'string', description: 'Language the artisan wrote in' },
    issues: { type: 'array', items: { type: 'string' }, description: 'Short notes for the reviewer: missing size, price looks wrong, unclear claims, contact details in text, etc.' },
  },
} as const;

async function cleanSubmission(input: { title: string; story: string; craft?: string; artisan?: string; price?: number; photo?: string }): Promise<CleanResult> {
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  const m = input.photo && /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(input.photo);
  if (m) content.push({ type: 'image', source: { type: 'base64', media_type: `image/${m[1]}` as 'image/jpeg', data: m[2] } });
  content.push({
    type: 'text',
    text: `An artisan${input.artisan ? ` (${input.artisan})` : ''}${input.craft ? `, who makes ${input.craft},` : ''} uploaded new work to sell.\nTitle they wrote: ${input.title.slice(0, 300)}\nStory they wrote: ${input.story.slice(0, 3000)}\n${input.price ? `Price: ₹${input.price}` : ''}\n\nRewrite it for patrons in English. Keep their meaning and voice and every fact they gave; add no facts of your own (you may describe what is plainly visible in the photo). Translate if needed. Remove phone numbers, links and prices from the text.`,
  });
  const out = await ai().beta.messages.create({
    model: MODEL,
    max_tokens: 4000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: cleanSchema as unknown as Record<string, unknown> } },
    system: `You help Pahun's team tidy artisans' listings before they go live.\n${STYLE}`,
    messages: [{ role: 'user', content }],
  });
  checkStop(out);
  return JSON.parse(textOf(out)) as CleanResult;
}

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const service = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

async function photoAsDataUrl(path?: string) {
  if (!path) return undefined;
  const { data } = await service.storage.from('uploads').download(path);
  if (!data) return undefined;
  const bytes = new Uint8Array(await data.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${data.type === 'image/png' ? 'image/png' : 'image/jpeg'};base64,${btoa(bin)}`;
}

Deno.serve(serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders() });
  try {
    // Staff only: the caller's own session must pass public.is_admin().
    const asCaller = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    });
    const { data: isAdmin } = await asCaller.rpc('is_ops');
    if (!isAdmin) return fail('Please sign in with a staff account', 401);
    const { data: who } = await asCaller.auth.getUser();
    // AI costs money: each staff member gets 200 AI answers a day, the whole team 1,000.
    const { data: slot } = await service.rpc('take_daily_slot', { p_who: who.user?.id ?? 'staff', p_kind: 'ai', p_limit: 200, p_project_max: 1000 });
    if (slot !== true) return fail('Daily AI limit reached. Try again tomorrow.', 429);

    const body = await req.json().catch(() => ({}));
    if (body.action === 'status') return json({ ai: !!Deno.env.get('ANTHROPIC_API_KEY') });
    if (body.action === 'draft-craft') {
      return json(await draftCraft({ name: String(body.name ?? ''), state: body.state, notes: body.notes }));
    }
    if (body.action === 'clean-submission') {
      const { data: s } = await service.from('submissions').select('*').eq('id', String(body.id ?? '')).single();
      if (!s) return fail('Upload not found', 404);
      const photo = await photoAsDataUrl(s.original?.photos?.[0]);
      return json(await cleanSubmission({ title: s.original.title, story: s.original.story, craft: s.craft, artisan: s.artisan_name, price: s.original.price, photo }));
    }
    return fail('Unknown action');
  } catch (e) {
    console.error('ai', (e as Error)?.message);
    return fail('The AI helper could not answer. Try again.', 500);
  }
}));
