// What our own numbers taught us (state/learnings.json, rewritten daily by manager.js) as prompt text for one writer.
// kind: 'title' | 'hook' | 'shorts'. Empty when there is nothing yet, so every prompt also works without it.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib.js';

export function rulesFor(kind) {
  try {
    const l = JSON.parse(fs.readFileSync(path.join(ROOT, 'state', 'learnings.json'), 'utf8'));
    const r = (l[kind] || []).filter(x => typeof x === 'string').slice(0, 6);
    return r.length ? `\nWhat this channel's own audience data says (follow it, but stay true to the script):\n- ${r.join('\n- ')}\n` : '';
  } catch { return ''; }
}
