"""Daybreak Collectibles watermark: crest + wordmark lockup, tiled on a diagonal over guard images.

Usage (library): apply(rgba_uint8) -> rgba_uint8   (keeps the image's own transparency)
CLI: python3 daybreak_watermark.py in.png out.png
"""
import os, sys
import cv2, numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
_LOCK = None

# Look: white mark at low opacity with a faint dark edge so it reads on light art too.
OPACITY_WHITE = 0.34
OPACITY_SHADOW = 0.12
ANGLE = 35          # degrees, rising left to right
LOCKUP_W = 0.34     # lockup width as a fraction of image width
GAP_X, GAP_Y = 0.16, 0.13   # spacing between lockups, fraction of image width


def lockup():
    global _LOCK
    if _LOCK is None:
        d = np.load(os.path.join(HERE, 'daybreak_watermark_marks.npz'))
        crest, word = d['crest'].astype(np.float32), d['word'].astype(np.float32)
        h = 1000
        c = cv2.resize(crest, (round(crest.shape[1] * h / crest.shape[0]), h), interpolation=cv2.INTER_AREA)
        wh = int(h * 0.62)
        w = cv2.resize(word, (round(word.shape[1] * wh / word.shape[0]), wh), interpolation=cv2.INTER_AREA)
        gap = int(h * 0.12)
        L = np.zeros((h, c.shape[1] + gap + w.shape[1]), np.float32)
        L[:, :c.shape[1]] = c
        y0 = (h - wh) // 2
        L[y0:y0 + wh, c.shape[1] + gap:] = w
        _LOCK = L
    return _LOCK


def pattern(H, W):
    L = lockup()
    lw = int(W * LOCKUP_W); lh = round(L.shape[0] * lw / L.shape[1])
    tile = cv2.resize(L, (lw, lh), interpolation=cv2.INTER_AREA)
    D = int(np.hypot(H, W)) + 2 * lw
    canvas = np.zeros((D, D), np.float32)
    sx, sy = lw + int(W * GAP_X), lh + int(W * GAP_Y)
    for r, y in enumerate(range(0, D - lh, sy)):
        off = (sx // 2) * (r % 2)
        for x in range(off - sx, D - lw, sx):
            if x < 0: continue
            canvas[y:y + lh, x:x + lw] = np.maximum(canvas[y:y + lh, x:x + lw], tile)
    M = cv2.getRotationMatrix2D((D / 2, D / 2), ANGLE, 1.0)
    rot = cv2.warpAffine(canvas, M, (D, D), flags=cv2.INTER_LINEAR)
    y0, x0 = (D - H) // 2, (D - W) // 2
    return rot[y0:y0 + H, x0:x0 + W]


def apply(img):
    """img: HxWx4 (BGRA) uint8. Returns a watermarked copy."""
    H, W = img.shape[:2]
    p = pattern(H, W)
    rgb = img[..., :3].astype(np.float32)
    sh = cv2.GaussianBlur(np.roll(np.roll(p, 1, 0), 1, 1), (0, 0), 0.8)
    a_s = (sh * OPACITY_SHADOW)[..., None]
    rgb = rgb * (1 - a_s)
    a_w = (p * OPACITY_WHITE)[..., None]
    rgb = rgb * (1 - a_w) + 255 * a_w
    out = img.copy(); out[..., :3] = np.clip(rgb, 0, 255).astype(np.uint8)
    return out


if __name__ == '__main__':
    im = cv2.imread(sys.argv[1], cv2.IMREAD_UNCHANGED)
    cv2.imwrite(sys.argv[2], apply(im))
