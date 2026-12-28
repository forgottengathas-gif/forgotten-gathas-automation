// Upload kit (owner 2026-12-12): nothing is posted automatically any more. Every finished video lands in Google Drive
// "Forgotten Gathas Ready/<date> <title>/" with everything needed to upload it by hand:
//   video.mp4, thumbnail.jpg (+ thumbnail_B.jpg), UPLOAD.txt (titles, description, tags, hashtags, chapters, playlist,
//   settings, Facebook/Instagram caption, thumbnail idea), shorts/short_N.mp4 with their own titles + captions.
// Usage: node scripts/kit.js migrate   → turns videos still waiting in the old auto-post queue into kits
import fs from 'node:fs';
import path from 'node:path';
import { aiJson, log, ROOT } from './lib.js';
import { folder, list, uploadFile, move, download, usage, setName, QUEUE, READY } from './drive.js';
import { makeThumb } from './thumb.js';

const PLAYLIST = { built: 'कैसे बना?', warrior: 'महान योद्धा', battle: 'ऐतिहासिक युद्ध', empire: 'साम्राज्यों की गाथा', forgotten: 'भूली गाथाएँ',
  mystery: 'इतिहास के रहस्य', freedom: 'आज़ादी की गाथाएँ', ancient: 'प्राचीन भारत' };
const FIXED_TAGS = '#इतिहास #historyinhindi #indianhistory #ForgottenGathas';

// YouTube tags: one bad tag blocks the whole upload → strip symbols, drop long/duplicate ones, ≤15 tags, ≤450 chars
export function ytTags(tags = []) {
  const out = [], seen = new Set(); let len = 0;
  for (const t0 of tags) {
    const t = String(t0).replace(/[#<>",;]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t || t.length > 30 || seen.has(t.toLowerCase())) continue;
    if (out.length >= 15 || len + t.length + 1 > 450) break;
    seen.add(t.toLowerCase()); out.push(t); len += t.length + 1;
  }
  return out;
}
const safeName = s => String(s).replace(/[\\/:*?"<>|#]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);

// extra copy from free AI (alt titles, thumbnail idea, captions); a template if AI is busy
async function extras(meta, shorts) {
  try {
    const { data } = await aiJson(
      `A Hindi history documentary for YouTube. Title: "${meta.title}". Topic: ${meta.topic}.\nDescription: ${String(meta.description).slice(0, 1200)}\n` +
      `Shorts: ${JSON.stringify(shorts.map((s, i) => ({ i, title: s.title, hook: s.hook })))}\n` +
      `Write (Hindi in Devanagari, English keywords may stay Latin; honest, no clickbait lies):\n` +
      `- 2 alternative YouTube titles (max 90 chars, curiosity + keyword)\n` +
      `- a second thumbnail text (2-4 punchy Hindi words, different from the first) and a one-paragraph thumbnail design idea in Hindi\n` +
      `- a Facebook/Instagram caption for the full video (3-4 lines + 6 hashtags)\n` +
      `- for each Short: a description (2 lines + 5 hashtags incl. #shorts)\n` +
      `Return JSON {"alt_titles":["",""],"thumb_text_b":"","thumb_idea":"","fb_caption":"","shorts":[{"i":0,"description":""}]}`,
      { check: d => { if (!d.alt_titles) throw new Error('no titles'); return d; }, temperature: 0.7 });
    return data;
  } catch (e) {
    log('kit extras: AI busy, using templates:', e.message.slice(0, 100));
    return { alt_titles: [], thumb_text_b: '', thumb_idea: '', fb_caption: `${meta.title}\n\nपूरी गाथा देखिए 👇\n${FIXED_TAGS}`, shorts: [] };
  }
}

function uploadTxt(meta, x, shorts) {
  const tags = ytTags([...(meta.tags || []), 'इतिहास', 'history in hindi', 'indian history', 'Forgotten Gathas']);
  const L = [];
  L.push('FORGOTTEN GATHAS — UPLOAD KIT', '='.repeat(40), '');
  L.push('▶ YOUTUBE (लंबा वीडियो: video.mp4)', '');
  L.push('Title:', meta.title, '');
  if (x.alt_titles?.length) L.push('दूसरे title विकल्प:', ...x.alt_titles.map(t => '  • ' + t), '');
  L.push('Description:', '-'.repeat(20), `${meta.description}\n\n${meta.hashtags || FIXED_TAGS}`, '-'.repeat(20), '');
  L.push('Tags (comma से copy करें):', tags.join(', '), '');
  L.push('Thumbnail: thumbnail.jpg  (दूसरा विकल्प: thumbnail_B.jpg)');
  if (x.thumb_idea) L.push('Thumbnail idea:', x.thumb_idea);
  L.push('');
  L.push('Settings:',
    `  • Playlist: सभी गाथाएँ + ${PLAYLIST[meta.format] || 'इतिहास'}`,
    '  • Category: Education   • Language: Hindi   • Made for kids: No',
    '  • Altered or synthetic content: YES (AI voice + AI-made pictures)',
    '  • सबसे अच्छा समय: शाम 7 बजे (IST)', '');
  L.push('▶ FACEBOOK (पूरा वीडियो) / INSTAGRAM caption:', x.fb_caption || meta.title, '');
  if (shorts.length) {
    L.push('▶ SHORTS / REELS (shorts फ़ोल्डर) — दिन में 1-2, हर एक YouTube Shorts + FB Reel + IG Reel पर', '');
    shorts.forEach((s, i) => {
      const d = x.shorts?.find(z => Number(z.i) === i)?.description || `${s.hook || ''}\nपूरी गाथा चैनल पर देखिए 👉 Forgotten Gathas\n#shorts ${FIXED_TAGS}`;
      L.push(`Short ${i + 1}: shorts/short_${i + 1}.mp4 (${Math.round(s.dur || 0)} s)`, `  Title: ${s.title}`, `  Description:\n${d}`,
        '  (YouTube पर "Related video" में यह लंबा वीडियो चुनें)', '');
    });
  }
  L.push('Upload के बाद यह पूरा फ़ोल्डर Drive से delete कर दें (Drive में सिर्फ़ 15 GB है).');
  return L.join('\n');
}

// called by pipeline.js after render + Shorts: everything from the run folder → one Drive kit folder
export async function makeKit(dir, s, meta) {
  const shorts = (s.shorts || []).filter(sh => fs.existsSync(path.join(dir, sh.file)));
  const x = await extras(meta, shorts);
  fs.writeFileSync(path.join(dir, 'UPLOAD.txt'), '﻿' + uploadTxt(meta, x, shorts));   // BOM: Windows Notepad/Drive show Hindi right
  // second thumbnail: a different strong picture from the middle of the story + the alternative text
  const pics = fs.readdirSync(dir).filter(f => /^img\d{3}\.jpg$/.test(f)).sort();
  if (pics.length && fs.existsSync(path.join(dir, 'thumb.jpg'))) {
    try { makeThumb(path.join(dir, pics[Math.floor(pics.length * 0.6)]), path.join(dir, 'thumb_B.jpg'), x.thumb_text_b || s.script.pack.thumb_text, 'left', { tag: PLAYLIST[meta.format] || 'इतिहास' }); }
    catch (e) { log('thumbnail B failed:', e.message.slice(0, 100)); }
  }
  const root = await folder(READY);
  const kid = await folder(`${s.id.slice(0, 10)} ${safeName(meta.title)}`, root);
  const have = new Set((await list(kid)).map(f => f.name));
  const files = [['final.mp4', 'video.mp4', 'video/mp4'], ['thumb.jpg', 'thumbnail.jpg', 'image/jpeg'], ['thumb_B.jpg', 'thumbnail_B.jpg', 'image/jpeg'],
    ['UPLOAD.txt', 'UPLOAD.txt', 'text/plain']];
  for (const [src, name, mime] of files) {
    if (have.has(name) || !fs.existsSync(path.join(dir, src))) continue;
    log('kit → Drive:', name); await uploadFile(path.join(dir, src), name, kid, mime, { run: s.id, kind: name });
  }
  if (shorts.length) {
    const sid = await folder('shorts', kid), haveS = new Set((await list(sid)).map(f => f.name));
    for (const [i, sh] of shorts.entries()) {
      const name = `short_${i + 1}.mp4`;
      if (!haveS.has(name)) { log('kit → Drive:', name); await uploadFile(path.join(dir, sh.file), name, sid, 'video/mp4', { run: s.id, kind: name }); }
    }
  }
  return kid;
}

// how many kits are waiting + Drive space (the owner deletes a kit after uploading it)
export async function readyState() {
  const kits = (await list(await folder(READY))).filter(f => f.mimeType === 'application/vnd.google-apps.folder');
  let space = null; try { space = await usage(); } catch { /* drive.file may not read quota */ }
  return { kits: kits.length, freeGB: space ? space.limitGB - space.usedGB : null };
}

// one-off: videos still waiting in the old auto-post queue become kits (files moved, not copied)
async function migrate() {
  const qid = await folder(QUEUE), root = await folder(READY);
  const files = await list(qid), runs = [...new Set(files.map(f => f.appProperties?.run).filter(Boolean))];
  const tmp = path.join(ROOT, 'runs', '_migrate'); fs.mkdirSync(tmp, { recursive: true });
  for (const run of runs) {
    const mine = files.filter(f => f.appProperties?.run === run), get = k => mine.find(f => f.appProperties?.kind === k);
    if (!get('final.mp4') || !get('meta.json')) { log('skip incomplete', run); continue; }
    await download(get('meta.json').id, path.join(tmp, 'meta.json'));
    const meta = JSON.parse(fs.readFileSync(path.join(tmp, 'meta.json'), 'utf8'));
    let shorts = [];
    if (get('shorts.json')) { await download(get('shorts.json').id, path.join(tmp, 'shorts.json')); shorts = JSON.parse(fs.readFileSync(path.join(tmp, 'shorts.json'), 'utf8')); }
    shorts = (Array.isArray(shorts) ? shorts : shorts.shorts || []).filter(sh => get(sh.file));
    const x = await extras(meta, shorts);
    fs.writeFileSync(path.join(tmp, 'UPLOAD.txt'), '﻿' + uploadTxt(meta, x, shorts));
    const kid = await folder(`${run.slice(0, 10)} ${safeName(meta.title)}`, root);
    await uploadFile(path.join(tmp, 'UPLOAD.txt'), 'UPLOAD.txt', kid, 'text/plain', { run, kind: 'UPLOAD.txt' });
    const ren = async (f, name, parent) => { await move(f.id, qid, parent); await setName(f.id, name); };
    await ren(get('final.mp4'), 'video.mp4', kid);
    if (get('thumb.jpg')) await ren(get('thumb.jpg'), 'thumbnail.jpg', kid);
    if (shorts.length) { const sid = await folder('shorts', kid); for (const [i, sh] of shorts.entries()) await ren(get(sh.file), `short_${i + 1}.mp4`, sid); }
    for (const k of ['meta.json', 'shorts.json']) if (get(k)) await move(get(k).id, qid, kid);
    log('kit made from queue:', meta.title);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (process.argv[1]?.endsWith('kit.js') && process.argv[2] === 'migrate') {
  migrate().then(() => log('migrate done')).catch(e => { console.error('FAILED:', e.stack || e.message); process.exit(1); });
}
