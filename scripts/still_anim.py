"""Fallback for a shot without an AI clip: one picture -> a living 1920x1080 / 24 fps shot (depth camera, breathing, dust).
From our Fascinating Secrets maker. python -I still_anim.py jobs.json   jobs = [{"img","out","seconds","move":0-3}]
Depth-Anything-V2-Small (Apache-2.0), Real-ESRGAN general x4v3 (BSD-3) once per picture, both on the CPU."""
import sys, os, json, math, subprocess, urllib.request, cv2, numpy as np, torch
from torch import nn
W, H, FPS = 1920, 1080, 24
# two halves side by side: a 10-minute film has 100+ shots
_J = json.load(open(sys.argv[1], encoding='utf8'))
if len(_J) > 2 and len(sys.argv) < 3:
    P = []
    for k in (0, 1): f = f'{sys.argv[1]}.{k}'; json.dump(_J[k::2], open(f, 'w', encoding='utf8')); P.append(subprocess.Popen([sys.executable, '-I', os.path.abspath(__file__), f, 'part']))
    sys.exit(max(p.wait() != 0 for p in P))
torch.set_num_threads(max(1, (os.cpu_count() or 4) // 2) if len(sys.argv) > 2 else (os.cpu_count() or 4))
M = os.path.expanduser('~/.cache/realesr-general-x4v3.pth')
if not os.path.exists(M):
    os.makedirs(os.path.dirname(M), exist_ok=True)
    urllib.request.urlretrieve('https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesr-general-x4v3.pth', M)
class Net(nn.Module):
    def __init__(s):
        super().__init__(); L = [nn.Conv2d(3, 64, 3, 1, 1), nn.PReLU(64)]
        for _ in range(32): L += [nn.Conv2d(64, 64, 3, 1, 1), nn.PReLU(64)]
        s.body = nn.ModuleList(L + [nn.Conv2d(64, 48, 3, 1, 1)]); s.up = nn.PixelShuffle(4)
    def forward(s, x):
        o = x
        for l in s.body: o = l(o)
        return s.up(o) + nn.functional.interpolate(x, scale_factor=4, mode='nearest')
net = Net(); net.load_state_dict(torch.load(M, map_location='cpu', weights_only=True)['params']); net.eval(); est = None
def sharp(im):
    im = cv2.resize(im, (1344, 756), interpolation=cv2.INTER_AREA); out = np.zeros((756 * 4, 1344 * 4, 3), np.float32)
    with torch.inference_mode():                       # in strips: less memory
        for y in range(0, 756, 252):
            a, b = max(0, y - 8), min(756, y + 260); t = torch.from_numpy(im[a:b, :, ::-1].copy()).permute(2, 0, 1)[None].float() / 255
            r = net(t)[0].clamp(0, 1).permute(1, 2, 0).numpy()[:, :, ::-1] * 255; out[y * 4:(y + 252) * 4] = r[(y - a) * 4:(y - a) * 4 + 1008]
    S = (2400, 1350); u = cv2.resize(out, S, interpolation=cv2.INTER_AREA); o = cv2.resize(im, S, interpolation=cv2.INTER_CUBIC).astype(np.float32)
    return np.clip(.55 * u + .45 * o, 0, 255).astype(np.uint8)
def depth(b):
    global est
    from PIL import Image; from transformers import pipeline
    est = est or pipeline('depth-estimation', model='depth-anything/Depth-Anything-V2-Small-hf', device=-1)
    s = cv2.resize(b, (924, 520), interpolation=cv2.INTER_AREA); d = np.array(est(Image.fromarray(s[:, :, ::-1]))['depth'], np.float32)
    lo, hi = np.percentile(d, 2), np.percentile(d, 98); d = np.clip((d - lo) / max(hi - lo, 1e-3), 0, 1)
    d = cv2.resize(d, (b.shape[1], b.shape[0]), interpolation=cv2.INTER_CUBIC)
    return cv2.GaussianBlur(cv2.dilate(d, np.ones((15, 15), np.uint8)), (0, 0), 11).astype(np.float32)
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
# owner 2026-12-28: only slow pushes, nothing goes left-right
MOVES = [(1.0, 1.10, (.50, .50), (.50, .48)), (1.11, 1.02, (.50, .48), (.50, .50)), (1.03, 1.12, (.50, .49), (.50, .51)), (1.05, 1.14, (.50, .52), (.50, .48))]
for j in json.load(open(sys.argv[1], encoding='utf8')):
    im = sharp(cv2.imread(j['img'])); D = depth(im); IH, IW = im.shape[:2]; N = max(2, round(j['seconds'] * FPS)); z0, z1, c0, c1 = MOVES[j.get('move', 0) % 4]
    amp = 12 * (1 if j.get('move', 0) % 2 else -1); base = IW / W; rng = np.random.default_rng(j.get('move', 0)); px, py, pz, pp = rng.random(45), rng.random(45), rng.random(45) ** 1.4, rng.random(45) * 6.28
    enc = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-', '-vf', 'scale=out_color_matrix=bt709,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '15', j['out']], stdin=subprocess.PIPE)
    for f in range(N):
        t = f / FPS; u = f / (N - 1); e = .5 * u + .5 * u * u * (3 - 2 * u); z = z0 * (z1 / z0) ** e
        a, b = W / 2 * base / z, H / 2 * base / z
        cx = min(max((c0[0] + (c1[0] - c0[0]) * e) * IW + 2.5 * math.sin(t * 1.3), a + 20), IW - a - 20) if a + 20 < IW / 2 else IW / 2
        cy = min(max((c0[1] + (c1[1] - c0[1]) * e) * IH + 2.2 * math.sin(t * 1.9), b + 8), IH - b - 8) if b + 8 < IH / 2 else IH / 2
        X = (xx - W / 2) * base / z + cx; Y = (yy - H / 2) * base / z + cy
        d = cv2.remap(D, X, Y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE) - .5; X -= d * amp * (e - .5) * 2
        q = np.clip(d * 2, 0, 1) * np.clip((.95 - Y / IH) * 3, 0, 1); Y += q * 4 * np.sin(t * 2.1 + X / IW * 3); X += q * 2.6 * np.sin(t * 1.2 + X / IW * 2)
        F = cv2.remap(im, X, Y, cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT).astype(np.float32); L = np.zeros((H // 4, W // 4), np.float32)
        for x, y, s, l in zip((px + .03 * np.sin(t * .8 + pp)) % 1 * W / 4, (py - t * .03 * (.4 + pz)) % 1 * H / 4, pz, .4 + .6 * np.sin(t * 2.6 + pp * 3)):
            if l > 0: cv2.circle(L, (int(x), int(y)), int(s * 1.6), float(l * .55), -1, cv2.LINE_AA)
        L = cv2.resize(cv2.GaussianBlur(L, (0, 0), 1.1), (W, H))[..., None] * np.array([150, 190, 215], np.float32) * .5
        enc.stdin.write(np.clip(255 - (255 - F) * (255 - L) / 255, 0, 255).astype(np.uint8).tobytes())
    enc.stdin.close(); enc.wait(); assert enc.returncode == 0; print(os.path.basename(j['out']), N, flush=True)
