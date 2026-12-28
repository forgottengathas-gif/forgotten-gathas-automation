import { talkClips } from '../scripts/talk.js';
import fs from 'node:fs'; fs.mkdirSync('out_test', { recursive: true });
talkClips([{ img: 'test/s06_0.jpg', wav: 'test/line.wav', out: 'out_test/talk.mp4' }], 'out_test');
