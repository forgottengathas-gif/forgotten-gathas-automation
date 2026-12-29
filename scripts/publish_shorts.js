// Shorts (owner 2026-11-12: 4 Shorts EVERY day on YouTube, Facebook and Instagram). The workflow runs this 4 times a
// day (≈ 9 AM, 1 PM, 5 PM, 9 PM IST); each run posts the NEXT unposted Short of the newest PUBLIC long video:
// YouTube Short (description links the full video) → Facebook Reel → Instagram Reel; the day's first Short also goes
// out as a Facebook + Instagram Story. Every platform is marked in Drive right after it succeeds → never twice.
// Usage: node scripts/publish_shorts.js
import { newStyle } from './hold.js';   // must stay first: stops everything while a film is awaited
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, env, log } from './lib.js';
import { folder, list, download, setProps, remove, PUBLISHED } from './drive.js';
import { upload, api } from './yt.js';
import { publishFacebookReel, publishInstagramReel, publishFacebookStory, publishInstagramStory } from './social.js';
import './token_check.js';   // a dead login fails the job, so GitHub sends an email

// owner 2026-12-29: Facebook gets the FULL film (publish.js), Instagram the cut reels → Facebook Reels + Stories only with FB_REELS=true
const on = k => String(env[k]).toLowerCase() === 'true' && (k !== 'FB_ENABLED' || String(env.FB_REELS).toLowerCase() === 'true');
if (!on('YT_ENABLED') && !on('FB_ENABLED') && !on('IG_ENABLED')) { log('no platform enabled → no Shorts'); process.exit(0); }

const pid = await folder(PUBLISHED);
const files = await list(pid);
const isShort = f => /^short\d\.mp4$/.test(f.appProperties?.kind || '');
// newest published long video that still has unposted Shorts
const runs = [...new Set(files.filter(f => isShort(f) && !f.appProperties?.postedShort).map(f => f.appProperties.run))].filter(newStyle)
  .map(run => ({ run, at: files.find(f => f.appProperties?.run === run)?.appProperties?.publishedAt || '' }))
  .sort((a, b) => b.at.localeCompare(a.at));
if (!runs.length) { log('no unposted Shorts in Drive'); process.exit(0); }
// the full video must already be public, otherwise the Short's link would lead to a private video
let mine, videoId;
for (const r of runs) {
  const m = files.filter(f => f.appProperties?.run === r.run);
  const vid = m.find(f => f.appProperties?.videoId)?.appProperties.videoId;
  const st = vid ? (await api(`videos?part=status&id=${vid}`)).items?.[0]?.status : null;
  if (st?.privacyStatus === 'public') { mine = m; videoId = vid; break; }
  log('skipping', r.run, '— its long video is not public yet');
}
if (!mine) { log('no Shorts whose full video is public yet'); process.exit(0); }

const tmp = path.join(ROOT, 'runs', '_shorts'); fs.mkdirSync(tmp, { recursive: true });
const metaF = mine.find(f => f.appProperties.kind === 'shorts.json');
await download(metaF.id, path.join(tmp, 'shorts.json'));
const shorts = JSON.parse(fs.readFileSync(path.join(tmp, 'shorts.json'), 'utf8'));
const f = mine.filter(x => isShort(x) && !x.appProperties.postedShort)
  // a Short that is already on YouTube and only waits for a platform whose login is dead never blocks the next Short (2026-12-29)
  .sort((a, b) => (a.appProperties.ytShort ? 1 : 0) - (b.appProperties.ytShort ? 1 : 0) || a.appProperties.kind.localeCompare(b.appProperties.kind))[0];
const m = shorts.find(x => x.file === f.appProperties.kind) || { title: 'आगे क्या हुआ? पूरी गाथा देखिए', hook: '' };
const local = path.join(tmp, f.appProperties.kind);
await download(f.id, local);
const p = { ...f.appProperties };
const mark = async extra => { Object.assign(p, extra); await setProps(f.id, extra); };
const link = `https://youtu.be/${videoId}`;
// SEO (owner 2026-12-12): the Short borrows the long video's SEO tags + hashtags, so both rank for the same searches
let seoTags = [], seoHash = [];
try {
  const sn = (await api(`videos?part=snippet&id=${videoId}`)).items?.[0]?.snippet || {};
  seoTags = (sn.tags || []).slice(0, 12);
  seoHash = [...new Set((sn.description || '').match(/#[^\s#]+/g) || [])].filter(h => !/shorts/i.test(h)).slice(0, 3);
} catch { /* defaults below */ }
const tags = ['#shorts', ...seoHash, '#इतिहास', '#historyinhindi', '#forgottengathas'].filter((x, i, a) => a.indexOf(x) === i).join(' ');
const caption = `${m.title}\n\nपूरी गाथा देखिए YouTube पर: Forgotten Gathas (@forgottengathas)\n\n${tags}\n\nदृश्य: AI की मदद से`;

if (on('YT_ENABLED') && !p.ytShort) {
  try {
    const v = await upload(local, { title: `${m.title} #shorts`.slice(0, 100), privacy: 'public', categoryId: '27',
      description: `${m.title}\n\nपूरी गाथा यहाँ देखिए: ${link}\n\n${tags}\n\nदृश्य: AI की मदद से`, tags: [...seoTags, 'इतिहास', 'history in hindi', 'indian history', 'shorts'],
      synthetic: String(env.YT_SYNTHETIC ?? 'true').toLowerCase() === 'true' });
    await mark({ ytShort: v.id }); log('YOUTUBE SHORT https://youtube.com/shorts/' + v.id);
  } catch (e) { log('youtube short failed:', e.message.slice(0, 200)); }
}
if (on('FB_ENABLED') && !p.fbReel) {
  try { const u = await publishFacebookReel(local, m.title, caption.replace('YouTube पर: Forgotten Gathas (@forgottengathas)', link)); await mark({ fbReel: u }); log('FACEBOOK REEL', u); }
  catch (e) { log('facebook reel failed:', e.message.slice(0, 200)); if (e.maybePosted) await mark({ fbReel: 'maybe-posted' }); }
}
if (on('IG_ENABLED') && !p.igReel) {
  try { const u = await publishInstagramReel(local, caption); await mark({ igReel: u }); log('INSTAGRAM REEL', u); }
  catch (e) { log('instagram reel failed:', e.message.slice(0, 200)); if (e.maybePosted) await mark({ igReel: 'maybe-posted' }); }
}
// the day's first Short (short0) also goes out as Stories, only after its reel really posted on that platform
if (f.appProperties.kind === 'short0.mp4') {
  if (p.fbReel && p.fbReel !== 'maybe-posted' && !p.fbStory) {
    try { await mark({ fbStory: await publishFacebookStory(local) }); log('FACEBOOK STORY'); } catch (e) { log('facebook story failed:', e.message.slice(0, 160)); if (e.maybePosted) await mark({ fbStory: 'maybe-posted' }); }
  }
  if (p.igReel && p.igReel !== 'maybe-posted' && !p.igStory) {
    try { await mark({ igStory: await publishInstagramStory(local) }); log('INSTAGRAM STORY'); } catch (e) { log('instagram story failed:', e.message.slice(0, 160)); if (e.maybePosted) await mark({ igStory: 'maybe-posted' }); }
  }
}
// done once every enabled platform has it (a failed platform is retried by the next run, at most 12 runs ≈ 3 days, so a dead login can be renewed in time)
const tries = Number(p.tries || 0) + 1;
const done = ['YT_ENABLED:ytShort', 'FB_ENABLED:fbReel', 'IG_ENABLED:igReel'].every(x => { const [k, v] = x.split(':'); return !on(k) || p[v]; });
await mark(done || tries >= 12 ? { postedShort: p.ytShort || p.fbReel || p.igReel || 'failed', postedAt: new Date().toISOString(), tries: String(tries) } : { tries: String(tries) });
// owner 2026-12-12: posted → gone from Drive at once (shorts.json goes with the last Short of that video)
if (done || tries >= 12) {
  await remove(f.id);
  if (!mine.some(x => isShort(x) && x.id !== f.id && !x.appProperties.postedShort)) await remove(metaF.id);
  log('Short deleted from Drive after posting');
}
fs.rmSync(tmp, { recursive: true, force: true });
