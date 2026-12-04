"""Watermark the cut-outs and export the shop images.

For every finish in catalog.json writes, into the upload folder:
  <key>--<border>.webp        640 px wide, for the product page
  <key>--<border>.thumb.webp  360 px wide, for the shop grid
Upload the folder's files with Admin > Art Guards > Upload images (they go to the
shop-images bucket in Supabase), then import the batch. Clean, unwatermarked
masters belong in Google Drive (Daybreak > Daybreak Collectibles Website).

Usage: python3 export_web.py catalog.json --cut cut --out upload [--only key1,key2]
"""
import argparse, json, os, sys
import cv2
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import daybreak_watermark as dw

ap = argparse.ArgumentParser(); ap.add_argument('catalog'); ap.add_argument('--cut', default='cut'); ap.add_argument('--out', default='upload')
ap.add_argument('--only', default=''); a = ap.parse_args()
only = set(filter(None, a.only.split(',')))
os.makedirs(a.out, exist_ok=True)
n = 0
for d in json.load(open(a.catalog)):
    if only and d['key'] not in only: continue
    for v in d['variants']:
        im = dw.apply(cv2.imread(os.path.join(a.cut, v['images'][0] + '.png'), cv2.IMREAD_UNCHANGED))
        pil = Image.fromarray(cv2.cvtColor(im, cv2.COLOR_BGRA2RGBA))
        base = v['web'][:-5]
        pil.resize((640, round(pil.height * 640 / pil.width)), Image.LANCZOS).save(os.path.join(a.out, base + '.webp'), 'WEBP', quality=82, method=6)
        pil.resize((360, round(pil.height * 360 / pil.width)), Image.LANCZOS).save(os.path.join(a.out, base + '.thumb.webp'), 'WEBP', quality=78, method=6)
        n += 1
print(n, 'finishes exported to', a.out)
