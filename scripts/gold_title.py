"""A golden engraved 3D name/title that stands INSIDE the moving picture (owner's reference reel Dhak44SI3iA, 2026-12-28):
bevelled gold with thickness, seen a little from the side, stuck to the world, people in front cover it, light runs over it.
python -I gold_title.py jobs.json   jobs = [{"clip","out","png","sub_png","mode":"name"|"title"|"map","start":0.4,"end":null}]
png/sub_png = white text on transparent (Chrome shapes the Devanagari). Everything own code; depth: Depth-Anything-V2-Small."""
import sys, os, json, subprocess, cv2, numpy as np
W, H, FPS = 1920, 1080, 24; est = None
# two halves side by side: a 10-minute film has 100+ shots
_J = json.load(open(sys.argv[1], encoding='utf8'))
if len(_J) > 2 and len(sys.argv) < 3:
    P = []
    for k in (0, 1): f = f'{sys.argv[1]}.{k}'; json.dump(_J[k::2], open(f, 'w', encoding='utf8')); P.append(subprocess.Popen([sys.executable, '-I', os.path.abspath(__file__), f, 'part']))
    sys.exit(max(p.wait() != 0 for p in P))
def depth(b):                                         # near = 1
    global est
    from PIL import Image; from transformers import pipeline
    est = est or pipeline('depth-estimation', model='depth-anything/Depth-Anything-V2-Small-hf', device=-1)
    s = cv2.resize(b, (700, 392), interpolation=cv2.INTER_AREA); return np.array(est(Image.fromarray(s[:, :, ::-1]))['depth'], np.float32) / 255
def alpha(f):
    a = cv2.imread(f, cv2.IMREAD_UNCHANGED)[:, :, 3]; y, x = np.where(a > 8); return a[y.min():y.max() + 1, x.min():x.max() + 1]
def fit(a, w): return cv2.resize(a, (int(w), max(2, int(a.shape[0] * w / a.shape[1]))), interpolation=cv2.INTER_AREA)
def block(j, k0=1.):                                         # one mask: big line, small line under it
    big = alpha(j['png']); bw = 1180 if j['mode'] == 'title' else 760
    bh = 330 if j['mode'] == 'title' else 170; k = min(bw / big.shape[1], bh / big.shape[0]) * k0; big = fit(big, big.shape[1] * k); parts = [big]
    if j.get('sub_png'):
        s = alpha(j['sub_png']); parts.append(fit(s, s.shape[1] * min(big.shape[1] * .92 / s.shape[1], big.shape[0] * (.62 if j['mode'] == 'title' else .40) / s.shape[0])))
    P = 40; w = max(p.shape[1] for p in parts) + 2 * P; gap = int(big.shape[0] * .16); h = sum(p.shape[0] for p in parts) + gap * (len(parts) - 1) + 2 * P
    m = np.zeros((h, w), np.uint8); y = P
    for p in parts: x = (w - p.shape[1]) // 2; m[y:y + p.shape[0], x:x + p.shape[1]] = p; y += p.shape[0] + gap
    return m, big.shape[0], P + big.shape[0] + gap // 2
def gold(m, size, cut):                                    # height map -> normals -> metal
    d = cv2.distanceTransform((m > 127).astype(np.uint8), cv2.DIST_L2, 5); b = max(3., size * .035)
    e = np.clip(d / b, 0, 1); h = np.sin(e * np.pi / 2) * b
    yy, xx = np.mgrid[0:m.shape[0], 0:m.shape[1]].astype(np.float32); s = size / 13.
    curl = np.sin(xx / s + 2.2 * np.sin(yy / s * .8)) * np.sin(yy / s + 2.2 * np.sin(xx / s * .7 + 1))      # soft carved scrolls on the flat face
    h = h + np.clip((d - b) / b, 0, 1) * np.clip(curl * 3, -1, 1) * size * .0042 * (yy < cut)     # the small line stays plain, so it reads
    h = cv2.GaussianBlur(h.astype(np.float32), (0, 0), 1.1); gx = cv2.Sobel(h, cv2.CV_32F, 1, 0, ksize=3) / 4; gy = cv2.Sobel(h, cv2.CV_32F, 0, 1, ksize=3) / 4
    n = np.dstack([-gx, -gy, np.full_like(gx, .9)]); return n / np.linalg.norm(n, axis=2, keepdims=True), xx / m.shape[1]
RAMP = np.array([[10, 34, 66], [22, 88, 158], [52, 160, 232], [122, 208, 252], [222, 246, 255]], np.float32); RX = np.array([0, .24, .48, .74, 1.])
def shade(n, u, t):
    L = np.array([-.45, -.62, .64], np.float32); L /= np.linalg.norm(L); dif = np.clip(n @ L, 0, 1); r = 2 * dif[..., None] * n - L; spec = np.clip(r[..., 2], 0, 1) ** 18
    sweep = np.exp(-((u + .25 * n[..., 1] - (t * .62 - .35)) / .07) ** 2) * .55                              # one band of light passes once
    v = np.clip(.16 + .62 * dif + .22 * spec + .16 * n[..., 1] * -1 + sweep, 0, 1); return np.dstack([np.interp(v, RX, RAMP[:, c]) for c in range(3)]).astype(np.float32)
def homo(w, h, cx, cy, yaw, pitch, z):                # the plate turned in space, lens f = 1900 px
    f = 1900.; c, s, c2, s2 = np.cos(yaw), np.sin(yaw), np.cos(pitch), np.sin(pitch); R = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]]) @ np.array([[1, 0, 0], [0, c2, -s2], [0, s2, c2]])
    P = np.array([[-w / 2, -h / 2, 0], [w / 2, -h / 2, 0], [w / 2, h / 2, 0], [-w / 2, h / 2, 0]]); P = (P + [0, 0, z]) @ R.T; k = f / (f + P[:, 2])
    return cv2.getPerspectiveTransform(np.float32([[0, 0], [w, 0], [w, h], [0, h]]), np.float32(np.c_[cx + P[:, 0] * k, cy + P[:, 1] * k]))
def place(D, det, m, mode):                           # the calmest, farthest spot; never on the main person or face
    h, w = m.shape; best = None
    I = lambda a: cv2.integral(cv2.resize(a, (W // 8, H // 8), interpolation=cv2.INTER_AREA).astype(np.float64)); near, busy = I(np.clip((D - .38) / .2, 0, 1)), I(det); bw, bh = int(w / 8), int(h / 8)
    for y in range(4, H // 8 - bh - 8, 3):
        for x in range(15, W // 8 - bw - 15, 3):
            s = lambda q: (q[y + bh, x + bw] - q[y, x + bw] - q[y + bh, x] + q[y, x]) / (bw * bh)
            c = 14 * s(near) + 1.4 * s(busy) + .35 * abs((y + bh / 2) / (H / 8) - .3) + (0.5 * abs((x + bw / 2) / (W / 8) - .5) if mode == 'title' else 0)
            if best is None or c < best[0]: best = (c, x * 8 + w / 2, y * 8 + h / 2, s(near))
    return best
for j in json.load(open(sys.argv[1], encoding='utf8')):
    cap = cv2.VideoCapture(j['clip']); F = []
    while True:
        ok, f = cap.read()
        if not ok: break
        F.append(f if f.shape[1] == W else cv2.resize(f, (W, H)))
    N = len(F); mode = j['mode']; t0 = j.get('start', .4); t1 = j.get('end') or (N / FPS if mode == 'title' else min(N / FPS, t0 + 3.6))
    K = sorted({*range(0, N, 6), N - 1}); G = [cv2.cvtColor(cv2.resize(f, (640, 360)), cv2.COLOR_BGR2GRAY) for f in F]; flat = mode == 'map'; Z = {k: np.linspace(0, .3, 360 * 640).reshape(360, 640).astype(np.float32) if flat else depth(F[k]) for k in K}     # over the map: fixed under the place, nothing in front
    lo, hi = np.percentile(Z[0], 3), np.percentile(Z[0], 97); Z = {k: np.clip((v - lo) / max(hi - lo, .02), 0, 1) for k, v in Z.items()}
    if flat: Z = {k: v * 0 for k, v in Z.items()}
    det = cv2.GaussianBlur(np.abs(cv2.Laplacian(G[0], cv2.CV_32F)), (0, 0), 6); det /= max(det.max(), 1e-3); 
    for k0 in (1., .88, .78, .68, .6, .52):           # smaller letters rather than a letter lost behind a head
        m, size, under = block(j, k0); cost, cx, cy, near = place(Z[0], det, m, mode)
        if near < .025 or flat: break
    if flat: cx, cy, near = W / 2, H * .76, 0.
    n, u = gold(m, size, under)
    # follow the far background, so the letters stand in the world and do not float with the frame
    off = [(0., 0., 1.)]; far = (cv2.resize(Z[0], (640, 360)) < .45).astype(np.uint8) * 255; p0 = cv2.goodFeaturesToTrack(G[0], 220, .01, 8, mask=far); A = np.eye(3)
    for i in range(1, N):
        M = None
        if flat: off.append((0., 0., 1.)); continue
        if p0 is not None and len(p0) > 12:
            p1, st, _ = cv2.calcOpticalFlowPyrLK(G[i - 1], G[i], p0, None, winSize=(21, 21)); q = st.ravel() == 1
            if q.sum() > 10: M, _ = cv2.estimateAffinePartial2D(p0[q], p1[q], ransacReprojThreshold=1.5)
            p0 = p1[q].reshape(-1, 1, 2)
        if p0 is None or len(p0) < 40: p0 = cv2.goodFeaturesToTrack(G[i], 220, .01, 8)
        if M is not None: A = np.vstack([M, [0, 0, 1]]) @ A
        q = A @ [cx / 3, cy / 3, 1]; off.append((q[0] * 3 - cx, q[1] * 3 - cy, float(np.hypot(A[0, 0], A[1, 0]))))
    off = np.array(off); ker = np.hanning(15); ker /= ker.sum(); off = np.stack([np.convolve(np.pad(off[:, c], 7, mode='edge'), ker, 'valid') for c in range(3)], 1)
    side = 1 if cx > W / 2 else -1; h, w = m.shape; ma = m.astype(np.float32) / 255; cut = .40 if near < .25 else .62; light = np.clip(F[0].reshape(-1, 3).mean(0) / 105, .84, 1.12).astype(np.float32)
    enc = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-', '-vf', 'scale=out_color_matrix=bt709,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '15', j['out']], stdin=subprocess.PIPE)
    for i, f in enumerate(F):
        t = i / FPS; a = np.clip((t - t0) / .7, 0, 1) * np.clip((t1 - t) / .5, 0, 1) if mode != 'title' or t1 < N / FPS else np.clip((t - t0) / .7, 0, 1)
        if a > 0:
            a = a * a * (3 - 2 * a); p = np.clip((t - t0) / max(t1 - t0, .1), 0, 1); yaw = side * (.30 - .10 * p) * {'name': 1, 'title': .55, 'map': 0}[mode]; z0 = 160 * (1 - np.clip((t - t0) / 1.1, 0, 1)) ** 3
            X, Y, S = cx + off[i, 0], cy + off[i, 1], np.clip(off[i, 2], .8, 1.35); X = np.clip(X, w * S * .5 + 12, W - w * S * .5 - 12); Y = np.clip(Y, h * S * .5 - 10, H - h * S * .5)
            # only the piece of the picture around the letters is worked on (whole frames took minutes)
            x0, x1 = max(0, int(X - w * .66)) // 4 * 4, min(W, (int(X + w * .66) // 4 + 1) * 4); y0, y1 = max(0, int(Y - h * .8)) // 4 * 4, min(H, (int(Y + h * .8) // 4 + 1) * 4); rw, rh = x1 - x0, y1 - y0
            img = f[y0:y1, x0:x1].astype(np.float32); acc = np.zeros((rh, rw), np.float32); lev = np.zeros((rh, rw), np.float32); dep = max(10, size * .15)
            B = np.array([[1, 0, X - x0], [0, 1, Y - y0], [0, 0, 1]]) @ np.diag([S, S, 1.]) @ np.array([[1, 0, -X], [0, 1, -Y], [0, 0, 1]])
            T = lambda q, z: cv2.warpPerspective(q, B @ homo(w, h, X, Y, yaw, -.10, z), (rw, rh), flags=cv2.INTER_LINEAR)
            for q in np.linspace(dep, 1.5, 9):        # the thickness, from the back to the front
                e = T(ma, z0 + q); lev = lev * (1 - e) + e * (.45 + .52 * (1 - q / dep)); acc = np.maximum(acc, e)
            col = lev[..., None] * np.array([18, 62, 112], np.float32); e = T(ma, z0); col = col * (1 - e[..., None]) + T(shade(n, u, t - t0) * ma[..., None], z0); acc = np.maximum(acc, e)
            k0 = max(k for k in K if k <= i); k1 = min(k for k in K if k >= i); r = (i - k0) / max(1, k1 - k0); zz = Z[k0] * (1 - r) + Z[k1] * r; ky, kx = zz.shape[0] / H, zz.shape[1] / W
            zd = cv2.warpAffine(zz.astype(np.float32), np.float32([[kx, 0, x0 * kx], [0, ky, y0 * ky]]), (rw, rh), flags=cv2.INTER_CUBIC | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE)
            see = cv2.GaussianBlur(1 - np.clip((zd - cut) / .06, 0, 1), (0, 0), 1.6) * a; acc *= see; col *= see[..., None] * light
            low = lambda q, sg: cv2.resize(cv2.GaussianBlur(cv2.resize(q, (rw // 4, rh // 4)), (0, 0), sg), (rw, rh))
            img *= (1 - low(acc, 7) * .55 * (1 - acc))[..., None]; img = img * (1 - acc[..., None]) + col + low(np.clip(col - 150, 0, 255), 5) * .5
            f[y0:y1, x0:x1] = np.clip(img, 0, 255).astype(np.uint8)
        enc.stdin.write(f.tobytes())
    enc.stdin.close(); enc.wait(); assert enc.returncode == 0; print(os.path.basename(j['out']), N, 'at', int(cx), int(cy), 'near', round(float(near), 2), flush=True)
