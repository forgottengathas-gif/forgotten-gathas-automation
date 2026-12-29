// Shorts (owner's reference 2026-12-28: youtu.be/shorts/1BiZw_dpM58, 3.1 lakh views from a channel with 453 subs):
// every Short is its OWN small story with its own voice, not a piece cut out of the long video. First line = a fact that
// sounds impossible, then one person's story, then the answer. Full vertical moving pictures (our clips of the long
// video, cropped around the main subject), 2-3 word captions low in the middle, dark realistic look, no logo cards.
// 34-44 s, because the Instagram API refused longer files on every account so far.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, aiJson, env, log, tts, TTS_MODELS } from './lib.js';
import { NARRATOR, bannedHits } from './script_writer.js';
import { textPng, escHtml } from './ui.js';
import { spokenHindi } from './hindi_numbers.js';
import { rulesFor } from './rules.js';
import { musicBed } from './music.js';
import { dur, lufs } from './film.js';

const MAX = 44, MIN = 26, FPS = 24, words = t => String(t).trim().split(/\s+/).filter(Boolean);
const ff = a => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a], { stdio: ['ignore', 'inherit', 'inherit'] });

export async function writeShorts(s, shots, count) {
  const facts = s.script.chapters.map(c => c.scenes.map(x => x.text).join(' ')).join('\n').slice(0, 15000);
  const pics = shots.filter(x => !x.h.host && !x.h.line).map(x => `${x.n}: ${[(x.h.who || []).join('+'), x.h.others, x.h.doing].filter(Boolean).join(', ').slice(0, 150)}`).join('\n');
  const { data } = await aiJson(`${NARRATOR}\n\nWrite ${count} different YouTube Shorts in Hindi from the facts of this history film (use only these facts):\n${facts}\n\n` +
    `Each Short is a COMPLETE small story of its own (nobody has seen the film): line 1 = one concrete fact that sounds impossible, max 10 words, no greeting, no question; ` +
    `line 2 = the open question with क्या, क्यों or कैसे, about exactly that fact; then ONE person or ONE moment told step by step with rising tension, "लेकिन" and "इसलिए" between the steps; ` +
    `in the middle a turn that makes the obvious answer wrong and opens a second small question; the answer comes only in the last two lines, with a punch that leads back into line 1. ` +
    `9-11 lines of 6-11 words, 78-92 words together, spoken, short, concrete. Each Short about something else.\n` +
    `For every line choose the moving picture that shows it (number); don't use a number twice in one Short:\n${pics}\n` + rulesFor('shorts') +
    `Return JSON {"shorts":[{"title":"Hindi, max 70 chars, honest curiosity","hook":"max 5 Hindi words","lines":[{"text":"...","shot":12}]}]}`,
  { check: d => {
    const ok = new Set(shots.map(x => x.n));
    d.shorts = (d.shorts || []).filter(h => h.title && h.lines?.length >= 6 && !bannedHits(h.lines.map(l => l.text).join(' ')).length);
    for (const h of d.shorts) { const n = h.lines.reduce((a, l) => a + words(l.text).length, 0); if (n > 104 || n < 55) h.drop = true; h.lines.forEach(l => { l.shot = ok.has(Number(l.shot)) ? Number(l.shot) : shots[0].n; }); }
    d.shorts = d.shorts.filter(h => !h.drop);
    const asks = d.shorts.filter(h => h.lines.slice(0, 3).some(l => /\?/.test(l.text))); if (asks.length) d.shorts = asks;   // the question must be open within the first three lines
    d.shorts = d.shorts.slice(0, count);
    if (!d.shorts.length) throw new Error('no usable shorts'); return d; }, temperature: 0.75 });
  const fix = await aiJson(`Facts:\n${facts}\n\nCheck these Shorts. Any line, title or hook that says more than the facts → rewrite it honestly in the same length and voice.\n` +
    JSON.stringify(data.shorts.map((h, i) => ({ i, title: h.title, hook: h.hook, lines: h.lines.map(l => l.text) }))) + `\nReturn JSON {"shorts":[{"i":0,"title":"...","hook":"...","lines":["same number of lines"]}]}`,
  { check: d => { if (!d.shorts?.length) throw new Error('no check'); return d; }, temperature: 0.2 }).catch(() => null);
  for (const f of fix?.data.shorts || []) { const h = data.shorts[f.i]; if (h && f.lines?.length === h.lines.length) { h.title = f.title || h.title; h.hook = f.hook || h.hook; h.lines.forEach((l, k) => { l.text = f.lines[k] || l.text; }); } }
  return data.shorts;
}

// 200000 → 2 लाख, 15000 → 15 हज़ार (years stay digits)
export const nice = t => String(t).replace(/\d[\d,]{3,}/g, x => { const n = Number(x.replace(/,/g, ''));
  return n >= 1e7 && n % 1e6 === 0 ? `${n / 1e7} करोड़` : n >= 1e5 && n % 1e4 === 0 ? `${n / 1e5} लाख` : n >= 3000 && n % 1000 === 0 ? `${n / 1000} हज़ार` : x; });
// 2-3 words at a time, never one word alone, timed by the letters inside each spoken line
export function captions(text, at, len) {
  const out = []; let cur = [];
  for (const x of words(nice(text))) { cur.push(x); if (cur.length === 3 || (cur.length === 2 && cur.join('').length > 11) || /[।!?…,]$/.test(x)) { out.push(cur); cur = []; } }
  if (cur.length) out.push(cur);
  for (let i = out.length - 1; i > 0; i--) if (out[i].length === 1) { if (out[i - 1].length < 3) out[i - 1].push(...out.splice(i, 1)[0]); else out[i].unshift(out[i - 1].pop()); }
  if (out.length > 1 && out[0].length === 1) out[1].unshift(...out.shift());
  const c = out.map(x => x.join(' ')), all = c.join('').length; let t = at;
  return c.map(x => { const d = len * x.length / all, r = { text: x.replace(/[।]/g, ''), t, e: t + d }; t += d; return r; });
}

export async function makeShorts(dir, s, shots, count = 4) {
  const planF = path.join(dir, 'shorts_plan.json'); let plan;
  try { plan = JSON.parse(fs.readFileSync(planF, 'utf8')); } catch { plan = await writeShorts(s, shots, count); fs.writeFileSync(planF, JSON.stringify(plan, null, 1)); }
  const out = [];
  for (const [k, h] of plan.entries()) {
    const T = path.join(dir, `sh${k}`), file = `short${k}.mp4`; fs.mkdirSync(T, { recursive: true });
    try {
      const wav = path.join(T, 'voice.wav');
      if (!fs.existsSync(wav)) await tts(h.lines.map(l => spokenHindi(l.text)).join('\n'), wav, { voice: env.VOICE || 'Algenib', models: TTS_MODELS });
      fs.writeFileSync(path.join(T, 'lines.json'), JSON.stringify(h.lines.map(l => spokenHindi(l.text))));
      execFileSync('python', ['-I', path.join(ROOT, 'scripts', 'align.py'), wav, path.join(T, 'lines.json'), path.join(T, 'l_')], { stdio: 'ignore' });
      const cut = h.lines.map((_, i) => dur(path.join(T, `l_${String(i).padStart(3, '0')}.wav`))), raw = cut.reduce((a, b) => a + b, 0);
      const tempo = Math.min(1.22, Math.max(Number(env.VOICE_TEMPO || 1.08), raw / (MAX - 0.8))), total = raw / tempo + 0.5;
      if (total > MAX + 0.3 || total < MIN) { log(`short ${k + 1} skipped: ${total.toFixed(0)} s`); continue; }
      let t = 0; const caps = [], segs = [];
      h.lines.forEach((l, i) => {
        const len = cut[i] / tempo, x = shots.find(y => y.n === l.shot), f0 = Math.round(t * FPS), f1 = Math.round((i === h.lines.length - 1 ? total : t + len) * FPS), n = f1 - f0;
        caps.push(...captions(l.text, t, len)); t += len;
        const clip = fs.existsSync(x.mot) ? x.mot : null, seg = path.join(T, `v${i}.mp4`), fx = Math.min(1, Math.max(0, ((s.eye?.[x.n]?.focus ?? 50) / 100 * 3413 - 540) / 2333));
        const have = clip ? dur(clip) : 0, slow = clip ? Math.max(1, (n / FPS) / (have - 0.09)) : 1;
        const v = `scale=3413:1920:flags=lanczos,crop=1080:1920:${Math.round(fx * 2333)}:0,`;
        ff([...(clip ? ['-i', clip] : ['-loop', '1', '-framerate', String(FPS), '-i', x.img]), '-vf', (clip ? `setpts=${slow.toFixed(4)}*(PTS-STARTPTS),fps=${FPS},` : '') + v +
          (clip ? '' : `zoompan=z='1+0.0009*on':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=1080x1920:fps=${FPS},`) + 'eq=contrast=1.05:saturation=1.05:brightness=-0.02,unsharp=5:5:0.4,setsar=1,scale=out_range=tv:out_color_matrix=bt709,format=yuv420p,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
          '-frames:v', String(n), '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', seg]);
        segs.push(seg);
      });
      // 2026-12-29: a still (full range) after a moving clip (tv range) restarted the filters and every later caption vanished → all pieces must be alike
      const kinds = new Set(segs.map(f => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=pix_fmt,color_range,color_space', '-of', 'csv=p=0', f]).toString().trim()));
      if (kinds.size > 1) throw new Error('pieces differ: ' + [...kinds].join(' | '));
      fs.writeFileSync(path.join(T, 'v.txt'), segs.map(f => `file '${path.resolve(f).replace(/\\/g, '/')}'`).join('\n'));
      const bed = (await musicBed(path.join(T, 'bed.wav'), total + 1)).file, V = lufs(wav), gain = V - 11 - lufs(bed);
      const png = caps.map((c, j) => textPng(`<div class="c">${escHtml(c.text)}</div>`,
        `.c{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:0 70px;font:800 92px/1.2 M;color:#fff;-webkit-text-stroke:14px #000;paint-order:stroke fill;text-shadow:0 6px 20px rgba(0,0,0,.85)}`, path.join(T, `c${j}.png`), 1080, 300));
      // captions change on frames; each PNG is only read once
      let g = '', last = '[0:v]'; caps.forEach((c, j) => { g += `${last}[${j + 3}:v]overlay=0:1230:enable='between(t,${c.t.toFixed(3)},${(c.e - 0.001).toFixed(3)})'[o${j}];`; last = `[o${j}]`; });
      g += `${last}format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv[v];` +
        `[1:a]atempo=${tempo.toFixed(4)},highpass=f=70,aresample=48000,aformat=channel_layouts=stereo,apad[vo];[2:a]volume=${gain.toFixed(1)}dB,afade=t=out:st=${(total - 0.7).toFixed(2)}:d=0.7[m];[vo][m]amix=inputs=2:normalize=0,loudnorm=I=-14:TP=-1.5,aresample=48000[a]`;
      fs.writeFileSync(path.join(T, 'f.txt'), g);
      ff(['-f', 'concat', '-safe', '0', '-i', path.join(T, 'v.txt'), '-i', wav, '-i', bed, ...png.flatMap(p => ['-i', p]), '-/filter_complex', path.join(T, 'f.txt'), '-map', '[v]', '-map', '[a]', '-t', total.toFixed(3), '-r', String(FPS),
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', path.join(dir, file)]);
      out.push({ file, title: String(h.title).slice(0, 90), hook: h.hook, dur: total, text: h.lines.map(l => l.text).join(' ') });
      log(`short ${k + 1}: ${total.toFixed(0)} s: ${h.title}`);
    } catch (e) { log(`short ${k + 1} failed:`, e.message.slice(0, 160)); if (e.quota) break; }
  }
  fs.writeFileSync(path.join(dir, 'shorts.json'), JSON.stringify(out, null, 2));
  return out;
}
