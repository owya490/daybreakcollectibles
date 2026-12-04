"""Replace the shop's branding line on the printed PSA label ("CARDHOUSE STUDIO chs") with the
neutral line from a reference cut-out ("CARD ARTISAN ca").

The label's first line ("2024 POKEMON TEF EN") is identical on both, so it is used to find the label
position and scale in the target. The second line's left-hand text is inpainted away, then the
reference line is darken-blended over the clean background.

Usage: python3 label_fix.py target.png out.png [--ref cut/004.png --line1 99 117 --line2 128 146]
"""
import argparse
import cv2, numpy as np

def text_cols(gray_band, gap=40):
    """Column extent of the left-hand text run in a label band (stops at the first wide gap)."""
    xs = np.where((gray_band < 110).any(0))[0]
    end = xs[0]
    for x in xs[1:]:
        if x - end > gap: break
        end = x
    return int(xs[0]), int(end)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('target'); ap.add_argument('out')
    ap.add_argument('--ref', default='cut/004.png')
    ap.add_argument('--line1', nargs=2, type=int, default=[99, 117])
    ap.add_argument('--line2', nargs=2, type=int, default=[128, 146])
    a = ap.parse_args()

    tgt = cv2.imread(a.target, cv2.IMREAD_UNCHANGED); ref = cv2.imread(a.ref, cv2.IMREAD_UNCHANGED)
    tg = cv2.cvtColor(tgt[..., :3], cv2.COLOR_BGR2GRAY); rg = cv2.cvtColor(ref[..., :3], cv2.COLOR_BGR2GRAY)
    (l1a, l1b), (l2a, l2b) = a.line1, a.line2
    x0, x1 = text_cols(rg[l1a:l1b + 1])
    tmpl = rg[l1a - 2:l1b + 3, x0 - 4:x1 + 5]

    best = (-1, None, None)
    for s in np.arange(0.92, 1.14, 0.01):
        t = cv2.resize(tmpl, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
        r = cv2.matchTemplate(tg[: tg.shape[0] // 3], t, cv2.TM_CCOEFF_NORMED)
        _, mv, _, loc = cv2.minMaxLoc(r)
        if mv > best[0]: best = (mv, s, loc)
    score, s, (mx, my) = best
    if score < 0.6: raise SystemExit(f'Label not found (match {score:.2f}); fix this one by hand')

    # Line 2 band in the target, from the line-1 match and the reference spacing.
    ty0 = int(round(my + (l2a - (l1a - 2)) * s)) - 3
    ty1 = int(round(my + (l2b - (l1a - 2)) * s)) + 4
    tx0 = mx
    band = tg[ty0:ty1, tx0:]
    bx0, bx1 = text_cols(band)
    mask = np.zeros(tg.shape, np.uint8)
    c0, c1 = max(bx0 - 2, 0), bx1 + 3
    mask[ty0:ty1, tx0 + c0:tx0 + c1] = (band[:, c0:c1] < 170) * 255
    mask = cv2.dilate(mask, np.ones((3, 3), np.uint8))
    clean = cv2.inpaint(tgt[..., :3], mask, 5, cv2.INPAINT_TELEA)

    # Darken-blend the reference line 2 text onto the clean band.
    rx0, rx1 = text_cols(rg[l2a:l2b + 1])
    patch = ref[l2a - 2:l2b + 3, rx0 - 2:rx1 + 3, :3]
    patch = cv2.resize(patch, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
    py = int(round(my + (l2a - 2 - (l1a - 2)) * s)); px = int(round(mx + (rx0 - 2 - (x0 - 4)) * s))
    h, w = patch.shape[:2]
    region = clean[py:py + h, px:px + w]
    clean[py:py + h, px:px + w] = np.minimum(region, patch[:region.shape[0], :region.shape[1]])

    out = tgt.copy(); out[..., :3] = clean
    cv2.imwrite(a.out, out)
    print(f'match {score:.2f} at scale {s:.2f}')

if __name__ == '__main__':
    main()
