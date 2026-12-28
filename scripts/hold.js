// Posting hold (owner 2026-12-28: "until this film is made, no reel or anything else is posted on this channel").
// state/hold.json {run, why}: while that film has no YouTube id in state/uploads.json nothing else may go out.
// It ends by itself once the film is published. Imported FIRST by publish_shorts.js, so it also stops before the login check.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, log } from './lib.js';

// owner 2026-12-28: "whatever goes out from now on is the new style only" → films and Shorts made before the first
// new-style film (run ids start with their date) are never posted again, not even after the hold has ended
export const NEW_STYLE_FROM = '2026-12-28-04-46';
export const newStyle = run => String(run || '') >= NEW_STYLE_FROM;

const file = f => path.join(ROOT, 'state', f);
export function heldFor() {
  if (!fs.existsSync(file('hold.json'))) return null;
  const hold = JSON.parse(fs.readFileSync(file('hold.json'), 'utf8'));       // unreadable file → error → nothing is posted
  if (!hold.run) throw new Error('state/hold.json has no run');
  const done = JSON.parse(fs.readFileSync(file('uploads.json'), 'utf8')).some(u => u.run === hold.run && u.id);
  return done ? null : hold.run;
}
if (/publish_shorts\.js$/.test(process.argv[1] || '')) {
  const run = heldFor();
  if (run) { log(`HOLD: no Shorts, reels or stories until the film ${run} is published`); process.exit(0); }
}
