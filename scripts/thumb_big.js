// YouTube thumbnail 1280x720, "big" style (owner 2026-12-29: better, like the Infax covers, but NO brush stroke behind the words):
// hero cut out and big on the left with a thin white rim, the real subject in bright daylight on the right under a clean sky,
// 2 short lines of huge bold letters in the MIDDLE of the picture, below the face and the subject's top, never over a face; always a क्या / क्यों / कैसे question. The colour pair rotates.
// Usage: node scripts/thumb_big.js <subject.jpg> <hero.png> <out.jpg> "<line 1|KEY LINE>" [colour no] [subject x 0-1] [subject top px] [subject width px]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ROOT } from './lib.js';
import { emojiSvg } from './emoji.js';
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
// [normal line, key line top → bottom, sky top → bottom]
const COLOURS = [
  { a: '#ffffff', k: ['#fff36b', '#ffd400', '#ff9d00'], sky: ['#1f7fd0', '#bfe3f7'] },
  { a: '#ffffff', k: ['#ff6a4d', '#f0160c', '#b30000'], sky: ['#ffb52e', '#ffe9b0'] },
  { a: '#ffe11a', k: ['#ffffff', '#ffffff', '#dfeaff'], sky: ['#123a8c', '#8fc0f0'] },
  { a: '#ffffff', k: ['#fff36b', '#ffd400', '#ff9d00'], sky: ['#a51d12', '#ff9a4d'] }];
export function makeBigThumb(subject, hero, out, text, n = 0, { sx = .47, top = -8, width = 1300, heroH = 735, heroX = 6, heroY = 4, cx = 905, L = 60, R = 1262, y0 = 352, hs = [150, 178], emoji = 'think', ex = 1096, ey = 296, es = 178 } = {}) {
  const u = f => pathToFileURL(path.resolve(f)).href, T = text.split('|').map(s => s.trim()).filter(Boolean).slice(0, 3), C = COLOURS[n % COLOURS.length];
  out = path.resolve(out);
  const html = `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:K;src:url(${u(path.join(ROOT, 'fonts', 'Khand-Bold.ttf'))})}
@font-face{font-family:P;src:url(${u(path.join(ROOT, 'fonts', 'Poppins-Black.ttf'))});unicode-range:U+0000-024F}
*{margin:0}html,body{width:1280px;height:720px;overflow:hidden;background:linear-gradient(${C.sky[0]},${C.sky[1]} 52%)}
.sub{position:absolute;left:${cx - width * sx}px;top:${top}px;width:${width}px;filter:saturate(1.3) contrast(1.06) brightness(1.24);-webkit-mask-image:linear-gradient(transparent 0%,#000 12%)}
.mir{left:${cx - width * sx - width + 1}px;transform:scaleX(-1)}
.low{position:absolute;inset:0;background:linear-gradient(transparent 44%,rgba(8,10,22,.5) 78%)}
.hero{position:absolute;left:${heroX}px;top:${heroY}px;height:${heroH}px;filter:saturate(1.2) contrast(1.06) brightness(1.14) drop-shadow(3px 0 0 #fff) drop-shadow(-3px 0 0 #fff) drop-shadow(0 -3px 0 #fff) drop-shadow(0 0 24px rgba(0,0,0,.5))}
.em{position:absolute;left:${ex}px;top:${ey}px;width:${es}px;transform:rotate(8deg);filter:drop-shadow(0 8px 10px rgba(0,0,0,.6))}.em svg{position:static;display:block;width:100%}
svg{position:absolute;left:0;top:0}</style><img class="sub mir" src="${u(subject)}"><img class="sub" src="${u(subject)}"><img class="hero" src="${u(hero)}">
<div class="low"></div><svg width="1280" height="720" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="yw" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.k[0]}"/><stop offset=".45" stop-color="${C.k[1]}"/><stop offset="1" stop-color="${C.k[2]}"/></linearGradient>
<filter id="sh" x="-5%" y="-20%" width="110%" height="150%"><feDropShadow dx="0" dy="7" stdDeviation="8" flood-color="#000" flood-opacity=".55"/></filter></defs><g id="g" filter="url(#sh)"></g></svg>${emoji ? `<div class="em">${emojiSvg(emoji)}</div>` : ''}<script>
const g=document.getElementById('g'),T=${JSON.stringify(T)},ctx=document.createElement('canvas').getContext('2d'),L=${L},R=${R},CX=(L+R)/2;
const mk=(a,t)=>{const e=document.createElementNS('http://www.w3.org/2000/svg','text');for(const k in a)e.setAttribute(k,a[k]);e.textContent=t;g.append(e)};
const M=t=>{ctx.font='700 200px P,K';const q=ctx.measureText(t);return{w:q.width,a:q.actualBoundingBoxAscent,h:q.actualBoundingBoxAscent+q.actualBoundingBoxDescent}};
(async()=>{await document.fonts.load('700 200px K','स');await document.fonts.load('200px P','2');let y=${y0};
 T.forEach((t,i)=>{const key=i===T.length-1,q=M(t),k=Math.min((R-L-24)/q.w,(key?(T.length>2?150:${hs[1]}):T.length>2?(i?92:112):${hs[0]})/q.h),fs=200*k,x=CX-q.w*k/2,base=y+q.a*k,o={'font-size':fs,'font-weight':700,'font-family':'P,K','stroke-linejoin':'round'};
  for(let d=11;d>0;d--)mk({...o,x:x+d*.5,y:base+d,fill:'#0a0b12',stroke:'#0a0b12','stroke-width':fs*.09},t);
  mk({...o,x,y:base,fill:key?'url(#yw)':'${C.a}',stroke:'#0a0b12','stroke-width':fs*.09,'paint-order':'stroke'},t);y+=q.h*k+(T.length>2?6:12)});document.title='ok'})();
</script>`;
  const f = out + '.html', png = out + '.png'; fs.writeFileSync(f, html);
  execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', '--no-sandbox', '--window-size=1280,720',
    `--screenshot=${png}`, '--virtual-time-budget=4000', pathToFileURL(f).href], { stdio: 'ignore' });
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', png, '-q:v', '2', out]); fs.unlinkSync(f); fs.unlinkSync(png); return out;
}
if (process.argv[1]?.endsWith('thumb_big.js')) {
  const [subject, hero, out, text, n, sx, top, width] = process.argv.slice(2);
  makeBigThumb(subject, hero, out, text, Number(n || 0), sx?.startsWith('{') ? JSON.parse(sx) : {}); console.log('thumb', out);
}
