// Publish (Forgotten Gathas): take the OLDEST video from the Drive queue (REQUIRE_APPROVAL=true → only ⭐ starred ones)
// → YouTube (public) → Facebook page (full video) → move to "Published". Shorts: publish_shorts.js.
// Each platform is recorded in state/uploads.json the moment it succeeds, so nothing is ever posted twice.
// Every run also deletes Published files 1 day after a confirmed upload.
// Usage: node scripts/publish.js [--force]   (--force = publish even if today isn't a publish day)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, env, log } from './lib.js';
import { heldFor, newStyle } from './hold.js';
import { folder, list, download, move, remove, usage, QUEUE, PUBLISHED } from './drive.js';
import { upload, setThumbnail, api, ensurePlaylist, addToPlaylist } from './yt.js';
import { seoPack } from './seo.js';
import { publishFacebookVideo, publishFacebookReel, publishInstagramReel, publishFacebookStory, publishInstagramStory } from './social.js';

const FORCE = process.argv.includes('--force');
const STATE = path.join(ROOT, 'state');
const rj = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const wj = (f, o) => { fs.writeFileSync(f + '.tmp', JSON.stringify(o, null, 2)); fs.renameSync(f + '.tmp', f); };
const uploadsFile = path.join(STATE, 'uploads.json');
const qid = await folder(QUEUE), pid = await folder(PUBLISHED);

// 1) cleanup: Published files older than 1 day whose YouTube video is processed → permanent delete (asked 2026-11-01)
const pub = await list(pid);
const byRun = {};
for (const f of pub) (byRun[f.appProperties?.run] ||= []).push(f);
for (const [run, files] of Object.entries(byRun)) {
  const at = Date.parse(files[0].appProperties?.publishedAt || files[0].modifiedTime);
  const vid = files[0].appProperties?.videoId;
  if (Date.now() - at < 24 * 3600e3) continue;
  let ok = false;
  try { const v = await api(`videos?part=status&id=${vid}`); ok = v.items?.[0]?.status?.uploadStatus === 'processed'; } catch { /* keep files */ }
  if (!ok) { log('cleanup: keeping', run, '(YouTube video not confirmed processed)'); continue; }
  // the long video's files go after 1 day; its Shorts stay until posted (+1 day), at most 10 days
  let gone = 0;
  for (const f of files) {
    const kind = f.appProperties?.kind || '';
    const isShort = /^short\d\.mp4$/.test(kind) || kind === 'shorts.json';
    const posted = f.appProperties?.postedAt ? Date.parse(f.appProperties.postedAt) : 0;
    const allShortsPosted = files.filter(x => /^short\d\.mp4$/.test(x.appProperties?.kind || '')).every(x => x.appProperties?.postedShort);
    const keep = isShort && Date.now() - at < 10 * 864e5 &&
      (kind === 'shorts.json' ? !allShortsPosted : (!posted || Date.now() - posted < 864e5));
    if (!keep) { await remove(f.id); gone++; }
  }
  if (gone) log('cleanup: deleted', gone, 'file(s) of', run);
}

// 2) publish
const days = (env.PUBLISH_DAYS || '0,1,2,3,4,5,6').split(',').map(Number);
const hour = Number(env.PUBLISH_HOUR_UTC || 14);   // 14:00 UTC = 7:30 PM IST
if (!FORCE && !days.includes(new Date().getUTCDay())) { log('not a publish day'); process.exit(0); }
if (String(env.YT_ENABLED).toLowerCase() !== 'true') { log('YT_ENABLED is not true → not publishing'); process.exit(0); }

const held = heldFor();
const queue = await list(qid);
const ready = queue.filter(f => f.appProperties?.kind === 'final.mp4');
// approval gate (owner 2026-11-02): only videos whose final.mp4 is ⭐ starred in Google Drive go out
const runs = [...new Set(ready.filter(f => f.starred || String(env.REQUIRE_APPROVAL).toLowerCase() === 'false').map(f => f.appProperties.run))].sort()
  .filter(r => newStyle(r) && (!held || r === held));   // new style only; while a film is awaited only that film may go out
log(`queue: ${ready.length} ready, ${runs.length} approved`, JSON.stringify(await usage()));
if (!runs.length) { log(ready.length ? 'waiting for approval: star the video in Drive folder "Forgotten Gathas Queue"' : 'WARNING: queue empty'); process.exit(0); }
const run = runs[0];
const files = Object.fromEntries(queue.filter(f => f.appProperties?.run === run).map(f => [f.appProperties.kind, f]));
const uploads = rj(uploadsFile, []);
const already = uploads.find(u => u.run === run);

const tmp = path.join(ROOT, 'runs', '_publish');
fs.mkdirSync(tmp, { recursive: true });
let videoId = already?.id;
// a record without a YouTube id = YouTube must be (re)done; other platforms already posted are kept (no duplicates)
if (!already?.id) {
  for (const k of ['final.mp4', 'thumb.jpg', 'meta.json', 'reel.mp4']) if (files[k]) await download(files[k].id, path.join(tmp, k));
  let meta = JSON.parse(fs.readFileSync(path.join(tmp, 'meta.json'), 'utf8'));
  // SEO agent (owner 2026-12-12): searched keywords → title, description, tags, hashtags; FB/IG reuse the result
  if (!meta.seo) { meta = await seoPack(meta); fs.writeFileSync(path.join(tmp, 'meta.json'), JSON.stringify(meta, null, 2)); }
  // owner 2026-12-28: nothing about AI at the top or in the picture, only one small line at the very end of the description
  const AI_LINE = 'दृश्य: AI की मदद से बने कलात्मक चित्रण।';
  if (!meta.description.includes(AI_LINE)) meta.description = `${meta.description.trim()}\n\n${AI_LINE}`;
  // preflight on the downloaded copy
  const d = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path.join(tmp, 'final.mp4')]).toString());
  if (Math.abs(d - meta.duration) > 3) throw new Error(`downloaded video length ${d} ≠ ${meta.duration}`);
  const slot = new Date(); slot.setUTCHours(hour, 0, 0, 0);
  // two publish slots a day (morning + evening IST): the job runs at the slot, so the video goes public right away
  const publishAt = String(env.PUBLISH_NOW ?? 'true') === 'true' ? null : (slot - Date.now() > 60 * 60e3 ? slot.toISOString() : null);
  log('uploading', meta.title, publishAt ? `(goes public ${publishAt})` : '(public now)');
  const v = await upload(path.join(tmp, 'final.mp4'), { title: meta.title, description: meta.description, tags: meta.tags,
    publishAt, privacy: 'public', categoryId: '27', synthetic: String(env.YT_SYNTHETIC ?? 'true').toLowerCase() === 'true' });
  videoId = v.id;
  const recNew = { run, id: v.id, title: meta.title, topic: meta.topic, publishAt: publishAt || new Date().toISOString(), at: new Date().toISOString() };
  if (already) Object.assign(already, recNew); else uploads.push(recNew);
  if (publishAt) log('note: YouTube goes public at', publishAt);
  wj(uploadsFile, uploads);                                    // recorded before anything else can fail → never twice
  // owner 2026-11-13: bold text thumbnail again (needs the channel's one-time phone verification, else 403 → YouTube's own frame)
  try { await setThumbnail(v.id, path.join(tmp, 'thumb.jpg')); log('thumbnail set'); } catch (e) { log('thumbnail failed:', e.message.slice(0, 120)); }
  // playlists: the category's + the series' own (owner 2026-11-12); a failure never blocks publishing
  try {
    // one playlist per format (warrior, battle, empire …) + one for all gathas
    const FMT = { built: 'कैसे बना? भारत के अजूबे', warrior: 'महान योद्धा', battle: 'भारत के ऐतिहासिक युद्ध', empire: 'साम्राज्यों की गाथा', forgotten: 'भूले हुए नायक',
      mystery: 'इतिहास के रहस्य', freedom: 'आज़ादी की गाथाएँ', ancient: 'प्राचीन भारत' };
    await addToPlaylist(await ensurePlaylist('all', 'सभी गाथाएँ | Forgotten Gathas', 'भारत के इतिहास की महान गाथाएँ, एक जगह।'), v.id);
    if (FMT[meta.format]) await addToPlaylist(await ensurePlaylist(`fmt-${meta.format}`, `${FMT[meta.format]} | Forgotten Gathas`), v.id);
    log('added to playlists');
  } catch (e) { log('playlist failed:', e.message.slice(0, 160)); }
  log('UPLOADED https://youtu.be/' + v.id);
}
// Facebook (full video) + Instagram (reel): each once, failures isolated from each other and from YouTube
const rec = rj(uploadsFile, []).find(u => u.run === run);
if (rec && !rec.fb && String(env.FB_ENABLED).toLowerCase() === 'true') {
  try {
    for (const k of ['final.mp4', 'thumb.jpg', 'meta.json']) if (files[k] && !fs.existsSync(path.join(tmp, k))) await download(files[k].id, path.join(tmp, k));
    const meta = JSON.parse(fs.readFileSync(path.join(tmp, 'meta.json'), 'utf8'));
    // the film leaves Drive after this job, so a passing trouble at Facebook gets 3 tries (never after the publish call)
    for (let t = 1; !rec.fb; t++) {
      try { rec.fb = await publishFacebookVideo(path.join(tmp, 'final.mp4'), path.join(tmp, 'thumb.jpg'), meta.title, meta.description); }
      catch (e) { if (t >= 3 || e.maybePosted || /"code":190/.test(e.message)) throw e; log(`facebook try ${t} failed, again in ${t} min:`, e.message.slice(0, 120)); await new Promise(r => setTimeout(r, t * 60000)); }
    }
    log('FACEBOOK', rec.fb);
  } catch (e) { log('facebook failed:', e.message.slice(0, 200)); if (e.maybePosted) rec.fb = 'maybe-posted'; }
  const all = rj(uploadsFile, []); Object.assign(all.find(u => u.run === run), rec); wj(uploadsFile, all);
}
if (false) {
  try {
    for (const k of ['reel.mp4', 'meta.json']) if (!fs.existsSync(path.join(tmp, k))) await download(files[k].id, path.join(tmp, k));
    const meta = JSON.parse(fs.readFileSync(path.join(tmp, 'meta.json'), 'utf8'));
    rec.ig = await publishInstagramReel(path.join(tmp, 'reel.mp4'), meta.igCaption || meta.title);
    log('INSTAGRAM', rec.ig);
  } catch (e) { log('instagram failed:', e.message.slice(0, 200)); if (e.maybePosted) rec.ig = 'maybe-posted'; }
  const all = rj(uploadsFile, []); Object.assign(all.find(u => u.run === run), rec); wj(uploadsFile, all);
}
// Shorts/Reels/Stories are posted by publish_shorts.js (4 a day); this job only does the long video.
if (false) {
  for (const k of ['reel.mp4', 'meta.json']) if (!fs.existsSync(path.join(tmp, k))) await download(files[k].id, path.join(tmp, k));
  const meta = JSON.parse(fs.readFileSync(path.join(tmp, 'meta.json'), 'utf8'));
  const hook = (meta.igCaption || meta.title).split('\n')[0].replace(/[🙏]/g, '').trim();
  const desc = `${hook}\nhttps://youtu.be/${rec.id}\n\nदृश्य: AI की मदद से`;
  if (!rec.ytShort && String(env.YT_ENABLED).toLowerCase() === 'true') {
    try {
      const sv = await upload(path.join(tmp, 'reel.mp4'), { title: `${hook} #shorts`.slice(0, 100), description: desc, tags: meta.tags,
        privacy: 'public', categoryId: '24', synthetic: true });
      rec.ytShort = 'https://youtube.com/shorts/' + sv.id; log('YOUTUBE SHORT', rec.ytShort);
    } catch (e) { log('youtube short failed:', e.message.slice(0, 200)); }
    const all = rj(uploadsFile, []); Object.assign(all.find(u => u.run === run), rec); wj(uploadsFile, all);
  }
  if (!rec.fbReel && String(env.FB_ENABLED).toLowerCase() === 'true') {
    try { rec.fbReel = await publishFacebookReel(path.join(tmp, 'reel.mp4'), hook, desc); log('FACEBOOK REEL', rec.fbReel); }
    catch (e) { log('facebook reel failed:', e.message.slice(0, 200)); if (e.maybePosted) rec.fbReel = 'maybe-posted'; }
    const all = rj(uploadsFile, []); Object.assign(all.find(u => u.run === run), rec); wj(uploadsFile, all);
  }
}
if (false) {
  if (!rec.fbStory && rec.fbReel && rec.fbReel !== 'maybe-posted') {
    try { rec.fbStory = await publishFacebookStory(path.join(tmp, 'reel.mp4')); log('FACEBOOK STORY', rec.fbStory); }
    catch (e) { log('facebook story failed:', e.message.slice(0, 200)); if (e.maybePosted) rec.fbStory = 'maybe-posted'; }
  }
  if (!rec.igStory && rec.ig && rec.ig !== 'maybe-posted') {
    try { rec.igStory = await publishInstagramStory(path.join(tmp, 'reel.mp4')); log('INSTAGRAM STORY', rec.igStory); }
    catch (e) { log('instagram story failed:', e.message.slice(0, 200)); if (e.maybePosted) rec.igStory = 'maybe-posted'; }
  }
  const all = rj(uploadsFile, []); Object.assign(all.find(u => u.run === run), rec); wj(uploadsFile, all);
}
// owner 2026-12-12: nothing stays saved in Drive — the long video's files go the moment it is posted; only the
// Shorts wait (in Published) until publish_shorts.js posts them, and each Short is deleted right after its post
const props = { publishedAt: new Date().toISOString(), videoId };
for (const f of Object.values(files)) {
  const k = f.appProperties?.kind || '';
  if (/^short\d\.mp4$/.test(k) || k === 'shorts.json') await move(f.id, qid, pid, props);
  else await remove(f.id);
}
fs.rmSync(tmp, { recursive: true, force: true });
log('posted → long video deleted from Drive; its Shorts wait until they are posted');

// the channel manager reads today's numbers and updates the rules the writers follow (a failure never matters here)
try { const { manage } = await import('./manager.js'); await manage(); } catch (e) { log('manager failed:', String(e.message).slice(0, 200)); }
