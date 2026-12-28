"""Makes the person of a clip say the given sound: moving lips on a moving clip. Works without a graphics card.
python maker/lips.py <clip or picture> <sound.wav> <out.mp4> [side]     side = left / right / big: whose face when several are seen
MuseTalk 1.5 (MIT code and weights), face points from MediaPipe (Apache-2.0). Needs env MUSETALK = folder with the code and models/."""
import sys,os,time,subprocess,numpy as np,cv2,torch
src,wav,out=[os.path.abspath(p) for p in sys.argv[1:4]];side=sys.argv[4] if len(sys.argv)>4 else 'big'
os.chdir(os.environ['MUSETALK']);sys.path.insert(0,os.getcwd())
import mediapipe as mp
from transformers import WhisperModel
from musetalk.utils.utils import load_all_model,datagen
from musetalk.utils.audio_processor import AudioProcessor
FPS=25;T0=time.time();say=lambda *a:print(*a,'%.0f s'%(time.time()-T0),flush=True)
a16=out+'.16.wav';subprocess.run(['ffmpeg','-v','error','-y','-i',wav,'-ar','16000','-ac','1',a16],check=True)
dev=torch.device('xpu' if hasattr(torch,'xpu') and torch.xpu.is_available() and not os.environ.get('CPU') else 'cpu');dt=torch.float16 if dev.type=='xpu' else torch.float32
if src.endswith(('.png','.jpg')):F=[cv2.imread(src)]
else:
    c=cv2.VideoCapture(src);f0=c.get(5) or FPS;R=[]
    while True:
        ok,f=c.read()
        if not ok:break
        R.append(f)
    F=[R[min(len(R)-1,round(i*f0/FPS))] for i in range(max(1,int(len(R)*FPS/f0)))]
H,W=F[0].shape[:2]
OVAL=[10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109];LOW=[454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,50,205,2,425,280]
fm=mp.solutions.face_mesh.FaceMesh(static_image_mode=True,max_num_faces=4,min_detection_confidence=.35);K=[];last=None
def mesh(f,x=0,y=0,w=0):
    """faces inside a square window, as points of the whole picture (a face that is small in a wide shot is only found when enlarged)"""
    c=f[y:y+w,x:x+w] if w else f;h,q=c.shape[:2];z=max(1.,900/max(h,q));r=fm.process(cv2.cvtColor(cv2.resize(c,None,fx=z,fy=z,interpolation=cv2.INTER_CUBIC),cv2.COLOR_BGR2RGB))
    return [np.array([[p.x*q+x,p.y*h+y] for p in m.landmark]) for m in r.multi_face_landmarks or []]
for f in F:
    C=[]
    if last is not None:                                             # follow the face found in the frame before
        m=last.mean(0);w=int(min(H,W,np.ptp(last[:,1])*2.4));C=mesh(f,int(np.clip(m[0]-w/2,0,W-w)),int(np.clip(m[1]-w/2,0,H-w)),w)
    if not C:
        C=mesh(f)
        for w in (H*3//4,H//2):
            if C:break
            C=[c for y in range(0,H-w+1,max(1,w//2)) for x in range(0,W-w+1,w//2) for c in mesh(f,x,y,w)]
    if C:last=min(C,key=lambda c:abs(c-last).mean()) if last is not None else {'left':min,'right':max}[side](C,key=lambda c:c[:,0].mean()) if side in('left','right') else max(C,key=lambda c:np.ptp(c[:,1]))
    K.append(last)
if last is None:sys.exit('no face found')
first=next(k for k in K if k is not None);K=np.array([first if k is None else k for k in K])
if len(K)>4:K=np.stack([K[max(0,i-1):i+2].mean(0) for i in range(len(K))])
B=[]
for k in K:
    o=k[OVAL];chin,nose=k[152,1],k[195,1];B.append((max(0,int(o[:,0].min())),int(max(0,2*nose-chin)),min(W,int(o[:,0].max())),min(H,int(chin)+10)))
say('faces',len(F),'frames, face',B[0][2]-B[0][0],'px wide')
vae,unet,pe=load_all_model(device=dev);vae.vae=vae.vae.to(dev,dt);vae.device=dev;unet.model=unet.model.to(dev,dt);unet.device=dev;pe=pe.to(dev,dt)
ap=AudioProcessor(feature_extractor_path='models/whisper');wh=WhisperModel.from_pretrained('models/whisper').to(dev,dt).eval()
def mask(k,b):
    """lower face up to the nose, soft edge, slightly inside the outline so that the jaw never doubles"""
    m=np.zeros((H,W),np.uint8);p=k[LOW];c=p.mean(0);w=b[2]-b[0];cv2.fillPoly(m,[(c+(p-c)*.97).astype(np.int32)],255);q=max(3,int(w*.07)//2*2+1);return cv2.GaussianBlur(m,(q,q),0)[...,None]/255.
with torch.no_grad():
    fe,n16=ap.get_audio_feature(a16);ch=ap.get_whisper_chunk(fe,dev,dt,wh,n16,fps=FPS,audio_padding_length_left=2,audio_padding_length_right=2);n=len(ch)
    order=[i%(2*len(F)) for i in range(n)];order=[i if i<len(F) else 2*len(F)-1-i for i in order]                # a short clip runs back and forth
    if len(F)==1:order=[0]*n
    lat={i:vae.get_latents_for_unet(cv2.resize(F[i][B[i][1]:B[i][3],B[i][0]:B[i][2]],(256,256),interpolation=cv2.INTER_LANCZOS4)).to(dt) for i in sorted(set(order))};say('ready,',n,'frames to speak')
    p=subprocess.Popen(['ffmpeg','-v','error','-y','-f','rawvideo','-pix_fmt','bgr24','-s',f'{W}x{H}','-r',str(FPS),'-i','-','-i',wav,'-c:v','libx264','-crf','14','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-shortest',out],stdin=subprocess.PIPE);j=0
    for wb,lb in datagen(ch,[lat[i] for i in order],batch_size=8,device=dev):
        for r in vae.decode_latents(unet.model(lb.to(dev,dt),torch.tensor([0],device=dev),encoder_hidden_states=pe(wb.to(dev,dt))).sample):
            i=order[j];x,y,x2,y2=B[i];f=F[i].astype(np.float32);g=f.copy();r=cv2.resize(r.astype(np.uint8),(x2-x,y2-y),interpolation=cv2.INTER_LANCZOS4).astype(np.float32)
            d=(f[y:y+(y2-y)//2,x:x2].mean((0,1))-r[:(y2-y)//2].mean((0,1))).clip(-12,12);g[y:y2,x:x2]=r+d;m=mask(K[i],B[i]);p.stdin.write((f*(1-m)+g*m).clip(0,255).astype(np.uint8).tobytes());j+=1
        if j%16==0:say(j,'of',n)
p.stdin.close();p.wait();os.remove(a16);say('done')
