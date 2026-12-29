// Characters speak their own lines (owner 2026-12-28: "चलता फिरता बोलता"), free and without a graphics card:
// own Gemini voice per person → the shot as a living picture (or its moving clip) → MuseTalk 1.5 (MIT) moves the lips.
// Tested 2026-12-28: a 3.8 s line on a 3D animated face, clean lips, 80 s on the laptop.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, env, log, tts } from './lib.js';
import { castByName } from './director.js';

const HOME = env.MUSETALK || path.join(os.homedir(), 'musetalk');
const PY = env.MUSETALK_PY || path.join(os.homedir(), 'musetalk-venv', 'bin', 'python');
// never the narrator's voice (Algenib); the lite model first, so the narrator keeps his daily requests
const VOICES = { man: ['Orus', 'Fenrir', 'Iapetus', 'Charon', 'Rasalgethi'], old: ['Rasalgethi', 'Charon'], woman: ['Kore', 'Sulafat', 'Leda', 'Aoede'], boy: ['Puck'], girl: ['Leda'] };
const MODELS = ['gemini-3.8-flash-lite-tts', 'gemini-3.1-flash-tts-preview', 'gemini-3.8-flash-tts'];
const secs = f => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' }));

export function voiceOf(bible, name) {
  const c = castByName(bible, name); if (!c) return 'Orus';
  const kind = c.sex === 'man' && c.age >= 60 ? 'old' : c.sex, same = bible.cast.filter(x => (x.sex === 'man' && x.age >= 60 ? 'old' : x.sex) === kind);
  const list = VOICES[kind] || VOICES.man; return list[same.indexOf(c) % list.length];
}
export async function sayLine(bible, name, text, wav) {
  if (!fs.existsSync(wav)) { const r = await tts(text, wav, { voice: voiceOf(bible, name), models: MODELS }); log(`${name} says: ${text} (${r.model}, ${r.seconds.toFixed(1)} s)`); }
  return secs(wav);
}
// shots: [{img, wav, out, base}]; base = moving clip if there is one. A line without lips still gets its voice.
export function talkClips(shots, dir) {
  const todo = shots.filter(x => !fs.existsSync(x.out)); if (!todo.length) return;
  const jobs = todo.map((x, i) => (x.len = secs(x.wav) + 0.35, x.clip = x.base && fs.existsSync(x.base) ? x.base : path.join(dir, `talk${i}_base.mp4`), x)).filter(x => !fs.existsSync(x.clip));
  if (jobs.length) { const jf = path.join(dir, 'talk.json'); fs.writeFileSync(jf, JSON.stringify(jobs.map(x => ({ img: x.img, out: x.clip, seconds: x.len, move: 0 }))));
    execFileSync('python', ['-I', path.join(ROOT, 'scripts', 'still_anim.py'), jf], { stdio: 'inherit' }); }
  for (const x of todo) {
    const pad = x.out + '.pad.wav'; execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', x.wav, '-af', 'apad=pad_dur=0.35', pad]);
    try { execFileSync(PY, [path.join(ROOT, 'scripts', 'lips.py'), x.clip, pad, x.out], { stdio: ['ignore', 'ignore', 'pipe'], timeout: 2400000, env: { ...process.env, MUSETALK: HOME } }); }
    catch (e) { log('lips failed, voice only:', String(e.stderr || e.message).trim().slice(-160));
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-stream_loop', '-1', '-i', x.clip, '-i', pad, '-map', '0:v', '-map', '1:a', '-shortest', '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', '-c:a', 'aac', x.out]); }
    fs.rmSync(pad, { force: true });
  }
  log(`${todo.length} spoken lines with moving lips`);
}
