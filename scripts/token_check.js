// Dead-login alert (2026-12-15): Facebook/Instagram were silently down for 12 days after a password change. When the
// Meta page token or the YouTube login is really rejected, everything else still runs, but the job ends as FAILED, so
// GitHub emails the repo owner. Network trouble or a busy server never raises the alert.
import { env, log } from './lib.js';

const on = k => String(env[k]).toLowerCase() === 'true';
const dead = [];
const ask = async (url, opts) => { try { const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(20000) }); return await r.json(); } catch { return {}; } };

if (on('FB_ENABLED') || on('IG_ENABLED')) {
  const j = await ask(`https://graph.facebook.com/v26.0/me?fields=id&access_token=${encodeURIComponent(env.FB_PAGE_TOKEN || '')}`);
  if (j.error?.code === 190 || !env.FB_PAGE_TOKEN) dead.push('Facebook + Instagram login (FB_PAGE_TOKEN) is dead: make a new Page token and update ENV_FILE');
}
if (on('YT_ENABLED')) {
  const j = await ask('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ client_id: env.YT_CLIENT_ID || '',
    client_secret: env.YT_CLIENT_SECRET || '', refresh_token: env.YT_REFRESH_TOKEN || '', grant_type: 'refresh_token' }) });
  if (j.error === 'invalid_grant') dead.push('YouTube login (YT_REFRESH_TOKEN) is dead: run scripts/yt_auth.js again and update ENV_FILE');
}
for (const d of dead) { log('ALERT:', d); console.log(`::error title=Login expired::${d}`); }
if (!dead.length) log('logins OK (Facebook/Instagram, YouTube)');
process.on('exit', () => { if (dead.length) process.exitCode = 1; });   // also after an early process.exit(0)
