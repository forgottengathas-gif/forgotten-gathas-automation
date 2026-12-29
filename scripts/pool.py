"""Runs a list of ffmpeg jobs at the same time (one filter chain uses about one core, so four at once are ~3x faster). python -I pool.py jobs.json [how many]"""
import json, os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
J = json.load(open(sys.argv[1], encoding='utf8')); N = int(sys.argv[2]) if len(sys.argv) > 2 else max(2, min(4, os.cpu_count() or 4))
def one(a):
    r = subprocess.run(['ffmpeg', '-v', 'error', '-y', '-nostdin', *a], capture_output=True, text=True, errors='replace')
    if r.returncode: print('ffmpeg failed:', a[-1], r.stderr[-400:], file=sys.stderr, flush=True)
    return r.returncode
sys.exit(1 if any(ThreadPoolExecutor(N).map(one, J)) else 0)
