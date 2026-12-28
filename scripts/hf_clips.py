"""Moving clips on Hugging Face's free shared graphics cards (Wan 2.2, Apache-2.0). Needs the project's own free account: HF_TOKEN.
python scripts/hf_clips.py jobs.json   jobs = [{"image","prompt","seconds","out"}], most important first. Stops when today's free minutes are used up; the next run goes on."""
import sys, json, os, time, shutil
from gradio_client import Client, handle_file
J = [j for j in json.load(open(sys.argv[1], encoding='utf8')) if not os.path.exists(j['out'])]
if not J: sys.exit(0)
SPACES = ['zerogpu-aoti/wan2-2-fp8da-aoti-faster']
def client(s):
    try: return Client(s, token=os.environ['HF_TOKEN'], verbose=False)
    except TypeError: return Client(s, hf_token=os.environ['HF_TOKEN'], verbose=False)
done = bad = 0; c = None
for j in J:
    for k in range(2):
        try:
            c = c or client(SPACES[0]); t = time.time()
            r = c.predict(input_image=handle_file(j['image']), prompt=j['prompt'], steps=4, duration_seconds=min(5, max(2, float(j['seconds']))), guidance_scale=1, guidance_scale_2=1, seed=7, randomize_seed=False, api_name='/generate_video')
            f = r[0]['video'] if isinstance(r[0], dict) else r[0]; shutil.copy(f, j['out'] + '.part'); os.replace(j['out'] + '.part', j['out']); done += 1; print('clip', os.path.basename(j['out']), round(time.time() - t), 's', flush=True); break
        except Exception as e:
            m = str(e)[:200]
            if 'quota' in m.lower() or 'limit' in m.lower(): print(f'free minutes used up: {done} clips today'); sys.exit(0)
            print('failed', os.path.basename(j['out']), m, flush=True); bad += 1; c = None; time.sleep(5)
    if bad > 5: break
print(done, 'clips')
