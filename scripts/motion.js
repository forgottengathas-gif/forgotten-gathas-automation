// Motion clips (owner 2026-12-28: EVERY shot moves, characters speak their own lines) with MiniMax H3 Turbo
// (INT8, Wan2GP engine) on the owner's free Kaggle GPU (T4 x2, 30 GPU h/week shared by Beyond Words + Forgotten
// Gathas). Never blocks a video: a shot without a clip falls back to the depth camera (anim.py).
// Flow: scene pictures + jobs.json → private Kaggle dataset version → push the headless kernel → poll → download clips.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, env, log } from './lib.js';

const USER = env.KAGGLE_USERNAME || 'storywala108';
const SLUG = env.MOTION_SLUG || 'bw';                       // bw = Beyond Words, fg = Forgotten Gathas
const DATASET = `${USER}/${SLUG}-motion-jobs`;
const KERNEL = `${USER}/${SLUG}-motion-clips`;
const OTHER = (env.MOTION_OTHER_KERNELS || '').split(',').map(s => s.trim()).filter(Boolean);
const N = Number(env.MOTION_CLIPS ?? 90);                    // most clips one video may ask for
const CLIP_MIN = 4;                                          // measured GPU minutes per 5 s clip
const STALE_H = Number(env.MOTION_STALE_H ?? 3);             // another project's kernel queued/running longer than this is stuck, not busy
const WEEK_MIN = Number(env.MOTION_WEEK_MIN ?? 1080);        // this project's weekly GPU minutes (18 h; Beyond Words has 10 h of the 30)
const WAIT_MIN = Number(env.MOTION_WAIT_MIN ?? 80);          // how long one pipeline run waits for the kernel
const USAGE = path.join(ROOT, 'state', 'kaggle_usage.json');
const NOTEBOOK = path.join(ROOT, 'kaggle', 'motion_kernel.ipynb');
const sleep = ms => new Promise(r => setTimeout(r, ms));

// the kaggle CLI is installed on first use if the runner lacks it (no workflow change needed)
let cliReady = false;
function ensureCli() {
  if (cliReady) return;
  try { execFileSync('kaggle', ['--version'], { stdio: 'ignore' }); }
  catch { execFileSync('python', ['-m', 'pip', 'install', '-q', 'kaggle>=1.8', 'six'], { stdio: 'inherit', timeout: 600000 }); }
  cliReady = true;
}
const kaggle = (args, timeout = 600000) => (ensureCli(), execFileSync('kaggle', args, {
  encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, KAGGLE_API_TOKEN: env.KAGGLE_API_TOKEN || '', KAGGLE_USERNAME: USER },
}));
const readUsage = () => { try { return JSON.parse(fs.readFileSync(USAGE, 'utf8')); } catch { return []; } };
export function weekMinutes() {
  const since = Date.now() - 7 * 864e5;
  return readUsage().filter(u => Date.parse(u.at) > since).reduce((n, u) => n + u.minutes, 0);
}
function addUsage(minutes, run) {
  const list = readUsage().filter(u => Date.parse(u.at) > Date.now() - 30 * 864e5);
  list.push({ at: new Date().toISOString(), minutes: Math.round(minutes), run });
  fs.mkdirSync(path.dirname(USAGE), { recursive: true });
  fs.writeFileSync(USAGE, JSON.stringify(list, null, 1));
}
export function kernelStatus(ref = KERNEL) {
  // e.g. 'user/slug has status "KernelWorkerStatus.COMPLETE"' → 'complete'
  try { const o = kaggle(['kernels', 'status', ref], 120000); return (o.match(/status "(?:[\w]+\.)?(\w+)"/i)?.[1] || o).toLowerCase(); }
  catch (e) { return /404|not found/i.test(String(e.stderr || e.message)) ? 'none' : 'unknown'; }
}

// 2026-12-16..28 the channel stood still because Beyond Words' kernel hung in the queue: only a FRESH run makes us wait
function busyOther(ref) {
  const st = kernelStatus(ref);
  if (!/running|queued/.test(st)) return null;
  let hours = 0;
  try {
    const row = kaggle(['kernels', 'list', '-m', '--sort-by', 'dateRun', '--page-size', '20', '--csv'], 120000).split('\n').find(l => l.startsWith(ref + ','));
    const at = row?.match(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/)?.[0]; if (at) hours = (Date.now() - Date.parse(at.replace(' ', 'T') + 'Z')) / 36e5;
  } catch {}
  if (hours > STALE_H) { log(`motion: ${ref} has been ${st} for ${hours.toFixed(0)} h → stuck, not waiting for it`); return null; }
  return st;
}

// jobs: [{name:'m000', image, prompt, sound, dialogue, duration}]
export async function pushClips(dir, jobs, { aspect = '16:9 Landscape' } = {}) {
  const jd = path.join(dir, 'motion_jobs'), kd = path.join(dir, 'motion_kernel');
  fs.rmSync(jd, { recursive: true, force: true }); fs.mkdirSync(jd, { recursive: true });
  fs.rmSync(kd, { recursive: true, force: true }); fs.mkdirSync(kd, { recursive: true });
  const clips = jobs.map(j => {
    fs.copyFileSync(j.image, path.join(jd, `${j.name}.jpg`));
    return { name: j.name, image: `${j.name}.jpg`, prompt: j.prompt, dialogue: j.dialogue || '', duration: j.duration || '5 s',
      sound: `${j.sound || 'soft natural ambience'}${j.dialogue ? '' : ', no speech'}, no music` };
  });
  fs.writeFileSync(path.join(jd, 'jobs.json'), JSON.stringify({ clips, max_minutes: Math.min(540, clips.length * 8 + 30),
    resolution: '480p (recommended)', aspect, duration: '5 s' }, null, 1));
  fs.writeFileSync(path.join(jd, 'dataset-metadata.json'), JSON.stringify({ title: `${SLUG}-motion-jobs`, id: DATASET,
    licenses: [{ name: 'CC0-1.0' }] }));
  // private dataset: first time create, then a new version each video
  let exists = true;
  try { kaggle(['datasets', 'status', DATASET], 120000); } catch { exists = false; }
  if (exists) kaggle(['datasets', 'version', '-p', jd, '-m', path.basename(dir), '-q']);
  else kaggle(['datasets', 'create', '-p', jd, '-q']);
  for (let k = 0; k < 40; k++) {                      // the kernel must see the new version
    await sleep(15000);
    let st = ''; try { st = kaggle(['datasets', 'status', DATASET], 120000).toLowerCase(); } catch {}
    if (st.includes('ready')) break;
  }
  fs.copyFileSync(NOTEBOOK, path.join(kd, 'motion_kernel.ipynb'));
  fs.writeFileSync(path.join(kd, 'kernel-metadata.json'), JSON.stringify({ id: KERNEL, title: `${SLUG}-motion-clips`,
    code_file: 'motion_kernel.ipynb', language: 'python', kernel_type: 'notebook', is_private: true, enable_gpu: true,
    enable_tpu: false, enable_internet: true, dataset_sources: [DATASET], kernel_sources: [], competition_sources: [],
    machine_shape: 'NvidiaTeslaT4' }, null, 1));
  kaggle(['kernels', 'push', '-p', kd]);
  log(`motion: ${clips.length} clips sent to Kaggle (${KERNEL})`);
}

export function fetchClips(dir) {
  const od = path.join(dir, 'motion_out');
  fs.rmSync(od, { recursive: true, force: true }); fs.mkdirSync(od, { recursive: true });
  kaggle(['kernels', 'output', KERNEL, '-p', od, '-o', '-q'], 1800000);
  const files = {};
  const walk = d => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) walk(p); else if (/^m(\d{3})\.mp4$/.test(f) && fs.statSync(p).size > 20000) files[Number(f.slice(1, 4))] = p; } };
  walk(od);
  return files;
}

// returns 'next' (go on to the thumbnail/render, with or without clips) or 'waiting' (kernel still running)
export async function motionStage(s, dir, jobs, save) {
  const m = s.motion || (s.motion = {});
  if (m.done) return 'next';
  const skip = why => { m.done = true; m.skipped = why; log('motion skipped:', why); save(); return 'next'; };
  if (!env.KAGGLE_API_TOKEN) return skip('no Kaggle token');
  if (N <= 0) return skip('MOTION_CLIPS=0');
  if (!fs.existsSync(NOTEBOOK)) return skip('kernel notebook missing');
  try {
    if (!m.pushedAt) {
      const left = WEEK_MIN - weekMinutes(), n = Math.min(N, jobs.length, Math.floor((left - 15) / CLIP_MIN));
      if (n < 5) return skip(`weekly Kaggle budget used (${weekMinutes()}/${WEEK_MIN} min)`);
      // 2026-12-28: six runs sent on top of a hung one blocked the whole Kaggle account. Never pile a new run on our own waiting one
      // (Kaggle's API gives no run id, so a hung run can only be cancelled by hand: Version history → … → Cancel)
      const own = kernelStatus(KERNEL);
      if (/running|queued/.test(own)) { m.blocked ||= new Date().toISOString(); save();
        if (Date.now() - Date.parse(m.blocked) > STALE_H * 36e5) return skip(`our earlier Kaggle run hangs (${own}): cancel it by hand in Version history`);
        log(`motion: our earlier run is still ${own} → no second run on top, waiting`); return 'waiting'; }
      for (const o of OTHER) { const st = busyOther(o); if (st) { log(`motion: ${o} is ${st} → wait for the next run`); return 'waiting'; } }
      // too little time for all: speaking shots and the opening first, the rest spread over the video
      const must = jobs.filter((j, i) => j.dialogue || i < 14), rest = jobs.filter(j => !must.includes(j)), room = Math.max(0, n - must.length);
      const send = [...must, ...rest.filter((_, i) => Math.floor(i * room / rest.length) !== Math.floor((i - 1) * room / rest.length))].slice(0, n);
      await pushClips(dir, send);
      Object.assign(m, { pushedAt: new Date().toISOString(), sent: send.map(j => j.name) }); save();
    }
    const until = Date.now() + WAIT_MIN * 60e3;
    for (;;) {
      const st = kernelStatus(KERNEL);
      if (st === 'complete') break;
      if (/error|cancel/.test(st)) { addUsage((Date.now() - Date.parse(m.pushedAt)) / 60e3, s.id); return skip(`kernel ${st}`); }
      if (Date.now() - Date.parse(m.pushedAt) > 14 * 3600e3) return skip('kernel took over 14 h');
      if (Date.now() > until) { log(`motion: Kaggle still ${st} → continues next run`); return 'waiting'; }
      await sleep(60000);
    }
    const files = fetchClips(dir);
    let report = {};
    try { report = JSON.parse(fs.readFileSync(path.join(dir, 'motion_out', 'clips', 'report.json'), 'utf8')); } catch {}
    addUsage(Math.max(15, (report.total_seconds || 0) / 60 + 12), s.id);   // + engine setup (~10-12 min)
    m.clips = {};
    for (const [i, p] of Object.entries(files)) { const to = path.join(dir, `mot${String(i).padStart(3, '0')}.mp4`); fs.copyFileSync(p, to); m.clips[i] = to; }
    m.done = true; save();
    log(`motion: ${Object.keys(m.clips).length}/${m.sent.length} clips back | this week ${weekMinutes()}/${WEEK_MIN} GPU min`);
    return 'next';
  } catch (e) {
    return skip('error: ' + String(e.stderr || e.message).trim().slice(-300));
  }
}
