// Runs before every cloud run: the noise remover must find the TV-snow "shhh" (inside, glued to a word, at the end) and leave speech alone.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanTtsPcm, staticBursts, hissIn, writeWav } from './lib.js';
const sr = 24000, n = sr * 4, x = new Int16Array(n); let seed = 7; const rnd = () => ((seed = seed * 16807 % 2147483647) / 2147483647) * 2 - 1;
for (let i = 0; i < n; i++) { const t = i / sr, on = (t % 0.5) < 0.36; let v = 0;                     // buzzing vowels
  if (on) for (let h = 1; h < 20; h++) v += Math.sin(2 * Math.PI * 130 * h * t) / h * 0.3; x[i] = Math.max(-1, Math.min(1, v)) * 26000; }
for (let i = 0; i < sr * 0.1; i++) x[sr * 0.36 + i | 0] = rnd() * 0.26 * 32767;                      // a normal "श" (rms 0.15)
assert.equal(staticBursts(x, sr).length, 0, 'clean speech was called noise');
const y = x.slice(), put = (at, d) => { for (let i = 0; i < d * sr; i++) y[at * sr + i | 0] = rnd() * 0.9 * 32767; };
put(1.36, 0.15); put(2.40, 0.09); put(3.825, 0.175);
const L = staticBursts(y, sr); assert.equal(L.length, 3, 'noise missed: ' + JSON.stringify(L));
const c = cleanTtsPcm(Buffer.from(y.buffer), sr).pcm, z = new Int16Array(c.buffer.slice(c.byteOffset, c.byteOffset + c.length));
assert.equal(staticBursts(z, sr).length, 0, 'noise left after cleaning'); const f = path.join(os.tmpdir(), 'hiss_test.wav'); writeWav(f, Buffer.from(y.buffer), sr);
assert.equal(hissIn(f, { fix: true }).length, 3); assert.equal(hissIn(f).length, 0, 'noise left in the file'); fs.rmSync(f); console.log('voice test ok');
