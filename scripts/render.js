// Long-form renderer: per-scene clips (Ken Burns / UI motion graphics), chapter title cards, grouped crossfades,
// Devanagari subtitles + chapter cards (ASS via libass = proper Hindi shaping), soft grain, music bed under the
// voice, -14 LUFS, preflight checks.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { ROOT, log, writeWav } from './lib.js';
import { OPAQUE_UI, textPng, escHtml } from './ui.js';

// GAP 0: scene cuts often fall mid-sentence; an added pause there made the voice sound stuck (owner, 2026-11-03)
const FPS = 30, XF = 0.5, GAP = 0, W = 1920, H = 1080;
const SET = 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv';
const ff = (args, cwd) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'inherit', cwd });
export const dur = f => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());
const frames = sec => Math.round(sec * FPS);
// owner's reference channels show no subtitles (big golden title words instead) → off unless SUBTITLES=true
// music level under the voice in dB (owner 2026-11-13: louder, never ducked; was -15 with sidechain ducking)
const MUSIC_DB = Number(process.env.MUSIC_DB ?? -10);
const SUBS = String(process.env.SUBTITLES ?? 'false') === 'true';

// ASS subtitle file: chapter cards (Tiro Devanagari) + Hindi subtitles (Mukta ExtraBold, yellow like the niche).
// FFmpeg drawtext can't shape Devanagari; libass (HarfBuzz) can.
const assTime = t => { const cs = Math.max(0, Math.round(t * 100)); return `${Math.floor(cs / 360000)}:${String(Math.floor(cs / 6000) % 60).padStart(2, '0')}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`; };
const assText = t => String(t).replace(/[{}\\]/g, '').replace(/\n/g, ' ');
function writeAss(file, scenes, starts) {
  const ev = [];
  scenes.forEach((sc, i) => {
    if (!SUBS || sc.ui?.type === 'text') return;   // big on-screen text already says it
    // 2-line max chunks of ~7 words, timed by their share of the scene's characters
    const words = sc.text.split(/\s+/).filter(Boolean), chunks = [];
    for (let k = 0; k < words.length; k += 7) chunks.push(words.slice(k, k + 7).join(' '));
    if (chunks.length > 1 && chunks.at(-1).split(' ').length < 3) chunks.splice(-2, 2, chunks.at(-2) + ' ' + chunks.at(-1));
    const total = chunks.reduce((n, c) => n + c.length, 0) || 1;
    let t = starts[i];
    for (const c of chunks) {
      const d = sc.vo * c.length / total;
      ev.push(`Dialogue: 0,${assTime(t)},${assTime(t + d)},Sub,,0,0,0,,${assText(c)}`);
      t += d;
    }
  });
  fs.writeFileSync(file, `[Script Info]\nScriptType: v4.00+\nPlayResX: ${W}\nPlayResY: ${H}\nWrapStyle: 0\n\n` +
    `[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n` +
    `Style: Sub,Mukta ExtraBold,62,&H0000D8FF,&H0000D8FF,&H00000000,&H96000000,0,0,0,0,100,100,0,0,1,4,2,2,120,120,60,1\n` +
    `Style: Chapter,Tiro Devanagari Hindi,84,&H00D6F3FF,&H00D6F3FF,&H00101A2A,&HA0101020,0,0,0,0,100,100,0,0,3,18,0,5,100,100,0,1\n\n` +
    `[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${ev.join('\n')}\n`);
}

// scenes: [{text, visual, img, mapDir, vo, chapterTitle?}] ; returns timings
export function renderVideo(scenes, dir, { musicFiles = [], vcodec = ['libx264', '-preset', 'veryfast', '-crf', '20'] } = {}) {
  const clipsDir = path.join(dir, 'clips');
  fs.mkdirSync(clipsDir, { recursive: true });
  scenes.forEach((sc, i) => {
    sc.len = frames(sc.vo + GAP + (i < scenes.length - 1 ? XF : 0)) / FPS;
    const out = path.join(clipsDir, `c${String(i).padStart(3, '0')}.mp4`);
    // UI state times are needed for the chime track even when the clip already exists (resumed render)
    const opaque = OPAQUE_UI.includes(sc.ui?.type);
    const uiT = () => { const N0 = sc.uiStates.length, sp = Math.max(0.6, sc.len * 0.75); sc.uiTimes = sc.uiStates.map((_, k) => +((opaque ? 0 : 0.25) + k * sp / N0).toFixed(2)); };
    if (sc.visual === 'ui' && sc.uiStates?.length) uiT();
    if (fs.existsSync(out)) return;
    const n = frames(sc.len);
    const card = '';
    if (sc.visual === 'ui' && sc.uiStates?.length) {
      // motion graphic: blurred, darkened story picture (slow push-in) + transparent UI states fading in one by one
      const N = sc.uiStates.length;
      uiT();
      let g = `[0:v]scale=${W * 1.2}:${H * 1.2}:force_original_aspect_ratio=increase:out_color_matrix=bt709,crop=${W * 1.2}:${H * 1.2},` +
        `zoompan=z='1.0+0.06*on/${n}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${n}:s=${W}x${H}:fps=${FPS},` +
        (sc.ui?.type === 'text' ? 'eq=brightness=-0.12:saturation=1.05[b0];' : 'boxblur=18:2,eq=brightness=-0.32:saturation=0.8[b0];');
      sc.uiStates.forEach((_, k) => {
        g += `[${k + 1}:v]format=rgba,fade=t=in:st=${sc.uiTimes[k]}:d=0.3:alpha=1[u${k}];[b${k}][u${k}]overlay=0:0:enable='gte(t,${sc.uiTimes[k]})'[b${k + 1}];`;
      });
      // documentary-kit pages are opaque full frames → a slow push-in on the whole graphic (owner 2026-12-12)
      g += `[b${N}]` + (opaque ? `zoompan=z='1.0+0.05*on/${n}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${W}x${H}:fps=${FPS},` : '') + `format=yuv420p,${SET}[v]`;
      ff(['-loop', '1', '-i', sc.img, ...sc.uiStates.flatMap(p => ['-loop', '1', '-i', p]), '-filter_complex', g, '-map', '[v]',
        '-frames:v', String(n), '-r', String(FPS), '-c:v', ...vcodec, out + '.tmp.mp4']);
    } else if (sc.visual === 'ink' && sc.motion && fs.existsSync(sc.motion)) {
      // moving clip (MiniMax H3, 832x480, ~5.2 s): upscale, slow down up to 1.6x to fill the scene, then hold the last frame
      const cd = Math.max(1, dur(sc.motion)), k = Math.min(1.6, Math.max(1, sc.len / cd));
      ff(['-i', sc.motion, '-an', '-vf',
        `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H},unsharp=5:5:0.5,` +
        `setpts=${k.toFixed(3)}*PTS,fps=${FPS},tpad=stop_mode=clone:stop_duration=60,trim=duration=${sc.len.toFixed(3)},format=yuv420p,${SET}`,
        '-r', String(FPS), '-c:v', ...vcodec, out + '.tmp.mp4']);
    } else if (sc.visual === 'map' && sc.mapDir) {
      ff(['-framerate', String(FPS), '-i', path.join(sc.mapDir, 'f%04d.png'),
        '-vf', `scale=${W}:${H},tpad=stop_mode=clone:stop_duration=60,trim=duration=${sc.len}${card},format=yuv420p,${SET}`,
        '-r', String(FPS), '-c:v', ...vcodec, out + '.tmp.mp4']);
    } else {
      const moves = [
        `z='1.0+0.12*on/${n}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`,
        `z='1.12-0.12*on/${n}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`,
        `z='1.1':x='(iw-iw/zoom)*on/${n}':y='ih/2-(ih/zoom/2)'`,
        `z='1.1':x='(iw-iw/zoom)*(1-on/${n})':y='(ih-ih/zoom)*0.3'`,
        `z='1.0+0.08*on/${n}':x='(iw-iw/zoom)*0.2':y='(ih-ih/zoom)*(1-on/${n})'`,
      ];
      const base = `scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase:out_color_matrix=bt709,crop=${W * 2}:${H * 2}`;
      if (n > 7 * FPS) {
        const n1 = Math.round(n * 0.5), n2 = n - n1;
        const fx = [0.12, 0.5, 0.88][i % 3], fy = [0.35, 0.55, 0.4][(i + 1) % 3];
        const close = `z='1.45+0.08*on/${n2}':x='(iw-iw/zoom)*${fx}':y='(ih-ih/zoom)*${fy}'`;
        ff(['-loop', '1', '-i', sc.img, '-filter_complex',
          `[0:v]${base},split[a][b];[a]zoompan=${moves[i % moves.length]}:d=${n1}:s=${W}x${H}:fps=${FPS},trim=end_frame=${n1},setpts=PTS-STARTPTS[p];` +
          `[b]zoompan=${close}:d=${n2}:s=${W}x${H}:fps=${FPS},trim=end_frame=${n2},setpts=PTS-STARTPTS[q];` +
          `[p][q]concat=n=2:v=1:a=0,format=yuv420p,${SET}[v]`,
          '-map', '[v]', '-frames:v', String(n), '-c:v', ...vcodec, out + '.tmp.mp4']);
      } else ff(['-loop', '1', '-i', sc.img, '-vf',
        `${base},zoompan=${moves[i % moves.length]}:d=${n}:s=${W}x${H}:fps=${FPS}${card},format=yuv420p,${SET}`,
        '-frames:v', String(n), '-c:v', ...vcodec, out + '.tmp.mp4']);
    }
    fs.renameSync(out + '.tmp.mp4', out);
    if (i % 10 === 0) log(`clip ${i + 1}/${scenes.length}`);
  });

  // crossfades in groups of 12 (one giant xfade graph with 90 inputs is slow and memory hungry)
  const clip = i => path.join(clipsDir, `c${String(i).padStart(3, '0')}.mp4`);
  const xfadeChain = (files, lens, out) => {
    if (files.length === 1) { fs.copyFileSync(files[0], out); return; }
    let chain = '', last = '[0:v]', t = 0;
    for (let i = 1; i < files.length; i++) {
      t += lens[i - 1] - XF;
      chain += `${last}[${i}:v]xfade=transition=fade:duration=${XF}:offset=${t.toFixed(3)}[v${i}];`;
      last = `[v${i}]`;
    }
    ff([...files.flatMap(f => ['-i', f]), '-filter_complex', chain.slice(0, -1).replace(/\[v\d+\]$/, '') + '[vout]',
      '-map', '[vout]', '-c:v', ...vcodec, out]);
  };
  const groups = [];
  for (let g = 0; g * 12 < scenes.length; g++) {
    const idx = scenes.map((_, i) => i).slice(g * 12, g * 12 + 12);
    const out = path.join(clipsDir, `g${g}.mp4`);
    if (!fs.existsSync(out)) xfadeChain(idx.map(clip), idx.map(i => scenes[i].len), out);
    groups.push(out);
  }
  const video = path.join(dir, 'video.mp4');
  xfadeChain(groups, groups.map(dur), path.join(dir, 'video_raw.mp4'));

  // voice placement: scene i starts where its clip starts
  const starts = []; let t = 0;
  scenes.forEach((sc, i) => { starts.push(t + 0.15); sc.start = t; t += sc.len - (i < scenes.length - 1 ? XF : 0); });
  writeAss(path.join(dir, 'subs.ass'), scenes, starts);
  fs.mkdirSync(path.join(dir, 'fonts'), { recursive: true });
  for (const f of fs.readdirSync(path.join(ROOT, 'fonts')).filter(f => f.endsWith('.ttf'))) fs.copyFileSync(path.join(ROOT, 'fonts', f), path.join(dir, 'fonts', f));
  // relative paths + cwd = no Windows drive-letter escaping inside the filter
  // chapter titles (owner 2026-12-12: no white-on-box card, and libass broke the Hindi on the runner): a gold glowing
  // title with thin rules, drawn by Chrome, faded in/out over the picture
  const cards = scenes.filter(sc => sc.chapterTitle).map((sc, k) => ({ t: sc.start + 0.3, png: textPng(
    `<div class="w"><div class="r"></div><div class="c">${escHtml(sc.chapterTitle)}</div><div class="r"></div></div>`,
    `.w{position:absolute;left:0;right:0;top:50%;transform:translateY(-50%);display:flex;flex-direction:column;align-items:center;gap:26px;` +
    `padding:60px 0;background:radial-gradient(ellipse at center,rgba(0,0,0,.55) 0%,rgba(0,0,0,0) 70%)}` +
    `.c{max-width:1500px;text-align:center;font:400 92px/1.3 T;color:#ffe6a8;text-shadow:0 0 18px rgba(255,190,80,.85),0 0 46px rgba(255,150,40,.5),0 4px 10px #000}` +
    `.r{width:520px;height:3px;background:linear-gradient(90deg,transparent,#e8b44c,transparent)}`,
    path.join(dir, `chapter${k}.png`), W, H) }));
  const ins = cards.flatMap(c => ['-loop', '1', '-t', '3.9', '-i', path.basename(c.png)]);
  let g = '[0:v]vignette=PI/6' + (SUBS ? ',subtitles=subs.ass:fontsdir=fonts' : '') + '[v0]';
  cards.forEach((c, k) => {
    g += `;[${k + 1}:v]format=rgba,fade=in:st=0:d=0.5:alpha=1,fade=out:st=3.4:d=0.5:alpha=1,setpts=PTS-STARTPTS+${c.t.toFixed(2)}/TB[c${k}]` +
      `;[v${k}][c${k}]overlay=0:0:eof_action=pass[v${k + 1}]`;
  });
  g += `;[v${cards.length}]format=yuv420p,${SET}[vo]`;
  ff(['-i', 'video_raw.mp4', ...ins, '-filter_complex', g, '-map', '[vo]', '-c:v', ...vcodec, 'video.mp4'], dir);

  const total = dur(video);
  const list = path.join(dir, 'vo_list.txt');
  // build the voice track by padding each clip to its slot, then concat (no 90-input amix)
  scenes.forEach((sc, i) => {
    const slot = (i < scenes.length - 1 ? starts[i + 1] : total) - starts[i];
    ff(['-i', sc.voFile, '-af', `aresample=48000,apad,atrim=0:${slot.toFixed(3)}`, '-ac', '1', path.join(dir, 'clips', `a${i}.wav`)]);
  });
  fs.writeFileSync(list, `file 'silence.wav'\n` + scenes.map((_, i) => `file 'clips/a${i}.wav'`).join('\n'));
  ff(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', String(starts[0]), path.join(dir, 'silence.wav')]);
  ff(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', path.join(dir, 'voice.wav')]);

  // soft notification sound under each new UI state (our own synthesized chime: two sine partials, fast decay)
  const sfxF = path.join(dir, 'sfx.wav');
  const SR = 48000, events = [];
  scenes.forEach((sc, i) => { if (sc.visual === 'ui' && sc.uiTimes && ['whatsapp', 'call', 'bank', 'note'].includes(sc.ui?.type)) sc.uiTimes.forEach(t => events.push(sc.start + t)); });
  const pcm = new Int16Array(Math.ceil((total + 1) * SR));
  for (const t0 of events) {
    const s0 = Math.round(t0 * SR);
    for (let k = 0; k < SR * 0.35 && s0 + k < pcm.length; k++) {
      const t = k / SR, env = Math.exp(-t * 14);
      const v = 0.22 * env * (Math.sin(2 * Math.PI * 1318.5 * t) + 0.6 * Math.sin(2 * Math.PI * (t < 0.08 ? 1046.5 : 1568) * t));
      pcm[s0 + k] = Math.max(-32767, Math.min(32767, pcm[s0 + k] + v * 32767));
    }
  }
  writeWav(sfxF, Buffer.from(pcm.buffer), SR);
  log('ui sounds:', events.length);

  // music bed: shuffled tracks chained with 3 s crossfades until the video is covered; a function gets the scene
  // timings and returns the files (Forgotten Gathas: one mood-fitted bed aligned to the chapters)
  if (typeof musicFiles === 'function') musicFiles = musicFiles(scenes, total);
  const mix = path.join(dir, 'mix.wav');
  if (musicFiles.length) {
    const bed = []; let covered = 0;
    while (covered < total + 5) { const f = musicFiles[bed.length % musicFiles.length]; bed.push(f); covered += dur(f) - 3; }
    let g = bed.map((_, i) => `[${i + 1}:a]aresample=48000,highpass=f=60,lowpass=f=5000,afftdn=nf=-25,loudnorm=I=-16:TP=-2[m${i}]`).join(';') + ';';
    let lastM = '[m0]';
    for (let i = 1; i < bed.length; i++) { g += `${lastM}[m${i}]acrossfade=d=3[x${i}];`; lastM = `[x${i}]`; }
    // owner 2026-11-13: music always suspenseful + dramatic, and no static/hiss — low-passed + denoised, ducked under the voice
    g += `${lastM}volume=${MUSIC_DB}dB,atrim=0:${total.toFixed(3)},afade=t=in:d=1.2,afade=t=out:st=${(total - 4).toFixed(3)}:d=4[m];` +
      `[0:a]aresample=48000,highpass=f=70,lowpass=f=11000,afftdn=nf=-35:nt=w,acompressor=threshold=-18dB:ratio=3:attack=5:release=150:makeup=3,loudnorm=I=-14:TP=-1.5:LRA=7,agate=threshold=0.012:ratio=6:attack=3:release=120,afade=t=out:st=${(total - 1.5).toFixed(3)}:d=1.5,anull[v2];[m]anull[md];` +
      `[v2][md]amix=inputs=2:normalize=0,loudnorm=I=-13:TP=-1:LRA=9[out]`;
    g = g.replace('[v2][md]amix=inputs=2:normalize=0,', `[${bed.length + 1}:a]aresample=48000,volume=-6dB[sx];[v2][md][sx]amix=inputs=3:normalize=0,`);
    ff(['-i', path.join(dir, 'voice.wav'), ...bed.flatMap(f => ['-i', f]), '-i', sfxF, '-filter_complex', g, '-map', '[out]', '-ac', '2', '-ar', '48000', mix]);
  } else {
    ff(['-i', path.join(dir, 'voice.wav'), '-i', sfxF, '-filter_complex', '[1:a]aresample=48000,volume=-6dB[sx];[0:a]aresample=48000[v];[v][sx]amix=inputs=2:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11[out]', '-map', '[out]', '-ac', '2', '-ar', '48000', mix]);
  }
  const final = path.join(dir, 'final.mp4');
  ff(['-i', video, '-i', mix, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', final + '.tmp.mp4']);
  fs.renameSync(final + '.tmp.mp4', final);
  return { final, total, starts: scenes.map(s => s.start) };
}

// Never upload a broken file: length, streams, loudness, no static bursts.
export function preflight(file, expectSec) {
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]).toString());
  const v = probe.streams.find(s => s.codec_type === 'video'), a = probe.streams.find(s => s.codec_type === 'audio');
  const d = Number(probe.format.duration);
  const problems = [];
  if (!v || v.width !== W || v.height !== H) problems.push('video stream/size');
  if (!a) problems.push('no audio');
  if (Math.abs(d - expectSec) > 3) problems.push(`duration ${d.toFixed(1)} vs ${expectSec.toFixed(1)}`);
  const lufs = spawnSync('ffmpeg', ['-hide_banner', '-i', file, '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  const I = Number((lufs.match(/I:\s+(-?[\d.]+) LUFS/g) || []).pop()?.match(/-?[\d.]+/)[0]);
  if (!(I > -16.5 && I < -12)) problems.push(`loudness ${I}`);
  return { ok: !problems.length, problems, duration: d, lufs: I };
}
