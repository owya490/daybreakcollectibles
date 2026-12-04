"""Remove the black "Cardhouse" signature some guard designs carry in the bottom-right corner.

Searches the bottom-right of each cut-out for the signature (signature_cardhouse.npz) and
inpaints it when the match is strong. Usage:
  python3 remove_signature.py cut/NNN.png [more.png ...]     # cleans in place, prints matches
"""
import os, sys
import cv2, numpy as np

d = np.load(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'signature_cardhouse.npz'))
TMPL, MASK = d['tmpl'], d['mask']


def remove(path, threshold=0.8):
    im = cv2.imread(path, cv2.IMREAD_UNCHANGED); H, W = im.shape[:2]
    a = im[..., 3:4] / 255.0
    g = cv2.cvtColor((im[..., :3] * a + 245 * (1 - a)).astype(np.uint8), cv2.COLOR_BGR2GRAY)
    region = g[H - 220:, W - 330:]
    best = (-1, 1.0, (0, 0))
    for s in (0.9, 0.95, 1.0, 1.05, 1.1):
        r = cv2.matchTemplate(region, cv2.resize(TMPL, None, fx=s, fy=s), cv2.TM_CCOEFF_NORMED)
        _, mv, _, loc = cv2.minMaxLoc(r)
        if mv > best[0]: best = (mv, s, loc)
    score, s, (lx, ly) = best
    if score < threshold: return score
    m = cv2.resize(MASK * 255, None, fx=s, fy=s, interpolation=cv2.INTER_NEAREST)
    full = np.zeros((H, W), np.uint8); oy, ox = H - 220 + ly, W - 330 + lx
    full[oy:oy + m.shape[0], ox:ox + m.shape[1]] = m
    im[..., :3] = cv2.inpaint(np.ascontiguousarray(im[..., :3]), cv2.dilate(full, np.ones((5, 5), np.uint8)), 5, cv2.INPAINT_TELEA)
    cv2.imwrite(path, im)
    return score


if __name__ == '__main__':
    for p in sys.argv[1:]:
        sc = remove(p)
        print(f'{os.path.basename(p)}: {"removed" if sc >= 0.8 else "none"} ({sc:.2f})')
