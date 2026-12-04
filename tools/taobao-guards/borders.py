# Taobao border finish -> Daybreak name. Two-tone finishes are gradients; single colours are solid.
BORDERS = [
  # (match keywords in English or Chinese, Daybreak name, gradient?)
  (['blue and yellow', '蓝黄'],            'Daybreak Gold',     True),
  (['yellow and blue', '黄蓝'],            'Sunlit Tide',       True),
  (['blue-purple', '蓝紫'],                'Mystic Violet',     True),
  (['blue-green', 'green and blue', '蓝绿', '绿蓝'], 'Mystic Green', True),
  (['green and yellow', '绿黄'],           'Spring Meadow',     True),
  (['gold and red', '金红'],               'Phoenix Gold',      True),
  (['black and red', '黑红'],              'Obsidian Ember',    True),
  (['black and pink', '黑粉'],             'Midnight Sakura',   True),
  (['blue and red', '蓝红'],               'Tidal Ember',       True),
  (['blue and pink', '蓝粉'],              'Dawn Blossom',      True),
  (['black and gold', '黑金'],             'Obsidian Gold',     True),
  (['black and purple', 'purple-black', '黑紫', '紫黑'], 'Midnight Amethyst', True),
  (['light blue', '浅蓝'],                 'Glacier Blue',      False),
  (['silver', '银'],                       'Moonlit Silver',    False),
  (['metallic gold border', 'gold border edition', '金色'], 'Imperial Gold', False),
  (['red border', '红色'],                 'Crimson',           False),
  (['orange', '橙'],                       'Autumn Ember',      False),
  (['purple border', '紫色'],              'Royal Amethyst',    False),
  (['pink', '粉色'],                       'Sakura Pink',       False),
  (['green border', '绿色'],               'Jade',              False),
  (['yellow border', '黄色'],              'Citrine',           False),
  (['black border', '黑色'],               'Obsidian',          False),
]
def border_of(raw):
    r = (raw or '').lower()
    for keys, name, grad in BORDERS:
        if any(k.lower() in r for k in keys):
            return name, grad
    return None, None
