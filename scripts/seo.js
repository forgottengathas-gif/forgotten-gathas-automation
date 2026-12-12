// SEO agent (owner 2026-12-12): every video gets an SEO pass right before it posts, for the most views.
// 1) Gemini picks seed searches for the topic; 2) YouTube's own autocomplete (free, no key) says what people really
// type — a phrase that shows up for several seeds is searched more; 3) the most-viewed videos on the same subject
// give their tags and title patterns; 4) Gemini writes a keyword-first title, a description whose first lines carry
// the main searches, a full tag list (≤ 500 chars) and 3 hashtags. Natural wording only: keyword stuffing and
// misleading titles get videos pushed down, so they are never used. Any failure → the original pack goes out.
import { aiJson, log } from './lib.js';
import { api } from './yt.js';

const UA = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36' };
async function suggest(q) {
  try {
    const r = await fetch(`https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=hi&gl=IN&q=${encodeURIComponent(q)}`,
      { headers: UA, signal: AbortSignal.timeout(10000) });
    const j = JSON.parse(new TextDecoder('utf-8').decode(await r.arrayBuffer()));
    return Array.isArray(j[1]) ? j[1].map(String) : [];
  } catch { return []; }
}

// tags YouTube accepts: no < > , " #, each ≤ 30 chars, all together ≤ 500 chars
export function cleanTags(tags, max = 500) {
  const out = [], seen = new Set(); let len = 0;
  for (const t0 of tags) {
    const t = String(t0).replace(/[#<>",;|]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t || t.length > 30 || seen.has(t.toLowerCase())) continue;
    if (len + t.length + (t.includes(' ') ? 3 : 1) > max) continue;
    seen.add(t.toLowerCase()); out.push(t); len += t.length + (t.includes(' ') ? 3 : 1);
  }
  return out;
}

async function research(meta) {
  const { data: seed } = await aiJson(`A Hindi YouTube history documentary is about: "${meta.topic}" (title: "${meta.title}").
List 6 short search phrases (2-4 words) Indian viewers would type into YouTube to find this subject: 3 in Hindi
Devanagari and 3 in Roman/English the way people type them (e.g. "chittorgarh ka itihas", "rani padmini story").
Return JSON {"seeds":["..."]}`, { temperature: 0.4 });
  const seeds = (seed.seeds || []).slice(0, 6);
  const count = new Map();
  for (const s of seeds) for (const q of [s, `${s} `, `${s} history`]) {
    for (const x of await suggest(q)) { const k = x.toLowerCase().trim(); count.set(k, (count.get(k) || 0) + 1); }
  }
  const searched = [...count].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, n]) => `${k} (${n})`);
  // top videos on the subject (search 100 + videos 1 quota units)
  let top = [];
  try {
    const s = await api(`search?part=snippet&type=video&order=viewCount&maxResults=8&regionCode=IN&relevanceLanguage=hi&q=${encodeURIComponent(seeds[0] || meta.topic)}`);
    const ids = s.items.map(i => i.id.videoId).join(',');
    if (ids) top = (await api(`videos?part=snippet,statistics&id=${ids}`)).items.map(v => ({
      title: v.snippet.title, views: Number(v.statistics.viewCount || 0), tags: (v.snippet.tags || []).slice(0, 25) }));
  } catch (e) { log('seo: top videos skipped:', e.message.slice(0, 100)); }
  return { seeds, searched, top };
}

// meta: {title, description, tags, topic, format, ...} → same object with SEO title/description/tags/hashtags
export async function seoPack(meta) {
  try {
    const r = await research(meta);
    const compTags = {}; for (const v of r.top) for (const t of v.tags) compTags[t.toLowerCase()] = (compTags[t.toLowerCase()] || 0) + 1;
    const { data: out } = await aiJson(`You are the SEO manager of "Forgotten Gathas", a Hindi Indian-history YouTube channel. Make this video
reach the most viewers through YouTube search and suggested videos.

VIDEO: ${meta.topic}
CURRENT TITLE: ${meta.title}
CURRENT DESCRIPTION (keep its facts, chapters and credits):
${String(meta.description).slice(0, 2500)}

WHAT PEOPLE REALLY SEARCH (YouTube autocomplete; the number = how many of our probes returned it, higher = more searched):
${r.searched.join('\n') || '(none)'}

MOST-VIEWED VIDEOS ON THIS SUBJECT (title — views):
${r.top.map(v => `${v.title} — ${v.views}`).join('\n') || '(none)'}
THEIR MOST USED TAGS: ${Object.entries(compTags).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([t]) => t).join(', ') || '(none)'}

Write:
- "title": ≤ 70 characters, Hindi in Devanagari; the most-searched phrase for this subject near the START; curiosity
  or a strong number/fact, but it must be TRUE to the video (no clickbait lies); may end with a short English keyword
  like "| History in Hindi" if it fits. Never copy another video's title.
- "hook": 2 lines (≤ 200 chars total) for the top of the description, Devanagari, naturally containing the 2-3 most
  searched phrases (people see these lines in search).
- "keywords_line": one natural Hindi sentence starting "इस वीडियो में जानिए:" listing what the viewer learns, using
  other searched phrases (no comma-separated keyword dump).
- "tags": 25-35 tags, most important first: exact searched phrases (Hindi + Roman), names of people/places/battles,
  era, broad ones ("भारतीय इतिहास", "history in hindi", "indian history"), channel name "forgotten gathas".
- "hashtags": exactly 3, no spaces, most searched first (shown above the title).
- "fb_caption": 2-3 lines for Facebook/Instagram with a question to drive comments, then 5 hashtags.
Return JSON {"title":"","hook":"","keywords_line":"","tags":[],"hashtags":[],"fb_caption":""}`, { temperature: 0.5 });
    const title = String(out.title || '').trim();
    if (!/[ऀ-ॿ]/.test(title) || title.length < 15 || title.length > 100) throw new Error('bad title: ' + title);
    const hashtags = (out.hashtags || []).map(h => '#' + String(h).replace(/[#\s]/g, '')).filter(h => h.length > 2).slice(0, 3);
    const tags = cleanTags([...(out.tags || []), ...(meta.tags || []), 'forgotten gathas', 'history in hindi', 'भारतीय इतिहास']);
    const description = `${String(out.hook || '').trim()}\n\n${String(out.keywords_line || '').trim()}\n\n${meta.description}\n\n` +
      `🔔 ऐसी ही भूली हुई गाथाओं के लिए चैनल Subscribe करें: Forgotten Gathas\n\n${hashtags.join(' ')} ${meta.hashtags || ''}`.trim();
    log('SEO title:', title, '| tags:', tags.length, '|', hashtags.join(' '));
    return { ...meta, title, description: description.slice(0, 4900), tags, seoHashtags: hashtags,
      igCaption: String(out.fb_caption || '').trim() || meta.igCaption, seo: { seeds: r.seeds, searched: r.searched.slice(0, 10), oldTitle: meta.title } };
  } catch (e) {
    log('SEO pass failed, original title/description used:', e.message.slice(0, 160));
    return meta;
  }
}
