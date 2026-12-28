"""A calm flight from high above India down to the place of the story: real satellite pictures on real mountains.
python -I terrain.py <out.mp4> <lat> <lon> <seconds>
Imagery: Sentinel-2 cloudless 2016 by EOX (https://s2maps.eu), modified Copernicus Sentinel data 2016, CC BY 4.0.
Height: Terrain Tiles on AWS Open Data (Mapzen/Tilezen: SRTM, GMTED2010 and others), credited in CREDITS.md.
Owner 2026-12-28: motion graphics for the LONG video, little text, no swinging camera -> one straight, slow descent."""
import sys, os, math, subprocess, urllib.request, time, cv2, numpy as np
from concurrent.futures import ThreadPoolExecutor
out, lat, lon, secs = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4]); W, H, FPS = 1920, 1080, 24; C = os.path.expanduser('~/.cache/terrain'); os.makedirs(C, exist_ok=True)
def tile(k):
    kind, z, x, y = k; f = f'{C}/{kind}_{z}_{x}_{y}'
    if not os.path.exists(f):
        u = f'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg' if kind == 'sat' else f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
        for a in range(7):                                     # the free picture server answers 503 when it is asked too fast
            try: d = urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'history-video-bot/1.0'}), timeout=25).read(); open(f + '.t', 'wb').write(d); os.replace(f + '.t', f); break
            except Exception:
                if a == 6: raise
                time.sleep(2 * (a + 1))
    return cv2.imread(f)
WORLD = 40075016.686; mx = (lon + 180) / 360; my = .5 - math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) / (2 * math.pi); ground = math.cos(math.radians(lat)); LV = [5, 7, 9, 11, 13]; N = 8; L = []
with ThreadPoolExecutor(4) as ex:
    for z in LV:
        n = 2 ** z; x0 = round(mx * n) - N // 2; y0 = max(0, min(n - N, round(my * n) - N // 2)); K = [(x, y) for y in range(y0, y0 + N) for x in range(x0, x0 + N)]
        sat = list(ex.map(tile, [('sat', z, x % n, y) for x, y in K])); ele = list(ex.map(tile, [('ele', z, x % n, y) for x, y in K])); mk = lambda t: np.vstack([np.hstack(t[i * N:(i + 1) * N]) for i in range(N)])
        S = mk(sat).astype(np.float32); E = mk(ele).astype(np.float32); E = np.maximum(0, E[:, :, 2] * 256 + E[:, :, 1] + E[:, :, 0] / 256 - 32768); px = WORLD * ground / (256 * n)
        E = cv2.GaussianBlur(E, (0, 0), 1.6); gx = cv2.Sobel(E, cv2.CV_32F, 1, 0) / (8 * px); gy = cv2.Sobel(E, cv2.CV_32F, 0, 1) / (8 * px); ex_ = 2.2                                        # low sun from the north-west
        sh = (1 + ex_ * (gx * .75 + gy * .75)) / np.sqrt(1 + ex_ ** 2 * (gx ** 2 + gy ** 2)); S = S * np.clip(.35 + .75 * sh, .3, 1.35)[..., None]
        g = S.mean(2, keepdims=True); S = np.clip((g + (S - g) * 1.12) * 1.16 + 4, 0, 255)
        L.append(dict(S=S, E=E, px=px, cx=(mx * n - x0) * 256, cy=(my * n - y0) * 256))
base = float(L[-1]['E'][int(L[-1]['cy']), int(L[-1]['cx'])]); f = 1750.; yy, xx = np.mgrid[0:H, 0:W].astype(np.float32); u, v = (xx - W / 2) / f, (yy - H / 2) / f; F = max(2, round(secs * FPS))
enc = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-', '-vf', 'scale=out_color_matrix=bt709,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', out], stdin=subprocess.PIPE)
for i in range(F):
    e = i / (F - 1); e = e * e * (3 - 2 * e) * .85 + e * .15; dist = 1.9e6 * (1.5e4 / 1.9e6) ** e; tilt = math.radians(2 + 50 * max(0, (e - .30) / .70) ** 1.5)           # 0 = straight down; looks north at the end
    s, c = math.sin(tilt), math.cos(tilt); Cz = dist * c; Cy = dist * s                                              # camera south of the place, looking at it (x east, y south, z up)
    dx, dy, dz = u, -s + v * c, -c - v * s; dz = np.minimum(dz, -.02)                                                # ray
    use = max([k for k, l in enumerate(L) if l['px'] * 1024 > dist * .75] or [0]); l = L[use]; up = 1.7; h = np.zeros((H, W), np.float32)
    if dist < 6e5:
        for _ in range(7):                                                                                           # walk the ray down to the real height
            t = (h - Cz) / dz; X = t * dx / l['px'] + l['cx']; Y = (Cy + t * dy) / l['px'] + l['cy']; h = .35 * h + .65 * (cv2.remap(l['E'], X, Y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE) - base) * up * min(1, (6e5 - dist) / 3e5)
    t = (h - Cz) / dz; gx, gy = t * dx, Cy + t * dy; P = None
    for k in range(max(0, use - 1), min(len(L), use + 3)):
        l = L[k]; X, Y = gx / l['px'] + l['cx'], gy / l['px'] + l['cy']; q = cv2.remap(l['S'], X, Y, cv2.INTER_LINEAR if l['px'] * f / dist > .7 else cv2.INTER_AREA, borderMode=cv2.BORDER_REPLICATE)
        if P is None: P = q; continue
        if l['px'] * f / dist < .42: continue                                                                        # finer than the screen can show
        a = np.clip(np.minimum(np.minimum(X, 2047 - X), np.minimum(Y, 2047 - Y)) / 260, 0, 1); a = a * a * (3 - 2 * a) * min(1, (l['px'] * f / dist - .42) / .35); P = P * (1 - a[..., None]) + q * a[..., None]
    haze = np.clip(1 - np.exp(-np.maximum(0, t / dist - 1.0) * 1.15), 0, .78)[..., None] * min(1, s * 1.6); P = P * (1 - haze) + np.array([196, 178, 160], np.float32) * haze
    r = u * u + v * v; P *= (1.04 - .9 * r)[..., None]; enc.stdin.write(np.clip(P, 0, 255).astype(np.uint8).tobytes())
enc.stdin.close(); enc.wait(); assert enc.returncode == 0; print(os.path.basename(out), F, 'frames', flush=True)
