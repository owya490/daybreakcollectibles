"""Remove the repeating "Cardhouse" script watermark from 纸牌屋 product photos.

The shop stamps the same semi-transparent white watermark, tiled on a fixed lattice,
at the same place on every 1440 x 1440 product photo. The watermark's opacity tile
was measured from 138 photos (watermark_cardhouse.npz). For each photo:
  1. scale the opacity to this photo (least-squares fit),
  2. undo the white blend:  clean = (observed - 255 * a) / (1 - a),
  3. lightly inpaint the stroke centres to remove the last faint outline.

Usage:
  python3 dewatermark.py raw/NNN.jpg clean/NNN.jpg        # one photo
  python3 dewatermark.py --all raw clean                   # a folder
  python3 dewatermark.py --build raw                       # re-measure the watermark from a folder of photos
Photos where the watermark is not found (fit below 0.4) are copied unchanged and reported.
"""
import glob, os, sys
import cv2, numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
NPZ = os.path.join(HERE, 'watermark_cardhouse.npz')


def render(npz=NPZ):
    d = np.load(npz)
    tile, (v1, v2), hull, (H, W) = d['tile'], d['lattice'], d['hull'], d['size']
    N = tile.shape[0]
    Minv = np.linalg.inv(np.array([[v1[0], v2[0]], [v1[1], v2[1]]]))
    yy, xx = np.mgrid[0:H, 0:W]
    uw = Minv @ np.stack([yy.ravel(), xx.ravel()]).astype(float)
    mu = (np.mod(uw[0], 1) * N - 0.5).reshape(H, W).astype(np.float32)
    mw = (np.mod(uw[1], 1) * N - 0.5).reshape(H, W).astype(np.float32)
    a = cv2.remap(np.tile(tile, (3, 3)), mw + N, mu + N, cv2.INTER_LINEAR)
    sup = np.zeros((H, W), np.uint8); cv2.fillPoly(sup, [hull.reshape(-1, 1, 2)], 1)
    return a * sup


_A = None
def clean(src, dst, min_fit=0.4):
    global _A
    if _A is None: _A = render()
    I = cv2.imread(src)
    if I.shape[:2] != _A.shape:
        cv2.imwrite(dst, I); return None
    g = cv2.cvtColor(I, cv2.COLOR_BGR2GRAY)
    b = cv2.medianBlur(g, 11).astype(np.float32)
    m = (_A > 0.02) & (b < 215)
    obs = (g.astype(np.float32) - b)[m]; pred = (_A * (255 - b))[m]
    k = float(np.clip((obs * pred).sum() / max((pred * pred).sum(), 1e-6), 0, 1.6))
    if k < min_fit:
        cv2.imwrite(dst, I); return k
    a = np.clip(_A * k, 0, 0.9)[..., None]
    J = np.clip((I.astype(np.float32) - 255 * a) / (1 - a), 0, 255).astype(np.uint8)
    J = cv2.inpaint(J, (((_A * k) > 0.05) * 255).astype(np.uint8), 2, cv2.INPAINT_TELEA)
    cv2.imwrite(dst, J, [cv2.IMWRITE_JPEG_QUALITY, 97])
    return k


def build(folder, out=NPZ, N=160):
    """Measure the watermark from many photos: median opacity, folded onto the repeat lattice."""
    fs = sorted(glob.glob(os.path.join(folder, '*.jpg')))
    G = np.stack([cv2.imread(f, 0) for f in fs]); B = np.stack([cv2.medianBlur(g, 11) for g in G])
    H, W = G.shape[1:]
    alpha = np.zeros((H, W), np.float32)
    for y in range(0, H, 60):
        g = G[:, y:y + 60].astype(np.float32); b = B[:, y:y + 60].astype(np.float32)
        r = (g - b) / np.maximum(255 - b, 1); r[255 - b < 40] = np.nan
        alpha[y:y + 60] = np.nan_to_num(np.nanmedian(r, 0))
    d = np.load(NPZ)  # lattice and support are reused; only the tile is re-measured
    v1, v2 = d['lattice']; Minv = np.linalg.inv(np.array([[v1[0], v2[0]], [v1[1], v2[1]]]))
    Y0, Y1, X0, X1 = 420, 1250, 380, 1080
    yy, xx = np.mgrid[Y0:Y1, X0:X1]
    uw = Minv @ np.stack([yy.ravel(), xx.ravel()]).astype(float)
    bins = (np.floor(np.mod(uw[0], 1) * N).astype(int) % N) * N + (np.floor(np.mod(uw[1], 1) * N).astype(int) % N)
    vals = np.clip(alpha[Y0:Y1, X0:X1].ravel(), -0.2, 1)
    tile = np.array([np.median(vals[bins == k]) if (bins == k).any() else 0 for k in range(N * N)], np.float32).reshape(N, N)
    tile = np.clip(tile, 0, 1); tile[tile < 0.015] = 0
    np.savez_compressed(out, tile=tile, lattice=d['lattice'], hull=d['hull'], size=np.array([H, W]))


if __name__ == '__main__':
    if sys.argv[1] == '--build':
        build(sys.argv[2])
    elif sys.argv[1] == '--all':
        os.makedirs(sys.argv[3], exist_ok=True)
        for f in sorted(glob.glob(os.path.join(sys.argv[2], '*.jpg'))):
            k = clean(f, os.path.join(sys.argv[3], os.path.basename(f)))
            if k is None or k < 0.4: print(f'{os.path.basename(f)}: watermark not found (fit {k}), copied unchanged')
    else:
        print(clean(sys.argv[1], sys.argv[2]))
