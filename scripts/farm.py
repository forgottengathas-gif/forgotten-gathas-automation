"""One clip machine of the cloud run. python scripts/farm.py K MACHINES MINUTES
K = 0: knocks at the free film queue (Agnes) for the strongest shots; K = 1..MACHINES: makes every K-th clip of the list itself (cpu_clips.py).
Clips go to out/ (film queue: out/agnes/). A failure only means fewer clips, never a broken film."""
import json, os, subprocess, sys, time
k, n, minutes = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
F = json.load(open('runs/farm.json', encoding='utf8')); out = os.path.abspath('out/agnes' if k == 0 else 'out'); os.makedirs(out, exist_ok=True)
jobs = F['agnes'] if k == 0 else F['cpu'][k - 1::n]
for j in jobs: j['out'] = os.path.join(out, os.path.basename(j['out']))
json.dump(jobs, open('jobs.json', 'w', encoding='utf8')); print('machine', k, ':', len(jobs), 'shots', flush=True); T0 = time.time()
still = [] if k == 0 else F.get('still', [])[k - 1::n]
for j in still: j['out'] = os.path.join(out, os.path.basename(j['out']))
if still:
    json.dump(still, open('still.json', 'w', encoding='utf8')); r = subprocess.run([sys.executable, '-I', 'scripts/still_anim.py', 'still.json'])
    print(sum(os.path.exists(j['out']) for j in still), 'of', len(still), 'living pictures', round(time.time() - T0), 's, exit', r.returncode, flush=True)
    minutes = str(max(20, float(minutes) - (time.time() - T0) / 60))
env = dict(os.environ); txt = env.pop('ENV_FILE', '')
if k == 0:
    key = next((l.split('=', 1)[1].strip() for l in txt.replace('\r', '').split('\n') if l.startswith('AGNES_API_KEY=')), '')
    if not key: print('no key for the film queue'); sys.exit(0)
    env['AGNES_API_KEY'] = key; cmd = ['scripts/agnes_clips.py', 'jobs.json', minutes, str(F['seed'])]
else: cmd = ['scripts/cpu_clips.py', 'jobs.json', minutes, sys.argv[4] if len(sys.argv) > 4 else '99']
print('exit', subprocess.run([sys.executable, *cmd], env=env).returncode)
for f in os.listdir(out):      # half-made files stay here
    if not f.endswith('.mp4') or f.endswith('.part.mp4'):
        p = os.path.join(out, f); os.path.isfile(p) and os.remove(p)
made = [f for f in os.listdir(out) if f.startswith('mot') and f.endswith('.mp4')]; print(len(made), 'of', len(jobs), 'clips')
if k and jobs and not made: sys.exit('this machine made nothing')     # must be seen at once, not after hours (2026-12-29)
