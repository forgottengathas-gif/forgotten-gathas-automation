"""Moving film shots with Agnes Video 2.5 Flash (720p, 4-12 s, starts exactly on our picture; free during their offer, no card).
python scripts/agnes_clips.py jobs.json [minutes] [seed]   jobs = [{"image","prompt","seconds","out"}], most important first.
Needs AGNES_API_KEY and gh (the service fetches the picture from a public address: a helper release of our public repo, emptied afterwards)."""
import sys, json, os, time, math, subprocess, urllib.request, urllib.error, uuid
B = 'https://apihub.agnes-ai.com'; M = 'agnes-video-2.5-flash'; K = os.environ['AGNES_API_KEY']; REPO = os.environ.get('GITHUB_REPOSITORY', 'forgottengathas-gif/forgotten-gathas-automation'); TAG = 'frames'
J = [j for j in json.load(open(sys.argv[1], encoding='utf8')) if not os.path.exists(j['out'])]; END = time.time() + 60 * float(sys.argv[2] if len(sys.argv) > 2 else 200); SEED = int(sys.argv[3]) if len(sys.argv) > 3 else 7
if not J: sys.exit(0)
gh = lambda *a, ok=True: subprocess.run(['gh', *a, '-R', REPO], check=ok, capture_output=True, text=True)
def api(path, body=None):
    r = urllib.request.Request(B + path, json.dumps(body).encode() if body else None, {'Authorization': 'Bearer ' + K, 'Content-Type': 'application/json', 'User-Agent': 'curl/8'})
    return json.load(urllib.request.urlopen(r, timeout=90))
if gh('release', 'view', TAG, ok=False).returncode: gh('release', 'create', TAG, '--prerelease', '--title', 'Frames (temporary)', '--notes', 'Start pictures for moving shots, removed after use.')
wait, done, bad, k, gap, last, named, sent, full = [], 0, 0, 0, 20, 0, [], {}, 0
def finish(w, v):
    global done
    urllib.request.urlretrieve(v['url'], w['out'] + '.part'); os.replace(w['out'] + '.part', w['out']); done += 1; print('clip', os.path.basename(w['out']), w['s'], 's film,', round(time.time() - w['t']), 's', flush=True)
def put(src, out, kind):
    """our picture or voice at a public address for the few minutes the service needs it"""
    if src in sent: return sent[src]
    n = uuid.uuid4().hex[:16] + ('.jpg' if kind == 'v' else '.mp3'); f = os.path.join(os.path.dirname(os.path.abspath(out)), n)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', src] + (['-vf', 'scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080', '-q:v', '2'] if kind == 'v' else ['-b:a', '192k']) + [f], check=True)
    gh('release', 'upload', TAG, f); os.remove(f); named.append(n); sent[src] = f'https://github.com/{REPO}/releases/download/{TAG}/{n}'; return sent[src]
try:
    while (k < len(J) or wait) and time.time() < END and bad < 8:
        if k < len(J) and len(wait) < 6 and time.time() - last >= gap and time.time() < END - 400:
            j = J[k]; s = str(min(12, max(4, math.ceil(float(j['seconds']) + .1)))); pic = put(j['image'], j['out'], 'v'); last = time.time()
            body = {'model': M, 'prompt': j['prompt'], 'seconds': s, 'size': '720P', 'seed': SEED}
            if j.get('audio'): body.update(mode='reference', images=[pic], audios=[put(j['audio'], j['out'], 'a')], aspect_ratio='16:9')
            else: body.update(mode='keyframe', first_frame=pic)
            try:
                v = api('/v1/videos', body); wait.append({'id': v.get('video_id') or v['id'], 'out': j['out'], 't': time.time(), 's': s}); k += 1; gap = 20; full = 0; print('accepted', os.path.basename(j['out']), flush=True)
            except urllib.error.HTTPError as e:
                m = e.read().decode('utf8', 'ignore')[:260]
                if e.code == 503 or 'queue' in m: gap = 7 if wait else 4; full += 1; print('queue full', full, time.strftime('%H:%M'), flush=True) if full % 25 == 1 else None   # busy, not refused: knock again
                elif e.code == 429: gap = min(300, gap + 20); print('asked too fast, gap', gap, m[:160], flush=True); bad += .5
                elif e.code in (401, 402, 403): print('STOP: key or free offer refused:', e.code, m, flush=True); break
                else: print('refused', os.path.basename(j['out']), e.code, m, flush=True); k += 1; bad += 1
            except Exception as e: print('no answer', str(e)[:100], flush=True); bad += .5
        for w in wait[:]:
            if time.time() - w.get('seen', w['t']) < 40: continue      # 20 questions a minute are allowed for everything together
            w['seen'] = time.time()
            try: v = api(f"/agnesapi?video_id={w['id']}&model_name={M}")
            except Exception as e: v = {'status': 'busy'}
            if v.get('status') == 'completed' and v.get('url'): wait.remove(w); bad = max(0, bad - 1); finish(w, v)
            elif v.get('status') == 'failed' or time.time() - w['t'] > 1500: wait.remove(w); bad += 1; print('failed', os.path.basename(w['out']), str(v.get('error'))[:200], flush=True)
        time.sleep(3)
finally:
    for n in named: gh('release', 'delete-asset', TAG, n, '-y', ok=False)
print(done, 'of', len(J), 'clips by Agnes')
