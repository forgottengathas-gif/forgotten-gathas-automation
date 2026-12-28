"""Our own film grades (no bought LUTs) → assets/luts/<look>.cube. Built from: filmic S-curve with soft shoulder and lifted, tinted blacks,
split toning (cool shadows, warm lights) that leaves skin colours alone, and richer but never neon colours. Run once: python scripts/make_luts.py"""
import numpy as np, os
N = 33; g = np.linspace(0, 1, N); B, G, R = np.meshgrid(g, g, g, indexing='ij'); X = np.stack([R, G, B], -1).reshape(-1, 3)
L = lambda x: x @ np.array([.2126, .7152, .0722])
def curve(y, k, black, white): s = 1 / (1 + np.exp(-k * (y - .46))); a, b = 1 / (1 + np.exp(k * .46)), 1 / (1 + np.exp(-k * .54)); return black + (white - black) * (s - a) / (b - a)
#        contrast mix, S strength, black, white, shadow tint, light tint, saturation
LOOKS = {'epic': (.55, 5.0, .012, .975, (-.012, .002, .022), (.030, .010, -.030), 1.10), 'war': (.75, 5.4, .010, .960, (-.016, .004, .022), (.020, .004, -.018), .90),
         'suspense': (.60, 5.2, .012, .940, (-.024, .006, .034), (.016, .008, -.012), .92), 'sad': (.40, 4.6, .022, .950, (-.010, .002, .030), (.006, .004, .006), .82), 'host': (.45, 4.8, .014, .965, (.004, .000, -.002), (.030, .012, -.028), 1.04)}
os.makedirs('assets/luts', exist_ok=True)
for n, (mix, k, bl, wh, sh, hi, sat) in LOOKS.items():
    y = L(X); yn = (1 - mix) * (bl + (wh - bl) * y) + mix * curve(y, k, bl, wh)
    c = X * (yn / np.maximum(y, 1e-4))[:, None]; c = np.where(y[:, None] < 1e-4, yn[:, None], c); c = .7 * c + .3 * (X + (yn - y)[:, None])
    mx, mn = X.max(1), X.min(1); S = (mx - mn) / np.maximum(mx, 1e-4)
    skin = np.clip(1 - np.abs((X[:, 1] - mn) / np.maximum(mx - mn, 1e-4) - .42) / .3, 0, 1) * (X[:, 0] >= X[:, 1]) * (X[:, 1] >= X[:, 2]) * np.clip((S - .15) / .2, 0, 1)
    c = c + (np.clip(1 - y * 1.9, 0, 1) ** 1.3 * np.clip(y * 9, .25, 1))[:, None] * np.array(sh) * (1 - .6 * skin)[:, None] + (np.clip((y - .35) / .65, 0, 1) * (1 - np.clip((y - .85) / .15, 0, 1) * .6))[:, None] * np.array(hi) * (1 - .4 * skin)[:, None]
    l = L(c)[:, None]; s = 1 + (sat - 1) * (1 - .75 * S)[:, None]; s = np.where(s < 1, s + (1 - s) * (.6 * skin)[:, None], s); c = np.clip(l + (c - l) * s, 0, 1)
    open(f'assets/luts/{n}.cube', 'w', newline='\n').write(f'TITLE "Forgotten Gathas {n}"\nLUT_3D_SIZE {N}\n' + '\n'.join('%.5f %.5f %.5f' % tuple(v) for v in c) + '\n')
print('looks:', ', '.join(LOOKS))
