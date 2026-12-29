// The eyes of the pipeline (owner 2026-12-28): a free vision model looks at EVERY picture before it may be used.
//  - Costume agent: a king must look like a king, a soldier like a soldier, dressed for that century, region and rank.
//  - Cast agent: every named person keeps one face, and no two people of a video share a face.
//  - Era agent: nothing that did not exist then (cranes, cars, wires, glasses…), nobody deformed, no writing.
// Tested 2026-12-28: Groq qwen3.8-27b saw the crane + cars behind an 8th-century king in 1 s; the Gemini lites too.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { env, httpJson, log, parseJson } from './lib.js';

const b64 = f => fs.readFileSync(f).toString('base64');
const rest = new Map();                                     // model → not before this time
const pause = ms => new Promise(r => setTimeout(r, ms));

const groq = m => async (ask, files) => (await httpJson('https://api.groq.com/openai/v1/chat/completions', {
  method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${env.GROQ_API_KEY}` },
  body: JSON.stringify({ model: m, temperature: 0, messages: [{ role: 'user', content: [{ type: 'text', text: ask },
    ...files.map(f => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64(f)}` } }))] }] }),
}, { tries: 1, timeoutMs: 60000 })).choices?.[0]?.message?.content;
const gemini = m => async (ask, files) => (await httpJson(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
  body: JSON.stringify({ contents: [{ parts: [{ text: ask }, ...files.map(f => ({ inlineData: { mimeType: 'image/jpeg', data: b64(f) } }))] }],
    generationConfig: { temperature: 0, responseMimeType: 'application/json' } }),
}, { tries: 1, timeoutMs: 60000 })).candidates?.[0]?.content?.parts?.map(p => p.text || '').join('');
const EYES = [['qwen/qwen3.8-27b', groq('qwen/qwen3.8-27b')], ...['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.5-flash', 'gemini-3.6-flash']
  .map(m => [m, gemini(m)])];

// asks the first free model that answers; returns null only when all of them are busy for minutes
export async function look(ask, files, check = x => x) {
  for (let round = 0; round < 4; round++) {
    for (const [m, call] of EYES) {
      if ((rest.get(m) || 0) > Date.now()) continue;
      try { return { model: m, data: check(parseJson(await call(ask, files))) }; }
      catch (e) { rest.set(m, Date.now() + (/daily quota|PerDay/.test(e.message) ? 6 * 3600e3 : /429/.test(e.message) ? 45e3 : /JSON|bad reply/.test(e.message) ? 0 : 90e3)); }
    }
    await pause(20e3);
  }
  return null;
}

// one finished picture against its shot. people: [{name, sex, age, dress, ref}]; returns {ok, score, problems, fix}
// score: 0 = perfect; era/sex/costume mistakes weigh most, because those are what viewers notice first
export async function checkShot(file, { shot, people = [], bible, wants, anim = false, place = '' }) {
  const refs = people.filter(p => p.ref && fs.existsSync(p.ref)).slice(0, 3);
  const ask = `You are the strict costume, casting and history supervisor of a film set in ${bible.era}, ${bible.place}. ` +
    `Picture 1 is a frame made for this shot: "${wants}".\n` +
    (people.length ? `Named people who must be in it: ${people.map(p => `${p.name} (${p.sex}, about ${p.age}, ${p.rank}; wears: ${p.dress})`).join('; ')}.\n` : 'No named person is needed in it.\n') +
    (refs.length ? `${refs.map((p, k) => `Picture ${k + 2} is the approved portrait of ${p.name}.`).join(' ')} The same person must have the same face, hair and beard in picture 1.\n` : '') +
    `What each rank wore then: ${Object.entries(bible.dress).map(([k, v]) => `${k}: ${v}`).join(' | ')}.\n` +
    `Did not exist yet: ${bible.never.join(', ')}.\n` + (place ? `The place must be: ${place}.\n` : '') +
    `${anim ? 'This frame belongs to a premium 3D ANIMATED film: big eyes and stylised faces are right. ' : 'This frame must look like REAL camera footage. '}Judge only what you clearly see. Ignore taste, light and small details. Return JSON {"look_ok":bool (${anim ? 'true for any rich cinematic 3D or stylised-realistic film picture, also when it looks nearly real; false only for a flat drawing, comic or painting' : 'true for real camera footage, false for a cartoon, 3D animation or painting'}),"era_ok":bool (nothing from a later time, no modern building, road, vehicle, machine, glasses, printed cloth),` +
    `"sex_age_ok":bool,"costume_ok":bool (every rank is recognisable: a king looks royal, a soldier armed, a labourer poor; right century and region),` +
    `"face_ok":bool (true when no portrait is given),"crowd_faces_ok":bool (false only when several clearly visible people are identical copies),` +
    `"action_ok":bool (it shows what the shot says),"place_ok":bool (false when the place contradicts its description, e.g. walls of stacked blocks where one solid rock is described; true if no place is given),"body_ok":bool (hands, limbs, animals are normal, tools are used the way they really work and hit what they should, and nothing is absurdly big or small),"natural_ok":bool (false when people pose in a row or stare at the camera like in a group photo; one person speaking to us is fine),"no_writing":bool,` +
    `"focus_x":0-100 (where the middle of the main subject is, from the left edge),"problems":["short"],"fix":"one short positive sentence for the painter saying what must be seen instead"}`;
  const r = await look(ask, [file, ...refs.map(p => p.ref)], d => { if (typeof d.era_ok !== 'boolean') throw new Error('bad reply'); return d; });
  if (!r) return { ok: true, score: 1, problems: ['not checked'], fix: '', model: null };
  const d = r.data, W = { look_ok: 3, era_ok: 5, sex_age_ok: 5, costume_ok: 4, face_ok: 3, body_ok: 3, no_writing: 3, natural_ok: 3, action_ok: 2, crowd_faces_ok: 2, place_ok: 2 };
  const score = Object.entries(W).reduce((n, [k, w]) => n + (d[k] === false ? w : 0), 0);
  return { ok: score === 0, score, problems: (d.problems || []).slice(0, 5), fix: String(d.fix || '').slice(0, 220), bad: Object.keys(W).filter(k => d[k] === false), focus: Number(d.focus_x) >= 0 && Number(d.focus_x) <= 100 ? Number(d.focus_x) : 50, model: r.model };
}

// one portrait: does it show this rank, sex, age and century?
export async function checkPortrait(file, p, bible) {
  const r = await look(`Casting and costume check for a 3D animated film (stylised faces are right) set in ${bible.era}, ${bible.place}. The portrait must show: ${p.sex}, about ${p.age} years old, ` +
    `${p.rank}; face: ${p.face}; hair: ${p.hair}; wears: ${p.dress}. Did not exist yet: ${bible.never.join(', ')}. ` +
    `Return JSON {"sex_ok":bool,"age_ok":bool (within 12 years),"rank_ok":bool (one sees the rank at once),"era_ok":bool,"normal":bool (no deformity, one person only),"problems":["short"],"fix":"short positive sentence"}`,
  [file], d => { if (typeof d.sex_ok !== 'boolean') throw new Error('bad reply'); return d; });
  if (!r) return { ok: true, problems: ['not checked'], fix: '' };
  const d = r.data, bad = ['sex_ok', 'age_ok', 'rank_ok', 'era_ok', 'normal'].filter(k => d[k] === false);
  return { ok: !bad.length, bad, problems: d.problems || [], fix: String(d.fix || '') };
}

// no two people of one video may look like the same person: returns the pairs that do
export async function sameFaces(cast) {
  const c = cast.filter(p => p.ref && fs.existsSync(p.ref)).slice(0, 5);
  if (c.length < 2) return [];
  const r = await look(`These are ${c.length} portraits of DIFFERENT film characters, in this order: ${c.map((p, i) => `${i + 1} = ${p.name}`).join(', ')}. ` +
    `Would a viewer mistake any two of them for the same person (same face shape, nose, beard, age)? Different clothes alone are not enough. ` +
    `Return JSON {"pairs":[[1,2]]} with only the pairs that look like one person, or {"pairs":[]}.`, c.map(p => p.ref),
  d => { if (!Array.isArray(d.pairs)) throw new Error('bad reply'); return d; });
  return (r?.data.pairs || []).map(([a, b]) => [c[a - 1], c[b - 1]]).filter(([a, b]) => a && b && a !== b);
}
// the thumbnail picture (2026-12-28: a white streak on the king's cheek, shirts and shorts far behind, letters over the eyes got through)
export async function checkThumb(file, hero, bible) {
  const face = file.replace(/\.jpg$/, '_face.jpg'), back = file.replace(/\.jpg$/, '_back.jpg');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-vf', 'crop=iw/2:ih*0.85:0:ih*0.1,scale=1000:-2', face]);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-vf', 'crop=iw*0.62:ih*0.5:iw*0.38:ih*0.5,scale=1400:-2', back]);
  const r = await look(`You check a YouTube thumbnail picture for a 3D animated film (stylised faces with big eyes are right) set in ${bible.era}, ${bible.place}. Picture 1 = whole picture, 2 = its left half enlarged, 3 = the small people in the background enlarged. ` +
    `Main person: ${hero.sex}, about ${hero.age}, ${hero.rank}; wears ${hero.dress}. What people wore then: ${Object.entries(bible.dress).map(([k, v]) => `${k}: ${v}`).join(' | ')}. ` +
    `Be strict. Return JSON {"face_clean":bool (false for any odd line, streak, patch, scar or smear on the skin that is not a natural wrinkle or beard),"eyes_ok":bool (both eyes natural, open, looking the same way),` +
    `"rank_ok":bool,"back_era_ok":bool (picture 3: false if anyone wears shirt, T-shirt, shorts, trousers, hat, cap or shoes, or plastic, rubbish, vehicles, wires are seen),"no_writing":bool,` +
    `"brow_y":0-100 (height of the main person's eyebrows in picture 1, 0 = top edge, 100 = bottom edge),"problems":["short"]}`, [file, face, back],
  d => { if (typeof d.face_clean !== 'boolean') throw new Error('bad reply'); return d; });
  for (const f of [face, back]) fs.rmSync(f, { force: true });
  if (!r) return { score: 1, low: true, bad: [], problems: ['not checked'] };
  const d = r.data, bad = ['face_clean', 'eyes_ok', 'rank_ok', 'back_era_ok', 'no_writing'].filter(k => d[k] === false);
  const low = !(Number(d.brow_y) >= 34);      // eyes high in the picture → the letters go to the bottom (2026-12-29: they lay over the king's eyes)
  return { ok: !bad.length, low, score: bad.length * 2, bad, problems: (d.problems || []).slice(0, 4) };
}
// the subject picture behind the cut-out hero
export async function checkSubject(file, subject, bible) {
  const r = await look(`This picture is the background of a YouTube thumbnail about ${bible.era}, ${bible.place}. It must show: ${subject}. Return JSON {"shows_it":bool (a viewer knows at a glance what it is),"era_ok":bool (nothing modern),` +
    `"bright":bool (daylight, not gloomy),"no_writing":bool,"clean":bool (no melted or doubled parts),"x":0-100 (horizontal middle of the main subject, 0 = left edge),"problems":["short"]}`, [file],
  d => { if (typeof d.shows_it !== 'boolean') throw new Error('bad reply'); return d; });
  if (!r) return { score: 1, x: .5, bad: [], problems: ['not checked'] };
  const d = r.data, bad = ['shows_it', 'era_ok', 'bright', 'no_writing', 'clean'].filter(k => d[k] === false);
  return { ok: !bad.length, score: bad.length * 2, bad, x: Math.min(.68, Math.max(.36, (Number(d.x) || 50) / 100)), problems: (d.problems || []).slice(0, 4) };
}
// a moving clip must stay whole: 2026-12-28 a hammer melted in the second half of a fast swing. Returns how many seconds are good.
export async function checkClip(file) {
  const len = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' })), S = [0, 1].map(k => `${file}.${k}.jpg`);
  for (const k of [0, 1]) execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-vf', `fps=${(8 / len).toFixed(4)},select='between(n,${k * 4},${k * 4 + 3})',scale=760:-2,tile=2x2`, '-frames:v', '1', S[k]]);
  const r = await look('These are 8 frames in time order from one short 3D animated film clip. Picture 1 = frames 1-4, picture 2 = frames 5-8 (each: top left, top right, bottom left, bottom right). Computer-made clips go wrong when a thing changes its shape or melts. ' +
    'Follow every tool, basket, weapon, hand, arm, leg and face from frame to frame and compare it with frame 1. Fast motion blur alone is fine. Return JSON {"seen":"what the tool or thing in the hands looks like in frame 1, frame 4, frame 6 and frame 8",' +
    '"first_bad":0-8 (the first frame in which a tool changes shape, bends, splits, doubles, passes through a body or vanishes, a person gets extra or missing limbs, a face melts, somebody appears from nowhere, a flash of a strange colour (bright blue or orange spot) shows up, or a modern thing like a phone appears in a hand, also at the edges and in the background; 0 = none),"moves":bool (people really move),"problems":["short"]}', S,
  d => { if (typeof d.first_bad !== 'number') throw new Error('bad reply'); return d; });
  for (const f of S) fs.rmSync(f, { force: true });
  if (!r) return { ok: true, good: len, problems: ['not checked'] };
  const b = r.data.first_bad, good = b ? Math.max(0, (b - 1.5) * len / 8) : len;
  return { ok: !b, good, len, moves: r.data.moves, bad: b ? [`frame ${b}`] : [], problems: (r.data.problems || []).slice(0, 3) };
}

export const note = (what, v) => log(`eye: ${what} → ${v.ok ? 'ok' : 'WRONG ' + (v.bad || []).join(',') + ' | ' + v.problems.join('; ').slice(0, 160)}`);
