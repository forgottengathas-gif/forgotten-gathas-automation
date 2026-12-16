// Shorts from a finished long video (owner 2026-11-12: 4 Shorts a day on YouTube, Facebook and Instagram).
// AI picks self-contained gripping moments (30-44 s, so the same file also works as an Instagram Reel — the IG API
// failed above ~45 s on every account so far); each is cut from final.mp4 and rebuilt vertically (1080x1920):
// blurred fill, the 16:9 picture in the middle, a big Hindi hook on top, big timed Hindi captions under it, and
// "पूरी गाथा YouTube पर — Forgotten Gathas" at the bottom.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, aiJson, log } from './lib.js';
import { textPng, escHtml } from './ui.js';
import { rulesFor } from './rules.js';

const MAX = 44, MIN = 25;
const assTime = t => { const cs = Math.max(0, Math.round(t * 100)); return `${Math.floor(cs / 360000)}:${String(Math.floor(cs / 6000) % 60).padStart(2, '0')}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`; };
const assEsc = s => String(s).replace(/[{}\\]/g, '').replace(/\n/g, ' ');

// scenes: [{text, start, vo}] on the final video's timeline
export async function makeShorts(dir, script, scenes, count = 4) {
  const list = scenes.map((s, i) => `[${i}] (${s.vo.toFixed(1)}s) ${s.text}`).join('\n');
  const { data } = await aiJson(
    `These are the narrated scenes of a Hindi history documentary video "${script.pack.title}" (index, seconds, text):\n${list.slice(0, 14000)}\n\n` +
    `Pick ${count} Shorts. Each = a run of CONSECUTIVE scenes totalling ${MIN + 5}-${MAX} seconds that grips on its ` +
    `own: it starts on a strong line (a battle cry, a siege, a betrayal, an astonishing fact, a mystery) and ends on a punch or an open ` +
    `question that makes people want the full story. Spread them across the story (beginning, middle, before the ` +
    `climax); never give away the final twist. No overlaps. For each give a hook for the top of the screen (Hindi in ` +
    `Devanagari, max 6 words, true to the clip) and a Shorts title (Hindi, max 70 chars, honest curiosity about the event or person — never words like "प्रमाण नहीं", "लोककथा", "अधूरा").\n` +
    rulesFor('shorts') +
    `Return JSON {"shorts":[{"from":first index,"to":last index,"hook":"...","title":"..."}]}`,
    { check: d => { if (!d.shorts?.length) throw new Error('no shorts'); return d; }, temperature: 0.6 },
  );
  const clipText = sh => scenes.slice(Number(sh.from), Number(sh.to) + 1).map(s => s.text).join(' ');
  const fix = await aiJson(
    `Check each Short's title and hook against what its clip actually says. Keep curiosity, remove anything invented ` +
    `or exaggerated.\n` + JSON.stringify(data.shorts.map((sh, i) => ({ i, title: sh.title, hook: sh.hook, clip: clipText(sh).slice(0, 1500) }))) +
    `\nReturn JSON {"shorts":[{"i":0,"title":"honest Hindi title max 70 chars","hook":"honest Hindi hook max 6 words"}]}`,
    { check: d => { if (!d.shorts?.length) throw new Error('no fixes'); return d; }, temperature: 0.3 },
  ).catch(() => null);
  for (const f of fix?.data?.shorts || []) if (data.shorts[f.i] && f.title) Object.assign(data.shorts[f.i], { title: f.title, hook: f.hook || data.shorts[f.i].hook });

  fs.mkdirSync(path.join(dir, 'fonts'), { recursive: true });
  for (const f of fs.readdirSync(path.join(ROOT, 'fonts')).filter(f => f.endsWith('.ttf'))) fs.copyFileSync(path.join(ROOT, 'fonts', f), path.join(dir, 'fonts', f));
  const out = [];
  for (const [k, sh] of data.shorts.slice(0, count).entries()) {
    let a = Math.max(0, Math.min(scenes.length - 1, Number(sh.from))), b = Math.max(a, Math.min(scenes.length - 1, Number(sh.to)));
    // keep it ≤ MAX s (Instagram): drop scenes from the end; too short: add the next scene if it fits
    while (b > a && scenes[b].start + scenes[b].vo - scenes[a].start > MAX - 0.6) b--;
    while (b + 1 < scenes.length && scenes[b + 1].start + scenes[b + 1].vo - scenes[a].start <= MAX - 0.6 && scenes[b].start + scenes[b].vo - scenes[a].start < MIN + 5) b++;
    const start = scenes[a].start, dur = Math.min(MAX, scenes[b].start + scenes[b].vo + 0.6 - start);
    if (dur < MIN) { log(`short ${k + 1} skipped: only ${dur.toFixed(0)} s`); continue; }
    // captions: each scene's words in chunks of 4, spread over that scene's spoken time. Every text is a PNG drawn by
    // Chrome (correct Hindi shaping) and overlaid at its time — never libass (it broke matras on the runner).
    const cdir = path.join(dir, `sh${k}`); fs.mkdirSync(cdir, { recursive: true });
    const caps = [];
    for (let i = a; i <= b; i++) {
      const words = scenes[i].text.split(/\s+/).filter(Boolean), chunks = [];
      for (let w = 0; w < words.length; w += 4) chunks.push(words.slice(w, w + 4).join(' '));
      if (chunks.length > 1 && chunks.at(-1).split(' ').length < 2) chunks.splice(-2, 2, chunks.at(-2) + ' ' + chunks.at(-1));
      const t0 = scenes[i].start - start + 0.15, per = (scenes[i].vo - 0.2) / chunks.length;
      chunks.forEach((c, j) => caps.push({ t: t0 + j * per, e: Math.min(dur, t0 + (j + 1) * per), text: c }));
    }
    const OUT = 'text-shadow:-5px -5px 0 #000,5px -5px 0 #000,-5px 5px 0 #000,5px 5px 0 #000,0 6px 0 #000,0 8px 18px rgba(0,0,0,.8)';
    const frame = textPng(`<div class="h">${escHtml(sh.hook)}</div><div class="g">पूरी गाथा YouTube पर — Forgotten Gathas ▶</div>`,
      `.h{position:absolute;left:60px;right:60px;top:250px;text-align:center;font:800 104px/1.2 M;color:#ffd540;${OUT}}` +
      `.g{position:absolute;left:0;right:0;bottom:220px;text-align:center;font:800 48px M;color:#f0d890;${OUT}}`, path.join(cdir, 'frame.png'), 1080, 1920);
    const capPng = caps.map((c, j) => textPng(`<div class="c">${escHtml(c.text)}</div>`,
      `.c{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:0 60px;font:800 78px/1.25 M;color:#fff;${OUT}}`,
      path.join(cdir, `c${j}.png`), 1080, 320));
    let g = `[0:v]split[a][b];[a]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=24:2,eq=brightness=-0.25[bg];` +
      `[b]scale=1080:-2[fg];[bg][fg]overlay=0:(H-h)/2-60[s0];[s0][1:v]overlay=0:0[t0];`;
    caps.forEach((c, j) => { g += `[t${j}][${j + 2}:v]overlay=0:1290:enable='between(t,${c.t.toFixed(2)},${c.e.toFixed(2)})'[t${j + 1}];`; });
    g += `[t${caps.length}]format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv[v]`;
    fs.writeFileSync(path.join(dir, `short${k}.filter`), g);
    const outF = `short${k}.mp4`;
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', start.toFixed(2), '-t', dur.toFixed(2), '-i', 'final.mp4',
      '-loop', '1', '-i', path.relative(dir, frame), ...capPng.flatMap(p => ['-loop', '1', '-i', path.relative(dir, p)]),
      '-/filter_complex', `short${k}.filter`,
      '-map', '[v]', '-map', '0:a', '-t', dur.toFixed(2), '-r', '30', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-c:a', 'aac', '-b:a', '160k',
      '-af', 'afade=t=out:st=' + (dur - 0.8).toFixed(2) + ':d=0.8', '-movflags', '+faststart', `short${k}.tmp.mp4`], { cwd: dir, stdio: 'inherit' });
    fs.renameSync(path.join(dir, `short${k}.tmp.mp4`), path.join(dir, outF));
    out.push({ file: outF, title: String(sh.title).slice(0, 90), hook: sh.hook, start, dur });
    log(`short ${k + 1}: ${dur.toFixed(0)} s — ${sh.title}`);
  }
  fs.writeFileSync(path.join(dir, 'shorts.json'), JSON.stringify(out, null, 2));
  return out;
}
