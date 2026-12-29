"""Cut one narration chunk into per-scene WAVs using faster-whisper word timestamps.
Usage: python -I align.py <chunk.wav> <scenes.json> <out_prefix> [words.json]      (words.json: kept word times, for tests)
scenes.json = ["scene text", ...] in spoken order. Writes <out_prefix>000.wav, 001.wav ... and prints the cut times.
2026-12-29, Kailash film: the old way (difflib blocks) cut 13 of 70 borders up to 10 s wrong, and the voice had said one scene twice. Now:
1. the chunk is heard in pieces of ~24 s that end in a pause (Whisper loses or invents words in one long file),
2. ALL words are matched at once (global alignment on the consonant skeleton), 3. every border sits in the clearest pause beside it,
4. a scene that is far too slow for its words is checked for a second take: only the last one stays, 5. a scene that is impossibly short or long stops the run."""
import difflib, json, os, re, subprocess, sys, tempfile, wave
wav, scenes_file, prefix = sys.argv[1:4]
scenes = json.load(open(scenes_file, encoding="utf-8"))
SKEL = re.compile(r"[़ा-्ऀ-ःॢॣ]")     # matras, nukta, anusvara off: Whisper small misspells them
norm = lambda w: SKEL.sub("", re.sub(r"[^ऀ-ॿa-z0-9]", "", w.lower()))
with wave.open(wav) as f: total = f.getnframes() / f.getframerate()
log = subprocess.run(["ffmpeg", "-i", wav, "-af", "silencedetect=noise=-38dB:d=0.28", "-f", "null", "-"], capture_output=True, text=True).stderr
sil = list(zip([float(x) for x in re.findall(r"silence_start: ([\d.]+)", log)], [float(x) for x in re.findall(r"silence_end: ([\d.]+)", log)]))

def listen():
    from faster_whisper import WhisperModel
    m = WhisperModel("small", device="cpu", compute_type="int8", cpu_threads=os.cpu_count() or 4)
    cuts = [0.0]
    while total - cuts[-1] > 28:
        c = [(b - a, (a + b) / 2) for a, b in sil if cuts[-1] + 12 < (a + b) / 2 < cuts[-1] + 27]
        cuts.append(max(c)[1] if c else cuts[-1] + 25)
    cuts.append(total); W = []; p = os.path.join(tempfile.mkdtemp(), "p.wav")
    for a, b in zip(cuts, cuts[1:]):
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", str(a), "-to", str(b), "-i", wav, "-ar", "16000", "-ac", "1", p], check=True)
        for s in m.transcribe(p, language="hi", beam_size=1, word_timestamps=True, condition_on_previous_text=False)[0]:
            W += [[w.start + a, w.end + a, w.word.strip()] for w in s.words]
    return W
words = json.load(open(sys.argv[4], encoding="utf-8"))["words"] if len(sys.argv) > 4 else listen()
H = [(norm(w[2]), w[0], w[1]) for w in words if norm(w[2])]
S = [(i, norm(w)) for i, t in enumerate(scenes) for w in re.sub(r"[।?!,—…\-:;.]", " ", t).split() if norm(w)]

def match(S, H):
    """global alignment; returns for every script word the heard word or None"""
    N, M, G, c = len(S), len(H), -.4, {}
    X = [[0.0] * (M + 1) for _ in range(N + 1)]; B = [[2] * (M + 1) for _ in range(N + 1)]
    for i in range(1, N + 1): X[i][0] = i * G; B[i][0] = 1
    for j in range(1, M + 1): X[0][j] = j * G
    def sc(a, b):
        if (a, b) not in c: c[a, b] = (1.2 if a == b else difflib.SequenceMatcher(None, a, b).ratio() * 2 - 1) * (1 if len(a) > 1 else .5)
        return c[a, b]
    for i in range(1, N + 1):
        for j in range(1, M + 1):
            o = (X[i-1][j-1] + sc(S[i-1][1], H[j-1][0]), X[i-1][j] + G, X[i][j-1] + G); b = o.index(max(o)); X[i][j] = o[b]; B[i][j] = b
    pos, i, j = [None] * N, N, M
    while i and j:
        b = B[i][j]
        if b == 0:
            if sc(S[i-1][1], H[j-1][0]) > 0: pos[i-1] = j - 1
            i -= 1; j -= 1
        elif b == 1: i -= 1
        else: j -= 1
    return pos
pos = match(S, H); own = [[z for z in range(len(S)) if S[z][0] == i] for i in range(len(scenes))]
cuts = [0.0]
for i in range(1, len(scenes)):
    L = [(own[i-1][-1] - z, pos[z]) for z in own[i-1] if pos[z] is not None]; F = [(z - own[i][0], pos[z]) for z in own[i] if pos[z] is not None]
    lo = H[L[-1][1]][2] + L[-1][0] * .33 if L else None; hi = H[F[0][1]][1] - F[0][0] * .33 if F else None
    if lo is None and hi is None: sys.exit(f"scene {i}: nothing of it was heard")
    lo = hi - .6 if lo is None else lo; hi = lo + .6 if hi is None else hi; mid = (lo + hi) / 2; far = max(L[-1][0] if L else 9, F[0][0] if F else 9)
    P = [(min(q - p, 1.2) - abs((p + q) / 2 - mid) * .35 / (1 + far * .5), (p + q) / 2) for p, q in sil if abs((p + q) / 2 - mid) < 1.2 + far * .5]
    cuts.append(max(max(P)[1] if P else mid, cuts[-1] + .3))
cuts.append(total); twice, odd = [], []
allw = sum(len(t.split()) for t in scenes) / total
for i, t in enumerate(scenes):
    a, b, n = cuts[i], cuts[i + 1], len(t.split())
    if n > 9 and n / (b - a) < allw * .72:      # said twice? the part after a pause must hold the whole scene again
        me = [x for x in S if x[0] == i]
        for p, q in reversed([x for x in sil if a + (b - a) * .3 < x[0] < a + (b - a) * .65]):
            one, two = [[h for h in H if u <= h[1] < v] for u, v in ((a, p), (q, b))]
            hit = lambda hs: sum(x is not None for x in match(me, hs)) / len(me) if hs else 0
            # measured: half of a normal scene holds at most .62 of its words, the second take of a repeated one .76
            if hit(two) > .68: a = (p + q) / 2; twice.append(i); break
            if hit(one) > .68: b = (p + q) / 2; twice.append(i); break
    if n > 6 and not .5 < n / (b - a) / allw < 1.7: odd.append((i, round(b - a, 1), n))
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", wav, "-ss", f"{a:.3f}", "-to", f"{b:.3f}", f"{prefix}{i:03d}.wav"], check=True)   # no fades: clips are joined back seamlessly
print(json.dumps({"twice": twice, "odd": odd, "matched": round(sum(p is not None for p in pos) / max(1, len(pos)), 3), "cuts": [round(c, 2) for c in cuts]}))
if odd: sys.exit(f"scene lengths do not fit their words: {odd}")
