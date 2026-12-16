// Channel manager (owner 2026-12-16: "check yourself why views are low and raise them"). Runs once a day after
// publishing, in the cloud, without Claude. 1) measure every public video 2) name the problem of each one with fixed
// rules, not guesses 3) free AI turns the numbers into rules for topics, titles, openings and Shorts; rules.js feeds
// them to the writers 4) daily history, so we can see whether a change helped 5) Hindi report in state/REPORT.md.
// Honest growth only: no fake views, no sub4sub, no misleading titles. It never edits a published video; better
// titles for weak videos are only PROPOSED (state/title_ideas.json) unless TITLE_REFRESH=true (owner's switch).
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, env, aiJson, httpJson, log } from './lib.js';
import { accessToken, api, updateTitle } from './yt.js';

const CH = env.MOTION_SLUG === 'fg'
  ? { name: 'Forgotten Gathas', about: 'Hindi documentaries (15-25 min) and Shorts on Indian history', keep: 'the 7 history formats, 1 long video and 4 Shorts a day' }
  : { name: 'Beyond Words', about: 'original Hindi stories (10-15 min) and Shorts: family drama, literary stories, and a love-and-betrayal series',
      keep: 'the three categories including the episode-wise series and two-part stories, 1 long video and 4 Shorts a day' };
const STATE = path.join(ROOT, 'state');
const rj = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(STATE, f), 'utf8')); } catch { return d; } };
const wj = (f, o) => fs.writeFileSync(path.join(STATE, f), JSON.stringify(o, null, 2));
const day = d => new Date(d).toISOString().slice(0, 10);
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const secs = d => { const m = String(d).match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/) || []; return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0); };
async function report(params) {
  const r = await httpJson(`https://youtubeanalytics.googleapis.com/v2/reports?${new URLSearchParams({ ids: 'channel==MINE', ...params })}`,
    { headers: { authorization: `Bearer ${await accessToken()}` } });
  return r.rows || [];
}

// ---------- 1) measure ----------
export async function measure() {
  const ch = (await api('channels?part=statistics,contentDetails,status&mine=true')).items[0];
  const ids = []; let pt = '';
  do {
    const r = await api(`playlistItems?part=contentDetails&maxResults=50&playlistId=${ch.contentDetails.relatedPlaylists.uploads}&pageToken=${pt}`);
    ids.push(...r.items.map(i => i.contentDetails.videoId)); pt = r.nextPageToken || '';
  } while (pt && ids.length < 300);
  const items = [];
  for (let i = 0; i < ids.length; i += 50) items.push(...(await api(`videos?part=snippet,statistics,contentDetails,status&id=${ids.slice(i, i + 50)}`)).items);
  const end = day(Date.now()), start = day(Date.now() - 60 * 864e5);
  const an = Object.fromEntries((await report({ startDate: start, endDate: end, dimensions: 'video', sort: '-views', maxResults: '200',
    metrics: 'views,averageViewDuration,averageViewPercentage,subscribersGained' })).map(r => [r[0], r]));
  const runs = Object.fromEntries(rj('uploads.json', []).map(u => [u.id, u.run || '']));
  const videos = items.filter(v => v.status.privacyStatus === 'public' && Date.parse(v.snippet.publishedAt) > Date.now() - 60 * 864e5).map(v => {
    const s = secs(v.contentDetails.duration), t = v.snippet.title;
    return { id: v.id, title: t, desc: String(v.snippet.description || '').split(/\n\s*(?:Music:|Disclaimer:|#)/)[0].slice(0, 700), short: s <= 180, secs: s, views: +v.statistics.viewCount || 0, likes: +v.statistics.likeCount || 0,
      comments: +v.statistics.commentCount || 0, age: (Date.now() - Date.parse(v.snippet.publishedAt)) / 864e5,
      hourIST: new Date(Date.parse(v.snippet.publishedAt) + 19800e3).getUTCHours(), avgSec: an[v.id]?.[2] ?? null, pct: an[v.id]?.[3] ?? null,
      format: (runs[v.id] || '').replace(/^\d{4}-\d\d-\d\d-\d\d-\d\d-/, '').replace(/-ep\d+$/, '') || null,
      part: /एपिसोड|भाग\s*\d/.test(t) ? 'series/part' : 'standalone' };
  });
  // how many are still there after ~5 % of the video (the opening), for the long videos people really opened
  for (const v of videos.filter(v => !v.short && v.views >= 15).sort((a, b) => b.views - a.views).slice(0, 12)) {
    try {
      const rows = await report({ startDate: start, endDate: end, metrics: 'audienceWatchRatio', dimensions: 'elapsedVideoTimeRatio', filters: `video==${v.id}` });
      const at = x => rows.find(r => r[0] >= x - 1e-6)?.[1];
      if (rows.length) v.stay = { p5: +at(0.05).toFixed(2), p25: +at(0.25).toFixed(2), p50: +at(0.5).toFixed(2) };
    } catch { /* too few views for a curve */ }
  }
  const traffic = await report({ startDate: start, endDate: end, metrics: 'views', dimensions: 'insightTrafficSourceType', sort: '-views' }).catch(() => []);
  return { ch, videos, traffic };
}

// ---------- 2) diagnose with fixed rules ----------
export function diagnose(v, medLong, medShort) {
  if (v.age < 3) return 'new';
  const med = v.short ? medShort : medLong;
  if (v.views < 15) return 'not_shown';                       // YouTube hardly showed it: topic/title/thumbnail, or a new channel
  if (!v.short && v.stay && v.stay.p5 < 0.5) return 'opening'; // half the viewers gone in the opening
  if (v.pct != null && v.pct < (v.short ? 45 : 20)) return 'boring';
  return v.views >= Math.max(30, med * 3) ? 'winner' : 'ok';
}
const groupBy = (list, key) => Object.entries(list.reduce((m, v) => { const k = key(v); if (k) (m[k] ||= []).push(v); return m; }, {}))
  .map(([k, g]) => ({ group: k, videos: g.length, medianViews: median(g.map(x => x.views)), best: Math.max(...g.map(x => x.views)) }))
  .sort((a, b) => b.medianViews - a.medianViews);

const WHY = { not_shown: 'YouTube ने मुश्किल से किसी को दिखाया', opening: 'लोग शुरुआत में ही चले गए', boring: 'लोग बीच में छोड़ गए', winner: 'अच्छा चला', ok: 'ठीक', new: 'अभी नया' };

export async function manage() {
  const { ch, videos, traffic } = await measure();
  const L = videos.filter(v => !v.short), S = videos.filter(v => v.short), old = v => v.age >= 3;
  if (L.filter(old).length < 4) { log('manager: too few videos to judge yet'); return; }
  const medLong = median(L.filter(old).map(v => v.views)), medShort = median(S.filter(old).map(v => v.views));
  for (const v of videos) v.problem = diagnose(v, medLong, medShort);
  const count = list => list.reduce((m, v) => { m[v.problem] = (m[v.problem] || 0) + 1; return m; }, {});
  const stays = L.filter(v => v.stay).map(v => v.stay.p5);
  const facts = { subscribers: +ch.statistics.subscriberCount, totalViews: +ch.statistics.viewCount, medianLongViews: medLong, medianShortViews: medShort,
    stillWatchingAfterOpening: stays.length ? +median(stays).toFixed(2) : null, customThumbnailsAllowed: ch.status?.longUploadsStatus === 'allowed',
    longProblems: count(L), shortProblems: count(S), trafficViews: Object.fromEntries(traffic.slice(0, 6)),
    longByFormat: groupBy(L.filter(old), v => v.format), longByTitleType: groupBy(L.filter(old), v => v.part),
    recentLongMedian: median(L.filter(v => v.age >= 3 && v.age <= 17).map(v => v.views)), recentShortMedian: median(S.filter(v => v.age >= 3 && v.age <= 17).map(v => v.views)) };
  const brief = v => ({ title: v.title, views: v.views, watchedPct: v.pct == null ? null : Math.round(v.pct), stay: v.stay, format: v.format, problem: v.problem });
  const top = l => [...l].sort((a, b) => b.views - a.views);
  const history = rj('manager_history.json', []), monthAgo = history.filter(h => Date.parse(h.day) <= Date.now() - 14 * 864e5).pop();

  // ---------- 3) rules for the writers ----------
  const story = Object.fromEntries(rj('uploads.json', []).map(u => [u.id, u.topic || '']));
  const weakLong = L.filter(v => v.age >= 7 && v.problem === 'not_shown' && story[v.id]).sort((a, b) => a.views - b.views).slice(0, 5);
  const { data } = await aiJson(
    `You manage the YouTube channel "${CH.name}": ${CH.about}. Audience: Hindi belt, India.\nMeasured facts: ${JSON.stringify(facts)}\n` +
    `Best long videos: ${JSON.stringify(top(L).slice(0, 6).map(brief))}\nWeakest long videos: ${JSON.stringify(top(L.filter(old)).slice(-6).map(brief))}\n` +
    `Best Shorts: ${JSON.stringify(top(S).slice(0, 8).map(brief))}\nWeakest Shorts: ${JSON.stringify(top(S.filter(old)).slice(-6).map(brief))}\n` +
    (monthAgo ? `Two weeks ago: ${JSON.stringify(monthAgo)}\n` : '') +
    `Write concrete rules for the writers, each tied to a difference you can SEE between the best and weakest above. With few views, ` +
    `prefer simple robust rules over clever ones. The owner keeps ${CH.keep}: never suggest dropping or changing those. Honest titles only.\n` +
    `Return JSON {"topic":["3-5 rules in English for choosing the next subject"],"title":["3-5 rules in English for titles and thumbnail words"],` +
    `"hook":["3-5 rules in English for the first 30 seconds of narration"],"shorts":["3-5 rules in English for picking and titling Shorts"],` +
    `"report":"5-7 short lines in simple Hindi (Devanagari) for the owner: what worked, what did not, why, what changes next; no promises",` +
    `"titles":[{"id":"video id","title":"better honest Hindi title, max 80 chars, the human moment first"}]}\n` +
    `"titles" only for these, using ONLY what their story line says (never invent an event or object): ` +
    `${JSON.stringify(weakLong.map(v => ({ id: v.id, title: v.title, story: story[v.id], description: v.desc })))}`,
    { check: d => { for (const k of ['topic', 'title', 'hook', 'shorts']) if (!Array.isArray(d[k]) || !d[k].length) throw new Error('no ' + k + ' rules'); if (!d.report) throw new Error('no report'); return d; }, temperature: 0.4 });

  // series or standalone, format and schedule are the owner's decisions, not the AI's
  const kept = data.topic.filter(r => !/episode|standalone|multi-part|series|part \d/i.test(String(r)));
  if (kept.length) data.topic = kept;
  data.report = Array.isArray(data.report) ? data.report.map(x => `- ${x}`).join('\n') : String(data.report);
  fs.mkdirSync(STATE, { recursive: true });
  wj('learnings.json', { at: new Date().toISOString(), medViewsPerDay: +(median(L.filter(old).map(v => v.views / v.age))).toFixed(2),
    summary: data.topic, title: data.title, hook: data.hook, shorts: data.shorts });
  const today = { day: day(Date.now()), subs: facts.subscribers, total: facts.totalViews, medLong, medShort, recentLong: facts.recentLongMedian,
    recentShort: facts.recentShortMedian, opening: facts.stillWatchingAfterOpening };
  wj('manager_history.json', [...history.filter(h => h.day !== today.day), today].slice(-400));
  const ideas = (data.titles || []).filter(t => weakLong.some(v => v.id === t.id) && t.title && t.title.length <= 100)
    .map(t => ({ ...t, old: weakLong.find(v => v.id === t.id).title }));
  wj('title_ideas.json', ideas);

  // ---------- 4) report for the owner ----------
  const trend = (a, b) => b == null ? '' : a > b ? ` (2 हफ़्ते पहले ${b}, बढ़ा)` : a < b ? ` (2 हफ़्ते पहले ${b}, घटा)` : ` (2 हफ़्ते पहले भी ${b})`;
  fs.writeFileSync(path.join(STATE, 'REPORT.md'), [`# ${CH.name}: रोज़ की report (${today.day})`, '',
    `- Subscribers: ${today.subs}${trend(today.subs, monthAgo?.subs)}`,
    `- लंबे video के बीच वाले views: ${medLong}${trend(medLong, monthAgo?.medLong)}`,
    `- Short के बीच वाले views: ${medShort}${trend(medShort, monthAgo?.medShort)}`,
    today.opening == null ? '' : `- शुरुआत के बाद टिके लोग: ${Math.round(today.opening * 100)}%`, '', String(data.report), '',
    '## लंबे videos', ...top(L).slice(0, 15).map(v => `- ${v.views} views | ${WHY[v.problem]} | ${v.title}`), '',
    ...(ideas.length ? ['## कमज़ोर videos के लिए नए title के सुझाव', ...ideas.map(i => `- ${i.old}\n  → ${i.title}`)] : []), ''].join('\n'));

  // ---------- 5) owner's switch: one weak title a day, each video only once ----------
  if (String(env.TITLE_REFRESH).toLowerCase() === 'true' && ideas.length) {
    const done = rj('title_refresh.json', []), last = Math.max(0, ...done.map(d => Date.parse(d.at) || 0));
    const i = Date.now() - last > 20 * 3600e3 && ideas.find(x => !done.some(d => (d.id || d) === x.id));
    if (i) {
      const v = weakLong.find(x => x.id === i.id);
      // second look: every event named in the new title must be in the story or the description
      const { data: ok } = await aiJson(`Story: ${story[i.id]}\nDescription: ${v.desc}\nNew YouTube title: "${i.title}"\nDoes the title claim ` +
        `anything that is not clearly in the story or description, or exaggerate? Return JSON {"honest":true/false,"why":"short"}`,
        { check: d => { if (typeof d.honest !== 'boolean') throw new Error('no verdict'); return d; }, temperature: 0.1 });
      if (!ok.honest) { done.push({ ...i, at: new Date(0).toISOString(), skipped: ok.why }); log('manager: title idea dropped:', String(ok.why).slice(0, 120)); }
      else {
        const part = v.title.match(/(?:एपिसोड|भाग)\s*\d+/)?.[0], label = part && !i.title.includes(part) ? ` | ${part}` : '';
        const title = [...i.title].slice(0, 100 - [...label].length).join('') + label;
        await updateTitle(i.id, title);                     // "old" keeps the previous title, so it can be put back
        done.push({ ...i, title, at: new Date().toISOString(), viewsBefore: v.views }); log('manager: title changed', i.id, '→', title);
      }
      wj('title_refresh.json', done);
    }
  }
  log(`manager: subs ${today.subs} | long median ${medLong} | short median ${medShort} | opening ${today.opening} | problems ${JSON.stringify(facts.longProblems)}`);
  return { facts, data, ideas };
}

if (/manager\.js$/.test(process.argv[1] || '')) await manage();
