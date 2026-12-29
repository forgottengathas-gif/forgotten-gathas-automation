"""A few moving clips for the most important action shots, on the ordinary cloud machine without a graphics card
(Wan 2.2 5B Turbo, Apache-2.0, stable-diffusion.cpp, MIT). Used when the shared free cards did not make them.
python scripts/cpu_clips.py jobs.json [minutes] [most]   jobs = [{"image","prompt","seconds","out"}], most important first."""
import sys, json, os, time, subprocess, glob, urllib.request, zipfile
from concurrent.futures import ThreadPoolExecutor
J = [j for j in json.load(open(sys.argv[1], encoding='utf8')) if not os.path.exists(j['out'])]; END = time.time() + 60 * float(sys.argv[2] if len(sys.argv) > 2 else 120); J = J[:int(sys.argv[3]) if len(sys.argv) > 3 else 10]
if not J: sys.exit(0)
D = os.environ.get('WAN_DIR') or os.path.expanduser('~/wan'); os.makedirs(D, exist_ok=True); H = 'https://huggingface.co/'
FILES = {'wan.gguf': H + 'hum-ma/Wan2.2-TI2V-5B-Turbo-GGUF/resolve/main/Wan2_2-TI2V-5B-Turbo-Q8_0.gguf', 't5.gguf': H + 'city96/umt5-xxl-encoder-gguf/resolve/main/umt5-xxl-encoder-Q4_K_M.gguf',
         'vae.safetensors': H + 'Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/vae/wan2.2_vae.safetensors',
         'tiny.safetensors': H + 'Kijai/WanVideo_comfy/resolve/main/taew2_2.safetensors',     # small decoder: 147 s instead of 917 s a clip, looks the same (2026-12-28)
         'sd.zip': 'https://github.com/leejet/stable-diffusion.cpp/releases/download/master-1352-400a530/sd-master-400a530-bin-Linux-Ubuntu-24.04-x86_64.zip'}
def get(n):
    p = os.path.join(D, n)
    if not os.path.exists(p): subprocess.run(['curl', '-sfL', '--retry', '4', '-o', p + '.part', FILES[n]], check=True); os.replace(p + '.part', p)
t = time.time(); list(ThreadPoolExecutor(4).map(get, FILES)); print('models', round(time.time() - t), 's', flush=True)
if not glob.glob(D + '/sd/**/sd-cli', recursive=True): zipfile.ZipFile(D + '/sd.zip').extractall(D + '/sd')
C = glob.glob(D + '/sd/**/sd-cli', recursive=True)[0]; os.chmod(C, 0o755); env = {**os.environ, 'LD_LIBRARY_PATH': os.path.dirname(C)}
W, Ht = 704, 416; took = 0; n = 0
for j in J:
    if time.time() + max(took * 1.15, 600) > END: print('time is up, the rest next run'); break
    # owner 2026-12-29 "fast": 73 frames cost half of 121, so the movement is made short and slowed down smoothly (calm slow motion, up to 2.1x; looked at: clean)
    want = float(j['seconds']) + .15; f = next((n for n in (49, 73, 97, 121) if n / 24 * 2.1 >= want), 121); t = time.time(); a = j['out'] + '.avi'; png = j['out'] + '.png'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', j['image'], '-vf', f'scale={W}:{Ht}:force_original_aspect_ratio=increase,crop={W}:{Ht}', png], check=True)
    r = subprocess.run([C, '-M', 'vid_gen', '--diffusion-model', D + '/wan.gguf', '--t5xxl', D + '/t5.gguf', '--vae', D + '/vae.safetensors', '--tae', D + '/tiny.safetensors', '-i', png, '-p', j['prompt'], '--cfg-scale', '1',
        '--steps', '4', '--sampling-method', 'euler', '--flow-shift', '5', '-W', str(W), '-H', str(Ht), '--video-frames', str(f), '--fps', '24', '--diffusion-fa', '--mmap', '-t', str(os.cpu_count()), '-s', str(j.get('seed', 7)), '-o', a], env=env, capture_output=True, text=True, timeout=5400)
    if r.returncode or not os.path.exists(a): print('failed', os.path.basename(j['out']), (r.stdout + r.stderr)[-300:], flush=True); continue
    k = min(2.1, want / (f / 24)); smooth = ['-vf', f'setpts={k:.4f}*PTS,minterpolate=fps=24:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1'] if k > 1.02 else []
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', a, *smooth, '-c:v', 'libx264', '-crf', '14', '-pix_fmt', 'yuv420p', j['out'] + '.part.mp4'], check=True); os.replace(j['out'] + '.part.mp4', j['out']); os.remove(a); os.remove(png)
    took = time.time() - t; n += 1; print('clip', os.path.basename(j['out']), f, 'frames', round(took), 's', flush=True)
print(n, 'clips on the plain machine')
