// The director (owner 2026-12-28: "characters, clothes and scenes don't match the script, faces change"). The old writer
// invented every picture on its own, one line at a time, so people, dress and places changed all the time. Now one agent
// reads the WHOLE script first and fixes, once for the video:
//   bible = { era, place, world, light, dress:{rank: clothes}, never:[…], cast:[{id,name,…}], places:[{id,look}] }
// and then every shot only says WHO does WHAT, WHERE. The picture prompt is put together by code from the bible, so the
// same person, dress and place read exactly the same in every shot. eye.js checks each finished picture against it.
import fs from 'node:fs';
import path from 'node:path';
import { aiJson, log, fluxRaw, env } from './lib.js';
import { checkShot, checkPortrait, sameFaces, note } from './eye.js';

const s = x => String(x ?? '').replace(/\s+/g, ' ').trim().replace(/[.;,]+$/, '');

// Look tested 2026-12-28 on FLUX.2 klein: this reads as a real film frame; "epic, dramatic, rich colour grade" read as AI.
export const FILM = 'Unretouched 35mm motion picture still from a big-budget historical drama shot on location in India, Kodak Vision3 film, ' +
  'natural available light, candid and unposed: nobody looks at the camera, everyone is busy in the middle of an action, soft muted earthy colours, low saturation, gentle contrast, real skin with pores and sweat, slightly imperfect framing, ' +
  'everything lifelike and tangible. One single full-frame picture, no writing anywhere.';
// Owner 2026-12-28: "डिज्नी स्टाइल वाला लगा दो, जैसे फैसिनेटिंग सीक्रेट्स" and then "हर जगह वैसा ही मत लगा देना, दोनों को मिक्स करो":
//   the people of the story = premium 3D animated film; today (host), land, building, objects = real film. One person never changes look.
// owner 2026-12-28 about the king's portrait: "ये बढ़िया है… इसी तरह का मुकुट वेशभूषा" (assets/king_look.jpg) → every royal person gets this richness, in the crown of their own time and region
export const PORTRAIT = 'Premium 3D animated feature film look, expressive eyes, detailed skin with subsurface scattering, groomed hair, real-looking gold and cloth, cinematic warm key light, dark background, tack sharp, no text';
export const isRoyal = c => /\b(king|queen|prince|princess|emperor|empress|maharaj\w*|raja|rani|sultan|nawab|peshwa|chhatrapati|samrat)\b/i.test(c?.rank || '');
// every Hindu king wears a carved crown, whatever the writer forgot; kings with their own headgear (turban, helmet, foreign crowns) keep it
export const crowned = c => {
  if (!/\b(king|emperor|maharaja|raja|samrat)\b/i.test(c.rank || '') || c.sex === 'woman' || /crown|mukuta|turban|pagdi|pagri|helmet|mughal|sultan|british|greek|persian|monk/i.test(`${c.rank} ${c.dress}`)) return c;
  return { ...c, dress: 'tall rounded gold kirita-mukuta crown densely carved with floral relief and set with rubies, ' + s(c.dress).split(/,\s*/).filter(x => !/head-?band|diadem|circlet|bare head/i.test(x)).join(', ') };
};
export const royal = c => (/white|plain|simple|widow|ochre/i.test(c.dress) && !/crown|mukuta/i.test(c.dress)
  ? 'Truly noble: exactly the simple clothes described, finest hand-woven cloth with real folds, dignified posture, strong wise face, calm piercing eyes'
  : /mughal|sultan|nawab|badshah|turban|pagdi|pagri|sarpech/i.test(`${c.rank} ${c.dress}`)
  ? 'Truly regal: a finely wrapped silk turban with a jewelled gold sarpech, feather and pearl strings, layered pearl, emerald and ruby necklaces, rich gold brocade cloth, jewelled belt, sword with a carved gold hilt, noble strong face, calm piercing eyes'
  : /queen|princess|empress|rani/i.test(c.rank)
  ? 'Truly regal: solid gold jewellery densely carved with fine relief, gold head ornament with rubies, long gold earrings, layered gold and emerald necklaces, armlets, crimson silk with a broad gold brocade border covering chest and shoulder, noble strong face, calm piercing eyes'
  : 'Truly regal: the crown is a tall rounded tower of solid gold, densely covered with deeply carved floral relief and set with rubies, with a small carved finial on top, never a smooth cone; long carved gold earrings, layered gold and emerald necklaces, jewelled gold armlets, crimson silk with a broad gold brocade border over one shoulder, carved gold belt, sword with a gold hilt, noble strong face, calm piercing eyes')
  .replace('crimson silk with', /crimson|\bred\b|green|blue|indigo|purple|plum|yellow|saffron|white/i.test(c.dress) ? 'silk in the described colour with' : 'crimson silk with');
export const FILM3D = 'High-end 3D animated feature film still, stylized realistic characters with expressive glossy eyes and individual faces, soft skin with subsurface scattering, finely groomed hair strands, ' +
  'richly detailed woven cloth, physically based materials, tactile stone and dust, cinematic lighting with warm key light and cool rim light, volumetric sun rays, shallow depth of field, global illumination, candid moment in the middle of an action. ' +
  'Everyone has exactly two arms. One single full-frame picture, no writing anywhere.';
export const is3d = shot => !shot.host && (shot.size !== 'very wide' || !!(env.AGNES_API_KEY && (shot.who || []).length)) && !!((shot.who || []).length || s(shot.others));
const styleOf = shot => is3d(shot) ? FILM3D : FILM;
// our own host between the scenes (owner's reference has one): never a real person, the same man in every video
export const HOST = { id: 'host', name: 'the historian', sex: 'man', age: 62, rank: 'historian', face: 'long lean Indian face, high forehead, kind deep-set eyes, wheatish skin, thin straight nose',
  hair: 'neat white hair combed back, short white beard', dress: 'cream khadi kurta under a dark brown woollen Nehru waistcoat' };
export const HOST_PLACE = "an old Indian haveli library at night: carved dark teak shelves full of cloth-bound manuscripts, a brass table lamp, a bronze astrolabe, a wide old desk";
export const HOST_WORLD = { era: 'India, present day', place: 'Rajasthan, India', dress: { historian: HOST.dress }, never: ['laptop', 'phone', 'microphone'], note: 'It is TODAY: electric lamps, books and watches are fine' };

export async function makeBible(topic, script) {
  const text = script.chapters.map((c, i) => `## ${i} ${c.name}\n${c.scenes.map(x => x.text).join('\n')}`).join('\n').slice(0, 24000);
  const speakers = [...new Set(script.chapters.flatMap(c => c.scenes.map(x => x.speaker).filter(Boolean)))].slice(0, 7);
  // 2026-12-28: a weak model left the hero (राजा कृष्ण प्रथम) out of the cast → strong writers only, and code checks that the hero and the speakers are there
  const labels = [...new Set(script.chapters.flatMap(c => c.scenes.map(x => s(x.label).split(',')[0].trim()).filter(Boolean)))], hero = s(script.pack?.thumb_hero);
  const { data, model } = await aiJson(
    `You are production designer, costume designer and casting director of a realistic film about this history script (Hindi):\n${text}\n\n` +
    `Fix the world of the film, in ENGLISH, precise and visual, true to archaeology, sculpture and paintings of exactly that century and region:\n` +
    `Return JSON {"era":"exact years + kingdom","place":"region, state, country","world":"land, vegetation, stone, houses, streets in 25 words",` +
    `"dress":{"king":"…","queen":"…","noble man":"…","noble woman":"…","soldier":"…","officer":"…","priest":"…","craftsman":"…","male labourer":"…","female labourer":"…","villager man":"…","villager woman":"…"} ` +
    `(leave out ranks that never appear, add ranks the script needs, e.g. "British officer", "sailor", "1971 Indian Army soldier"; each: cloth, colour, how it is worn, head, hair, jewellery, weapon, 20-30 words; stitched clothes, turbans, chainmail only if that century and region had them; women always decently covered: chest and hips wrapped in cloth; an ancient or medieval Hindu king wears a tall ornate gold kirita-mukuta crown as on temple sculptures: a high rounded tower of gold densely covered with carved floral relief and rubies with a small finial, long gold earrings, layered gold and emerald necklaces, jewelled armlets, crimson silk with a broad gold brocade border over one shoulder, carved gold belt; a Rajput or Maratha king a jewelled turban with sarpech, a Mughal emperor a jewelled turban and jama, equally rich),` +
    `"never":["12-18 things a painter could wrongly add that did not exist there then, e.g. cranes, cars, wires, glasses, steel helmets, printed cloth, domes"],` +
    `"cast":[{"id":"short latin id","name":"exactly as written in the Hindi script, in DEVANAGARI","also":["other Devanagari words the script uses for the same person"],"sex":"man" or "woman","age":45,"rank":"one of the dress ranks","face":"face shape, nose, eyes, skin tone, one mark: 15 words","hair":"hair and beard: 10 words","dress":"this person's own fixed clothes: colours, jewellery, 20 words"}] ` +
    `(every person the script follows, 3 to 10; names shown on screen are: ${labels.join(', ')} → every one of these that is a PERSON must be in the cast${hero ? `; the hero ${hero} comes FIRST` : ''}${speakers.length ? `; these people SPEAK and must be in the cast under exactly these names: ${speakers.join(', ')}` : ''}; make them clearly DIFFERENT from each other: age, face shape, nose, beard or none, build, skin tone),` +
    `"places":[{"id":"short latin id","look":"one recurring place, 25 words, always the same"}] (3 to 8; say what walls and ground are really made of and how they were made, e.g. a rock-cut place = sheer natural cliff of smooth dark basalt like the inside of a quarry canyon; describe only what IS there, never what is not),` +
    `"geo":{"name":"English name of the ONE main real place of the story as on a map today, e.g. Ellora Caves, Maharashtra","label":"its Hindi name, 1-2 words","lat":20.02,"lon":75.18}}`,
    { check: d => {
      if (!d.era || !d.dress || !Array.isArray(d.cast) || !Array.isArray(d.places)) throw new Error('no bible');
      d.never = (d.never || []).map(s).filter(Boolean).slice(0, 20);
      d.cast = d.cast.filter(c => c.id && c.name && /^(man|woman|boy|girl)$/.test(c.sex)).slice(0, 10).map(crowned);
      const lost = [...speakers, ...(hero ? [hero] : [])].filter(n => !castByName(d, n)); if (lost.length) throw new Error('no cast for ' + lost.join(', '));
      return d; }, strong: true, timeoutMs: 200000, temperature: 0.4 });
  log(`director: bible by ${model}: ${data.cast.map(c => `${c.id}(${c.sex} ${c.age} ${c.rank})`).join(', ')} | places ${data.places.map(p => p.id).join(', ')}`);
  return data;
}

// every spoken scene becomes 1-3 shots; a shot shows exactly what its words say
// the person a script name means (राजा कृष्ण प्रथम = कृष्ण प्रथम)
const plain = x => String(x || '').replace(/[़\s().,\-]/g, '');
// exact name first, then the longest partly matching one ("महिला मज़दूर" must not become "मज़दूर", found 2026-12-28)
export const castByName = (bible, name) => {
  const n = plain(name); if (!n) return null; let best = null;
  for (const c of bible.cast) for (const p of [c.name, ...(c.also || [])].map(plain)) {
    const v = !p ? 0 : p === n ? 1e6 : p.includes(n) || n.includes(p) ? Math.min(p.length, n.length) : 0;
    if (v > (best?.v || 0)) best = { v, c };
  }
  return best?.c || null;
};

// only graphics that exist, with sane values
export function graphicOf(g) {
  const q = g?.q || {};
  if (g?.page === 'build') return { page: 'build', q: { dir: q.dir === 'up' ? 'up' : 'down' } };
  const n = Math.round(Number(String(q.n).replace(/[^\d.]/g, '')));
  return g?.page === 'many' && n >= 200 && n <= 30000 && ['truck', 'man', 'elephant'].includes(q.thing) && /^[\u0900-\u097F ]{2,14}$/.test(q.word || '') ? { page: 'many', q: { n, thing: q.thing, word: q.word } } : null;
}
export async function makeShots(bible, chapter, ci, prev = '') {
  const cast = bible.cast.map(c => `${c.id} = ${c.name} (${c.sex}, ${c.age}, ${c.rank})`).join('; ');
  const { data, model } = await aiJson(
    `You are the director of a realistic history film. Era: ${bible.era}, ${bible.place}. Cast ids: ${cast}. Place ids: ${bible.places.map(p => `${p.id} = ${p.look}`).join('; ')}. Ranks: ${Object.keys(bible.dress).join(', ')}.\n` +
    `Narration of chapter ${ci} "${chapter.name}" (Hindi), scene by scene:\n${chapter.scenes.map((x, i) => `[${i}] ${x.text}`).join('\n')}\n` +
    (prev ? `The film just showed: ${prev}. Don't repeat it.\n` : '') +
    `Break every scene into shots of 4-8 seconds (about 10-18 Hindi words each): 1 shot for a short scene, 2 for a normal one, 3 for a long one. ` +
    `RULES: the picture shows exactly what the words of that moment say, a thing one can film, never a symbol. `+
    `Describe the body: which hand holds what, bent, kneeling, climbing, seen from behind or the side; people work at different things, never in a row, never posing, never holding up a drawing. Something MOVES in every shot. Never the same framing twice in a row: ` +
    `choose "cam" like a great film director: rise or pull for scale, push for tension and faces, follow only for people walking, low for power, still for violent action; never the same twice in a row; ` +
    `mix very wide, wide, medium, close-up of a face, close-up of hands or an object. Name people only by cast id; everybody else goes into "others" with rank and number. ` +
    `If the scene talks about today or how we know this, use "host": true (our historian at his desk) at most once per chapter. ` +
    `EXPLAINING GRAPHICS (drawn by code, few and only where they explain better than a scene): when the words name a striking countable number of trucks, soldiers, labourers, people or elephants (200 to 30000), the LAST shot of that scene gets "graphic":{"page":"many","q":{"n":20000,"thing":"truck|man|elephant","word":"the Hindi noun, one word, Devanagari"}}; ` +
    `when the words explain that a temple was cut out of the rock from the top down (dir down) or raised stone by stone (dir up), "graphic":{"page":"build","q":{"dir":"down|up"}}. Still describe a normal shot in "doing" as reserve. ` +
    `Return JSON {"scenes":[{"i":0,"shots":[{"who":["cast id"],"others":"e.g. about thirty male labourers and ten female labourers, or empty","doing":"what they do, one clear action, 15-25 words, English","place":"place id or a short description","light":"time of day and weather","size":"very wide|wide|medium|close face|close detail","moves":"how the PEOPLE and things move and live in these 5 seconds (walk, lift, turn the head, breathe, cloth in the wind, dust), 12-16 words, never a camera move","action":"the same moment as a gripping film beat, 30-45 words, English: what the main person does step by step with effort (wind-up, blow or step, reaction, breath), the feeling in the face, and what happens at the same time behind; powerful, never idle standing, never a camera word","cam":"push|rise|pull|follow|low|still","host":false,"sound":"3-6 words of natural sound"}]}]}`,
    { check: d => {
      if (!Array.isArray(d.scenes)) throw new Error('no shots');
      const by = Object.fromEntries(d.scenes.map(x => [Number(x.i), (x.shots || []).filter(h => h.doing || h.host)]));
      if (chapter.scenes.some((_, i) => !by[i]?.length)) throw new Error('no shots for a scene');
      const ids = new Set(bible.cast.map(c => c.id));
      return chapter.scenes.map((x, i) => {
        const list = by[i].slice(0, 3).map(h => ({ ...h, who: (h.who || []).filter(w => ids.has(w)).slice(0, 3), graphic: graphicOf(h.graphic) })), who = x.speaker && castByName(bible, x.speaker);
        // a name on screen needs its person ALONE in the picture (2026-12-28: "राजा कृष्ण प्रथम" stood above his officer's head)
        const named = x.label && !x.speaker && castByName(bible, x.label);
        if (named) list[0] = { ...list[0], who: [named.id], others: '', host: false, graphic: null, size: list[0].size === 'close face' ? 'close face' : 'medium' };
        // a spoken line = one shot of exactly that person talking
        return who ? [{ ...list[0], who: [who.id], others: '', host: false, size: 'medium', line: true, moves: 'He or she speaks with feeling, small natural gestures, slow push-in' }] : list;
      });
    }, strong: true, timeoutMs: 200000, temperature: 0.6 });
  log(`director: chapter ${ci} "${chapter.name}" ${data.flat().length} shots (${model})`);
  return data;
}

const nameRe = c => new RegExp(`\\b${c.id.replace(/_\d+$/, '').split('_').join('[ _]')}(?:[ _](?:1|2|I|II|the first))?\\b`, 'gi');
// also the people whom the shot names in its text but forgot in "who" (2026-12-28: the old mason was missing in a talk with him)
const castOf = (bible, shot) => { const t = `${s(shot.doing)} ${s(shot.action)}`;
  return [...new Set([...(shot.who || []).map(id => bible.cast.find(c => c.id === id)), ...(shot.host ? [] : bible.cast.filter(c => nameRe(c).test(t)))])].filter(Boolean); };
// tools belong into the action, not into the clothes: a portrait with a hammer put that hammer into every picture (2026-12-28)
export const noTools = c => ({ ...c, dress: s(c.dress).split(/,\s*|\s+and\s+(?=[^,]*(?:chisel|mallet|hammer))/).filter(x => !/chisel|mallet|hammer|\btools?\b|\baxe\b|\bsickle|\bpick\b|scroll|copper plate/i.test(x)).join(', ') || s(c.dress) });
const SIZE = { 'very wide': 'Very wide establishing shot, people small in a huge place.', wide: 'Wide shot, whole bodies visible.', medium: 'Medium shot, from the waist up.',
  'close face': 'Close-up of the face, shallow depth of field.', 'close detail': 'Close-up of the hands and the object, face out of frame.' };

export function wantsOf(bible, shot) {
  const who = castOf(bible, shot).map(c => c.name).join(' and ');
  return [who, NOBODY.test(shot.others || '') ? '' : s(shot.others), s(shot.doing)].filter(Boolean).join(', ');
}
export function promptOf(bible, shot, extra = '') {
  if (shot.host) return [`Present day, ${HOST_PLACE}. Warm lamp light, dark corners.`, SIZE[shot.size] || SIZE.medium,
    `The person of the reference image: a ${HOST.age}-year-old Indian ${HOST.sex}, ${HOST.face}, ${HOST.hair}, wearing ${HOST.dress}. Keep exactly this face, hair and dress.`,
    `${s(shot.doing)}.`, s(extra) ? `${s(extra)}.` : '', FILM].filter(Boolean).join(' ');
  const people = castOf(bible, shot), place = bible.places.find(p => p.id === shot.place)?.look || s(shot.place);
  const ranks = Object.entries(bible.dress).filter(([k]) => new RegExp(`\\b${k.split(' ').map(w => w.slice(0, 6)).join('\\w*\\s+')}`, 'i').test(shot.others || ''));
  const nobody = !people.length && !s(shot.others);
  return [is3d(shot) ? '3D animated feature film.' : '', `${s(bible.era)}, ${s(bible.place)}.`, SIZE[shot.size] || SIZE.wide, `${s(shot.doing)}.`,
    ...people.map((c, k) => ['close detail', 'very wide'].includes(shot.size) || (shot.size === 'wide' && s(shot.others)) ? `Among them a ${c.age}-year-old ${c.sex}, ${s(c.rank)}, wearing ${s(c.dress)}.` : `${people.length > 1 ? `The person of reference image ${k + 1}` : 'The person of the reference image'}: a ${c.age}-year-old ${c.sex}, ${s(c.rank)}, ${s(c.face)}, ${s(c.hair)}, wearing ${s(c.dress)}. Keep exactly this face, hair and dress.`),
    s(shot.others) && people.length && !['wide', 'very wide', 'close detail'].includes(shot.size) ? `Behind, far smaller, out of focus and half hidden in dust: a few of ${s(shot.others)}, older and younger, thin and heavy, bent over their own work with their backs to us, scattered at different distances${ranks.length ? `; ${ranks.map(([k, v]) => `${k}: ${s(v)}`).join('; ')}` : ''}.` :
    s(shot.others) ? `${s(shot.others)}, scattered at different distances, every one with a different face, age, build and posture${ranks.length ? `; ${ranks.map(([k, v]) => `${k}: ${s(v)}`).join('; ')}` : ''}.` : '',
    place ? `Place: ${s(place)}.` : '', nobody ? 'Nobody is in the picture.' : '', s(shot.light) ? `${s(shot.light)}.` : '', s(extra) ? `${s(extra)}.` : '', styleOf(shot)].filter(Boolean).join(' ');
}
// The prompt for the Agnes painter (2026-12-28: with the old one crowds stood in rows like a group photo and the hero copied the pose of
// his portrait, hammer in hand). Action first, the portrait gives only face, hair and clothes, the crowd is busy in overlapping knots.
const ANGLES = ['seen from the side in profile, camera at chest height', 'seen over the shoulder of someone near the camera', 'seen from a low angle close to the ground', 'seen three-quarter from behind',
  'seen from slightly above, diagonal composition', 'seen through blurred foreground (a rope, a shoulder, a rock edge), three-quarter view'];
const CROWD = [
  [/soldier|guard|warrior|archer|cavalry|army|troop/i, 'in overlapping knots: some rush forward, one turns to shout, one drags a shield, one bends over a fallen man, some already lost in the dust'],
  [/labour|craftsm|worker|mason|carver|sculptor|smith|porter|builder/i, 'in overlapping knots, everybody deep in his own job: two lever a boulder with a pole, one squats and chisels, one climbs out of the trench under a basket, one wipes the sweat with his arm, one passes a tool down, others are only bent backs in the dust'],
  [/villager|people|crowd|devotee|pilgrim|woman|women|children|family/i, 'in overlapping knots: some walk and talk, one points, a mother pulls a child along, one carries a pot, one bows, some half out of the frame'],
  [/minister|noble|courtier|attendant|servant|priest|scribe|official/i, 'in twos and threes along the walls: some whisper with heads together, one writes, one carries a lamp past, one leans forward to hear']];
// "others: empty" was painted as a crowd "around the place empty" (22 pictures of the first film, 2026-12-29)
export const NOBODY = /^\s*(empty|none|no ?one|nobody|no people|n\/?a|-)/i;
const STONE = /(sculpt|carv|statue|relief|plinth|monolith)[^.]*\b(elephant|lion|bull|nandi|horse|deity|goddess|god|guardian|face)|\b(elephant|lion|bull|nandi|deity|goddess|guardian)s?\b[^.]*(sculpt|carv|statue|relief|plinth|temple|joint)/i;
export function agnesPrompt(bible, shot, extra = '') {
  if (NOBODY.test(shot.others || '')) shot = { ...shot, others: '' };
  if (shot.host) return promptOf(bible, shot, extra);
  const people = castOf(bible, shot).slice(0, 4).map(noTools), far = ['very wide'].includes(shot.size), hands = shot.size === 'close detail';
  const place = bible.places.find(p => p.id === shot.place)?.look || s(shot.place);
  const named = t => people.reduce((x, c, k) => { let first = true;
    return x.replace(nameRe(c), () => { const r = first ? `the ${s(c.rank)} of image ${k + 1}` : `the ${s(c.rank)}`; first = false; return r; }); }, s(t));
  const seed = [...s(shot.doing)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const ranks = Object.entries(bible.dress).filter(([k]) => new RegExp(`\\b${k.split(' ').map(w => w.slice(0, 6)).join('\\w*\\s+')}`, 'i').test(shot.others || ''));
  const busy = CROWD.find(([re]) => re.test(shot.others || ''))?.[1] || 'in overlapping knots, everybody busy with something else';
  return [is3d(shot) ? 'Frame of a premium 3D animated feature film, caught in the middle of the action.' : 'Frame of a big-budget historical film, caught in the middle of the action.',
    `${named(shot.action || shot.doing)}`, `${SIZE[shot.size] || SIZE.wide} ${far || hands ? '' : ANGLES[seed % ANGLES.length] + '.'}`,
    ...people.map((c, k) => `Image ${k + 1} only shows WHO the ${s(c.rank)} is: keep exactly this face, age, hair and clothes (${s(c.dress)}), but not the pose, not the look into the camera, not the dark background: here the body, the hands and the expression do what the action says, the eyes are on the work or on the other person.${far ? ' Small in the wide picture.' : ''}`),
    s(shot.others) ? `Around ${people.length ? 'them' : 'the place'} ${named(shot.others)}, ${busy}. Different ages, builds and heights, faces mostly turned away or hidden, cut off by the frame, by rock, smoke and dust; nobody stands idle, nobody forms a row, nobody looks at the camera.${ranks.length ? ` Clothes: ${ranks.map(([k, v]) => `${k}: ${s(v)}`).join('; ')}.` : ''}` : '',
    `${s(bible.era)}, ${s(bible.place)}.`, place ? `Place: ${s(place)}.` : '', STONE.test(`${shot.doing} ${shot.action}`) ? 'Every elephant, lion, god or face in the carving is a lifeless stone sculpture, cut out of the same grey rock as the wall, with chisel marks and stone eyes, not a living animal or person.' : '',
    !people.length && !s(shot.others) ? (/\bhands?\b|finger/i.test(`${shot.doing} ${shot.action}`) ? 'Only the one hand is seen, no other person, no crowd, the background is empty and out of focus.' : 'The place is completely empty and silent: not one person, no crowd, no workers.') : '', s(shot.light) ? `${s(shot.light)}.` : '', s(extra) ? `Important: ${named(extra)}.` : '', styleOf(shot)].filter(Boolean).join(' ');
}
// owner 2026-12-28 (long video): "ज़्यादा दौड़ के left right हिल रहा है वैसा ना हो" → life comes from the people, the camera is calm
export const CAMERA = 'Camera on a heavy tripod: perfectly steady and calm, no shake, no handheld, no panning, no sideways movement, no fast zoom, at most an extremely slow gentle push forward. ' +
  'The people are fully alive: they breathe, blink, shift their weight, finish their movements with real effort.';
// camera moves a writer slipped in are taken out by code
export const calm = t => s(t).split(/(?<=[.;,])\s+|\s+(?=while (?:the )?camera|as (?:the )?camera)/i).filter(x => !/camera|\bpans?\b|\bpanning|zoom|push-?in|crane|dolly|tracking|aerial flight|orbit|tilt/i.test(x)).join(' ').replace(/[,;]\s*$/, '');
// owner 2026-12-28 "वीडियो को जितना ज़्यादा सिनेमैटिक बना सके": for Agnes Video 2.5 every shot is written like a film shot, in the order of its guide
// (subject → action with effort and reaction → one heavy slow camera move → light → sound → what must stay). Still no swinging from side to side.
export const CAMS = {
  push: 'heavy slow cinematic push-in towards the subject, ending closer and more intense',
  rise: 'majestic slow crane rise that reveals how enormous the place is',
  pull: 'slow powerful pull-back that reveals the huge scale around the subject',
  follow: 'smooth tracking directly in front of or behind the walking person at walking pace, deep parallax',
  low: 'low heroic angle close to the ground, barely creeping forward',
  still: 'locked-off camera, all the energy is in the scene itself',
};
export function cineOf(bible, shot) {
  if (shot.host) return `Premium documentary film scene, present day. The old historian at his desk: ${s(shot.doing)}. ${calm(shot.action) || calm(shot.moves)}. He breathes, blinks, his hands move with meaning, the lamp flame flickers, dust floats in the light. Camera: ${CAMS.push}. ` +
    'Warm lamp light, deep shadows, shallow depth of field, 35 mm film look. Sound: quiet room, paper, soft clock. His face, glasses, hair, clothes and the room stay exactly as in the first frame. No music, no speech, no text.';
  if (NOBODY.test(shot.others || '')) shot = { ...shot, others: '' };
  const people = castOf(bible, shot).map(c => `the ${c.age}-year-old ${c.sex} (${s(c.rank)})`).join(' and ');
  return `${is3d(shot) ? 'Big-budget 3D animated feature film scene' : 'Epic live-action historical feature film scene'}, ${s(bible.era)}, ${s(bible.place)}. ${[people, s(shot.others)].filter(Boolean).join(', ')}: ${s(shot.doing)}. ` +
    `${calm(shot.action) || calm(shot.moves)}. ${shot.line ? 'The person speaks with strong feeling, clear natural lip movement, expressive eyes and hands. ' : ''}` +
    'Real weight, momentum and effort: bodies wind up, strike or step, recoil and breathe; cloth, hair and dust react; everybody in the background keeps working and moving on their own. ' +
    `Camera: ${CAMS[shot.cam] || CAMS.push}, one single continuous take, smooth and heavy, no shake, no swinging sideways. ${s(shot.light)}, dramatic rim light, volumetric dust and sun rays, shallow depth of field, rich film colours. ` +
    `Sound: ${s(shot.sound) || 'natural sounds of the place'}. ${shot.line ? '' : 'Nobody speaks. '}No music. Faces, clothes, every tool and the place keep exactly their shape and look from the first frame, nobody appears or vanishes, no text.`;
}
// the small model melts a hammer that is swung → there the people hold still for a breath and everything around them lives
export const STRIKE = /hammer|chisel|mallet|\b(axe|sword|spear|bow|strik|swing|hit|carv|fight|tool|dig|pick)/i;
// 2026-12-29: "the tools rest in their hands" made a raised arm come down and the hammer melted on the way → the arm and tool stay where the picture has them
export function calmMotionOf(bible, shot) {
  if (shot.host || !STRIKE.test(`${shot.doing} ${shot.action}`)) return motionOf(bible, shot);
  return motionOf(bible, { ...shot, doing: 'they hold still for one breath: every arm, hand and tool stays exactly where it is in the first frame, gripped firmly, a raised tool stays raised', moves: 'chests rise and fall with heavy breathing, eyes blink and look, heads turn a little, cloth and hair move in the wind, dust and light drift, people far behind keep walking' }).replace(', finish their movements with real effort', '');
}
export function motionOf(bible, shot) {
  if (NOBODY.test(shot.others || '')) shot = { ...shot, others: '' };
  const people = shot.host ? 'the old historian' : castOf(bible, shot).map(c => `the ${c.age}-year-old ${c.sex}`).join(' and ');
  return `${is3d(shot) ? 'High quality 3D animated feature film, sharp stable faces' : 'Real film footage'}${shot.host ? '' : `, ${s(bible.era)}`}. ${[people, s(shot.others)].filter(Boolean).join(', ')}: ${s(shot.doing)}. ${calm(shot.moves) ? calm(shot.moves) + '. ' : ''}` +
    (shot.line ? 'Clear natural lip movement while speaking, expressive face and hands. ' : 'Nobody speaks, mouths closed. ') + 'Slow calm natural movement, real weight, every tool and object keeps its exact shape, faces, clothes and place stay exactly as in the first frame, nobody appears or disappears, no text. ' + CAMERA;
}

// portraits first: right rank, sex, age, century; and nobody looks like somebody else of the same video
// a clean-shaven man of 23 came out as a boy of 14 (2026-12-28) → young men get a thin moustache in the picture and in the description
const grown = c => c.sex === 'man' && c.age >= 17 && c.age < 32 ? { ...c, face: s(c.face).replace(/clean[- ]?shaven|beardless/gi, 'thin moustache'), hair: s(c.hair).replace(/clean[- ]?shaven|beardless|no beard/gi, 'thin moustache') } : c;
export async function castPortraits(bible, dir, save = () => {}) {
  const made = [];
  const paint = async (c, extra = '') => {
    const p = `3D animated feature film. ${s(bible.era)}, ${s(bible.place)}. Costume portrait of one person: a ${c.age}-year-old ${c.age >= 17 && c.age < 32 ? `grown adult ${c.sex}, ${c.sex === 'woman' ? 'mature features' : 'strong jaw and neck, thin moustache, broad shoulders'}` : c.sex}, ${s(c.rank)}, ${s(c.face)}, ${s(c.hair)}, wearing ${s(c.dress)}. ` +
      `Looking just past the camera, calm, close portrait of only the head, neck, shoulders and upper chest, cut off above the elbows, no hands visible, exactly one person and nobody else, plain dark stone wall behind. ${isRoyal(c) ? royal(c) + '. ' : ''}${s(extra)}. ${env.AGNES_API_KEY ? PORTRAIT : FILM3D}`;
    await fluxRaw(p, c.ref, { width: 768, height: 768 });
  };
  bible.cast = bible.cast.map(c => c.checked ? c : grown(noTools(crowned(c))));
  for (const c of bible.cast) {
    c.ref = path.join(dir, `cast_${c.id}.jpg`);
    if (c.checked && fs.existsSync(c.ref)) continue;
    let extra = '';
    for (let k = 0; k < 3; k++) {
      await paint(c, extra);
      const v = await checkPortrait(c.ref, c, bible); note(`portrait ${c.id}`, v);
      if (v.ok) break; extra = v.fix;
    }
    c.checked = true; made.push(c); save();
  }
  if (made.length) for (let k = 0; k < 2; k++) {
    const pairs = await sameFaces(bible.cast);
    if (!pairs.length) break;
    for (const [a, b] of pairs) {
      log(`eye: ${a.id} and ${b.id} look like the same person → new face for ${b.id}`);
      b.face = `${k ? 'broad square face, flat wide nose, small eyes' : 'long narrow face, high cheekbones, sharp hooked nose'}, ${/dark|brown|fair|wheat/i.exec(b.face)?.[0] || 'dark brown'} skin`;
      await paint(b, 'an unusual, memorable face');
    }
  }
}

// makes one shot's picture, has it checked, makes it again with the correction (at most 3 pictures), keeps the best one
export async function paintShot(bible, shot, file) {
  const people = shot.host ? [{ ...HOST, ref: bible.hostRef }] : castOf(bible, shot);
  // small people in a crowd: a portrait makes klein put that person big in the middle, posing → no portrait there
  const small = ['close detail', 'very wide'].includes(shot.size) || (shot.size === 'wide' && !!s(shot.others));
  // Agnes keeps a small person small, so there the portraits go along in every size but hands and objects
  const agnes = !!env.AGNES_API_KEY, refs = !agnes && small ? [] : people.map(c => c.ref).filter(f => f && fs.existsSync(f));
  let best = null, extra = '';
  for (let k = 0; k < 3; k++) {
    const f = file.replace(/\.jpg$/, `_try${k}.jpg`);
    // last try: a wrong century is worse than a plainer picture → the same place and work without the detailed extras
    await fluxRaw((agnes ? agnesPrompt : promptOf)(bible, shot, extra), f, { width: 1344, height: 768, refs });
    const v = await checkShot(f, { shot, people: small ? [] : people, bible: shot.host ? HOST_WORLD : bible, wants: wantsOf(bible, shot), anim: is3d(shot), place: shot.host ? '' : bible.places.find(p => p.id === shot.place)?.look || s(shot.place) });
    note(path.basename(file), v);
    if (!best || v.score < best.score) best = { ...v, f };
    if (v.ok) break; extra = v.fix;
  }
  fs.copyFileSync(best.f, file);
  for (let k = 0; k < 3; k++) fs.rmSync(file.replace(/\.jpg$/, `_try${k}.jpg`), { force: true });
  return { score: best.score, bad: best.bad || [], problems: best.problems, focus: best.focus ?? 50 };
}

// thumbnail picture: the hero's big bright face on one side, the thing the video is about on the other, empty sky on top for the text
// the subject alone for the "big" thumbnail (2026-12-29): the hero is cut out and set in front of it
export function subjectPrompt(bible, subject) {
  return `${s(bible.era)}, ${s(bible.place)}. Photo-real wide establishing view, tack sharp, bright midday sun, rich true colours: ${s(subject)}. ` +
    'The main subject stands large and complete slightly right of the middle, its top well inside the picture, with clear light blue sky as a wide band above it. No person near the camera. One single full-frame picture without any letters or signs.';
}
export function thumbPrompt(bible, hero, subject, side = 'left') {
  const o = side === 'left' ? 'right' : 'left';
  return `${s(bible.era)}, ${s(bible.place)}. Key art of a premium 3D animated feature film, tack sharp, bright warm golden light, rich colours. ` +
    `Close head-and-shoulders view in the ${side} third: the person of the reference image, face as tall as 40 percent of the picture, top of the head at one third of the picture height, a ${hero.age}-year-old ${hero.sex}, ${s(hero.rank)}, ${s(hero.face)}, ${s(hero.hair)}, wearing ${s(hero.dress)}, ` +
    `brightly lit intense face, eyes looking up to the ${o}, plenty of empty air above the head. ${o} two thirds, far behind: ${s(subject)}. Every small figure back there is dressed like this: ${s(Object.entries(bible.dress).find(([k]) => /labour|worker|common|mason|craft|artisan|villag|farmer/i.test(k))?.[1] || 'bare chest, plain unstitched cotton cloth around the waist, cloth turban, barefoot')}. ` +
    'The skin of the face is clean and even. Above everything a wide band of plain dark smoky golden sky. Expressive glossy eyes, soft skin with subsurface scattering, groomed hair and beard, real-looking stone and gold. One single full-frame picture, blank sky without any letters.';
}
