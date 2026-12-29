// Owner's status page (right-hand panel): rewrites Agra/Forgotten_Gathas_STATUS.html every minute from GitHub, state/ and the running uploads.
// node status_live.mjs [once]
import fs from 'node:fs'; import { execFileSync } from 'node:child_process'; import os from 'node:os';
const OUT = 'C:/Users/errk2/Desktop/Agra/Forgotten_Gathas_STATUS.html', R = 'forgottengathas-gif/forgotten-gathas-automation', KAILASH = '2026-12-28-04-46-built', SIZE = 1297528040;
const env = { ...process.env, GH_CONFIG_DIR: os.homedir() + '/.config/gh-forgottengathas' };
const gh = (...a) => JSON.parse(execFileSync('gh', a, { env, encoding: 'utf8', timeout: 25000 }));
const raw = f => JSON.parse(Buffer.from(gh('api', `repos/${R}/contents/state/${f}`).content, 'base64').toString('utf8'));
const esc = t => String(t).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const ist = d => new Date(d).toLocaleString('hi-IN-u-nu-latn', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
const STEPS = [['script', 'कहानी और स्क्रिप्ट'], ['direct', 'हर सीन की योजना'], ['voice', 'आवाज़'], ['images', 'तस्वीरें'], ['motion', 'चलते-फिरते सीन'], ['thumb', 'थंबनेल'], ['render', 'फ़िल्म जोड़ना'], ['shorts', 'रीलें काटना'], ['upload', 'पोस्टिंग कतार में रखना']];
let last = {};
function fbPercent() {
  try { const j = JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | ? { $_.CommandLine -match '_fb\\.mjs' } | Select -First 1 @{n='r';e={[double]$_.ReadTransferCount}} | ConvertTo-Json"], { encoding: 'utf8', timeout: 25000 })); return Math.min(99, Math.max(1, Math.round(j.r / SIZE * 100))); } catch { return null; }
}
function build() {
  let err = '';
  try { last = { runs: gh('run', 'list', '-R', R, '-w', 'video.yml', '-L', '12', '--json', 'databaseId,status,conclusion,event,createdAt'), up: raw('uploads.json'), pr: raw('progress.json'), vars: Object.fromEntries(gh('variable', 'list', '-R', R, '--json', 'name,value').map(v => [v.name, v.value])) }; } catch (e) { err = 'GitHub से अभी जवाब नहीं आया, पिछली जानकारी दिख रही है'; }
  const { runs = [], up = [], pr = {}, vars = {} } = last;
  let local = []; try { local = JSON.parse(fs.readFileSync('state/uploads.json', 'utf8')); } catch {}
  const k = { ...up.find(u => u.run === KAILASH), ...(local.find(u => u.run === KAILASH) || {}) }, pct = k.fb ? null : fbPercent();
  const busy = runs.find(r => r.status !== 'completed' && r.event !== 'dynamic'), auto = vars.AUTO_POST === 'on' && vars.HOLD_FILM !== 'on' && vars.REQUIRE_APPROVAL === 'false';
  const i = pr.stage === 'done' ? STEPS.length : Math.max(0, STEPS.findIndex(s => s[0] === pr.stage)), film = Math.round(i / STEPS.length * 100), posted = up.find(u => u.run === pr.run && u.id);
  const base = [['YouTube, Facebook और Instagram जुड़े हैं', true], ['कैलाश फ़िल्म YouTube पर लाइव', !!k.id, k.id && `https://youtu.be/${k.id}`], ['पहली रील Instagram और YouTube Shorts पर लाइव', true, 'https://www.instagram.com/reel/Dhip3XqP3Pu/'],
    ['अपने आप बनना और पोस्ट होना चालू', auto], [k.fb === 'maybe-posted' ? 'Facebook फ़िल्म: पेज पर जाँचना है' : 'पूरी कैलाश फ़िल्म Facebook पर' + (pct ? `: अपलोड ${pct}%` : ''), !!k.fb && k.fb !== 'maybe-posted', /^http/.test(k.fb || '') && k.fb], ['अगली फ़िल्म अपने आप बनकर YouTube पर', !!posted, posted && `https://youtu.be/${posted.id}`]];
  const all = Math.round((base.slice(0, 5).reduce((a, b) => a + (b[1] ? 1 : 0), 0) + (!k.fb && pct ? pct / 100 : 0) + (posted ? 1 : film / 100 * 0.9)) / 6 * 100);
  const row = (ic, cls, t, l) => `<div class="row ${cls}"><span class="ic">${ic}</span><span>${esc(t)}${l ? ` <a href="${l}">देखो</a>` : ''}</span></div>`;
  const bar = p => `<div class="bar"><div class="fill" style="width:${Math.max(9, p)}%">${p}%</div></div>`;
  fs.writeFileSync(OUT, `<!doctype html><html lang="hi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="60"><title>Forgotten Gathas स्टेटस</title><style>
:root{--bg:#fffbea;--card:#fff;--ink:#3a2f00;--muted:#6f6024;--y:#f5c400;--y2:#ffe680;--ok:#23752a;--line:#f0e2a0}
body{margin:0;font-family:"Nirmala UI","Segoe UI",system-ui,sans-serif;background:var(--bg);color:var(--ink);padding:16px;line-height:1.45}h1{font-size:20px;margin:0 0 2px}h2{font-size:15px;margin:0 0 4px}
.sub{color:var(--muted);font-size:13px}.bar{height:22px;background:var(--y2);border-radius:11px;overflow:hidden;margin:8px 0}.fill{height:100%;box-sizing:border-box;background:var(--y);display:flex;align-items:center;justify-content:flex-end;padding-right:8px;font-weight:700;font-size:13px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px;margin:10px 0}.row{display:flex;gap:8px;padding:5px 0;border-bottom:1px dashed var(--line);font-size:14px}.row:last-child{border-bottom:0}.ic{width:20px;flex:none}.done{color:var(--ok)}.now{font-weight:700}.todo{color:var(--muted)}a{color:#8a5a00}
</style></head><body><h1>Forgotten Gathas</h1><div class="sub">अपडेट: ${ist(Date.now())}${err ? ' · ' + err : ''}</div>${bar(all)}
<div class="card"><h2>पूरा प्रोजेक्ट</h2>${base.map(b => row(b[1] ? '✅' : '⏳', b[1] ? 'done' : 'now', b[0], b[2])).join('')}</div>
<div class="card"><h2>अगली फ़िल्म</h2><div class="sub">${esc(pr.title || 'विषय चुना जा रहा है')}</div>${bar(film)}${STEPS.map((s, n) => row(n < i ? '✅' : n === i ? '⏳' : '▫️', n < i ? 'done' : n === i ? 'now' : 'todo', s[1])).join('')}
<div class="sub">${busy ? 'क्लाउड अभी काम कर रहा है।' : 'क्लाउड अगले दौर का इंतज़ार कर रहा है (हर 3 घंटे में खुद चलता है)।'}${pr.at ? ' पिछला कदम: ' + ist(pr.at) : ''}</div></div>
<div class="card"><h2>रोज़ का समय (करीब)</h2>${row('🎬', '', 'लंबी फ़िल्म: शाम 6 से 7 बजे, जब तैयार हो (YouTube + Facebook)')}${row('📱', '', 'रीलें: सुबह 9, दोपहर 1, शाम 5, रात 9 बजे (Instagram + YouTube Shorts)')}</div></body></html>`);
  return `${all}% film ${film}% fb ${k.fb || pct}`;
}
do { try { console.log(new Date().toISOString(), build()); } catch (e) { console.log('ERR', e.message.slice(0, 200)); } if (process.argv[2] === 'once') break; await new Promise(r => setTimeout(r, 60000)); } while (true);
