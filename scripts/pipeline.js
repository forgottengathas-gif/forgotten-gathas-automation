// Forgotten Gathas pipeline. One call advances the current video as far as it can and saves progress:
// competitor topic → Hindi history documentary script (fact-checked) → voice → images (quota-aware, resumes next run)
// → maps → motion graphics → thumbnail → render → preflight → 4 Shorts → queue in Google Drive.
// Usage: node scripts/pipeline.js [run|status] [--topic "..."] [--dry]   (dry = everything except the upload)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, env, log, tts, TTS_MODELS, fluxImage, httpJson } from './lib.js';
import { makeThumb } from './thumb.js';
import { motionStage } from './motion.js';
import { researchTrends, pickTopic, nextFormat } from './trends.js';

// Charon ≈180 Hindi words/min → 3,000 words ≈ 17 min (owner: 15-20 min)
const WORDS = Number(env.TARGET_WORDS || 3000);
import { competitorDemand } from './competitors.js';
import { makeShorts } from './shorts.js';
import { writeLongScript } from './long_script.js';
import { renderVideo, preflight, dur } from './render.js';
import { folder, list, uploadFile, QUEUE } from './drive.js';
import { renderUi, dataUrl } from './ui.js';
import { makeKit, readyState } from './kit.js';
import { spokenHindi } from './hindi_numbers.js';

const args = process.argv.slice(2);
const DRY = args.includes('--dry');
const forcedTopic = args.includes('--topic') ? args[args.indexOf('--topic') + 1] : null;
const STATE = path.join(ROOT, 'state');
const RUNS = path.join(ROOT, 'runs');
fs.mkdirSync(STATE, { recursive: true }); fs.mkdirSync(RUNS, { recursive: true });
const rj = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const wj = (f, o) => { fs.writeFileSync(f + '.tmp', JSON.stringify(o, null, 2)); fs.renameSync(f + '.tmp', f); };
const flag = (k, d = 'false') => String(env[k] ?? d).toLowerCase() === 'true';
const IMAGES_PER_RUN = Number(env.IMAGES_PER_RUN || 70);
const VOICE = env.VOICE || 'Algenib';   // owner 2026-11-13: Algenib, louder, no static

function currentRun() {
  const dirs = fs.readdirSync(RUNS).filter(d => fs.existsSync(path.join(RUNS, d, 'state.json'))).sort();
  for (const d of dirs) { const s = rj(path.join(RUNS, d, 'state.json')); if (s.stage !== 'done') return { dir: path.join(RUNS, d), s }; }
  return null;
}
const save = r => wj(path.join(r.dir, 'state.json'), r.s);

const BUFFER = Number(env.BUFFER_TARGET || 4);   // ready videos to keep waiting in Drive

// OpenStreetMap Nominatim (max 1 request/second, generic client name)
async function geocode(place) {
  try {
    const r = await httpJson(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(place)}`,
      { headers: { 'user-agent': 'ForgottenGathasBot/1.0' } }, { tries: 2 });
    if (r[0]) return [Number(r[0].lon), Number(r[0].lat)];
  } catch { /* fall through */ }
  return null;
}

async function step(r) {
  const { dir, s } = r;
  const scenes = () => s.script.chapters.flatMap((c, ci) => c.scenes.map((sc, si) => ({ ...sc, ci, si, chapterTitle: si === 0 && ci > 0 ? c.name : null })));

  if (s.stage === 'script') {
    log('writing script:', s.topic.topic);
    s.script = await writeLongScript(s.topic, path.join(dir, 'script_parts.json'), { words: WORDS });
    wj(path.join(dir, 'script.json'), s.script);
    s.stage = 'voice'; save(r);
  }
  if (s.stage === 'voice') {
    const sc = scenes();
    // chunks of whole scenes, ≤600 words, may span chapters (10 TTS requests/day on the free tier → ~5 per video)
    if (!s.chunks) {
      s.chunks = [];
      let cur = null;
      sc.forEach((x, i) => {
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
    s.voiceSeconds = sc.reduce((a, _, i) => a + dur(path.join(dir, `vo${String(i).padStart(3, '0')}.wav`)), 0);
    log('voice', (s.voiceSeconds / 60).toFixed(1), 'min');
    s.stage = 'images'; save(r);
  }
  if (s.stage === 'images') {
    const sc = scenes();
    let made = 0, quotaHit = false;
    const looks = s.script.plan?.characters || [];
    // one portrait per historical figure first; every picture naming them gets it as a reference image
    const refOf = c => path.join(dir, `ref_${looks.indexOf(c)}.jpg`);
    for (const c of looks.slice(0, 6)) {
      if (fs.existsSync(refOf(c)) || quotaHit) continue;
      try { await fluxImage(`portrait of ${c.name}, ${c.role}: ${c.look}, upper body, face clearly visible, neutral background`, refOf(c), { width: 768, height: 768 }); made++; }
      catch (e) { if (/4006|daily|allocation|quota|429/i.test(e.message)) quotaHit = true; log('portrait', c.name, 'failed:', e.message.slice(0, 120)); }
    }
    const refsFor = p => looks.filter(c => c.name && String(p).includes(c.name)).map(refOf);
    const todo = sc.map((x, i) => [x, i]).filter(([x, i]) => x.visual === 'ink' && !fs.existsSync(path.join(dir, `img${String(i).padStart(3, '0')}.jpg`)));
    const thumbBg = path.join(dir, 'thumb_bg.jpg');
    if (!fs.existsSync(thumbBg)) todo.unshift([{ prompt: s.script.pack.thumb_prompt }, 'thumb']);
    for (let k = 0; k < todo.length && made < IMAGES_PER_RUN && !quotaHit; k += 3) {
      await Promise.all(todo.slice(k, k + 3).map(async ([x, i]) => {
        const f = i === 'thumb' ? thumbBg : path.join(dir, `img${String(i).padStart(3, '0')}.jpg`);
        try { await fluxImage(x.prompt, f, { looks, refs: refsFor(x.prompt) }); made++; } catch (e) {
          if (/4006|daily|allocation|quota|429/i.test(e.message)) quotaHit = true;
          log('image', i, 'failed:', e.message.slice(0, 140));
        }
      }));
    }
    const left = sc.filter((x, i) => x.visual === 'ink' && !fs.existsSync(path.join(dir, `img${String(i).padStart(3, '0')}.jpg`))).length;
    log(`images made ${made}, left ${left}${quotaHit ? ' (free quota used up, continues next run)' : ''}`);
    if (left || !fs.existsSync(thumbBg)) { save(r); return 'waiting'; }
    s.stage = 'maps'; save(r);
  }
  // animated maps (Natural Earth, India's official boundary view) for scenes where the place matters
  if (s.stage === 'maps') {
    const all = scenes();
    for (const [x, i] of all.map((x, i) => [x, i]).filter(([x]) => x.visual === 'map')) {
      const out = path.join(dir, `map${String(i).padStart(3, '0')}`);
      if (fs.existsSync(path.join(out, 'f0149.png'))) continue;
      const place = x.place || s.topic.map_place;
      const ll = await geocode(place) || (s.topic.map_place && await geocode(s.topic.map_place));
      if (!ll) { log('no coordinates for', place, '→ map scene uses the nearest picture'); continue; }
      const label = String(place).split(',')[0].toUpperCase();
      const year = (String(x.text + ' ' + s.topic.topic).match(/\b(1\d{3}|[2-9]\d{2})\b/) || [])[1] || '';
      execFileSync('python', ['-I', path.join(ROOT, 'scripts', 'map_scene.py'), out, String(ll[0]), String(ll[1]), label, year, '5', '1920', '1080'], { stdio: 'inherit' });
      await new Promise(res => setTimeout(res, 1100));
    }
    s.stage = 'motion'; save(r);
  }
  if (s.stage === 'motion') {
    // owner 2026-11-15: a few key scenes become moving clips on the free Kaggle GPU (MiniMax H3); the rest stay stills
    const sc = scenes(), src = sc.map((_, i) => i);
    const res = await motionStage(s, dir, sc, src, k => path.join(dir, `img${String(k).padStart(3, '0')}.jpg`), () => save(r));
    if (res === 'waiting') { save(r); return 'waiting'; }
    s.stage = 'thumb'; save(r);
  }
  if (s.stage === 'thumb') {
    const tag = ({ warrior: 'महान योद्धा', battle: 'ऐतिहासिक युद्ध', empire: 'साम्राज्य की गाथा', forgotten: 'भूली गाथा',
      mystery: 'इतिहास का रहस्य', freedom: 'आज़ादी की गाथा', ancient: 'प्राचीन भारत' })[s.topic.format] || 'इतिहास';
    makeThumb(path.join(dir, 'thumb_bg.jpg'), path.join(dir, 'thumb.jpg'), s.script.pack.thumb_text, Math.random() < 0.5 ? 'left' : 'right', { tag });
    s.stage = 'render'; save(r);
  }
  if (s.stage === 'render') {
    // UI scenes sit on a blurred copy of the nearest story picture (previous one, else the next, else the thumbnail bg)
    const all = scenes();
    const imgOf = k => path.join(dir, `img${String(k).padStart(3, '0')}.jpg`);
    const pic = i => {
      for (let k = i; k >= 0; k--) if (all[k].visual === 'ink' && fs.existsSync(imgOf(k))) return imgOf(k);
      for (let k = i; k < all.length; k++) if (all[k].visual === 'ink' && fs.existsSync(imgOf(k))) return imgOf(k);
      return path.join(dir, 'thumb_bg.jpg');
    };
    // documentary kit (owner 2026-12-12): portraits/face-offs use the character reference portraits, prints use the
    // last pictures already shown; anything missing falls back to a big text card, never a broken graphic
    const looks = s.script.plan?.characters || [];
    const refFor = nm => { const k = looks.findIndex(c => c.name && nm && (String(nm).includes(c.name) || c.name.includes(String(nm))));
      const f = path.join(dir, `ref_${k}.jpg`); return k >= 0 && fs.existsSync(f) ? f : null; };
    const prevPics = i => { const out = []; for (let k = i - 1; k >= 0 && out.length < 3; k--) if (all[k].visual === 'ink' && fs.existsSync(imgOf(k))) out.unshift(imgOf(k)); return out; };
    const nameOf = v => typeof v === 'object' ? v?.name : v;
    const kitUi = (u, i) => {
      if (u.type === 'portrait') { const f = refFor(u.name); return f ? { ...u, img: dataUrl(f) } : { type: 'text', lines: [u.name, u.role].filter(Boolean) }; }
      if (u.type === 'faceoff') {
        const [a, b] = [nameOf(u.left), nameOf(u.right)];
        const fa = refFor(a) || pic(i), fb = refFor(b) || pic(i);
        return { ...u, left: { name: a, img: dataUrl(fa) }, right: { name: b, img: dataUrl(fb) } };
      }
      if (u.type === 'prints') { const p = prevPics(i); return p.length >= 2 ? { ...u, imgs: p.map(dataUrl) } : { type: 'text', lines: (u.captions || []).slice(0, 2) }; }
      return u;
    };
    // safety net: a script written before the kit (or one where the AI chose no kit graphics) still gets some —
    // a year card for every big-text card with a year, and a portrait the first time each main person is named
    const KIT = ['year', 'portrait', 'faceoff', 'timeline', 'prints'];
    if (all.filter(x => KIT.includes(x.ui?.type)).length < 3) {
      for (const x of all) {
        const ln = (x.ui?.type === 'text' && x.ui.lines) || [];
        const yr = ln.join(' ').match(/\b(1\d{3}|[2-9]\d{2}|20[0-2]\d)\b/);
        if (yr) x.ui = { type: 'year', big: ln.find(l => l.includes(yr[1])) || yr[1], label: ln.find(l => !l.includes(yr[1])) || '' };
        // a name card ("पृथ्वीराज चौहान" / "चाहमान सम्राट") becomes that person's portrait
        else if (ln.length && ln.length <= 2 && refFor(ln[0]) && ln[0].length < 30) x.ui = { type: 'portrait', name: ln[0], role: ln[1] || '' };
      }
      let added = 0;
      looks.forEach((c, k) => {
        if (added >= 3 || !c.name || !fs.existsSync(path.join(dir, `ref_${k}.jpg`))) return;
        const key = [c.name, c.name.split(/[\s(/]/)[0]].filter(w => w.length >= 3);
        const i = all.findIndex((x, j) => j > 0 && x.visual === 'ink' && key.some(w => x.text.includes(w)) && all[j - 1].visual !== 'ui' && all[j + 1]?.visual !== 'ui');
        if (i < 0) return;
        all[i] = { ...all[i], visual: 'ui', ui: { type: 'portrait', name: c.name.split(/\s*[(/]/)[0].trim(), role: /[a-z]/i.test(c.role || '') ? '' : c.role } };
        added++;
      });
      log(`kit safety net: ${all.filter(x => KIT.includes(x.ui?.type)).length} documentary graphics`);
    }
    const sc = all.map((x, i) => {
      const n = String(i).padStart(3, '0');
      let uiStates = null;
      if (x.visual === 'ui') {
        try { x.ui = kitUi(x.ui, i); uiStates = renderUi(x.ui, path.join(dir, `ui${n}`)); } catch (e) { log('ui', i, 'failed → picture instead:', e.message.slice(0, 100)); }
      }
      const mapDir = path.join(dir, `map${n}`);
      const isMap = x.visual === 'map' && fs.existsSync(path.join(mapDir, 'f0149.png'));
      return { ...x, visual: uiStates ? 'ui' : isMap ? 'map' : 'ink', uiStates, mapDir: isMap ? mapDir : null,
        img: x.visual === 'ink' ? imgOf(i) : pic(i),
        motion: x.visual === 'ink' && fs.existsSync(path.join(dir, `mot${String(i).padStart(3, '0')}.mp4`)) ? path.join(dir, `mot${String(i).padStart(3, '0')}.mp4`) : null,
        voFile: path.join(dir, `vo${n}.wav`), vo: dur(path.join(dir, `vo${n}.wav`)) };
    });
    // Mixkit tracks are fetched at run time (their licence doesn't allow re-hosting them in a public repo)
    const mdir = path.join(ROOT, 'music');
    fs.mkdirSync(mdir, { recursive: true });
    for (const m of rj(path.join(ROOT, 'data', 'music.json'), [])) {
      const f = path.join(mdir, `${m.name}.mp3`);
      if (fs.existsSync(f)) continue;
      const res = await fetch(m.url, { headers: { 'user-agent': 'ForgottenGathasBot/1.0' } });
      if (res.ok) fs.writeFileSync(f, Buffer.from(await res.arrayBuffer()));
      await new Promise(x => setTimeout(x, 1500));
    }
    // owner 2026-11-12: war / dramatic / epic music fitted to each chapter's mood (the outline gives every chapter a
    // mood); one bed is built aligned to the chapter starts, tracks looped/trimmed and crossfaded at the joins
    const lib = rj(path.join(ROOT, 'data', 'music.json'), []).filter(m => fs.existsSync(path.join(mdir, `${m.name}.mp3`)));
    const usedTracks = [];
    const musicPlan = (scs, total) => {
      const segs = [];
      scs.forEach(x => { const raw = s.script.chapters[x.ci]?.mood || 'war';
        // owner 2026-11-13: WAR theme throughout; only the closing chapter may go sad/epic
        const mood = x.ci === s.script.chapters.length - 1 && raw === 'sad' ? 'sad' : 'war'; if (!segs.length || segs.at(-1).ci !== x.ci) segs.push({ ci: x.ci, mood, start: x.start }); });
      segs.forEach((g, k) => { g.len = (k < segs.length - 1 ? segs[k + 1].start : total) - g.start; });
      // neighbouring chapters with the same mood share one track (no needless changes)
      const merged = segs;   // every chapter its own track (war tracks rotate, so the music keeps changing)
      const pickN = {};
      const parts = merged.map((g, k) => {
        const pool = lib.filter(m => m.mood === g.mood); const list = pool.length ? pool : lib;
        const m = list[((pickN[g.mood] = (pickN[g.mood] ?? Math.floor(Math.random() * list.length)) + 1)) % list.length];
        usedTracks.push(m.name);
        const f = path.join(dir, `bed${k}.wav`);
        execFileSync('ffmpeg', ['-v', 'error', '-y', '-stream_loop', '-1', '-i', path.join(mdir, `${m.name}.mp3`), '-t', (g.len + 3).toFixed(2),
          '-af', 'aresample=48000,loudnorm=I=-16:TP=-2', '-ac', '2', f]);
        return f;
      });
      const bed = path.join(dir, 'music_bed.wav');
      if (parts.length === 1) fs.copyFileSync(parts[0], bed);
      else {
        let g = '', last = '[0:a]';
        for (let k = 1; k < parts.length; k++) { g += `${last}[${k}:a]acrossfade=d=3[x${k}];`; last = `[x${k}]`; }
        execFileSync('ffmpeg', ['-v', 'error', '-y', ...parts.flatMap(p => ['-i', p]), '-filter_complex', g.slice(0, -1).replace(/\[x\d+\]$/, ''), bed]);
      }
      log('music by mood:', merged.map((g, k) => `${g.mood}→${usedTracks[k]}`).join(', '));
      return [bed];
    };
    log('render', sc.length, 'scenes…');
    const out = renderVideo(sc, dir, { musicFiles: lib.length ? musicPlan : [] });
    const pf = preflight(out.final, out.total);
    log('preflight', JSON.stringify(pf));
    if (!pf.ok) throw new Error('preflight failed: ' + pf.problems.join(', '));
    // YouTube chapters from the real scene start times
    const fmt = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
    const marks = [['0:00', 'Intro']];
    sc.forEach((x, i) => { if (x.chapterTitle) marks.push([fmt(out.starts[i]), x.chapterTitle]); });
    s.chapters = marks; s.duration = out.total; s.music = [...new Set(usedTracks)];
    s.sceneTimes = sc.map((x, i) => ({ text: x.text, start: out.starts[i], vo: x.vo }));
    s.stage = 'shorts'; save(r);
  }
  // 4 Shorts cut from this video, posted on the days without a new long video (asked 2026-11-01)
  if (s.stage === 'shorts') {
    // 4 Shorts per long video (owner 2026-11-12: 1 long + 4 Shorts every day on YouTube, Facebook and Instagram)
    if (!flag('SHORTS_ENABLED', 'true')) { s.shorts = []; s.stage = 'upload'; save(r); }
    else try { s.shorts = await makeShorts(dir, s.script, s.sceneTimes, Number(env.SHORTS_PER_VIDEO || 4)); }
    catch (e) { log('shorts failed (long video still goes ahead):', e.message.slice(0, 160)); s.shorts = []; }
    s.stage = 'upload'; save(r);
  }
  // finished videos wait in Google Drive; publish.js takes the oldest on publish days (no last-minute rush)
  if (s.stage === 'upload' || s.stage === 'queue') {
    if (DRY) { log('dry run → not queued. Final:', path.join(dir, 'final.mp4')); return 'ready'; }
    const p = s.script.pack;
    const meta = {
      run: s.id, topic: s.topic.topic, title: p.title.slice(0, 100), tags: p.tags, duration: s.duration,
      hashtags: (p.tags || []).filter(t => /^[a-z0-9 ]+$/i.test(t)).slice(0, 8).map(t => '#' + t.replace(/\s+/g, '')).join(' ') +
        ' #इतिहास #historyinhindi #indianhistory',
      // playlists (publish.js): one per format
      category: 'history', format: s.topic.format, seriesId: null, episode: null, seriesTitle: null,
      description: `${p.description}\n\nChapters\n${s.chapters.map(([t, n]) => `${t} ${n}`).join('\n')}\n\n` +
        `Music: ${s.music.join(', ')} (Mixkit).\n\nयह वीडियो ऐतिहासिक स्रोतों पर आधारित है; जहाँ इतिहासकारों में मतभेद है, ` +
        `वहाँ बताया गया है। दृश्य AI से बने चित्र हैं (कलात्मक पुनर्निर्माण), असली तस्वीरें नहीं।`,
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
