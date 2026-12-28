"""Draws one code-made graphic to a film clip. python graphics/shot.py page.html "query" seconds out.mp4 [still seconds,...]"""
import sys,os,time,threading,subprocess,functools,http.server
from playwright.sync_api import sync_playwright
page,q,dur,out=sys.argv[1:5];dur=float(dur);FPS=24;D=os.path.dirname(os.path.abspath(__file__))
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(s,*a):pass
S=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Q,directory=D));threading.Thread(target=S.serve_forever,daemon=True).start();t0=time.time()
with sync_playwright() as p:
    b=p.chromium.launch(channel='chrome',args=['--use-angle=swiftshader' if os.environ.get('SOFT') else '--enable-gpu','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']);g=b.new_page(viewport={'width':1920,'height':1080});g.on('console',lambda m:print('page:',m.text[:300]) if m.type=='error' else None);g.on('pageerror',lambda e:print('ERR',str(e)[:400]))
    g.goto(f'http://127.0.0.1:{S.server_port}/{page}?{q}&d={dur}');g.wait_for_function('window.ready',timeout=25000)
    if len(sys.argv)>5:
        for i,t in enumerate(sys.argv[5].split(',')):g.evaluate('t=>at(t)',float(t));g.screenshot(path=f'{out}_{i}.jpg',type='jpeg',quality=90)
    else:
        f=subprocess.Popen(['ffmpeg','-v','error','-y','-f','image2pipe','-c:v','mjpeg','-framerate',str(FPS),'-i','-','-c:v','libx264','-crf','15','-pix_fmt','yuv420p',out],stdin=subprocess.PIPE)
        for i in range(round(dur*FPS)):g.evaluate('t=>at(t)',i/FPS);f.stdin.write(g.screenshot(type='jpeg',quality=95))
        f.stdin.close();f.wait()
    b.close()
print('graphic',round(time.time()-t0),'s')
