// Set photos all follow one layout: equal slabs in even rows on white. These are its proportions,
// measured from the photographs in slab widths, so the shop can put a shadow behind each slab.
const SLAB = 1.679; // height
const EDGE = { x: 0.119, y: 0.1 };
const GAP = { x: 0.0555, y: 0.052 };
const TOLERANCE = 0.04;

export const setSize = (l) => (l.pieces ?? []).reduce((sum, piece) => sum + piece.qty, 0);

/**
 * Where each slab sits in a photo of `count` slabs, as percentages of the photo. The photo's shape
 * (width / height) tells a row of four from two over two. A short last row is centred. Returns an
 * empty list if the photo does not follow the layout, because a misplaced shadow looks worse than none.
 */
export function slabSlots(count, shape) {
  let best = null;
  for (let columns = 1; columns <= count; columns++) {
    const rows = Math.ceil(count / columns);
    const width = 2 * EDGE.x + columns + (columns - 1) * GAP.x;
    const height = 2 * EDGE.y + rows * SLAB + (rows - 1) * GAP.y;
    const off = Math.abs(Math.log(width / height / shape));
    if (off < TOLERANCE && (!best || off < best.off)) best = { columns, rows, width, height, off };
  }
  if (!best) return [];
  const { columns, rows, width, height } = best;
  return Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / columns);
    const empty = row === rows - 1 ? columns * rows - count : 0;
    return {
      left: (100 * (EDGE.x + (i % columns + empty / 2) * (1 + GAP.x))) / width,
      top: (100 * (EDGE.y + row * (SLAB + GAP.y))) / height,
      width: 100 / width,
      height: (100 * SLAB) / height,
    };
  });
}
