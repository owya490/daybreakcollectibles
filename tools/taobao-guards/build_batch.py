"""Build a Daybreak admin import batch from catalog.json (+ stock.json for original photo URLs).

Usage: python3 build_batch.py catalog.json stock.json out.json --batch taobao-YYYY-MM-DD [--cost 18 --ask 50]
"""
import argparse, json, re

ap = argparse.ArgumentParser()
ap.add_argument('catalog'); ap.add_argument('stock'); ap.add_argument('out')
ap.add_argument('--batch', required=True)
ap.add_argument('--cost', type=float, default=18)
ap.add_argument('--ask', type=float, default=50)
a = ap.parse_args()

catalog = json.load(open(a.catalog))
stock = json.load(open(a.stock))
orig = {}
for it in stock['items']:
    orig[(str(it['orderId']), int(it['lineIndex']))] = it.get('imageUrl')

STRIP = r'\b(Classic Collection|Origin Forme|Art Rare|M(?= )|Special Illustration Rare|Illustration Rare|Alternate Art|Full Art|Secret Rare|Hyper Rare|Mega|Flying|Surfing|ex|EX|GX|V|VMAX|VSTAR|SIR|IR|AR|Gold|Secret|Rainbow|Promo|Shiny|Radiant|Delta|Holo)\b'

def pokemon_of(card):
    name = re.sub(r"^.*?'s\s+", '', card)          # "Hiroshima's Pikachu" -> "Pikachu"
    name = re.sub(r'\(.*?\)', '', name)
    name = re.sub(STRIP, '', name)
    name = name.split('&')[0]
    return ' '.join(name.split()).strip() or card

designs = []
for d in catalog:
    set_name = (d.get('set') or '').replace('?', '').strip()
    variants = []
    for v in d['variants']:
        src = v['sources'][0] if v['sources'] else {}
        variants.append({
            'border': v['border'], 'gradient': v['gradient'], 'cost': a.cost, 'ask': a.ask,
            'image': v['web'], 'label': v['label'], 'flag': v.get('flag'),
            'originalUrl': orig.get((str(src.get('orderId')), int(src.get('line', -1)))),
            'sources': v['sources'],
        })
    flags = list(d.get('flags') or [])
    designs.append({
        'key': d['key'], 'name': d['name'] if '?' not in d['name'] else d['name'].replace('?', '').replace(' ,', ','),
        'card': d['card'], 'set': set_name, 'pokemon': pokemon_of(d['card']),
        'description': f"Extended art guard for a PSA-slabbed {d['card']}{', ' + set_name if set_name else ''}. "
                       "Magnetic display frame that extends the card's artwork around the slab. Card and slab not included.",
        'flags': flags, 'variants': variants,
    })

out = {'batchId': a.batch, 'source': 'Taobao: 纸牌屋 Cardhouse Studio', 'currency': 'AUD', 'designs': designs}
json.dump(out, open(a.out, 'w'), ensure_ascii=False, indent=1)
print(len(designs), 'designs,', sum(len(d['variants']) for d in designs), 'finishes,',
      sum(s['qty'] for d in designs for v in d['variants'] for s in v['sources']), 'units')
