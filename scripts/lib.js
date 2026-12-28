// Shared helpers: env, HTTP with retries, Gemini/Groq JSON with fallback chain, Gemini TTS.
// Secrets are read from .env (or process.env on GitHub) and never printed.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadEnv() {
  const f = path.join(ROOT, '.env');
  const out = {};
  if (fs.existsSync(f)) {
    // Strip a UTF-8 BOM: PowerShell 5.1 `Set-Content -Encoding utf8` adds one and it hid the first key.
    for (const l of fs.readFileSync(f, 'utf8').replace(/^﻿/, '').split(/\r?\n/)) {
      const i = l.indexOf('=');
      if (i > 0 && /^\w+$/.test(l.slice(0, i))) out[l.slice(0, i)] = l.slice(i + 1).trim();
    }
  }
  // process.env only fills keys .env lacks (GitHub Actions); on the laptop it could hold other projects' keys.
  for (const [k, v] of Object.entries(process.env)) if (v && !(k in out)) out[k] = v.trim();
  return out;
}
export const env = loadEnv();

const sleep = ms => new Promise(r => setTimeout(r, ms));
export const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// Retries network errors, 429 and 5xx with backoff (honours Retry-After).
export async function httpJson(url, opts = {}, { tries = 3, timeoutMs = 120000 } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(timeoutMs) });
      const text = await r.text();
      if (r.ok) return JSON.parse(text);
      last = new Error(`HTTP ${r.status}: ${text.slice(0, 200)}${/PerDay/.test(text) ? ' [daily quota]' : ''}`);
      if (r.status !== 429 && r.status < 500) throw last;
      // a long Retry-After (daily free limit) must not freeze the run for hours: fail fast, next model takes over
      const ra = Number(r.headers.get('retry-after'));
      if (ra > 30) { last.message += ` (retry-after ${ra}s)`; throw last; }
      await sleep((ra > 0 ? ra * 1000 : 4000 * (i + 1)));
    } catch (e) {
      last = e;
      if (/^HTTP 4(?!29)|retry-after \d+s/.test(e.message)) throw e;
      await sleep(4000 * (i + 1));
    }
  }
  throw last;
}

const GEMINI_TEXT = ['gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.5-flash'];   // ~20 free calls a day EACH (2026-12-28: two more, before the weak ones)
// owner 2026-12-28: "the script must come from a good, strong model". All free strong models wrote the same scene: gemini-4-helium won clearly
// (concrete, right Hindi, says "शायद" where nobody knows; gemini-3-flash invented numbers, intellect-4 and particle-1 were flat). It thinks for minutes → streamed.
export const GEMINI_TOP = ['gemini-4-helium', 'gemini-4-hydrogen'];
// owner 2026-11-13: a free 2nd tier before the weak lite model (no free DeepSeek on OpenRouter that day)
const OPENROUTER_TEXT = ['nvidia/nemotron-3-ultra-550b-a55b:free', 'google/gemma-4-31b-it:free'];
const GEMINI_LITE = ['gemini-3.1-flash-lite'];
// llama-3.3-70b-versatile no longer exists on Groq (404, 2026-11-01); checked list: gpt-oss-120b/20b, qwen3.8-27b
const GROQ_TEXT = ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'];

export function parseJson(s) {
  const t = String(s || '').replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
  const body = t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1);
  try { return JSON.parse(body); } catch (e) {
    // two JSON objects back to back ("...}\n{...") → keep the first complete one
    let depth = 0, inStr = false, esc = false;
    for (let i = 0; i < body.length; i++) {
      const c = body[i];
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true; else if (c === '{') depth++; else if (c === '}' && --depth === 0) return JSON.parse(body.slice(0, i + 1));
    }
    throw e;
  }
}

// Circuit breaker: a model that times out / is overloaded is skipped for 20 min (a dry run lost ~4 min per
// chapter waiting on busy Gemini models, 2026-11-01). Bad JSON doesn't trip it.
const benched = new Map();
const isBenched = m => (benched.get(m) || 0) > Date.now();
const bench = (m, e) => { if (/abort|timeout|HTTP (429|5\d\d)|fetch failed|ECONN/i.test(e.message)) benched.set(m, Date.now() + 20 * 60000); };

// Ask for a JSON object; tries each Gemini model, then Groq. `check` validates/normalises the reply.
// A broken JSON reply gets one more try on the same model; if every model fails, wait 90 s and go round again
// (twice) before giving up — the pipeline then resumes from its saved stage on the next run.
export async function aiJson(prompt, opts = {}) {
  for (let round = 0; ; round++) {
    try { return await aiJsonOnce(prompt, opts); } catch (e) {
      if (opts.strong && (round >= 2 || !/HTTP 5|abort|timeout|fetch failed/i.test(e.message))) { e.wait = true; throw e; }
      if (round >= 2) throw e;
      log(`all AI models busy (round ${round + 1}), waiting 90 s…`);
      benched.clear();
      await sleep(90000);
    }
  }
}

async function geminiJson(model, prompt, { temperature, system, attempt, timeoutMs = 100000 }) {
  const d = await httpJson(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
    body: JSON.stringify({
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: attempt ? 0.4 : temperature, responseMimeType: 'application/json' },
    }),
  }, { tries: 1, timeoutMs });
  return d.candidates?.[0]?.content?.parts?.map(p => p.text).join('');
}

// the big thinkers: answer as a stream (Node gives up on a silent answer after 5 minutes), several knocks when the door is full (503)
async function geminiStream(model, prompt, { temperature, system, attempt }) {
  for (let k = 0; ; k++) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`, { method: 'POST', signal: AbortSignal.timeout(15 * 60e3),
      headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({ ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}), contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: attempt ? 0.4 : temperature, responseMimeType: 'application/json' } }) });
    if (r.status === 503 && k < 6) { await r.text(); await sleep(20000 + 10000 * k); continue; }
    if (!r.ok) { const t = await r.text(); throw new Error(`HTTP ${r.status}: ${t.slice(0, 200)}${/PerDay/.test(t) ? ' [daily quota]' : ''}`); }
    let buf = '', out = ''; const dec = new TextDecoder(), take = l => { if (l.startsWith('data:')) { try { for (const p of JSON.parse(l.slice(5)).candidates?.[0]?.content?.parts || []) if (!p.thought) out += p.text || ''; } catch {} } };
    for await (const c of r.body) { buf += dec.decode(c, { stream: true }); const L = buf.split(/\r?\n/); buf = L.pop(); L.forEach(take); }
    take(buf); return out;
  }
}

async function chatJson(url, key, model, prompt, { temperature, system }, extra = {}) {
  const d = await httpJson(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model, temperature, ...extra,
      messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt + '\nReply with the JSON object only.' }],
    }),
  }, { tries: 1, timeoutMs: 150000 });
  return d.choices?.[0]?.message?.content;
}

// order: Gemini flash → OpenRouter free (Nemotron Ultra, Gemma 4) → Gemini lite → Groq
// strong: only the good Hindi writers. 2026-12-28: a full script written by flash-lite + corrected by gpt-oss-20b was unusable
// (every chapter began again, broken Hindi) → better no script today than a bad one; e.wait tells the pipeline to try next run.
async function aiJsonOnce(prompt, { check = x => x, temperature = 0.9, system, strong = false, top = false, timeoutMs } = {}) {
  const errors = [];
  const tiers = [
    ...(strong ? GEMINI_TOP.map(m => [m, a => geminiStream(m, prompt, { temperature, system, attempt: a })]) : []),
    ...(top ? [] : GEMINI_TEXT).map(m => [m, a => geminiJson(m, prompt, { temperature, system, attempt: a, timeoutMs })]),
    ...(strong ? [] : [
    ...(env.OPENROUTER_API_KEY ? OPENROUTER_TEXT.map(m => [m, () => chatJson('https://openrouter.ai/api/v1/chat/completions', env.OPENROUTER_API_KEY, m, prompt, { temperature, system })]) : []),
    ...GEMINI_LITE.map(m => [m, a => geminiJson(m, prompt, { temperature, system, attempt: a })]),
    ...GROQ_TEXT.map(m => [m, () => chatJson('https://api.groq.com/openai/v1/chat/completions', env.GROQ_API_KEY, m, prompt, { temperature, system }, { response_format: { type: 'json_object' } })]),
    ]),
  ];
  for (const [model, call] of tiers) {
    for (let attempt = 0; attempt < 2 && !isBenched(model); attempt++) {
      try {
        return { model, data: check(parseJson(await call(attempt))) };
      } catch (e) {
        if (env.AI_DEBUG) log('ai', model, e.message.slice(0, 160)); bench(model, e); errors.push(`${model}: ${e.message.slice(0, 120)}`);
        if (!/JSON|no |too few|empty/i.test(e.message)) break;   // only bad-JSON replies are worth a second try
      }
    }
  }
  if (!errors.length) { benched.clear(); if (strong) throw new Error('all strong models benched: HTTP 503'); return aiJson(prompt, { check, temperature, system }); }  // all benched: retry everything
  throw new Error('All AI models failed:\n' + errors.join('\n'));
}

// Gemini TTS often appends a loud ~0.1 s static burst (TV-snow "shhh") after the last word, sometimes before the
// first one (found 2026-11-01). Any loud window that follows/precedes near-silence at a clip edge is cut, and
// isolated loud noise bursts inside the clip are muted. Returns { pcm, cut } with 16-bit mono PCM.
export function cleanTtsPcm(pcm, sr = 24000) {
  const x = new Int16Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.length));
  const win = Math.round(sr * 0.01), nw = Math.floor(x.length / win);
  const rms = [], zcr = [];
  for (let w = 0; w < nw; w++) {
    let s = 0, z = 0;
    for (let i = w * win; i < (w + 1) * win; i++) {
      s += (x[i] / 32768) ** 2;
      if (i > w * win && (x[i] >= 0) !== (x[i - 1] >= 0)) z++;
    }
    rms.push(Math.sqrt(s / win)); zcr.push(z / win);
  }
  const quiet = w => rms[w] < 0.02;
  const burst = w => rms[w] > 0.25 && zcr[w] > 0.1;
  let end = nw, start = 0, cut = 0;
  // tail: walk back over burst windows; if they sit after ≥0.1 s of quiet, cut from the quiet
  let w = nw - 1;
  while (w > 0 && (burst(w) || rms[w] > 0.25)) w--;
  if (w < nw - 1) { let q = 0; while (w - q > 0 && quiet(w - q)) q++; if (q >= 10) { end = w - q + 5; cut++; } }
  // head: same, forwards
  w = 0;
  while (w < nw - 1 && burst(w)) w++;
  if (w > 0) { let q = 0; while (w + q < nw && quiet(w + q)) q++; if (q >= 10) { start = w + q - 5; cut++; } }
  // inside: only a LOUD burst (real TTS static is rms ~0.5) of ≤0.25 s with quiet on both sides is muted; Hindi
  // स/श/ष syllables (rms 0.1-0.3) were muted at 0.25 and the voice sounded stuck (2026-11-03)
  for (let i = start + 10; i < end - 10; i++) {
    if (!(rms[i] > 0.45 && zcr[i] > 0.1) || !quiet(i - 1)) continue;
    let j = i; while (j < end && !quiet(j) && j - i < 26) j++;
    if (j - i < 26 && quiet(j)) { x.fill(0, i * win, j * win); cut++; i = j; }
  }
  // the "shhh" itself (owner 2026-12-28), wherever it sits, also glued to the last word: loud AND flat like TV snow.
  // Measured: bursts rms ≥ 0.5 and flatness ≥ 0.5; the loudest real श/स/ष/छ only rms 0.17, so no letter is ever cut
  for (const [a0, b0] of staticBursts(x, sr)) { cut++;
    const n = Math.round(sr * 0.004); for (let i = a0; i < b0; i++) x[i] = i - a0 < n ? x[i] * (1 - (i - a0) / n) : 0;
    for (let k = Math.floor(a0 / win); k <= Math.floor(b0 / win) && k < nw; k++) if (k * win >= a0) { rms[k] = 0; zcr[k] = 0; } }
  // soft hiss tail/head (owner 2026-11-13: "static noise at the end must never come again"): low level but noisy
  // (rms < 0.07 with many zero crossings) right at the clip edge → trimmed, then the 15 ms fades below
  const hiss = w => rms[w] < 0.07 && zcr[w] > 0.18;
  while (end - 1 > start && (hiss(end - 1) || quiet(end - 1))) { end--; cut++; }
  while (start + 1 < end && (hiss(start) || quiet(start)) && start < 40) start++;
  end = Math.min(nw, end + 3);   // keep 30 ms of natural decay after the last word
  const out = x.slice(start * win, Math.min(x.length, end * win));
  const f = Math.min(out.length >> 1, Math.round(sr * 0.015));   // 15 ms fades, no clicks
  for (let i = 0; i < f; i++) { out[i] = out[i] * i / f; out[out.length - 1 - i] = out[out.length - 1 - i] * i / f; }
  return { pcm: Buffer.from(out.buffer), cut };
}

// [from, to) sample ranges of loud flat noise (TV-snow static) in 16-bit mono speech
export function staticBursts(x, sr = 24000) {
  const N = 512, hop = 120, list = [];
  const flat = o => {
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) re[i] = x[o + i] / 32768 * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
    for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; } }
    for (let L = 2; L <= N; L <<= 1) for (let i = 0; i < N; i += L) for (let k = 0; k < L / 2; k++) {
      const c = Math.cos(-2 * Math.PI * k / L), q = Math.sin(-2 * Math.PI * k / L), a = i + k, b = a + L / 2;
      const r = re[b] * c - im[b] * q, m = re[b] * q + im[b] * c; re[b] = re[a] - r; im[b] = im[a] - m; re[a] += r; im[a] += m; }
    let l = 0, t = 0, n = 0;
    for (let k = Math.ceil(200 * N / sr); k < 11000 * N / sr; k++) { const p = re[k] ** 2 + im[k] ** 2 + 1e-14; l += Math.log(p); t += p; n++; }
    return Math.exp(l / n) / (t / n);
  };
  const level = (o, n) => { let e = 0; for (let i = o; i < o + n; i++) e += (x[i] / 32768) ** 2; return Math.sqrt(e / n); };
  for (let o = 0; o + N <= x.length; o += hop) if (level(o, N) > 0.27 && flat(o) > 0.4) {
    const last = list.at(-1); if (last && o <= last[1] + sr * 0.06) last[1] = o + N; else list.push([o, o + N]);
  }
  // grow to the true edges: 2 ms steps while it is still louder than speech ever is next to it
  for (const r of list) { while (r[0] > 48 && level(r[0] - 48, 48) > 0.2 && flat(Math.max(0, r[0] - 256)) > 0.3) r[0] -= 48;
    while (r[1] + 48 < x.length && level(r[1], 48) > 0.05) { if (r[1] + N < x.length && flat(r[1]) < 0.3) break; r[1] += 48; } if (x.length - r[1] < 1200) r[1] = x.length; }
  return list;
}

// noise in any sound or video file, as [from, to] seconds; fix = silence it in place (mono wav only)
export function hissIn(f, { fix = false } = {}) {
  const sr = 48000, b = execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-vn', '-ac', '1', '-ar', String(sr), '-f', 's16le', '-'], { maxBuffer: 1 << 30 });
  const x = new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~1))), list = staticBursts(x, sr);
  if (fix && list.length) { for (const [p, q] of list) for (let i = p; i < q; i++) x[i] = i - p < 192 ? x[i] * (1 - (i - p) / 192) : 0; writeWav(f, Buffer.from(x.buffer), sr); }
  return list.map(r => r.map(v => +(v / sr).toFixed(3)));
}

export function writeWav(file, pcm, sr = 24000) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, pcm]));
}

// Gemini TTS → 24 kHz mono WAV. Only the spoken text is sent (style lines would be read aloud).
// Free tier = 10 requests/day per TTS model (found 2026-11-01), so callers send ~450-word chunks and keep ONE
// model per video (voices differ slightly between models). A daily-quota error is thrown with e.quota = true.
export const TTS_MODELS = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts', 'gemini-3.1-flash-tts-preview'];
export async function tts(text, wavPath, { voice = 'Charon', models = TTS_MODELS } = {}) {
  let last;
  for (const model of models) {
    try {
      const d = await httpJson(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
        body: JSON.stringify({
          contents: [{ parts: [{ text }] }],
          generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
        }),
      }, { tries: 2, timeoutMs: 180000 });
      const { pcm, cut } = cleanTtsPcm(Buffer.from(d.candidates[0].content.parts[0].inlineData.data, 'base64'));
      writeWav(wavPath, pcm);
      const left = hissIn(wavPath, { fix: true }); if (left.length) { log('voice: noise left after cleaning, silenced', JSON.stringify(left)); if (hissIn(wavPath).length) { fs.rmSync(wavPath); throw new Error('voice still noisy'); } }
      return { model, seconds: pcm.length / 48000, cut };
    } catch (e) { last = e; if (/daily quota|HTTP 429/.test(e.message)) e.quota = true; }
  }
  throw last;
}

// Channel look (Forgotten Gathas, 2026-11-13): film stills of an epic Indian historical movie — lifelike people in
// period-accurate costume, armour and architecture, warm dramatic light. The word "realistic" is avoided (FLUX klein
// flagged it, code 3030).
export const INK_STYLE = 'film still from an epic Indian historical movie, lifelike people with natural skin and expressive eyes, ' +
  'period-accurate INDIAN costume and armour (chainmail zirah-bakhtar over quilted angarkha, turbans or Indian conical ' +
  'helmets, Indian talwar swords and round dhal shields, elephants and horses with Indian caparisons; never Roman, Greek ' +
  'or European armour), Indian architecture of that era, dramatic cinematic lighting, atmospheric dust or haze, epic scale, ' +
  'shallow depth of field, 35mm anamorphic lens, rich warm colour grade, ONE single full-frame scene (no collage, no split screen, no side-by-side panels), no text, no letters, no words, no numbers, no watermark, no blood, no gore';

// Looks come from each video's look bible (pipeline passes them in), so every picture of a king looks the same.
export const looksFor = (p, looks = []) => looks.filter(c => c.name && String(p).includes(c.name)).map(c => `${c.name}: ${c.look}`).join('. ');

// Model-written prompts sometimes carry words that trip the safety filter (code 3030) or fight our style.
const stripStyle = p => p.replace(/,?\s*\b(hyper)?realistic( style)?|photo\w*|cinematic|4k|8k/gi, '').trim();
const softPrompt = p => p.replace(/\b(blood\w*|dead|death|die\w*|kill\w*|corpse|bod(y|ies)|crush\w*|drown\w*|gore|weapon|gun|violence|violent)\b/gi, '')
  .replace(/\s{2,}/g, ' ');

// Cloudflare Workers AI: FLUX.2 klein 4B (Apache-2.0, multipart), FLUX.1 schnell as fallback → JPG/PNG file.
// 1024x576 (owner wants 2 long videos/day on the free 10k neurons: ~75 images/day instead of ~44 at 1344x768)
// refs: up to 3 character portrait files (FLUX.2 klein reference images) → the same face in every picture
// (owner 2026-11-13: sample 1 showed Raja Bhoj with a different face in every scene)
export async function fluxImage(prompt, outPath, { width = 1024, height = 576, looks = [], refs = [] } = {}) {
  const base = stripStyle(prompt);
  const tries = [base, softPrompt(base), 'an ancient Indian hill fort at golden sunset, saffron flags on the ramparts, dust over the plain below'];
  let last;
  for (const [i, p] of tries.entries()) {
    try {
      const fd = new FormData();
      const useRefs = i < 2 ? refs.filter(f => fs.existsSync(f)).slice(0, 3) : [];
      fd.append('prompt', `${p}. ${looksFor(p, looks)}${useRefs.length ? '. Keep the exact face, hair and beard of the person in the reference image' + (useRefs.length > 1 ? 's' : '') : ''}. ${INK_STYLE}`);
      fd.append('width', String(width)); fd.append('height', String(height));
      useRefs.forEach((f, k) => fd.append(`input_image_${k}`, new Blob([fs.readFileSync(f)], { type: 'image/jpeg' }), `ref${k}.jpg`));
      const d = await httpJson(`https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/ai/run/@cf/black-forest-labs/flux-2-klein-4b`,
        { method: 'POST', headers: { authorization: `Bearer ${env.CF_API_TOKEN}` }, body: fd }, { tries: 2, timeoutMs: 180000 });
      if (!d.result?.image) throw new Error('no image');
      fs.writeFileSync(outPath, Buffer.from(d.result.image, 'base64'));
      return { model: 'flux-2-klein-4b', attempt: i + 1 };
    } catch (e) { last = e; }
  }
  const d = await httpJson(`https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/ai/run/@cf/black-forest-labs/flux-1-schnell`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${env.CF_API_TOKEN}` },
    body: JSON.stringify({ prompt: `${softPrompt(base)}. ${looksFor(base, looks)}. ${INK_STYLE}`, steps: 6 }),
  }, { tries: 2, timeoutMs: 90000 }).catch(e => { throw new Error(`klein: ${last?.message} | schnell: ${e.message}`); });
  fs.writeFileSync(outPath, Buffer.from(d.result.image, 'base64'));
  return { model: 'flux-1-schnell', attempt: 4 };
}

// One picture from exactly this prompt (director.js builds it): FLUX.2 klein 4B (Apache-2.0), up to 3 reference portraits.
// About 104-110 neurons at any size up to 1344x768 → ~93 pictures on the free 10,000 a day. A full quota throws e.quota.
// owner 2026-12-28 "get the very best this tool can give": Agnes Image 2.5 Flash paints the start pictures at 2K (2624x1472, free, no daily count seen),
// refs = portraits sent inside the request. FLUX stays as the second painter.
export async function agnesImage(prompt, outPath, { ratio = '16:9', size = '2K', refs = [] } = {}) {
  const image = refs.slice(0, 4).map(f => 'data:image/jpeg;base64,' + fs.readFileSync(f).toString('base64'));
  let last;
  for (let k = 0, full = 0; k < 4; k++) {
    try {
      const d = await httpJson('https://apihub.agnes-ai.com/v1/images/generations', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${env.AGNES_API_KEY}` },
        body: JSON.stringify({ model: 'agnes-image-2.5-flash', prompt: k < 2 ? prompt : softPrompt(prompt), size, ratio, ...(image.length ? { image } : {}), extra_body: { response_format: 'url', ...(image.length ? { image } : {}) } }) }, { tries: 1, timeoutMs: 300000 });
      const o = d.data?.[0]; if (!o?.url && !o?.b64_json) throw new Error('no image');
      const buf = o.url ? Buffer.from(await (await fetch(o.url, { signal: AbortSignal.timeout(120000) })).arrayBuffer()) : Buffer.from(o.b64_json, 'base64');
      const raw = outPath + '.raw'; fs.writeFileSync(raw, buf);
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', raw, '-frames:v', '1', '-q:v', '2', outPath]); fs.rmSync(raw); return;
    } catch (e) { last = e;
      // the free counter fills up now and then: wait up to 25 minutes, then this run ends and the next one goes on (never a plainer painter in between)
      if (/HTTP 429/.test(e.message)) { if (full++ >= 9) { e.quota = true; throw e; } k--; await sleep(Math.min(300e3, 30e3 * full)); } else await sleep(4000); }
  }
  throw last;
}
export async function fluxRaw(prompt, outPath, { width = 1344, height = 768, refs = [] } = {}) {
  if (env.AGNES_API_KEY) {
    try { await agnesImage(prompt, outPath, { ratio: width === height ? '1:1' : '16:9', refs }); return; }
    catch (e) { if (e.quota) throw e; log('agnes picture:', e.message.slice(0, 140), '→ FLUX paints it'); }
  }
  let last;
  for (let k = 0; k < 3; k++) {
    const fd = new FormData();
    fd.append('prompt', k < 2 ? prompt : softPrompt(prompt)); fd.append('width', String(width)); fd.append('height', String(height));
    refs.slice(0, 3).forEach((f, i) => fd.append(`input_image_${i}`, new Blob([fs.readFileSync(f)], { type: 'image/jpeg' }), `ref${i}.jpg`));
    try {
      const d = await httpJson(`https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/ai/run/@cf/black-forest-labs/flux-2-klein-4b`,
        { method: 'POST', headers: { authorization: `Bearer ${env.CF_API_TOKEN}` }, body: fd }, { tries: 1, timeoutMs: 120000 });
      if (!d.result?.image) throw new Error('no image');
      fs.writeFileSync(outPath, Buffer.from(d.result.image, 'base64')); return;
    } catch (e) { last = e; if (/4006|daily free|allocation/i.test(e.message)) { e.quota = true; throw e; } }
  }
  throw last;
}
