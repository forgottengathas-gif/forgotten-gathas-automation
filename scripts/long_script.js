// Full Hindi history-documentary script (Forgotten Gathas): outline with documented key facts + a look bible for
// every historical figure → the whole film in one call → code finds faults → editor pass(es) →
// web fact-check (Groq browser_search) → packaging (title, description, tags, thumbnail) verified against the script.
import fs from 'node:fs';
import { aiJson, env, httpJson, log, parseJson } from './lib.js';
import { NARRATOR, bannedHits } from './script_writer.js';
import { rulesFor } from './rules.js';

const words = s => String(s).trim().split(/\s+/).filter(Boolean).length;
// Charon reads Hindi at ~180 words/min (dry run 2: 2,438 words = 13.5 min) → 3,000 words ≈ 17 min (owner: 15-20)
let TARGET = Number(env.FILM_WORDS || 1700);

// Owner 2026-12-28: the writer only writes. Pictures, costumes and faces are the director's job (director.js), so the text
// of a scene carries no picture prompt, and there are no text cards, maps or graphics between the shots any more.
const SCENE_SHAPE = `"scenes":[{"text":"Hindi narration in Devanagari for this beat, 2-4 short punchy sentences, 18-30 words, about things one can SEE (people doing something in a place)",
"speaker":null or the exact name of a person of the look bible who says THIS WHOLE text himself (then the text is ONE spoken line of 4-10 words),
"label":"" or a tiny on-screen label, ONLY for a place + year or the first appearance of a person, max 4 Hindi words, digits for years (e.g. एलोरा, सन 756)"}]`;
const SPEAK = 'PEOPLE MUST TALK: in every chapter 1 or 2 scenes are spoken by a person in the scene ("speaker"), one natural line of 4-10 words said to someone in the heat of the moment. ' +
  'An unnamed ordinary person (a mason, a soldier, a mother, a messenger: use one fixed Hindi name for each, e.g. "बूढ़ा शिल्पी") may say a line that only fits the situation and claims no fact. ' +
  'A REAL named person may only say what a chronicle, inscription, letter or well-known legend records: then add "source":"which one, in English"; without a source he stays silent. ' +
  'At most 5 different speakers in the whole film. The text of a spoken scene is ONLY the words he says, never his name, never a description. ';
// the first good draft (2026-12-28) invented a sentence by a British historian and built a whole chapter on a legend told as fact
const TRUE = 'HONESTY: never put an opinion or sentence in the mouth of a named historian, traveller or book unless you are certain it exists. A legend or popular theory without evidence gets at most 3 scenes in the whole film, ' +
  'EVERY one of them says so in the sentence itself ("कहा जाता है", "लोककथा है", "इसका पक्का प्रमाण नहीं मिलता"), and no chapter may rest on it. No claims like "no engineer today could repeat this". Numbers and dates must agree with each other through the whole film. ' +
  'Attacks and destruction are told neutrally, about that ruler and that order only, never about a community. ';

// learned from the owner's reference "हनुमानगढ़ी का रहस्य" (2026-12-28, 1.5 lakh views in 2 days): the ORDER of telling, never its sentences
const STORYTELLING = 'HOW THE STORY HOLDS THE VIEWER: (1) The opening is one contradiction nobody expects about the subject, then two or three concrete teasers from later in the film (a number, an unlikely person, a year of danger), then the one big question. ' +
  '(2) Go from wide to narrow: the city or land, then the one place or person in it, then the strange detail which raises the first WHY. ' +
  '(3) CURIOSITY CHAIN: before one question is answered the next one is already open, so there is never a moment where nothing is unknown. Every chapter answers the question the chapter before left open and its last scene opens the next one. ' +
  'In every chapter after the opening the narrator asks 1 or 2 real, short questions with क्या / क्यों / कैसे / कौन / कहाँ, over the whole film all kinds, with कैसे and क्यों most often, each about one concrete thing just seen; let 2-5 scenes pass (a wrong guess, an obstacle, a clue) before the answer comes. ' +
  'Never two questions in neighbouring scenes, never an empty one ("आगे क्या हुआ?"), never a question the film does not answer. ' +
  'TOOLS, mix them: a clue shown before it is understood; the obvious explanation which turns out wrong; a clock or limit running out; a decision with something to lose; "लेकिन" or "इसलिए" between events, never "और फिर"; the surprising fact at the END of the sentence; a small detail early that matters later; after a tense scene one calm human one. ' +
  '(4) Keep belief and record apart, in this order: first the legend told warmly as a scene, then one line saying it is a belief, then what documents really show. That honesty is a strength, never a lecture. ' +
  '(5) Change the kind of chapter each time: belief, politics, a human story, how the building works, daily life, conflict, today. ' +
  '(6) The strongest teaser of the opening is paid off only in the last third. (7) The last minute returns to the first picture with a new meaning. ' +
  'Do better than such films usually do: no list of festivals or opening hours, no sentence said twice, no summary of what was just told. ';

function normScenes(d) {
  const scenes = (d.scenes || []).map(x => {
    const text = String(x.text || x.narration || '').trim(), n = text.split(/\s+/).length;
    const speaker = x.speaker && !/^(null|none|narrator|कथावाचक)$/i.test(String(x.speaker).trim()) && n <= 13 ? String(x.speaker).trim() : null;
    return { text, speaker, source: String(x.source || '').trim(), label: String(x.label || '').trim() };
  }).filter(x => x.text);
  if (scenes.length < 3) throw new Error('too few scenes');
  return { ...d, scenes };
}

export async function outline(topic, top = false) {
  const minutes = Math.round(TARGET / 135);
  const chapters = Math.max(5, Math.round(TARGET / 300));
  const { data } = await aiJson(
    `${NARRATOR}\n\nPlan a ${minutes}-minute Hindi documentary on: ${topic.topic}\nHook angle: ${topic.angle}\n${STORYTELLING}\n` +
    `A cold open in the middle of the decisive moment, then ${chapters} chapters that build tension (the world before, ` +
    `the people, the stakes, rising trouble, the turn, the climax, the aftermath, the forgotten detail), and an ending ` +
    `that pays off the opening. List only facts you are confident are documented.\n` +
    `Return JSON {"title_idea":"...","era":"period + region in ENGLISH (e.g. 16th-century Mewar, Rajasthan)",` +
    `"characters":[{"name":"name as used in the Hindi narration","role":"who they were","look":"in ENGLISH, fixed look ` +
    `for every picture, based on period paintings/descriptions: age, face, beard/moustache, build, turban/crown/helmet, ` +
    `armour or robes and colours, one detail (e.g. 36-year-old Rajput king, strong build, thick curled moustache, ` +
    `saffron turban with a pearl string, steel chainmail over a red angarkha); only clothes that really existed in that century and region"}],` +
    `"cold_open":"the first 30 seconds","chapters":[{"name":"short Hindi chapter title","beats":["..."],` +
    `"key_facts":["specific documented fact with date/number"],"cliffhanger":"how it ends","mood":"music mood: suspense | war | epic | sad"}],"ending":"final image + last line idea"}`,
    { strong: true, top, timeoutMs: 160000, check: d => { if (!d.chapters?.length || !d.characters?.length) throw new Error('no chapters'); return d; }, temperature: 0.8 },
  );
  return data;
}

// 2026-12-28: chapters written one by one in separate calls each started the story again ("सन 756…" seven times, the same
// questions, the same praise). The whole film is now ONE piece of writing by a strong model, checked by code, then edited.
const plainText = t => String(t).replace(/[^\u0900-\u097F0-9 ]/g, ' ').replace(/़/g, '').replace(/\s+/g, ' ').trim();
const grams = t => { const w = plainText(t).split(' '), g = new Set(); for (let i = 0; i + 1 < w.length; i++) g.add(w[i] + ' ' + w[i + 1]); return g; };
const alike = (a, b) => { const x = grams(a), y = grams(b); let n = 0; for (const g of x) if (y.has(g)) n++; return Math.min(x.size, y.size) < 5 ? 0 : n / Math.min(x.size, y.size); };

export function faults(chapters, characters = []) {
  const out = [], all = chapters.flatMap((c, ci) => c.scenes.map((s, si) => ({ s, ci, si, id: `${ci}.${si}` })));
  const total = words(all.map(x => x.s.text).join(' '));
  if (total < TARGET * 0.8) out.push(`only ${total} words, about ${TARGET} are needed: add new events and telling details, not adjectives`);
  if (total > TARGET * 1.3) out.push(`${total} words, too long: about ${TARGET}`);
  const names = characters.map(c => plainText(c.name));
  for (const [k, x] of all.entries()) {
    const t = x.s.text;
    if (x.s.speaker) {
      if (words(t) < 3 || plainText(t) === plainText(x.s.speaker)) out.push(`[${x.id}] spoken scene has no real line: "${t}"`);
      const n = plainText(x.s.speaker);
      if (names.some(a => a && (a.includes(n) || n.includes(a))) && !x.s.source) out.push(`[${x.id}] real person ${x.s.speaker} says words without a source: give the source or let the narrator tell it`);
    }
    if (/[A-Za-z]{3,}/.test(t)) out.push(`[${x.id}] Latin letters in the Hindi text`);
    if (x.ci > 0 && x.si === 0 && /^\s*(साल|सन|वर्ष)\s*(था\s*)?[\d]/.test(t)) out.push(`[${x.id}] chapter starts the story again with a year: go straight on from the scene before`);
    if (x.ci > 0 && /आज की (इस )?(महा)?गाथा/.test(t)) out.push(`[${x.id}] "आज की इस गाथा" belongs only in the cold open`);
    if (x.ci < chapters.length - 1 && /अगली (बार|गाथा)|अगली कौन|कमेंट|लिखकर बताएँ|लिखकर बताएं/.test(t)) out.push(`[${x.id}] the closing question to viewers belongs only at the very end`);
    for (let j = 0; j < k; j++) if (alike(t, all[j].s.text) >= 0.45) { out.push(`[${x.id}] says the same as [${all[j].id}]: replace it with something new`); break; }
    const hits = bannedHits(t); if (hits.length) out.push(`[${x.id}] banned phrase: ${hits.join(', ')}`);
  }
  // the same stock words again and again
  for (const [w, max] of [['गूँज', 4], ['पसीन', 3], ['धूल', 5], ['पूर्वज', 2], ['सीना', 2], ['सीने', 2], ['तपस्या', 1], ['प्रमाण', 2], ['अडिग', 1], ['अद्भुत', 2], ['विशाल', 5]]) {
    const n = all.filter(x => plainText(x.s.text).includes(plainText(w))).length; if (n > max) out.push(`"${w}…" is used in ${n} scenes, at most ${max}`); }
  // owner 2026-12-28: क्या, क्यों, कैसे all through the film (the first film had not one question after its opening)
  const asks = all.filter(x => x.ci > 0 && !x.s.speaker && /\?/.test(x.s.text));
  for (let ci = 1; ci < chapters.length; ci++) {
    const n = asks.filter(x => x.ci === ci).length;
    if (!n && ci < chapters.length - 1) out.push(`chapter ${ci} "${chapters[ci].name}" has no question of the narrator: open one concrete क्या / क्यों / कैसे and answer it 2-5 scenes later`);
    if (n > 3) out.push(`chapter ${ci} asks ${n} questions, at most 2`);
  }
  for (const x of asks) if (asks.some(y => y.ci === x.ci && y.si === x.si + 1)) out.push(`[${x.id}] and the next scene both ask a question: keep one`);
  const kinds = w => all.filter(x => !x.s.speaker && /\?/.test(x.s.text) && x.s.text.includes(w)).length;
  for (const w of ['कैसे', 'क्यों']) if (chapters.length > 4 && kinds(w) < 2) out.push(`only ${kinds(w)} questions with "${w}" in the film, at least 2`);
  for (const x of all) if (/(आगे|फिर) क्या (हुआ|होगा)\s*\?|सफल हो (पाए|सके)/.test(x.s.text)) out.push(`[${x.id}] empty question: ask about one concrete thing`);
  if (new Set(all.map(x => x.s.speaker).filter(Boolean)).size > 6) out.push('more than 6 different speakers: at most 5');
  if (all.filter(x => x.s.speaker).length < Math.min(4, chapters.length - 1)) out.push('too few spoken lines: people of the story must talk');
  return out;
}

const normFilm = n => d => {
  if (!Array.isArray(d.chapters) || d.chapters.length < n) throw new Error('too few chapters');
  return d.chapters.map(c => ({ name: String(c.name || '').trim(), mood: ['suspense', 'war', 'epic', 'sad'].includes(c.mood) ? c.mood : 'epic', scenes: normScenes(c).scenes }));
};
const FILM_SHAPE = `{"chapters":[{"name":"short Hindi chapter title (the first one is the cold open)","mood":"suspense | war | epic | sad",${SCENE_SHAPE}}]}`;

async function writeFilm(topic, plan, top = false) {
  const n = plan.chapters.length, need = normFilm(Math.max(3, n));
  const ask = `${NARRATOR}\n\nVideo: ${topic.topic}\nEra: ${plan.era}\nPlan: ${JSON.stringify(plan)}\n\n` +
    `Write the COMPLETE narration of this film in Hindi, from the first word to the last, as ONE continuous story: first the cold open, then the ${n} chapters. ` +
    `About ${TARGET} words in all, about ${Math.round(TARGET / 24)} scenes.\n` +
    `COLD OPEN (about 100 words): THE FIRST 30 SECONDS DECIDE EVERYTHING: scene 1 is the most explosive concrete moment, within two sentences we know who can lose what, by scene 3 the question of the whole video is open; ` +
    `the year, the mystery and the promise lines belong ONLY here.` + rulesFor('hook') + '\n' +
    `CHAPTERS: each one starts exactly where the one before stopped and moves the story FORWARD: a new event, a new problem, a new method, a new person. Never start the story again, never sum up, never say one thing twice in other words. ` +
    `Every scene answers "and then what happened?" or "but how did they do it?" with something concrete: a tool, a number, a trick, a decision, a danger, a mistake, a price paid. Praise without a fact is filler and forbidden. ` +
    `A listener who knows nothing must understand everything: explain in plain spoken Hindi how and why, with a comparison from daily life where it helps.\n` +
    `Write for the eye: every scene is something a camera can film in ${plan.era}. ${SPEAK}\n${TRUE}\n${STORYTELLING}\n` +
    `ENDING: ${plan.ending}; pay off the cold open, one line why this gatha matters today, one short last line asking which forgotten gatha to tell next.\n` +
    `Grammar must be perfect natural Hindi, correct gender and tense, every sentence complete.\nReturn JSON ${FILM_SHAPE}`;
  const o = { strong: true, timeoutMs: 280000 };
  let { data, model } = await aiJson(ask, { ...o, top, check: need, temperature: 0.9 });
  for (let pass = 0; pass < 2; pass++) {
    const f = faults(data, plan.characters);
    log(`film draft ${pass + 1} by ${model}: ${words(data.flatMap(c => c.scenes.map(s => s.text)).join(' '))} words, ${data.flatMap(c => c.scenes).filter(s => s.speaker).length} spoken, ${f.length} faults`);
    if (pass && !f.length) break;
    const e = await aiJson(`${NARRATOR}\n\nYou are the toughest script editor of Hindi documentaries. Read the whole film script below as a viewer who may leave at any second. ` +
      `Rewrite every weak scene: vague praise, filler, repeats, textbook tone, anything unclear to someone who knows nothing about it, any clumsy or wrong Hindi. Keep what is strong word for word, keep the facts and the order.\n` +
      `${SPEAK}\n${TRUE}\nThese faults were found by a checker and must all be gone:\n- ${f.join('\n- ') || 'none'}\n` +
      `Length about ${TARGET} words.\nPLAN: ${JSON.stringify({ era: plan.era, characters: plan.characters.map(c => c.name) })}\nSCRIPT: ${JSON.stringify({ chapters: data })}\nReturn the COMPLETE script as JSON ${FILM_SHAPE}`,
      { ...o, check: need, temperature: 0.6 }).catch(e => { if (pass) return null; throw e; });
    if (!e) break;
    if (faults(e.data, plan.characters).length <= f.length) ({ data, model } = e);
  }
  // what is still wrong goes out rather than on air
  data.forEach((c, ci) => { c.scenes = c.scenes.filter((s, si) => !(s.speaker && (words(s.text) < 3 || plainText(s.text) === plainText(s.speaker)))); c.model = model; });
  const left = faults(data, plan.characters);
  for (const x of left.map(t => t.match(/^\[(\d+)\.(\d+)\] says the same/)).filter(Boolean).reverse()) if (data[x[1]].scenes.length > 3) data[x[1]].scenes.splice(x[2], 1);
  log('film script ready, faults left:', faults(data, plan.characters).join(' | ').slice(0, 400) || 'none');
  return data;
}

// The impatient viewer (owner 2026-12-28: "the audience must stay to know what happens next"): one strong model watches the
// film and says where it would leave and which question is never answered, then the script doctor repairs exactly that.
// No new facts here: every number in the new text must already stand in the old one.
const digits = t => new Set((String(t).replace(/(\d),(?=\d)/g, '$1').match(/\d+/g) || []));
export async function sharpen(chapters, characters = [], { cache = {}, keep = () => {} } = {}) {
  const need = d => {
    const n = normFilm(chapters.length)(d);
    const had = digits(JSON.stringify(chapters.map(c => c.scenes.map(s => s.text)))), now = digits(n.map(c => c.scenes.map(s => s.text).join(' ')).join(' '));
    const extra = [...now].filter(x => !had.has(x)); if (extra.length) throw new Error('new numbers: ' + extra.join(','));
    const a = words(chapters.flatMap(c => c.scenes.map(s => s.text)).join(' ')), b = words(n.flatMap(c => c.scenes.map(s => s.text)).join(' '));
    if (b < a * 0.85 || b > a * 1.2) throw new Error(`length ${a} → ${b} words`);
    return n;
  };
  const listing = chapters.map((c, ci) => `## ${ci} ${c.name}\n` + c.scenes.map((s, si) => `[${ci}.${si}] ${s.speaker ? s.speaker + ': ' : ''}${s.text}`).join('\n')).join('\n');
  const see = cache.viewer || (cache.viewer = (await aiJson(`You are an impatient young Hindi viewer on YouTube with the thumb on the next video. Watch this history film scene by scene:\n${listing}\n\n` +
    `Be hard and exact. After each scene: is there something you badly want to know? Return JSON {"leaves":[{"id":"1.4","why":"why you would leave here, English, 12 words"}] (the 6-12 weakest places),` +
    `"unanswered":["a question the film opened and never answered"],"flat_endings":[2],"gold":[{"id":"3.5","hide":"a surprising fact told too early or too plainly, and which question should be asked before it"}] (3-8)}`,
  { strong: true, timeoutMs: 200000, temperature: 0.5, check: d => { if (!Array.isArray(d.leaves)) throw new Error('no verdict'); return d; } })).data); keep();
  const before = faults(chapters, characters);
  const e = await aiJson(`${NARRATOR}\n\n${STORYTELLING}\n${TRUE}\n${SPEAK}\n\nYou are the script doctor. The script below is true and checked, but a test viewer would leave at some places. ` +
    `Repair it so that nobody can stop watching: open concrete questions before the surprising facts, delay the answers a little, end every chapter on something still unexplained. ` +
    `NEVER add a fact, number, name, date, place or quote that is not in the script. Keep the chapters, their order, all spoken lines with their speakers, all labels, the opening and the length. Keep every strong scene word for word.\n` +
    `TEST VIEWER: ${JSON.stringify(see)}\nCHECKER:\n- ${before.join('\n- ') || 'none'}\nSCRIPT: ${JSON.stringify({ chapters })}\nReturn the COMPLETE script as JSON ${FILM_SHAPE}`,
  { strong: true, timeoutMs: 280000, temperature: 0.7, check: need });
  const after = faults(e.data, characters);
  log(`curiosity pass by ${e.model}: ${see.leaves.length} weak places, faults ${before.length} → ${after.length}`);
  if (after.length > before.length + 1) return chapters;
  e.data.forEach(c => { c.model = e.model; });
  return e.data;
}

// Fact-check (2026-11-13): Google Search grounding is not free on our key (quota 0) and one Groq browser_search call
// costs ~31k tokens against an 8k tokens/minute limit, so a per-chapter check 429s. Instead: Gemini (plain) pulls the
// checkable claims (names, dates, numbers, places) out of the whole script → Groq gpt-oss + browser_search checks
// them in batches of ~10 (25 broke: 'reduce the length', 2026-12-28) with a 4-minute pause → only the wrong lines are rewritten. If Groq fails, Gemini reviews
// the claims from its own knowledge (weaker, but never skipped silently).
const sleep = ms => new Promise(x => setTimeout(x, ms));

async function extractClaims(chapters) {
  const lines = chapters.flatMap((c, ci) => c.scenes.map((s, si) => `[${ci}.${si}] ${s.text}`)).join('\n');
  const { data } = await aiJson(
    `From this Hindi history narration list every checkable factual claim (person, date/year, number, place, ` +
    `event, relation). Skip opinions, feelings and lines marked as legend.\n${lines}\n` +
    `Return JSON {"claims":[{"id":"chapter.scene","claim":"the claim restated in short ENGLISH"}]}`,
    { check: d => { if (!Array.isArray(d.claims)) throw new Error('no claims'); return d; }, temperature: 0.2 });
  return data.claims.filter(c => c.id && c.claim);
}

const CHECK_ASK = (claims, web) => `${web ? 'Use web search to verify' : 'From your knowledge of documented history, verify'} ` +
  `these claims from a Hindi history video about Indian history. Report ONLY the ones that are wrong or doubtful.\n` +
  claims.map(c => `[${c.id}] ${c.claim}`).join('\n') +
  `\n\nAnswer ONLY JSON: {"wrong":[{"id":"chapter.scene","correct":"the correct fact in English","why":"short reason"}]}`;

async function checkClaims(claims) {
  const out = []; let model = null;
  for (let k = 0; k < claims.length; k += 10) {
    const batch = claims.slice(k, k + 10);
    let done = false;
    for (const m of ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']) {
      for (let attempt = 0; attempt < 2 && !done; attempt++) {
        try {
          const d = await httpJson('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${env.GROQ_API_KEY}` },
            body: JSON.stringify({ model: m, temperature: 0.2, tools: [{ type: 'browser_search' }], messages: [{ role: 'user', content: CHECK_ASK(batch, true) }] }),
          }, { tries: 1, timeoutMs: 180000 });
          const j = parseJson(d.choices?.[0]?.message?.content || '');
          out.push(...(Array.isArray(j.wrong) ? j.wrong : [])); model = m; done = true;
        } catch (e) {
          log('fact-check', m, 'failed:', e.message.slice(0, 100));
          if (/429/.test(e.message)) await sleep(70000);
        }
      }
      if (done) break;
    }
    if (!done) {
      const r = await aiJson(CHECK_ASK(batch, false), { check: d => { if (!Array.isArray(d.wrong)) throw new Error('no list'); return d; }, temperature: 0.2 }).catch(() => null);
      if (r) { out.push(...r.data.wrong); model = model || `${r.model} (no web)`; }
    }
    if (k + 10 < claims.length) await sleep(240000);   // 8k tokens/minute vs ~31k per search call
  }
  return { model, wrong: out };
}

async function factCheck(chapters) {
  const claims = await extractClaims(chapters);
  log('fact-check:', claims.length, 'claims');
  const r = await checkClaims(claims);
  return { model: r.model, fixes: r.wrong.map(w => ({ id: w.id, text: w.correct, why: w.why })) };
}

// cacheFile: outline + finished chapters are saved as they're made, so a restart continues instead of starting over
export async function writeLongScript(topic, cacheFile, ctx = {}) {
  TARGET = Number(ctx.words || env.FILM_WORDS || 1700);
  const cache = (() => { try { return JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch { return {}; } })();
  const keep = () => cacheFile && fs.writeFileSync(cacheFile, JSON.stringify(cache));
  log('look bible + outline…');
  // plan and first draft belong to the strongest writer; only after 6 runs without him (1.5 days) may the next best write it
  if (cache.v !== 2) { for (const k of Object.keys(cache)) delete cache[k]; cache.v = 2; cache.tries = 0; keep(); }
  const top = cache.tries < 6; if (!cache.chapters) { cache.tries++; keep(); }
  const plan = cache.plan || (cache.plan = await outline(topic, top));
  keep();
  let chapters = cache.chapters || (cache.chapters = await writeFilm(topic, plan, top));
  keep();
  // busy models → next run goes on from here; the film never goes out without this pass unless it failed in 4 runs
  if (!cache.sharp) {
    cache.sharpTries = (cache.sharpTries || 0) + 1; keep();
    try { chapters = cache.chapters = await sharpen(chapters, plan.characters, { cache, keep }); } catch (e) { if (cache.sharpTries < 4) { e.wait = true; throw e; } log('curiosity pass given up:', e.message.slice(0, 160)); }
    cache.sharp = true; keep();
  }
  // fact-check, then put each correction back into the narrator's own voice
  if (!cache.factChecked) {
    log('fact-check…');
    const fc = cache.fc || (cache.fc = await factCheck(chapters)); keep();
    const clean = t => String(t || '').replace(/【[^】]*】/g, '').replace(/\s{2,}/g, ' ').trim();
    const at = id => { const [ci, si] = String(id).split('.').map(Number); return chapters[ci]?.scenes[si]; };
    const fixes = fc.fixes.filter(f => at(f.id) && f.text && !at(f.id).speaker);
    if (fixes.length) {   // all in one call by a strong writer who sees the neighbours (a small model broke the Hindi, 2026-12-28)
      const { data } = await aiJson(`${NARRATOR}\n\nFull narration:\n${chapters.flatMap((c, ci) => c.scenes.map((x, si) => `[${ci}.${si}] ${x.text}`)).join('\n')}\n\n` +
        `A fact checker says these scenes are wrong or doubtful:\n${fixes.map(f => `[${f.id}] ${clean(f.why)} Correct: ${clean(f.text)}`).join('\n')}\n\n` +
        `Rewrite ONLY these scenes with the correct fact (or without the doubtful claim), same length and voice, perfect spoken Hindi (a legend may stay if the line itself clearly says it is one) that flows from the scene before; no sources, no brackets. ` +
        `If the checker is plainly mistaken about well documented history, return the scene unchanged. Return JSON {"scenes":[{"id":"0.0","text":"..."}]}`,
        { strong: true, timeoutMs: 200000, temperature: 0.4, check: d => { if (!Array.isArray(d.scenes)) throw new Error('no scenes'); return d; } });
      for (const x of data.scenes) { const sc = at(x.id); if (sc && x.text && !/[A-Za-z]{3,}/.test(x.text) && fixes.some(f => f.id === String(x.id))) { sc.text = clean(x.text); sc.factFixed = true; } }
    }
    cache.factChecked = { model: fc.model, fixes: fixes.length }; keep();
    log('fact-check by', fc.model, 'fixes', fixes.length);
  }

  const all = chapters.flatMap(c => c.scenes.map(s => s.text)).join(' ');
  const { data: pack } = await aiJson(
    `${NARRATOR}\n\nPackage this Hindi history documentary for YouTube India. Planned title idea: "${topic.title || plan.title_idea}" ` +
    `(it must stay our own wording; never a competitor's title). Look bible: ${JSON.stringify(plan.characters)}\n` +
    `Script: ${all.slice(0, 7000)}\n` + rulesFor('title') +
    `Return JSON {"title":"max 80 chars, Hindi in Devanagari, honest curiosity hook about what really happened, at most ` +
    `one emoji","thumb_text":"the thumbnail words in TWO parts split by |. Part 1 names the SUBJECT so that everybody knows what the video is about (max 16 characters). Part 2 is a curiosity question ` +
    `with क्या, क्यों or कैसे about the most surprising TRUE thing in the video (max 28 characters). E.g. एलोरा का मंदिर | पहाड़ से आख़िर कैसे निकला?  or  पानीपत का युद्ध | जीतकर भी क्यों हारे?","thumb_emoji":"the face that fits the question: think (wondering how/why) | shock (unbelievable) | sad (loss, betrayal) | angry (war, revenge)","thumb_hero":"name of the ONE person of the look bible whose face sells this video",` +
    `"thumb_subject":"in ENGLISH: the thing the video is about seen behind that face (building, army, ship, city...) in its most dramatic state, 25 words",` +
    `"description":"2 short paragraphs in Hindi about the video without spoiling the ending, then one line inviting ` +
    `viewers to comment which gatha we should tell next","tags":["12-15 tags, Hindi and English (e.g. इतिहास, ` +
    `history in hindi, indian history, the main names and places)"]}`,
    { strong: true, check: d => { if (!d.title || !d.description) throw new Error('no package'); return d; } },
  );
  await verifyPack(pack, all);
  pack.category = 'history';
  return { topic, plan, chapters, pack, words: words(all), banned_left: bannedHits(all), ctx: { cat: 'history' } };
}

// Misleading titles hurt trust and the channel, so title + thumbnail text must be supported by the script and history.
export async function verifyPack(pack, script) {
  const { data } = await aiJson(
    `Script of a Hindi history video:\n${script.slice(0, 9000)}\n\nProposed YouTube title: "${pack.title}"\nThumbnail text: "${pack.thumb_text}"\n` +
    `Check every claim in the title and thumbnail text against the script and real history. Curiosity is fine, ` +
    `invented or exaggerated events are not. Return JSON {"title_ok":true/false,"thumb_ok":true/false,` +
    `"title":"the same title if ok, else an honest curiosity title in Hindi (Devanagari) max 80 chars","thumb_text":"same if ok, else an honest question with क्या, क्यों or कैसे in two parts split by |: the subject's name | the question, max 44 characters together","why":"short"}`,
    { check: d => { if (!d.title) throw new Error('no verdict'); return d; }, temperature: 0.3 },
  );
  if (!data.title_ok) { log('title fixed:', pack.title, '→', data.title, `(${data.why})`); pack.title = data.title; }
  if (!data.thumb_ok && data.thumb_text && data.thumb_text.length <= 48) { log('thumb text fixed:', pack.thumb_text, '→', data.thumb_text); pack.thumb_text = data.thumb_text; }
  return pack;
}
