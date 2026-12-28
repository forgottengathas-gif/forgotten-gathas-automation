// Music of the film (owner's rule 2026-12-27, applied here 2026-12-28): "Shadows of Conflict" leads; only the full-swing
// part of a track, no quiet intros, no drones or risers; film.js sets the level 11 LU under the voice. Between two
// rounds of the lead another track of the owner's own batch plays, so ten minutes don't sound like one loop.
// The tracks are the owner's own (Google Flow); they live in his Drive folder, never in the public repo.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, log } from './lib.js';
import { folder, list, download } from './drive.js';

export const MUSIC_FOLDER = 'Forgotten Gathas Music';
export const TRACKS = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'film_music.json'), 'utf8'));   // [{name, from, to}]
const DIR = path.join(ROOT, 'music');

async function local(t) {
  const f = path.join(DIR, `${t.name}.mp3`);
  if (fs.existsSync(f)) return f;
  fs.mkdirSync(DIR, { recursive: true });
  const hit = (await list(await folder(MUSIC_FOLDER))).find(x => x.name === `${t.name}.mp3`);
  if (!hit) throw new Error(`music "${t.name}" is not in the Drive folder ${MUSIC_FOLDER}`);
  await download(hit.id, f); return f;
}

export async function musicBed(out, seconds) {
  const [lead, ...others] = TRACKS, parts = [], names = []; let have = 0, k = 0;
  while (have < seconds) { const t = k % 2 && others.length ? others[((k - 1) / 2) % others.length] : lead; parts.push({ f: await local(t), t }); names.push(t.name); have += t.to - t.from - 3; k++; }
  const inp = parts.flatMap(p => ['-ss', String(p.t.from), '-t', String(p.t.to - p.t.from), '-i', p.f]);
  let g = parts.map((_, i) => `[${i}:a]aresample=48000,aformat=channel_layouts=stereo,loudnorm=I=-16:TP=-2:LRA=9,aresample=48000[p${i}]`).join(';'), last = '[p0]';
  for (let i = 1; i < parts.length; i++) { g += `;${last}[p${i}]acrossfade=d=3[x${i}]`; last = `[x${i}]`; }
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...inp, '-filter_complex', g, '-map', last, '-t', seconds.toFixed(2), out], { stdio: ['ignore', 'inherit', 'inherit'] });
  log('music:', names.join(' → '));
  return { file: out, names: [...new Set(names)] };
}
