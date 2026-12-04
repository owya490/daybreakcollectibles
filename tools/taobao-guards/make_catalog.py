"""Turn an extracted Taobao stock file into catalog.json + web images.

Each stock item needs: orderId, orderDate, lineIndex, qty, prices[0] (unit CNY), variantRaw, file (raw/NNN.jpg).
CARDS (catalog_map.py) maps each image number to (design key, card name, set); add new numbers there first.

Usage: python3 make_catalog.py stock.json catalog.json [--web web/ --cut cut/]
"""
import argparse, json, os, re
from PIL import Image
from catalog_map import CARDS
from borders import border_of

# Photos where the finish name on Taobao is wrong or missing, keyed by image number.
FORCED = {'020': ('Daybreak Gold', True), '085': ('Obsidian', False), '087': ('Obsidian', False),
          '089': ('Obsidian', False), '094': ('Obsidian', False), '101': ('Obsidian', False)}
# Photos with a "CARD NOT INCLUDE" stamp printed over the art (kept, flagged for a clean re-shoot).
STAMPED = {'007','008','009','010','011','012','013','014','015','016','017','032','033','034','035'}

def slug(s): return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('stock'); ap.add_argument('out')
    ap.add_argument('--web', default='web'); ap.add_argument('--cut', default='cut'); ap.add_argument('--width', type=int, default=640)
    a = ap.parse_args()
    items = json.load(open(a.stock))['items']
    designs, order = {}, []
    for it in items:
        n = os.path.splitext(os.path.basename(it['file']))[0]
        if n not in CARDS: raise SystemExit(f'Image {n} is not in catalog_map.CARDS; identify the card first')
        key, card, set_name = CARDS[n]
        border, grad = FORCED.get(n) or border_of(it.get('variantRaw'))
        if not border: raise SystemExit(f'No border name for {n}: {it.get("variantRaw")!r}; add it to borders.py')
        if key not in designs:
            setlabel = set_name.replace('?', '').strip()
            designs[key] = {'key': key, 'card': card, 'set': set_name, 'variants': {},
                            'name': ', '.join(x for x in [card, setlabel, 'Art Guard'] if x),
                            'flags': ['Set to confirm'] if '?' in set_name else []}
            order.append(key)
        d = designs[key]
        v = d['variants'].setdefault(border, {'border': border, 'gradient': grad, 'qty': 0, 'images': [], 'sources': [],
              'label': ', '.join(x for x in [card, set_name.replace('?', '').strip(), f'{border} Art Guard'] if x),
              'web': f'{key}--{slug(border)}.webp'})
        q = int(it['qty']); v['qty'] += q
        if n not in v['images']: v['images'].append(n)
        if n in STAMPED: v['flag'] = 'Photo has a "CARD NOT INCLUDE" stamp'
        v['sources'].append({'orderId': str(it['orderId']), 'orderDate': it['orderDate'], 'line': int(it['lineIndex']), 'qty': q,
                             'unitCny': float(it['prices'][0]), 'variantRaw': it.get('variantRaw')})
    os.makedirs(a.web, exist_ok=True)
    out = []
    for key in order:
        d = designs[key]; d['variants'] = list(d['variants'].values()); out.append(d)
        for v in d['variants']:
            dst = os.path.join(a.web, v['web'])
            if not os.path.exists(dst):
                im = Image.open(os.path.join(a.cut, v['images'][0] + '.png')).convert('RGBA')
                im = im.resize((a.width, round(im.height * a.width / im.width)), Image.LANCZOS)
                im.save(dst, 'WEBP', quality=88, method=6)
    json.dump(out, open(a.out, 'w'), ensure_ascii=False, indent=1)
    print(len(out), 'designs,', sum(len(d['variants']) for d in out), 'finishes,', sum(v['qty'] for d in out for v in d['variants']), 'units')

if __name__ == '__main__': main()
