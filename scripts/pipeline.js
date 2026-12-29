// Forgotten Gathas pipeline. One call advances the current video as far as it can and saves progress:
// competitor topic → Hindi history documentary script (fact-checked) → voice → images (quota-aware, resumes next run)
// → maps → motion graphics → thumbnail → render → preflight → 4 Shorts → queue in Google Drive.
// Usage: node scripts/pipeline.js [run|status] [--topic "..."] [--dry]   (dry = everything except the upload)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, env, log, tts, TTS_MODELS, fluxRaw } from './lib.js';
import { makeThumb } from './thumb.js';
import { makeBigThumb } from './thumb_big.js';
import { EMOJI } from './emoji.js';
import { makeBible, makeShots, castPortraits, paintShot, promptOf, motionOf, calmMotionOf, STRIKE as STRIKES, NOBODY, cineOf, subjectPrompt, castByName } from './director.js';
import { checkSubject, checkClip, note } from './eye.js';
import { sayLine, talkClips } from './talk.js';
import { renderFilm, dur } from './film.js';
import { musicBed } from './music.js';
import { searchedFor } from './viral.js';
import { motionStage } from './motion.js';
import { researchTrends, pickTopic, nextFormat } from './trends.js';

// Charon ≈180 Hindi words/min → 3,000 words ≈ 17 min (owner: 15-20 min)
const WORDS = Number(env.FILM_WORDS || 1700);
import { competitorDemand } from './competitors.js';
import { makeShorts } from './shorts.js';
import { writeLongScript } from './long_script.js';
import { preflight } from './render.js';
import { folder, list, uploadFile, QUEUE } from './drive.js';
import { makeKit, readyState } from './kit.js';
import { spokenHindi } from './hindi_numbers.js';

const args = process.argv.slice(2);
const DRY = args.includes('--dry'), T0 = Date.now();
const forcedTopic = args.includes('--topic') ? args[args.indexOf('--topic') + 1] : null;
const STATE = path.join(ROOT, 'state');
const RUNS = path.join(ROOT, 'runs');
fs.mkdirSync(STATE, { recursive: true }); fs.mkdirSync(RUNS, { recursive: true });
const rj = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const wj = (f, o) => { fs.writeFileSync(f + '.tmp', JSON.stringify(o, null, 2)); fs.renameSync(f + '.tmp', f); };
const flag = (k, d = 'false') => String(env[k] ?? d).toLowerCase() === 'true';
const IMAGES_PER_RUN = Number(env.IMAGES_PER_RUN || (env.AGNES_API_KEY ? 200 : 70));   // Agnes has no daily count
const VOICE = env.VOICE || 'Algenib';   // owner 2026-11-13: Algenib, louder, no static

function currentRun() {
  const dirs = fs.readdirSync(RUNS).filter(d => fs.existsSync(path.join(RUNS, d, 'state.json'))).sort();
  for (const d of dirs) { const s = rj(path.join(RUNS, d, 'state.json')); if (s.stage !== 'done') return { dir: path.join(RUNS, d), s }; }
  return null;
}
const save = r => { wj(path.join(r.dir, 'state.json'), r.s);
  // where the film stands, for the owner's status page (state/ is committed after every run)
  if (process.env.GITHUB_ACTIONS) try { wj(path.join(STATE, 'progress.json'), { run: r.s.id, stage: r.s.stage, title: r.s.script?.pack?.title || r.s.topic?.title || '', at: new Date().toISOString() }); } catch {} };

const BUFFER = Number(env.BUFFER_TARGET || 4);   // ready videos to keep waiting in Drive

// the writer's coordinates are only believed when the map (OpenStreetMap search) finds the same place there
async function geoCheck(g) {
  const d = await (await fetch('https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ q: g.name, format: 'json', limit: '1' }), { headers: { 'user-agent': 'history-video-bot/1.0' }, signal: AbortSignal.timeout(20000) })).json();
  if (!d[0]) { log('place not found on the map:', g.name); return null; }
  const lat = Number(d[0].lat), lon = Number(d[0].lon); if (Math.hypot(lat - g.lat, lon - g.lon) > 0.6) log('writer had other coordinates for', g.name, g.lat, g.lon, '→ map:', lat, lon);
  return { lat, lon };
}

async function step(r) {
  const { dir, s } = r;
  const scenes = () => s.script.chapters.flatMap((c, ci) => c.scenes.map((sc, si) => ({ ...sc, ci, si, chapterTitle: si === 0 && ci > 0 ? c.name : null })));
  const n3 = i => String(i).padStart(3, '0');
  // every shot of the film in order, with its files
  const shots = () => { let k = 0; return scenes().flatMap((x, i) => (x.shots || []).map((h, j) => ({ h, i, j, x, n: k, img: path.join(dir, `img${n3(k)}.jpg`), mot: path.join(dir, `mot${n3(k++)}.mp4`) }))); };

  // a script gone over by hand (state/scripts/<run id>.json) replaces the machine's text; cast and places stay, everything that hangs on the words is made again
  const hand = rj(path.join(STATE, 'scripts', s.id + '.json'), null);
  if (hand && s.script && s.scriptV !== hand.v && ['direct', 'voice', 'images', 'motion'].includes(s.stage)) {
    log('script improved by hand, version', hand.v, '→ shots, pictures and voice are made again');
    s.script.chapters = hand.chapters; Object.assign(s.script.pack, hand.pack || {}); s.scriptV = hand.v; s.stage = 'direct'; if (s.dirV !== 2) s.bible = null;
    for (const k of ['chunks', 'ttsModel', 'voiceSeconds', 'agnesRuns']) delete s[k];
    for (const f of fs.readdirSync(dir)) if (/^(chunk|cut|vo|say|img|mot)\d/.test(f) || /^(agnes|hf|cpu)\.json$/.test(f)) fs.rmSync(path.join(dir, f));
    wj(path.join(dir, 'script.json'), s.script); save(r);
  }

  if (s.stage === 'script') {
    log('writing script:', s.topic.topic);
    try { s.script = await writeLongScript(s.topic, path.join(dir, 'script_parts.json'), { words: WORDS }); }
    catch (e) { if (e.wait) { log('the good writers are busy or used up → script continues next run'); return 'waiting'; } throw e; }
    wj(path.join(dir, 'script.json'), s.script);
    s.stage = 'direct'; save(r);
  }
  // director: one bible (era, dress of every rank, cast, places) for the whole film, then the shots of every scene
  // a run started before the rebuild (2026-12-28) has no director data: the old look must not go out any more
  if (!['script', 'direct', 'done'].includes(s.stage) && !s.bible) { log('old-style run dropped:', s.id); s.stage = 'done'; s.dropped = 'old look, rebuild 2026-12-28'; save(r); return 'dropped'; }
  // planned by the old, weak director and nothing painted yet → plan it again with the strong one (script and narrator stay)
  if (['voice', 'images'].includes(s.stage) && s.dirV !== 2 && !fs.readdirSync(dir).some(f => /^(img|cast_)/.test(f))) {
    log('film is planned again by the strong director'); s.bible = null; s.stage = 'direct';
    for (const c of s.script.chapters) { c.directed = false; for (const x of c.scenes) delete x.shots; }
    for (const f of fs.readdirSync(dir)) if (/^say\d+\.wav$/.test(f)) fs.rmSync(path.join(dir, f)); save(r);
  }
  if (s.stage === 'direct') try {
    s.dirV = 2;
    if (!s.bible) { s.bible = await makeBible(s.topic, s.script); save(r); }
    let prev = '';
    for (const [ci, c] of s.script.chapters.entries()) {
      for (const x of c.scenes) if (x.speaker && !castByName(s.bible, x.speaker)) { log('speaker not in the cast → narrator:', x.speaker); x.speaker = null; }
      if (!c.directed) { const list = await makeShots(s.bible, c, ci, prev); c.scenes.forEach((x, i) => { x.shots = list[i]; }); c.directed = true; save(r); }
      prev = c.scenes.at(-1).shots.at(-1).doing || '';
    }
    log('director:', shots().length, 'shots,', scenes().filter(x => x.speaker).length, 'spoken lines');
    s.stage = 'voice'; save(r);
  } catch (e) { if (e.wait) { save(r); log('the good directors are busy or used up → planning continues next run'); return 'waiting'; } throw e; }
  if (s.stage === 'voice') {
    const sc = scenes();
    // chunks of whole scenes, ≤600 words, may span chapters (10 TTS requests/day on the free tier → ~5 per video)
    if (!s.chunks) {
      s.chunks = [];
      let cur = null;
      sc.forEach((x, i) => {
        if (x.speaker) return;                       // spoken by the person himself in his clip
        const w = x.text.split(/\s+/).length;
        if (!cur || cur.words + w > 600) { cur = { ci: x.ci, scenes: [], words: 0 }; s.chunks.push(cur); }
        cur.scenes.push(i); cur.words += w;
      });
      save(r);
    }
    for (const [k, ch] of s.chunks.entries()) {
      const wavF = path.join(dir, `chunk${String(k).padStart(2, '0')}.wav`);
      if (fs.existsSync(wavF)) continue;
      try {
        // one model for the whole video: the first chunk picks it, the rest must use the same one
        const res = await tts(ch.scenes.map(i => spokenHindi(sc[i].text)).join('\n\n'), wavF, { voice: VOICE, models: s.ttsModel ? [s.ttsModel] : TTS_MODELS });
        if (!s.ttsModel) { s.ttsModel = res.model; }
        // owner 2026-11-13: a slightly faster speech rate (VOICE_TEMPO, default 1.08 = 8% faster, pitch unchanged)
        const tempo = Number(env.VOICE_TEMPO || 1.08);
        if (tempo !== 1) {
          execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', wavF, '-af', `atempo=${tempo}`, '-ar', '24000', '-ac', '1', wavF + '.t.wav']);
          fs.renameSync(wavF + '.t.wav', wavF);
        }
        log(`voice chunk ${k + 1}/${s.chunks.length}: ${res.seconds.toFixed(0)} s (${res.model})`); save(r);
      } catch (e) {
        if (e.quota) { log(`TTS daily free quota used (${s.ttsModel || 'all models'}) → voice continues next run`); save(r); return 'waiting'; }
        throw e;
      }
    }
    // cut every chunk into scene clips at the silences between scenes (Whisper word timings)
    for (const [k, ch] of s.chunks.entries()) {
      const first = path.join(dir, `vo${String(ch.scenes[0]).padStart(3, '0')}.wav`);
      if (fs.existsSync(first)) continue;
      const list = path.join(dir, `chunk${k}.json`), tmpPrefix = path.join(dir, `cut${k}_`);
      fs.writeFileSync(list, JSON.stringify(ch.scenes.map(i => spokenHindi(sc[i].text))));
      const out = execFileSync('python', ['-I', path.join(ROOT, 'scripts', 'align.py'), path.join(dir, `chunk${String(k).padStart(2, '0')}.wav`), list, tmpPrefix]).toString();
      log(`aligned chunk ${k + 1}: ${out.trim().slice(0, 120)}`);
      ch.scenes.forEach((i, j) => fs.renameSync(`${tmpPrefix}${String(j).padStart(3, '0')}.wav`, path.join(dir, `vo${String(i).padStart(3, '0')}.wav`)));
    }
    // the people of the story say their lines in their own voices
    try { for (const [i, x] of sc.entries()) if (x.speaker) await sayLine(s.bible, x.speaker, spokenHindi(x.text), path.join(dir, `say${n3(i)}.wav`)); }
    catch (e) { if (e.quota) { log('TTS free quota used → spoken lines continue next run'); save(r); return 'waiting'; } throw e; }
    s.voiceSeconds = sc.reduce((a, x, i) => a + (x.speaker ? dur(path.join(dir, `say${n3(i)}.wav`)) + 0.3 : dur(path.join(dir, `vo${n3(i)}.wav`))), 0);
    log('voice', (s.voiceSeconds / 60).toFixed(1), 'min');
    s.stage = 'images'; save(r);
  }
  // pictures: cast portraits → every shot, each one looked at by the costume/face/era agent and made again when wrong
  // 2026-12-28: crowds stood in rows, heroes copied their portrait → everything without a clip yet is painted again with agnesPrompt
  if (s.stage === 'images' && env.AGNES_API_KEY && s.picV !== 2) {
    if (s.eye) for (const f of fs.readdirSync(dir)) if (/^(img\d|thumb)/.test(f)) fs.rmSync(path.join(dir, f));
    // portraits stay (the owner likes the kings), only those with a tool or scroll in the hand are painted again
    for (const c of s.bible.cast) if (/chisel|mallet|hammer|scroll|plate/i.test(c.dress)) c.checked = false;
    s.eye = {}; s.picV = 2; save(r);
  }
  // corrections by hand: state/redo/<run id>.json {v, places: [...], shots: {number: {changed fields}}} → only these pictures (and their clips) are made again
  const redo = rj(path.join(STATE, 'redo', `${s.id}.json`), null);
  if (redo && redo.v > (s.redoV || 0) && ['images', 'motion'].includes(s.stage)) {
    for (const p of redo.places || []) { const old = s.bible.places.find(q => q.id === p.id); if (old) Object.assign(old, p); else s.bible.places.push(p); }
    const all = shots(); let n = 0;
    for (const [k, change] of Object.entries(redo.shots)) { const x = all[k]; if (!x) continue; Object.assign(x.x.shots[x.j], change); n++;
      for (const f of [x.img, x.mot, x.mot.replace(/\.mp4$/, '_base.mp4')]) fs.rmSync(f, { force: true }); if (s.eye) delete s.eye[k]; if (s.clipEye) delete s.clipEye[k]; }
    s.redoV = redo.v; s.stage = 'images'; save(r); log('corrections:', n, 'pictures are made again');
  }
  if (s.stage === 'images') {
    const quota = e => e.quota || /4006|daily free|allocation/i.test(e.message);
    try { await castPortraits(s.bible, dir, () => save(r)); } catch (e) { save(r); if (quota(e)) { log('picture quota used up → continues next run'); return 'waiting'; } throw e; }
    s.bible.hostRef = path.join(ROOT, 'assets', 'host.jpg'); s.eye ||= {}; save(r);
    const todo = shots().filter(x => !fs.existsSync(x.img)); let made = 0, stop = false, bad = 0;
    // the opening first: it decides whether people stay
    await Promise.all([0, 1, 2].map(async () => { for (;;) {
      const x = todo[0]; if (!x || stop || made >= IMAGES_PER_RUN) return; todo.shift();
      try { s.eye[x.n] = await paintShot(s.bible, x.h, x.img); made++; save(r); }
      catch (e) { if (quota(e)) stop = true; else if (++bad > 25) throw e; log('picture', x.n, 'failed:', e.message.slice(0, 140)); }
    } }));
    const left = shots().filter(x => !fs.existsSync(x.img)).length;
    log(`pictures made ${made}, left ${left}${stop ? ' (free quota used up, continues next run)' : ''} | clean: ${Object.values(s.eye).filter(e => !e.score).length}/${Object.keys(s.eye).length}`);
    if (left) return 'waiting';
    // thumbnail picture: hero's big face + the subject, checked for writing in the picture
    const bg = path.join(dir, 'thumb_bg.jpg');
    if (!fs.existsSync(bg)) {
      const hero = castByName(s.bible, s.script.pack.thumb_hero) || s.bible.cast[0];
      try {
        // 2026-12-29 (owner): hero cut out of the approved portrait + the real subject in bright daylight behind (thumb_big.js); up to 4 tries, the best stays
        let best = null;
        for (let t = 0; t < 4 && !(best?.score === 0); t++) {
          const f = path.join(dir, `thumb_try${t}.jpg`);
          await fluxRaw(subjectPrompt(s.bible, s.script.pack.thumb_subject || s.bible.places[0].look), f, { width: 1344, height: 768 });
          const v = await checkSubject(f, s.script.pack.thumb_subject || s.bible.places[0].look, s.bible); note(`thumbnail try ${t + 1}`, v);
          if (!best || v.score < best.score) best = { ...v, f };
        }
        fs.copyFileSync(best.f, bg); s.thumbHero = hero.ref; s.thumbX = best.x;
      }
      catch (e) { if (quota(e)) { save(r); return 'waiting'; } throw e; }
    }
    s.stage = 'motion'; save(r);
  }
  // every shot becomes a moving clip on the free Kaggle GPU; long shots get a longer clip
  if (s.stage === 'motion') {
    const sc = scenes(), secs = x => x.x.speaker ? dur(path.join(dir, `say${n3(x.i)}.wav`)) : dur(path.join(dir, `vo${n3(x.i)}.wav`)) / x.x.shots.length;
    const jobs = shots().map(x => ({ name: `m${n3(x.n)}`, image: x.img, prompt: motionOf(s.bible, x.h), sound: x.h.sound, dialogue: x.h.line ? x.x.text : '', duration: secs(x) > 6.2 ? '6.5 s' : '5 s' }));
    // 1. free shared cards (Hugging Face, own account): the opening and the spoken lines first; 2. Kaggle; 3. the depth camera
    const HF_DAYS = Number(env.HF_DAYS ?? 1), list = shots().filter(x => !x.h.graphic);
    const clipOf = x => x.x.speaker ? x.mot.replace(/\.mp4$/, '_base.mp4') : x.mot, job = x => ({ image: x.img, prompt: motionOf(s.bible, x.h), seconds: secs(x), out: clipOf(x) });
    // the checking agent looks at every moving clip: a melted tool or a third arm never reaches the film (cut before it, or the still picture)
    s.clipEye ||= {};
    const inspect = async () => { const out = [];
      const todo = list.filter(x => s.clipEye[x.n] !== 'ok' && s.clipEye[x.n] !== 'cut' && fs.existsSync(clipOf(x)));
      await Promise.all([0, 1, 2, 3].map(async () => { for (let x; (x = todo.shift());) { const f = clipOf(x);      // four at a time (2026-12-29)
        const v = await checkClip(f), need = (x.x.speaker ? secs(x) + 0.35 : secs(x)) / 1.25; s.clipEye[x.n] = v.ok ? 'ok' : v.good >= need ? 'cut' : 'out'; note(`clip ${x.n} (${s.clipEye[x.n]})`, v);
        if (!v.ok) { const old = f.replace(/\.mp4$/, '.bad.mp4'); fs.renameSync(f, old); if (v.good >= need) execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', old, '-t', v.good.toFixed(3), '-c:v', 'libx264', '-crf', '14', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f]); else out.push(x); }
        save(r); } })); return out; };
    // 2026-12-29 (owner: "बहुत slow काम हो रहा है"): the free film queue gives about ONE clip an hour, so all clips are made at the same time on many plain cloud
    // machines (job "clips" in video.yml), while one more machine knocks at the film queue for the strongest shots. This run only writes the list and checks what came back.
    if (process.env.GITHUB_ACTIONS && env.FARM !== 'false' && !s.farmDone) {
      const farm = path.join(ROOT, 'runs', 'farm.json'), inbox = path.join(dir, 'agnes'); fs.rmSync(farm, { force: true }); s.best ||= {};
      if (process.env.FARM_BACK === '1') s.farmRuns = (s.farmRuns || 0) + 1;
      await inspect();
      for (const x of list) { const f = path.join(inbox, path.basename(clipOf(x))); if (!fs.existsSync(f)) continue;      // a film-queue clip replaces the simpler one only when it is clean
        const v = await checkClip(f); note(`film clip ${x.n}`, v); if (v.ok) { fs.renameSync(f, clipOf(x)); s.best[x.n] = 1; s.clipEye[x.n] = 'ok'; } else fs.rmSync(f); save(r); }
      const talk = x => !!x.x.speaker, hard = x => STRIKES.test(`${x.h.doing} ${x.h.action}`), first = xs => [...xs.filter(x => x.n < 14), ...xs.filter(x => x.n >= 14)];
      const missing = list.filter(x => !talk(x) && !fs.existsSync(clipOf(x))), round = s.farmRuns || 0;
      log(`moving shots: ${list.filter(x => fs.existsSync(clipOf(x))).length}/${list.length} (${Object.keys(s.best).length} from the film queue), rounds done ${round}`);
      if (missing.length > list.length * 0.06 && round < Number(env.FARM_ROUNDS || 1)) {
        const rest = list.filter(x => !s.best[x.n] && s.clipEye[x.n] !== undefined || !fs.existsSync(clipOf(x))), strong = [...rest.filter(talk), ...first(rest.filter(x => !talk(x) && hard(x))), ...first(rest.filter(x => !talk(x) && !hard(x)))];
        // owner 2026-12-29: "fast तरीका अपनाओ… चलता फिरता सीन कम भी हो तो भी चलेगा" → the opening and an even spread of people shots really move (2 per machine), every other shot is a living picture
        const alive = x => (x.h.who?.length || x.h.others) && !NOBODY.test(x.h.others || ''), room = Number(env.FARM_CLIPS || 36), open = missing.filter(x => x.n < 14);
        const spread = (xs, m) => m <= 0 ? [] : xs.length <= m ? xs : xs.filter((_, i) => Math.floor(i * m / xs.length) !== Math.floor((i - 1) * m / xs.length)), later = missing.filter(x => x.n >= 14 && alive(x));
        const calm = spread(later.filter(x => !hard(x)), room - open.length), move = [...open, ...calm, ...spread(later.filter(hard), room - open.length - calm.length)];
        wj(farm, { dir, seed: 7 + round, still: shots().filter(x => !fs.existsSync(clipOf(x))).map(x => ({ img: x.img, out: path.join(dir, `still${n3(x.n)}.mp4`), seconds: +(secs(x) + (x.n === shots().length - 1 ? 2.2 : 0.6)).toFixed(2), move: x.n })), cpu: move.map(x => ({ ...job(x), prompt: calmMotionOf(s.bible, x.h), seed: 7 + round * 10 })),
          agnes: strong.map(x => ({ ...job(x), prompt: cineOf(s.bible, x.h), out: path.join(inbox, path.basename(clipOf(x))) })) });
        save(r); log(`list for the clip machines: ${move.length} moving of ${missing.length} open shots`); return 'waiting';
      }
      s.farmDone = s.agnesDone = s.hfDone = s.cpuDone = true; save(r);
    }
    // 0. owner 2026-12-28: "as many shots as possible like a Disney/Hollywood film" → EVERY shot by Agnes Video 2.5 Flash (free offer), the ones the agent refuses once more
    if (env.AGNES_API_KEY && !s.agnesDone) {
      const make = (xs, seed) => { const jf = path.join(dir, 'agnes.json'); fs.writeFileSync(jf, JSON.stringify(xs.map(x => ({ ...job(x), prompt: cineOf(s.bible, x.h) }))));
        try { execFileSync('python', [path.join(ROOT, 'scripts', 'agnes_clips.py'), jf, String(Math.max(10, Number(env.AGNES_MIN || 250) - (Date.now() - T0) / 60e3)), String(seed)], { stdio: 'inherit', timeout: 260 * 60e3, env: { ...process.env, AGNES_API_KEY: env.AGNES_API_KEY } }); } catch (e) { log('agnes:', String(e.message).slice(0, 140)); } };
      const missing = () => list.filter(x => !fs.existsSync(clipOf(x))); s.agnesRuns = (s.agnesRuns || 0) + 1; save(r);
      make([...missing().filter(x => x.x.speaker || x.n < 14), ...missing().filter(x => !(x.x.speaker || x.n < 14))], 6 + s.agnesRuns); await inspect();
      log(`agnes: ${list.length - missing().length}/${list.length} shots move, run ${s.agnesRuns}`);
      if (missing().length > list.length * 0.04 && s.agnesRuns < 8) return 'waiting';     // 2026-12-28: superb clips, but the free queue is mostly full (1 place in 55 min by day) → up to two days of knocking
      s.agnesDone = true; if (missing().length < list.length * 0.3) s.hfDone = s.cpuDone = true; save(r); if (Date.now() - T0 > 100 * 60e3) return 'waiting';
    }
    if (env.HF_TOKEN && !s.hfDone) {
      const T = path.join(ROOT, 'state', 'hf_day.json'), today = new Date().toISOString().slice(0, 10);
      const order = [...list.filter(x => x.x.speaker), ...list.filter(x => !x.x.speaker && x.n < 14), ...list.filter(x => !x.x.speaker && x.n >= 14 && x.h.size !== 'very wide')];
      if (rj(T, {}).day !== today) {
        const jf = path.join(dir, 'hf.json'); fs.writeFileSync(jf, JSON.stringify(order.map(job)));
        try { execFileSync('python', [path.join(ROOT, 'scripts', 'hf_clips.py'), jf], { stdio: 'inherit', timeout: 5400000, env: { ...process.env, HF_TOKEN: env.HF_TOKEN } }); } catch (e) { log('hf clips:', String(e.message).slice(0, 140)); }
        fs.writeFileSync(T, JSON.stringify({ day: today })); s.hfRuns = (s.hfRuns || 0) + 1; save(r);
      }
      const have = order.filter(x => fs.existsSync(clipOf(x))).length; log(`hugging face: ${have}/${order.length} clips, day ${s.hfRuns || 0} of ${HF_DAYS}`);
      if (have < order.length && (s.hfRuns || 0) < HF_DAYS) return 'waiting';
      s.hfDone = true; save(r);
    }
    // people at work in the opening and one strong action shot per chapter, on the plain cloud machine (about 10 a film)
    // tested 2026-12-28: this small model walks, turns and looks perfectly, but a hammer or chisel at work melts → those stay for the bigger model
    const STRIKE = /hammer|chisel|mallet|\b(axe|sword|spear|bow|strik|swing|hit|carv|fight|tool|dig|pick)/i, CPU = Number(env.CPU_CLIPS ?? 10);
    if (CPU > 0 && (s.cpuRuns || 0) < 2 && !s.cpuDone) {
      s.cpuPick ||= (() => { const act = list.filter(x => !x.x.speaker && !x.h.host && (x.h.who?.length || x.h.others) && x.h.size !== 'very wide' && secs(x) <= 4.6 && !STRIKE.test(x.h.doing || '') && !fs.existsSync(clipOf(x)));
        const open = act.filter(x => x.x.ci === 0).slice(0, 4), rest = act.filter(x => !open.includes(x)), room = Math.max(0, CPU - open.length);
        return [...open, ...rest.filter((_, i) => Math.floor(i * room / rest.length) !== Math.floor((i - 1) * room / rest.length))].slice(0, CPU).map(x => x.n); })();
      const pick = list.filter(x => s.cpuPick.includes(x.n)), jf = path.join(dir, 'cpu.json'); fs.writeFileSync(jf, JSON.stringify(pick.map(job))); s.cpuRuns = (s.cpuRuns || 0) + 1; save(r);
      try { execFileSync('python', [path.join(ROOT, 'scripts', 'cpu_clips.py'), jf, String(env.CPU_MIN || 150), String(CPU)], { stdio: 'inherit', timeout: 200 * 60e3 }); } catch (e) { log('cpu clips:', String(e.message).slice(0, 140)); }
      const have = pick.filter(x => fs.existsSync(clipOf(x))).length; log(`plain machine: ${have}/${pick.length} action clips`);
      if (have < pick.length && s.cpuRuns < 2) return 'waiting';
      s.cpuDone = true; save(r); if (Date.now() - T0 > 100 * 60e3) return 'waiting';       // the render gets a fresh run of its own
    }
    const res = env.MOTION_KAGGLE !== 'true' ? 'next' : await motionStage(s, dir, jobs, () => save(r));
    if (res === 'waiting') { save(r); return 'waiting'; }
    await inspect();
    talkClips(shots().filter(x => x.x.speaker).map(x => ({ img: x.img, wav: path.join(dir, `say${n3(x.i)}.wav`), out: x.mot, base: [x.mot.replace(/\.mp4$/, '_base.mp4'), path.join(dir, `still${n3(x.n)}.mp4`)].find(f => fs.existsSync(f)) })), dir);
    s.stage = 'thumb'; save(r);
  }
  if (s.stage === 'thumb') {
    const n = rj(path.join(STATE, 'topics.json'), []).length;   // colours and style rotate: never twice the same
const bgF = path.join(dir, 'thumb_bg.jpg'), outF = path.join(dir, 'thumb.jpg');
    try {
      if (!s.thumbHero) throw new Error('old-style picture');
      execFileSync('python', ['-I', path.join(ROOT, 'scripts', 'cutout.py'), s.thumbHero, path.join(dir, 'thumb_hero.png')], { stdio: 'inherit', timeout: 600000 });
      makeBigThumb(bgF, path.join(dir, 'thumb_hero.png'), outF, s.script.pack.thumb_text, n, { sx: s.thumbX || .5, emoji: EMOJI.includes(s.script.pack.thumb_emoji) ? s.script.pack.thumb_emoji : 'think' });
    } catch (e) { log('big thumbnail not possible, clean one instead:', e.message.slice(0, 160)); makeThumb(bgF, outF, s.script.pack.thumb_text, 'A', { n, low: s.thumbLow ?? true }); }   // never the brush (owner 2026-12-29)
    s.stage = 'render'; save(r);
  }
  if (s.stage === 'render') {
    const all = scenes(), list = shots(), title = s.script.pack.thumb_text;
    const lastOfOpen = all.filter(x => x.ci === 0 && !x.speaker).length ? all.findLastIndex(x => x.ci === 0 && !x.speaker) : -1;
    const film = all.map((x, i) => ({ mood: s.script.chapters[x.ci]?.mood, text: x.text, speaker: x.speaker, wav: x.speaker ? null : path.join(dir, `vo${n3(i)}.wav`),
      shots: list.filter(y => y.i === i).map((y, k, a) => ({ graphic: y.h.graphic || null, host: !!y.h.host, clip: y.mot, still: y.img, alive: path.join(dir, `still${n3(y.n)}.mp4`), label: k === 0 ? x.label : '', title: i === lastOfOpen && k === a.length - 1 ? title : null })) }))
      .filter(x => x.wav || fs.existsSync(x.shots[0].clip));     // a spoken line without its clip is left out
    const kept = all.filter((x, i) => !x.speaker || fs.existsSync(list.find(y => y.i === i).mot));
    log('render', film.length, 'scenes,', list.length, 'shots');
    // few graphics: the carving/building once, big numbers at most twice in the film
    const used = { build: 0, many: 0 }; for (const x of film) for (const h of x.shots) if (h.graphic && ++used[h.graphic.page] > (h.graphic.page === 'build' ? 1 : 2)) h.graphic = null;
    // one calm flight over the real country down to the place, where the narrator first names it (owner 2026-12-28: motion graphics, little text)
    const spot = film.findIndex((x, i) => x.wav && x.shots[0]?.label && !castByName(s.bible, x.shots[0].label) && dur(x.wav) >= 6.5);
    if (spot >= 0 && s.bible.geo) try {
      const at = await geoCheck(s.bible.geo), map = path.join(dir, 'map.mp4'), d = dur(film[spot].wav), len = 3.6;
      if (at) {
        if (!fs.existsSync(map)) execFileSync('python', ['-I', path.join(ROOT, 'scripts', 'terrain.py'), map, String(at.lat), String(at.lon), String(len + 0.2)], { stdio: 'inherit', timeout: 900000 });
        const sh = film[spot].shots; s.mapUsed = true; sh.unshift({ map: true, clip: map, still: sh[0].still, label: sh[0].label, weight: sh.length * len / (d - len) }); sh[1].label = '';
      }
    } catch (e) { log('map flight left out:', e.message.slice(0, 160)); }
    const bed = await musicBed(path.join(dir, 'music_bed.wav'), s.voiceSeconds + 10, s.id);
    const out = renderFilm(film, dir, { music: bed.file, tail: 1.5 });
    const pf = preflight(out.final, out.total);
    log('preflight', JSON.stringify(pf));
    if (!pf.ok) throw new Error('preflight failed: ' + pf.problems.join(', '));
    const moving = out.shots.filter(x => x.clip).length;
    log(`moving AI clips: ${moving}/${out.shots.length} (rest = depth camera)`);
    const fmt = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
    const marks = [['0:00', 'Intro']];
    kept.forEach((x, i) => { if (x.chapterTitle) marks.push([fmt(out.starts[i]), x.chapterTitle]); });
    s.chapters = marks; s.duration = out.total; s.music = bed.names; s.filmShots = out.shots;
    s.sceneTimes = kept.map((x, i) => ({ text: x.text, speaker: x.speaker, start: out.starts[i], vo: (out.starts[i + 1] ?? out.total) - out.starts[i] }));
    s.stage = 'shorts'; save(r);
    if (process.env.FILM_FIRST === '1') return 'film ready';      // the workflow hands the film over at once and then makes the Shorts
  }
  // 4 Shorts cut from this video, posted on the days without a new long video (asked 2026-11-01)
  if (s.stage === 'shorts') {
    // 4 Shorts per long video (owner 2026-11-12: 1 long + 4 Shorts every day on YouTube, Facebook and Instagram)
    if (!flag('SHORTS_ENABLED', 'true')) { s.shorts = []; s.stage = 'upload'; save(r); }
    else try { s.shorts = await makeShorts(dir, s, shots(), Number(env.SHORTS_PER_VIDEO || 4)); }
    catch (e) { log('shorts failed (long video still goes ahead):', e.message.slice(0, 160)); s.shorts = []; }
    s.stage = 'upload'; save(r);
  }
  // finished videos wait in Google Drive; publish.js takes the oldest on publish days (no last-minute rush)
  if (s.stage === 'upload' || s.stage === 'queue') {
    if (DRY) { log('dry run → not queued. Final:', path.join(dir, 'final.mp4')); return 'ready'; }
    const p = s.script.pack;
    // the viral agent adds the words people really type about this subject
    const more = await searchedFor([p.thumb_text.split('|')[0].trim(), ...s.bible.cast.slice(0, 2).map(c => c.name)]).catch(() => []);
    p.tags = [...new Set([...(p.tags || []), ...more])].reduce((a, t) => (a.join(',').length + t.length < 440 ? [...a, t] : a), []);
    const meta = {
      run: s.id, topic: s.topic.topic, title: p.title.slice(0, 100), tags: p.tags, duration: s.duration,
      hashtags: (p.tags || []).filter(t => /^[a-z0-9 ]+$/i.test(t)).slice(0, 8).map(t => '#' + t.replace(/\s+/g, '')).join(' ') +
        ' #इतिहास #historyinhindi #indianhistory',
      // playlists (publish.js): one per format
      category: 'history', format: s.topic.format, seriesId: null, episode: null, seriesTitle: null,
      description: `${p.description}\n\nChapters\n${s.chapters.map(([t, n]) => `${t} ${n}`).join('\n')}\n\n` +
        `Music: ${s.music.join(', ')}.${s.mapUsed ? ' Map: Sentinel-2 cloudless 2016 by EOX (https://s2maps.eu), contains modified Copernicus Sentinel data 2016, CC BY 4.0. Heights: Terrain Tiles (Mapzen, USGS and others).' : ''}\n\nयह वीडियो ऐतिहासिक स्रोतों पर आधारित है; जहाँ इतिहासकारों में मतभेद है, ` +
        `वहाँ बताया गया है।`,
    };
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
    // DELIVERY=kit: video + upload kit in Drive "Forgotten Gathas Ready" instead of posting (owner switched back to auto-posting 2026-12-12)
    if (String(env.DELIVERY || 'auto') !== 'auto') {
      await makeKit(dir, s, meta);
      s.stage = 'done'; s.queuedAt = new Date().toISOString(); save(r);
      for (const f of fs.readdirSync(dir)) if (!['state.json', 'script.json'].includes(f)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
      log('UPLOAD KIT READY in Google Drive → Forgotten Gathas Ready:', meta.title);
      return 'kit';
    }
    const qid = await folder(QUEUE);
    const have = (await list(qid)).filter(f => f.appProperties?.run === s.id).map(f => f.name);
    const files = [['final.mp4', 'video/mp4'], ['thumb.jpg', 'image/jpeg'], ['meta.json', 'application/json']];
    for (const sh of s.shorts || []) if (fs.existsSync(path.join(dir, sh.file))) files.push([sh.file, 'video/mp4']);
    if (s.shorts?.length) files.push(['shorts.json', 'application/json']);
    for (const [f, mime] of files) {
      if (have.includes(`${s.id}__${f}`)) continue;
      log('to Drive:', f);
      await uploadFile(path.join(dir, f), `${s.id}__${f}`, qid, mime, { run: s.id, kind: f });
    }
    s.stage = 'done'; s.queuedAt = new Date().toISOString(); save(r);
    // free the Actions cache: only state.json + script.json stay
    for (const f of fs.readdirSync(dir)) if (!['state.json', 'script.json'].includes(f)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
    log('QUEUED in Google Drive:', meta.title);
    return 'queued';
  }
  return s.stage;
}

async function main() {
  if (args[0] === 'status') { const c = currentRun(); console.log(c ? `${path.basename(c.dir)}: ${c.s.stage}` : 'no open run'); return; }
  let r = currentRun();
  if (!r && !DRY && env.DRIVE_REFRESH_TOKEN && String(env.DELIVERY || 'auto') !== 'auto') {
    // kits wait until the owner uploads + deletes them; a full Drive must never break a run silently
    const st = await readyState();
    const max = Number(env.READY_MAX || 5);
    log(`upload kits waiting in Drive: ${st.kits}/${max}` + (st.freeGB != null ? `, Drive free ${st.freeGB.toFixed(1)} GB` : ''));
    if (st.kits >= max || (st.freeGB != null && st.freeGB < 2.5)) {
      const why = st.kits >= max ? `${st.kits} videos are waiting in "Forgotten Gathas Ready"` : `only ${st.freeGB.toFixed(1)} GB free in Google Drive`;
      log(`PAUSED: ${why}. Upload them and delete their folders, then making continues by itself.`);
      // failing the first run of the day makes GitHub email the owner (no other alert channel needed)
      if (new Date().getUTCHours() < 3) { console.error(`ACTION NEEDED: ${why} — upload + delete them in Drive.`); process.exit(1); }
      return;
    }
  }
  if (!r && !DRY && env.DRIVE_REFRESH_TOKEN && String(env.DELIVERY || 'auto') === 'auto') {
    const ready = new Set((await list(await folder(QUEUE))).filter(f => f.appProperties?.kind === 'final.mp4').map(f => f.appProperties.run)).size;
    if (ready >= BUFFER) { log(`buffer full: ${ready} videos ready in Drive (target ${BUFFER}) → nothing to make`); return; }
    log(`buffer ${ready}/${BUFFER} → making the next video`);
  }
  if (!r) {
    const fmt = nextFormat();
    let topic;
    if (forcedTopic) topic = { topic: forcedTopic, angle: args.includes('--angle') ? args[args.indexOf('--angle') + 1] : '', title: forcedTopic, format: fmt.id };
    else if (rj(path.join(STATE, 'next_topics.json'), []).length) {   // topics the owner asked for go first, in his order
      const wish = rj(path.join(STATE, 'next_topics.json'), []), t = wish.shift();
      topic = { format: fmt.id, title: t.topic, angle: '', ...t };
      wj(path.join(STATE, 'next_topics.json'), wish);
    }
    else {
      const trend = await researchTrends(fmt);
      const audience = await competitorDemand(trend).catch(e => { log('competitor analysis skipped:', e.message.slice(0, 120)); return null; });
      topic = await pickTopic(trend, fmt, audience);
    }
    log('format:', topic.format);
    // Hindi topics have no Latin letters → id from the date/time (+ the format)
    const id = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '-' + String(topic.format || 'gatha').replace(/[^a-z0-9]+/gi, '');
    r = { dir: path.join(RUNS, id), s: { id, topic, ctx: { cat: 'history' }, stage: 'script', created: new Date().toISOString() } };
    fs.mkdirSync(r.dir, { recursive: true }); save(r);
    const used = rj(path.join(STATE, 'topics.json'), []);
    used.push({ topic: topic.topic, title: topic.title, based_on: topic.based_on, format: topic.format, run: id, at: r.s.created });
    wj(path.join(STATE, 'topics.json'), used);
    log('new video:', topic.topic);
  }
  const res = await step(r);
  log('result:', res);
}
main().catch(e => { console.error('FAILED:', e.stack || e.message); process.exit(1); });
