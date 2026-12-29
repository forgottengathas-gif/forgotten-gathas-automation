// Tries a new wording on a few shots with one spare machine while the big run works: node scripts/try_shots.mjs 1,32,49 [seconds] → jobs_try.json
import fs from 'node:fs'; import path from 'node:path';
import { calmMotionOf } from './director.js';
const want = (process.argv[2] || '1').split(',').map(Number), seconds = Number(process.argv[3] || 2);
const ids = fs.readdirSync('runs').filter(d => /^\d{4}-/.test(d) && fs.existsSync(`runs/${d}/state.json`)).sort(), dir = path.resolve('runs', ids.at(-1)), s = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
const shots = s.script.chapters.flatMap(c => c.scenes).flatMap(x => x.shots || []), n3 = n => String(n).padStart(3, '0');
fs.mkdirSync('out', { recursive: true });
const jobs = want.map(n => ({ image: path.join(dir, `img${n3(n)}.jpg`), prompt: calmMotionOf(s.bible, shots[n]), seconds, seed: 17, out: path.resolve('out', `try${n3(n)}.mp4`) }));
fs.writeFileSync('jobs_try.json', JSON.stringify(jobs)); console.log(ids.at(-1), shots.length, 'shots;', jobs[0].prompt);
