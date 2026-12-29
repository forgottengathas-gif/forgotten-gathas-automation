// After looking at a finished film: node scripts/drop_clips.mjs "41,57,101" → these moving clips are thrown out (0-based shot numbers), the living picture takes
// their place and only the film is put together again (2026-12-29: a full new film would cost hours).
import fs from 'node:fs'; import path from 'node:path';
const RUNS = path.resolve('runs'), nums = (process.argv[2] || '').split(/[^0-9]+/).filter(Boolean).map(Number);
const dir = fs.readdirSync(RUNS).sort().map(d => path.join(RUNS, d)).find(d => fs.existsSync(path.join(d, 'state.json')) && JSON.parse(fs.readFileSync(path.join(d, 'state.json'), 'utf8')).stage !== 'done');
if (!dir) { console.error('no open film'); process.exit(1); }
const f = path.join(dir, 'state.json'), s = JSON.parse(fs.readFileSync(f, 'utf8'));
if (!['thumb', 'render', 'shorts', 'upload', 'queue'].includes(s.stage)) { console.error('the film was never finished, stage', s.stage); process.exit(1); }
for (const n of nums) { let hit = 0;
  for (const e of ['', '_base']) { const c = path.join(dir, `mot${String(n).padStart(3, '0')}${e}.mp4`); if (fs.existsSync(c)) { fs.renameSync(c, c.replace(/\.mp4$/, '.bad.mp4')); hit++; } }
  (s.clipEye ||= {})[n] = 'out'; console.log('shot', n, hit ? 'clip taken out' : 'had no clip'); }
for (const x of fs.readdirSync(dir)) if (/^(talk\d+_base\.mp4|final\.mp4|short.*)$/.test(x)) fs.rmSync(path.join(dir, x), { recursive: true, force: true });
s.farmDone = s.agnesDone = s.hfDone = s.cpuDone = true; s.stage = 'motion'; s.shorts = null;      // 'motion': a spoken line gets new lips on its picture, all else is already there
fs.writeFileSync(f, JSON.stringify(s, null, 2)); console.log('film', path.basename(dir), 'is put together again');
