// Viral agent (from our Fascinating Secrets project, owner 2026-12-28): no guessing. What people in India really type
// into YouTube and Google about history, and what of it pulled views on SMALL channels. Free, no key, generic browser name.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, log } from './lib.js';

const UA = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140' };
const BAD = /बनाएं|बनाये|बनाते|बनाना|चित्र|drawing|model|मॉडल|thermocol|craft|bjp|congress|modi|मोदी|भाजपा|कांग्रेस|porn|sex|rape|class ?\d|कक्षा|mcq|pdf|upsc|ssc|answer|question|status|song|ringtone|gana|गाना|movie|film|serial|episode|game|जाति|caste|हिंदू|मुस्लिम|hindu|muslim/i;
const BUILT = ['ताजमहल', 'लाल किला', 'कैलाश मंदिर', 'कोणार्क सूर्य मंदिर', 'चित्तौड़गढ़ किला', 'कुतुब मीनार', 'रायगढ़ किला', 'हम्पी', 'बृहदेश्वर मंदिर', 'अजंता गुफा', 'गोलकुंडा किला', 'हवा महल', 'मोहनजोदड़ो', 'नालंदा', 'रानी की वाव', 'कुंभलगढ़', 'चारमीनार', 'सांची स्तूप', 'मेहरानगढ़', 'दौलताबाद किला'];
const SEEDS = {
  built: BUILT.map(x => `${x} कैसे बना`),
  warrior: ['महाराणा प्रताप कैसे', 'शिवाजी महाराज ने कैसे', 'पृथ्वीराज चौहान की मृत्यु कैसे', 'बाजीराव कैसे', 'राजेंद्र चोल कौन', 'झांसी की रानी कैसे'],
  battle: ['पानीपत का युद्ध क्यों', 'हल्दीघाटी का युद्ध कौन जीता', 'सारागढ़ी का युद्ध', 'तालीकोटा का युद्ध', 'बक्सर का युद्ध क्यों', 'प्लासी का युद्ध कैसे'],
  empire: ['मराठा साम्राज्य का अंत कैसे', 'विजयनगर साम्राज्य कैसे', 'चोल साम्राज्य', 'मौर्य साम्राज्य का अंत', 'मुगल साम्राज्य का पतन', 'गुप्त साम्राज्य'],
  forgotten: ['इतिहास के अनसुने', 'भारत की वीरांगना', 'भूले हुए राजा', 'गुमनाम क्रांतिकारी', 'भारत की रानी जिसने'],
  mystery: ['पद्मनाभस्वामी मंदिर का रहस्य', 'भानगढ़ का किला', 'द्वारका नगरी', 'कोहिनूर हीरा कैसे', 'जयगढ़ का खजाना', 'भारत का रहस्यमयी'],
  freedom: ['भगत सिंह को फांसी क्यों', 'काकोरी कांड कैसे', '1857 की क्रांति क्यों', 'काला पानी की सजा', 'जलियांवाला बाग', 'चंद्रशेखर आजाद की मृत्यु कैसे'],
  ancient: ['सिंधु घाटी सभ्यता कैसे खत्म', 'नालंदा विश्वविद्यालय किसने जलाया', 'चाणक्य ने कैसे', 'सम्राट अशोक ने', 'आर्यभट्ट ने', 'तक्षशिला'],
};

export async function typed(q, yt = true) {
  try {
    const r = await fetch(`https://suggestqueries.google.com/complete/search?client=firefox&hl=hi&gl=IN${yt ? '&ds=yt' : ''}&q=${encodeURIComponent(q)}`, { headers: UA, signal: AbortSignal.timeout(12000) });
    return JSON.parse(Buffer.from(await r.arrayBuffer()).toString('utf8'))[1].map(x => x.replace(/\s+/g, ' ').trim());
  } catch { return []; }
}

// → [{q, rank}] real searches of this format, those completed by both YouTube and Google first
export async function searched(format) {
  const seeds = SEEDS[format] || SEEDS.built, score = new Map();
  for (let i = 0; i < seeds.length; i += 5) await Promise.all(seeds.slice(i, i + 5).flatMap(x => [typed(x), typed(x, false)].map(async p => {
    (await p).forEach((q, k) => { if (!BAD.test(q) && q.split(' ').length >= 2) score.set(q, (score.get(q) || 0) + 10 - Math.min(9, k)); });
  })));
  const list = [...score].sort((a, b) => b[1] - a[1]).slice(0, 45).map(([q, rank]) => ({ q, rank }));
  try { fs.writeFileSync(path.join(ROOT, 'state', 'searches.json'), JSON.stringify({ at: new Date().toISOString(), format, list }, null, 1)); } catch {}
  log('viral agent:', list.length, 'real searches for', format, '| top:', list.slice(0, 3).map(x => x.q).join(' / '));
  return list;
}
const ABOUT = /इतिहास|कहानी|मंदिर|मन्दिर|राजा|रानी|युद्ध|लड़ाई|किला|क़िला|गुफा|रहस्य|किसने|कब |कहाँ|कहां|क्यों|क्यूं|कैसे|कौन|निर्माण|history|story|temple|fort|king|queen|war|battle|cave|mystery|who |when |where |why |how |built/i;
// tags + description lines for one finished video: what people type about exactly this subject
export async function searchedFor(names) {
  const all = (await Promise.all(names.slice(0, 4).flatMap(n => [typed(n), typed(`${n} क`), typed(n, false)]))).flat();
  // 2026-12-29: "एलोरा प्याज", "… शर्ट", "… मूवी" had come in: only the name itself or a search about history / the place counts
  return [...new Set(all)].filter(q => !BAD.test(q) && (names.includes(q) || ABOUT.test(q))).slice(0, 25);
}
if (process.argv[1]?.endsWith('viral.js')) console.log((await searched(process.argv[2] || 'built')).slice(0, 25).map(x => `${x.rank} ${x.q}`).join('\n'));
