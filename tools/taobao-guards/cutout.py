import cv2, numpy as np, sys, json
def frame_bbox(img):
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    s, v = hsv[...,1].astype(int), hsv[...,2].astype(int)
    fg = ((s > 70) | (v < 150)).astype(np.uint8)
    H, W = fg.shape
    fg[:int(H*0.11), :int(W*0.33)] = 0          # shop badge, top-left
    fg[int(H*0.90):, :] = 0                     # bottom notes
    fg = cv2.morphologyEx(fg, cv2.MORPH_OPEN, np.ones((5,5),np.uint8))
    fg = cv2.morphologyEx(fg, cv2.MORPH_CLOSE, np.ones((25,25),np.uint8))
    n, lab, stats, _ = cv2.connectedComponentsWithStats(fg)
    i = 1 + np.argmax(stats[1:, cv2.CC_STAT_AREA])
    x, y, w, h = stats[i, :4]
    return x, y, w, h, (lab == i)
def refine(img, x, y, w, h):
    # tighten each edge using strong gradient along the frame boundary
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(float)
    gx = np.abs(cv2.Sobel(g, cv2.CV_64F, 1, 0, ksize=3)); gy = np.abs(cv2.Sobel(g, cv2.CV_64F, 0, 1, ksize=3))
    def best(profile, lo, hi):
        lo, hi = max(lo,0), min(hi, len(profile)-1); return lo + int(np.argmax(profile[lo:hi+1]))
    ys = slice(y + h//4, y + 3*h//4); xs = slice(x + w//4, x + 3*w//4)
    L = best(gx[ys].sum(0), x-12, x+12); R = best(gx[ys].sum(0), x+w-12, x+w+12)
    T = best(gy[:, xs].sum(1), y-12, y+12); B = best(gy[:, xs].sum(1), y+h-12, y+h+12)
    return L, T, R, B
def rounded_mask(shape, L, T, R, B, r, ss=4):
    H, W = shape[:2]
    m = np.zeros((H*ss, W*ss), np.uint8)
    L2, T2, R2, B2, r2 = L*ss, T*ss, (R+1)*ss, (B+1)*ss, r*ss
    cv2.rectangle(m, (L2+r2, T2), (R2-r2, B2), 255, -1); cv2.rectangle(m, (L2, T2+r2), (R2, B2-r2), 255, -1)
    for cx, cy in [(L2+r2, T2+r2), (R2-r2, T2+r2), (L2+r2, B2-r2), (R2-r2, B2-r2)]: cv2.circle(m, (cx, cy), r2, 255, -1)
    return cv2.resize(m, (W, H), interpolation=cv2.INTER_AREA)
def corner_radius(comp, L, T, R, B):
    # how far the component's top-left corner is cut in along the diagonal
    for d in range(0, 120):
        yy, xx = T + d, L + d
        if comp[yy, xx]: break
    return int(round(d / (1 - 1/np.sqrt(2)))) if d else 0
def process(path, out):
    img = cv2.imread(path)
    x, y, w, h, comp = frame_bbox(img)
    L, T, R, B = refine(img, x, y, w, h)
    radii = []
    for flip in [(False,False),(True,False),(False,True),(True,True)]:
        c = comp.copy(); l,t,r_,b = L,T,R,B
        if flip[0]: c = c[:, ::-1]; l, r_ = c.shape[1]-1-R, c.shape[1]-1-L
        if flip[1]: c = c[::-1, :]; t, b = c.shape[0]-1-B, c.shape[0]-1-T
        radii.append(corner_radius(c, l, t, r_, b))
    r = int(np.median(radii))
    mask = rounded_mask(img.shape, L, T, R, B, max(r, 8))
    rgba = cv2.cvtColor(img, cv2.COLOR_BGR2BGRA); rgba[..., 3] = mask
    crop = rgba[T:B+1, L:R+1]
    cv2.imwrite(out, crop)
    return dict(L=int(L), T=int(T), R=int(R), B=int(B), r=r, radii=radii, w=int(R-L+1), h=int(B-T+1))
if __name__ == '__main__':
    print(json.dumps(process(sys.argv[1], sys.argv[2])))
