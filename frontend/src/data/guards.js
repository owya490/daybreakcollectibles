// Which Extended Art Guard suits which card. Every pair was checked by eye: the guard continues the
// artwork of that exact card. A card is "<set> | <name and number>" as in the inventory, without its
// grade, so another copy of the same card is paired as soon as it is added.
const PAIRS = {
  'Sun & Moon Promos (JP) | Red\'s Pikachu (JP) 270/SM-P': 'Red\'s Pikachu, 20th Anniversary Promo (Japanese)',
  'Sword & Shield Promos (JP) | Pikachu (JP) 227/S-P': 'Pikachu, Pokémon Center Promo (Japanese)',
  'Miscellaneous Cards & Products | Pikachu (CN) 153/SV-P': 'Pikachu, 5th Anniversary (Simplified Chinese)',
  'Tag Team GX All Stars | Pikachu & Zekrom GX (JP) 041/173': 'Pikachu & Zekrom GX, Tag Team (Japanese)',
  'Generations: Radiant Collection | Pikachu (Full Art) RC29': 'Pikachu, XY Promo',
  'Inferno X | Mega Charizard X ex 110/080': 'Mega Charizard X ex Special Illustration Rare, Phantasmal Flames',
  'SV: 151 | Charizard ex 199/165': 'Charizard ex Special Illustration Rare, 151',
  'Gem Pack Vol. 3 | Gengar (Full Art) (CN) 0307/07': 'Gengar, Ruby Pack (Simplified Chinese)',
  'Ascended Heroes | Mega Gengar ex 284/217': 'Mega Gengar ex Special Illustration Rare, Mega Evolution',
  'Fusion Strike | Gengar VMAX (Alternate Art Secret) 271/264': 'Gengar VMAX Alternate Art, Fusion Strike',
  'Collect 151 Surprise | Mew ex (CN) 191/151': 'Mew ex Special Illustration Rare, Paldean Fates',
  'Scarlet & Violet Promo | Mew ex 053': 'Mew ex Special Illustration Rare, 151',
  '30th Celebration | Mew ex 152/128': 'Mew ex Special Illustration Rare, 30th Anniversary Celebration',
  '30th Celebration | Mewtwo ex 151/128': 'Mewtwo ex Special Illustration Rare, 30th Anniversary Celebration',
  'Crown Zenith: Galarian Gallery | Mewtwo VSTAR GG44/GG70': 'Mewtwo VSTAR, Crown Zenith',
  'Scarlet & Violet Promo | Mewtwo 052': 'Mewtwo Art Rare, Pokémon Card 151 (Japanese)',
  'Ascended Heroes | Team Rocket\'s Mewtwo ex 281/217': 'Team Rocket\'s Mewtwo ex Special Illustration Rare, Destined Rivals',
  'Gem Pack 2 | Umbreon (CN) 0615/15': 'Umbreon, Gem Pack (Simplified Chinese)',
  'Terastal Gathering | Sylveon ex (CN) 234/208': 'Sylveon ex Special Illustration Rare, Simplified Chinese',
  'Terastal Gathering | Sylveon ex (CN) 233/208': 'Sylveon ex Special Illustration Rare, Prismatic Evolutions',
  'Gem Pack 2 | Sylveon (CN) 0915/15': 'Sylveon, Gem Pack (Simplified Chinese)',
  'Sun & Moon Promos (JP) | Eevee (JP) 287/SM-P': 'Eevee, Japanese Promo',
  'Gem Pack 2 | Eevee (CN) 0115/15': 'Eevee, Gem Pack (Simplified Chinese)',
  'Gem Pack 2 | Leafeon (CN) 0715/15': 'Leafeon, Gem Pack (Simplified Chinese)',
  'SV: 151 | Venusaur ex 198/165': 'Venusaur ex Special Illustration Rare, Pokémon Card 151 (Japanese)',
  'Scarlet & Violet Promo | Greninja ex 132': 'Greninja ex, Scarlet & Violet Promo',
  'SV: 151 | Blastoise ex 200/165': 'Blastoise ex Special Illustration Rare, 151',
  'Shining Synergy (Shower) | Latias & Latios GX (CN) 175/150': 'Latias & Latios GX Alternate Art, Team Up',
  'Scarlet & Violet Promo | Kingdra ex 131': 'Kingdra ex Special Illustration Rare',
  'Scarlet & Violet Base Set | Gardevoir ex 245/198': 'Gardevoir ex, Japanese',
  'Scarlet & Violet Base Set | Ralts 211/198': 'Ralts Illustration Rare, Japanese',
  'Scarlet & Violet Base Set | Kirlia 212/198': 'Kirlia Illustration Rare, Japanese',
  'Sword & Shield Promos (JP) | Cramorant (JP) 226/S-P': 'Cramorant, Japanese Promo',
};

export const guardId = (design) => `guard-${design.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

const cardKey = (row) => `${row.set_name} | ${row.name.replace(/ (PSA|CGC|TAG|BGS) .*$/, '')}`;

/** The guards for a card, or for each of the cards in a set. */
export const guardsFor = (row) => [...new Set((row.pieces?.length ? row.pieces : [row]).map((card) => PAIRS[cardKey(card)]).filter(Boolean).map(guardId))];

/**
 * Guards are named "<card>, <set>, <border> Art Guard" with the border as their variant. Borders of
 * one design share a product, so the shop offers them as finishes of the same guard.
 */
export function describeGuard(row) {
  const ending = `, ${row.variant} Art Guard`;
  if (!row.variant || !row.name.endsWith(ending)) return { id: `inventory-${row.id}`, name: row.name, design: row.name };
  const full = row.name.slice(0, -ending.length);
  const design = row.set_name && full.endsWith(`, ${row.set_name}`) ? full.slice(0, -row.set_name.length - 2) : full;
  return { id: guardId(full), name: `${design} Art Guard`, design, artwork: row.set_name };
}
