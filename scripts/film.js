// The editor (owner 2026-12-28, like youtu.be/Uke2Ik3Kmqo): every shot is a moving picture, clean hard cuts at 24 fps, the
// people's own voices where they speak, the clips' natural sound low under the narration, very few golden
// 3D names standing inside the picture, one title. No text cards, no black screens, no subtitles, no map collage.
// Music rule (skill 2026-12-27): "Shadows of Conflict", 11 LU under the voice (measured), from its full part, no drones.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { ROOT, log, hissIn } from './lib.js';
import { textPng, escHtml } from './ui.js';

const FPS = 24, W = 1920, H = 1080;
const MUSIC_LU = Number(process.env.MUSIC_LU ?? 11), AMB_LU = Number(process.env.AMB_LU ?? 19);
const COL = 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv';
const ff = args => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: ['ignore', 'inherit', 'inherit'] });
const ffAll = (jobs, dir) => { if (!jobs.length) return; const f = path.join(dir, 'pool.json'); fs.writeFileSync(f, JSON.stringify(jobs)); execFileSync('python', ['-I', path.join(ROOT, 'scripts', 'pool.py'), f], { stdio: 'inherit' }); };
export const dur = f => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());
export function lufs(f, ss = 0, t = 0) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', ...(ss ? ['-ss', String(ss)] : []), ...(t ? ['-t', String(t)] : []), '-i', f, '-vn', '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  return Number(r.stderr.match(/Integrated loudness:[\s\S]*?I:\s*(-?[\d.]+) LUFS/)?.[1] ?? -70);
}
const hasAudio = f => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', f]).toString().trim() !== '';

// text guard: a label may only be short clean Hindi/digits (the old videos printed "चं turn/चंfigure (…)" on screen)
export const cleanLabel = t => { const x = String(t || '').replace(/\s+/g, ' ').trim(); return x && x.length <= 34 && /^[ऀ-ॿ0-9\s,.\-–:।?!]+$/.test(x) ? x : ''; };
// white text on transparent; gold_title.py turns it into golden 3D letters standing inside the picture (owner's reference, 2026-12-28)
const word = (t, f) => textPng(`<div class="w">${escHtml(t)}</div>`,
  `@font-face{font-family:KH;src:url(data:font/ttf;base64,${fs.readFileSync(path.join(ROOT, 'fonts', 'Khand-Bold.ttf')).toString('base64')})}` +
  `.w{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-family:KH;font-size:200px;color:#fff;white-space:nowrap;letter-spacing:2px}`, f, 2800, 460);
// owner 2026-12-28: a long video must not be full of text → the title once, and at most one short name/place a minute, never the same twice
export function fewLabels(segs, total) {
  const max = Math.max(2, Math.min(8, Math.round(total / 60) + 1)), seen = new Set(); let last = -99, n = 0;
  for (const g of segs) {
    g.title = g.h.title || ''; g.label = '';
    const t = cleanLabel(g.h.label), key = t.replace(/[\s,]/g, '');
    if (g.title) { last = g.at; continue; }
    if (!t || seen.has(key) || n >= max || g.at - last < (total < 120 ? 8 : 25) || g.n / FPS < 2) continue;
    g.label = t; seen.add(key); last = g.at; n++;
  }
}

// owner 2026-12-28 "कलर ग्रेडिंग भी अच्छा से": every shot is first brought to the same exposure (so cuts don't jump), then gets our own film look by the
// chapter's mood (assets/luts, scripts/make_luts.py), a soft glow around the lights, vignette and fine grain. Drawn graphics keep their own colours.
function light(clip) {   // mean brightness of 5 frames → gentle gamma, never a flat or washed picture
  try { const b = execFileSync('ffmpeg', ['-v', 'error', '-i', clip, '-vf', `fps=${(5 / Math.max(dur(clip), 1)).toFixed(3)},scale=64:36,format=gray`, '-frames:v', '5', '-f', 'rawvideo', '-'], { maxBuffer: 1e7 });
    const y = b.reduce((a, v) => a + v, 0) / b.length / 255; return Math.min(1.28, Math.max(0.92, 1 + (0.37 - y) * 1.5)); } catch { return 1; }
}
const lut = m => path.join(ROOT, 'assets', 'luts', `${['epic', 'war', 'suspense', 'sad', 'host'].includes(m) ? m : 'epic'}.cube`).replace(/\\/g, '/').replace(':', '\\:');
export const gradeOf = (clip, mood) => `eq=gamma=${light(clip).toFixed(3)},format=gbrp,lut3d=file='${lut(mood)}':interp=tetrahedral,split[ga][gb];[gb]scale=iw/4:-2,curves=all='0/0 0.62/0 1/1',gblur=sigma=14,scale=${W}:${H}[gl];` +
  `[ga][gl]blend=all_mode=screen:all_opacity=0.16,format=yuv444p,vignette=PI/9`;
// scenes: [{ text, wav | null, speaker, shots: [{ clip, still, label, title, weight }] }] → {final, total, starts}
export function renderFilm(scenes, dir, { music = null, musicFrom = 0, out = 'final.mp4', tail = 0.35, fresh = false, tempo = 1 } = {}) {
  const T = path.join(dir, 'film'); if (fresh) fs.rmSync(T, { recursive: true, force: true }); fs.mkdirSync(T, { recursive: true });
  // 1. voice: every scene gets its exact place; a speaking scene lasts as long as its clip
  let at = 0; const plan = [];
  scenes.forEach((s, i) => {
    let len, v = null;
    if (s.wav) {
      v = path.join(T, `v${i}.wav`);
      ff(['-i', s.wav, '-af', `atempo=${tempo},highpass=f=70,aresample=48000`, '-ac', '1', v]);
      const z = hissIn(v, { fix: true }); if (z.length) log(`noise silenced in scene ${i}:`, JSON.stringify(z));   // lock 2: old takes too
      len = dur(v);
    } else len = Math.min(dur(s.shots[0].clip), 9) - 0.1;
    plan.push({ s, i, v, start: at, len }); at += len;
  });
  const total = at + tail, voiceAll = path.join(T, 'voice.wav'), heads = plan.filter(p => p.v);
  ff([...heads.flatMap(p => ['-i', p.v]), '-filter_complex', heads.map((p, k) => `[${k}:a]adelay=${Math.round(p.start * 1000)}[a${k}]`).join(';') + ';' +
    heads.map((_, k) => `[a${k}]`).join('') + `amix=inputs=${heads.length}:normalize=0,apad,atrim=0:${total.toFixed(3)}[o]`, '-map', '[o]', voiceAll]);
  const V = lufs(voiceAll);
  // 2. shots: cut on whole frames; a clip that is a little short is slowed (≤ 1.3x), never frozen
  const still = [], segs = [], starts = plan.map(p => p.start);
  for (const p of plan) {
    const w = p.s.shots.map(h => h.weight || 1), sum = w.reduce((a, b) => a + b, 0); let acc = 0;
    p.s.shots.forEach((h, k) => {
      const a = p.start + p.len * acc / sum; acc += w[k]; const last = p === plan.at(-1) && k === p.s.shots.length - 1;
      const b = last ? total : p.start + p.len * acc / sum, f0 = Math.round(a * FPS), f1 = Math.round(b * FPS);
      const g = { h, p, n: f1 - f0, at: f0 / FPS, name: `s${String(p.i).padStart(3, '0')}_${k}` };
      // a code-made graphic (graphics/*.html) is drawn in exactly the length of its words
      if (h.graphic) { const gf = path.join(T, `${g.name}_graphic.mp4`);
        try { if (!fs.existsSync(gf)) { const half = gf.replace('_graphic.mp4', '_half.mp4'); execFileSync('python', [path.join(ROOT, 'graphics', 'shot.py'), `${h.graphic.page}.html`, new URLSearchParams(h.graphic.q || {}).toString(), (g.n / FPS + 0.1).toFixed(2), half], { stdio: 'inherit', timeout: 600000 }); fs.renameSync(half, gf); } h.clip = gf; }
        catch (e) { log('graphic failed, the picture is shown instead:', String(e.message).slice(0, 120)); } }
      let clip = h.clip && fs.existsSync(h.clip) ? h.clip : null;
      if (clip && dur(clip) * 1.6 < g.n / FPS) clip = null;      // up to 1.6x slower with real in-between pictures still looks clean (2026-12-29)
      if (!clip && h.alive && fs.existsSync(h.alive) && dur(h.alive) * 1.25 >= g.n / FPS) { clip = h.alive; g.still = true; }     // living picture, already made by the clip machines
      if (!clip) { clip = path.join(T, `${g.name}_still.mp4`); if (!fs.existsSync(clip)) still.push({ img: h.still, out: clip, seconds: g.n / FPS + 0.1, move: segs.length }); }
      g.clip = clip; segs.push(g);
    });
  }
  if (still.length) { const jf = path.join(T, 'still.json'); fs.writeFileSync(jf, JSON.stringify(still));
    execFileSync('python', ['-I', path.join(ROOT, 'scripts', 'still_anim.py'), jf], { stdio: 'inherit' }); }
  fewLabels(segs, total);
  const golds = [], cuts = [];
  for (const g of segs) {
    g.out = path.join(T, `${g.name}.mp4`); g.wav = path.join(T, `${g.name}_a.wav`);
    const need = g.n / FPS, have = dur(g.clip), slow = Math.max(1, need / (have - 0.09));
    // one gentle grade for all clips: soft contrast, a breath of grain, so AI clips and stills sit together
    const base = `[0:v]setpts=${slow.toFixed(4)}*(PTS-STARTPTS),${slow > 1.2 && !g.still ? 'minterpolate=fps=24:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1,' : slow > 1.04 ? 'minterpolate=fps=24:mi_mode=blend,' : ''}fps=${FPS},scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H},` +
      `${g.clip.endsWith('_graphic.mp4') || fs.existsSync(g.clip + '.graded') ? 'null' : gradeOf(g.clip, g.h.host ? 'host' : g.p.s.mood)},noise=alls=4:allf=t,setsar=1[b]`;
    const gold = g.title || g.label, raw = gold ? g.out.replace(/\.mp4$/, '_b.mp4') : g.out;
    // REUSE=1 (film put together again after a few clips were taken out): a cut that is newer than its clip and exactly as long is kept
    const kept = process.env.REUSE === '1' && fs.existsSync(raw) && fs.statSync(raw).mtimeMs > fs.statSync(g.clip).mtimeMs && Math.abs(dur(raw) - need) < 0.03;
    if (!kept) cuts.push(['-i', g.clip, '-filter_complex', base.replace(/\[b\]$/, '') + `,trim=end_frame=${g.n},setpts=PTS-STARTPTS,format=yuv420p,${COL}[v]`, '-map', '[v]', '-frames:v', String(g.n), '-r', String(FPS),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-an', raw]);
    if (gold) {
      const [a, b] = g.title ? g.title.split('|').map(x => x.trim()) : [g.label, ''], png = path.join(T, `${g.name}_g.png`), sub = b ? path.join(T, `${g.name}_h.png`) : null;
      word(a, png); if (b) word(b, sub);
      golds.push({ clip: raw, out: g.out, png, sub_png: sub, mode: g.title ? 'title' : g.h.map ? 'map' : 'name', start: g.h.map ? 1.2 : 0.35 });
    }
    // sound of the clip: a speaking person at voice level, everything else soft ambience with short fades
    const talk = !!g.p.s.speaker;
    if (hasAudio(g.clip)) {
      const nz = hissIn(g.clip).map(([p, q]) => `volume=0:enable='between(t,${(p - 0.01).toFixed(3)},${(q + 0.01).toFixed(3)})',`).join(''); if (nz) log(`noise silenced in the clip ${g.name}`);
      const L = lufs(g.clip), gain = L < -60 ? -60 : Math.min(24, (talk ? V : V - AMB_LU) - L);
      ff(['-i', g.clip, '-vn', '-af', `${nz}aresample=48000,${talk ? 'highpass=f=70,' : `atempo=${(1 / Math.min(slow, 2)).toFixed(4)},highpass=f=90,`}volume=${gain.toFixed(1)}dB,apad,atrim=0:${need.toFixed(4)},afade=t=in:d=0.08,afade=t=out:st=${Math.max(0, need - 0.15).toFixed(3)}:d=0.15`, '-ac', '2', g.wav]);
    } else cuts.push(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', need.toFixed(4), g.wav]);
  }
  ffAll(cuts, T);
  if (golds.length) { const jf = path.join(T, 'gold.json'); fs.writeFileSync(jf, JSON.stringify(golds));
    execFileSync('python', ['-I', path.join(ROOT, 'scripts', 'gold_title.py'), jf], { stdio: 'inherit' }); }
  fs.writeFileSync(path.join(T, 'v.txt'), segs.map(g => `file '${path.resolve(g.out).replace(/\\/g, '/')}'`).join('\n'));
  fs.writeFileSync(path.join(T, 'a.txt'), segs.map(g => `file '${path.resolve(g.wav).replace(/\\/g, '/')}'`).join('\n'));
  ff(['-f', 'concat', '-safe', '0', '-i', path.join(T, 'v.txt'), '-c', 'copy', path.join(T, 'video.mp4')]);
  ff(['-f', 'concat', '-safe', '0', '-i', path.join(T, 'a.txt'), path.join(T, 'amb.wav')]);
  // 3. mix. The music dips only a little under words (ratio 1.6), so it stays audible all the time
  { const z = hissIn(path.join(T, 'amb.wav')); if (z.length) { for (const [p, q] of z) log(`noise silenced in a spoken clip at ${p}`); const o = path.join(T, 'amb2.wav');
    ff(['-i', path.join(T, 'amb.wav'), '-af', z.map(([p, q]) => `volume=0:enable='between(t,${p},${q})'`).join(','), o]); fs.renameSync(o, path.join(T, 'amb.wav')); } }
  const inp = ['-i', path.join(T, 'video.mp4'), '-i', voiceAll, '-i', path.join(T, 'amb.wav')], final = path.join(dir, out);
  let g = `[1:a]aformat=channel_layouts=stereo,asplit=2[vo][key];[vo][2:a]amix=inputs=2:normalize=0[sp];`;
  if (music) {
    const M = lufs(music, musicFrom, 60), gain = V - MUSIC_LU - M;
    inp.push('-stream_loop', '-1', '-ss', String(musicFrom), '-i', music);
    g += `[3:a]aresample=48000,aformat=channel_layouts=stereo,volume=${gain.toFixed(1)}dB,atrim=0:${total.toFixed(3)},afade=t=in:d=0.4,afade=t=out:st=${(total - 1.6).toFixed(2)}:d=1.6[m0];` +
      `[m0][key]sidechaincompress=threshold=0.06:ratio=1.6:attack=60:release=500[m];[sp][m]amix=inputs=2:normalize=0[x];`;
    log(`mix: voice ${V} LUFS, music ${M} → ${(V - MUSIC_LU).toFixed(1)} LUFS`);
  } else g += '[key]anullsink;[sp]anull[x];';
  g += `[x]loudnorm=I=-14:TP=-1.5:LRA=11,aresample=192000,alimiter=limit=0.66:attack=2:release=60:level=disabled,aresample=48000,atrim=0:${total.toFixed(3)}[a]`;
  ff([...inp, '-filter_complex', g, '-map', '0:v', '-map', '[a]', '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-pix_fmt', 'yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
    '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', final]);
  // lock 3 (owner 2026-12-28: "this mistake must never happen again"): a finished film with the TV-snow noise is never handed on
  const bad = hissIn(final); if (bad.length) { fs.renameSync(final, final + '.noisy'); throw new Error(`static noise in the finished film at ${JSON.stringify(bad)} s, not published`); }
  return { final, total, starts, shots: segs.map(x => ({ name: x.name, at: x.at, seconds: x.n / FPS, clip: !x.still && !/_still/.test(x.clip) })) };
}
