"""Cut a person out of a picture: python cutout.py in.jpg out.png   (rembg, isnet model, MIT/Apache; plain background works best = the cast portrait)"""
import sys
from rembg import new_session, remove
from PIL import Image
im = Image.open(sys.argv[1]).convert("RGB")
r = remove(im, session=new_session("isnet-general-use"), post_process_mask=False)
r.putalpha(r.getchannel('A').point(lambda v: max(0, min(255, int((v - 120) * 255 / 110)))))      # no grey haze around the hair
r = r.crop(r.getchannel("A").point(lambda v: 255 if v > 40 else 0).getbbox()); r.save(sys.argv[2]); print("cutout", r.size)
