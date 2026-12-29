// YouTube thumbnail 1280x720 (owner 2026-12-28: top level like "लाल किला कैसे बना?" with 22 lakh views):
// one huge line across the whole width on top, two colours, a big bright face below it and the subject beside it.
// No dark shade, no frame, no small text. Drawn by headless Chrome (PIL/FFmpeg can't shape Devanagari).
// Usage: node scripts/thumb.js <bg.jpg> <out.jpg> "<first part | second part>" [A|B]   A = clean sky text, B = red brush
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ROOT } from './lib.js';

const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium-browser']
  .find(p => p && fs.existsSync(p));

const SETS = [['#fffaf0', '#ffc400'], ['#ffd21f', '#ffffff'], ['#ffffff', '#ff5a36'], ['#fff3d6', '#ffa31a']];   // rotate: never the same twice in a row
export function thumbParts(text) {
  const t = String(text).replace(/\s+/g, ' ').trim();
  if (t.includes('|')) return t.split('|').map(x => x.trim()).slice(0, 2);
  const w = t.split(' '), k = Math.max(1, w.length - (w.length > 3 ? 2 : 1));
  return [w.slice(0, k).join(' '), w.slice(k).join(' ')];
}
export function makeThumb(bg, out, text, style = 'A', opts = {}) {
  bg = path.resolve(bg); out = path.resolve(out);
  const [l1, l2] = thumbParts(text), [c1, c2] = SETS[(opts.n || 0) % SETS.length];
  const url = f => pathToFileURL(f).href, B = style === 'B', low = !!opts.low;   // low (2026-12-29): the eyes sit high in the picture → the line goes to the bottom, never over a face
  const html = `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:K;src:url(${url(path.join(ROOT, 'fonts', 'Khand-Bold.ttf'))})}
@font-face{font-family:P;src:url(${url(path.join(ROOT, 'fonts', 'Poppins-Black.ttf'))});unicode-range:U+0000-024F}
*{margin:0}html,body{width:1280px;height:720px;overflow:hidden;background:#000}svg{position:absolute;left:0;top:0}text{font-family:P,K;font-weight:700}
.bg{position:absolute;inset:0;background:url(${url(bg)}) center/cover;filter:saturate(1.22) contrast(1.1) brightness(1.06)}
${low ? '.sky{position:absolute;left:0;right:0;bottom:0;height:330px;background:linear-gradient(to top,' : '.sky{position:absolute;left:0;right:0;top:0;height:300px;background:linear-gradient('}rgba(12,8,4,.72),rgba(12,8,4,.42) 60%,rgba(12,8,4,0))}</style>
<div class="bg"></div><div class="sky"></div>
<svg width="1280" height="720" xmlns="http://www.w3.org/2000/svg"><defs>
<filter id="sh" x="-5%" y="-20%" width="110%" height="150%"><feDropShadow dx="0" dy="8" stdDeviation="7" flood-color="#000" flood-opacity=".9"/></filter>
<filter id="br" x="-15%" y="-30%" width="130%" height="160%"><feTurbulence type="fractalNoise" baseFrequency=".006 .11" numOctaves="3" seed="7"/><feDisplacementMap in="SourceGraphic" scale="70" xChannelSelector="R" yChannelSelector="G"/></filter>
<linearGradient id="rd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f3281d"/><stop offset="1" stop-color="#a80010"/></linearGradient></defs>
<g id="g"></g></svg><script>
const LOW=${low},T=${JSON.stringify([l1, l2])},C=${JSON.stringify(B ? ['#ffffff', '#ffe11a'] : [c1, c2])},B=${B},g=document.getElementById('g');
const mk=(n,a)=>{const e=document.createElementNS('http://www.w3.org/2000/svg',n);for(const k in a)e.setAttribute(k,a[k]);g.append(e);return e};
const ctx=document.createElement('canvas').getContext('2d');ctx.font='700 200px P,K';
const M=t=>{const q=ctx.measureText(t);return{w:q.width,a:q.actualBoundingBoxAscent,d:q.actualBoundingBoxDescent}};
const word=(t,x,base,fs,fill)=>{for(let i=9;i>0;i--)mk('text',{x,y:base+i,'font-size':fs,fill:'#0a0603',stroke:'#0a0603','stroke-width':fs*.075,'stroke-linejoin':'round'}).textContent=t;
 mk('text',{x,y:base,'font-size':fs,fill,stroke:'#0a0603','stroke-width':fs*.075,'stroke-linejoin':'round','paint-order':'stroke',filter:'url(#sh)'}).textContent=t};
(async()=>{await document.fonts.load('200px K','स');await document.fonts.load('200px P','2');ctx.font='700 200px P,K';
 const all=M(T.join(' ')),W=1220;let k=Math.min(W/all.w,190/(all.a+all.d));
 const one=k*200>=150;                                   // fits big in one line, else two lines
 if(one){const x=(1280-all.w*k)/2,base=LOW?720-34-all.d*k:26+all.a*k,a=M(T[0]+' ');
  if(B){const q=M(T[1]);const r=mk('path',{d:'M'+(x+a.w*k-24)+' '+(base-q.a*k-6)+' h'+(q.w*k+44)+' v'+((q.a+q.d)*k+22)+' h'+(-(q.w*k+44))+'Z',fill:'url(#rd)',filter:'url(#br)'})}
  word(T[0],x,base,200*k,C[0]);word(T[1],x+a.w*k,base,200*k,C[1])}
 else{let y=20;if(LOW)y=720-34-T.reduce((q,t,i)=>{const m=M(t);return q+(m.a+m.d)*Math.min(W/m.w,(i?150:128)/(m.a+m.d))},16);T.forEach((t,i)=>{const m=M(t),f=Math.min(W/m.w,(i?150:128)/(m.a+m.d)),x=(1280-m.w*f)/2,base=y+m.a*f;
  if(B&&i)mk('path',{d:'M'+(x-30)+' '+(y-6)+' h'+(m.w*f+60)+' v'+((m.a+m.d)*f+18)+' h'+(-(m.w*f+60))+'Z',fill:'url(#rd)',filter:'url(#br)'});
  word(t,x,base,200*f,C[i]);y=base+m.d*f+16})}
 document.title='ok'})();
</script>`;
  const f = out + '.html';
  fs.writeFileSync(f, html);
  const png = out.replace(/\.\w+$/, '') + '_raw.png';
  execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', '--no-sandbox',
    '--window-size=1280,720', `--screenshot=${png}`, '--virtual-time-budget=3000', pathToFileURL(f).href], { stdio: 'ignore' });
  fs.unlinkSync(f);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', png, '-q:v', '2', out]);
  fs.unlinkSync(png);
  return out;
}

if (process.argv[1]?.endsWith('thumb.js')) {
  const [bg, out, text, style, n, low] = process.argv.slice(2);
  makeThumb(bg, out, text, style, { n: Number(n || 0), low: low === 'low' });
  console.log('thumb', out);
}
