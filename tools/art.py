"""Macht aus den Linolschnitt-Vorlagen die Bilder für das Spiel.

Aufruf: python3 tools/art.py <Ordner mit den PNG-Vorlagen> [courts|cloths|title|back|paper|icon …]
Braucht Pillow, NumPy und SciPy. Die fertigen Bilder liegen schon in public/art.

Jede Vorlage wird in wenige feste Druckfarben zerlegt. So passen alle Bilder
zusammen, und Papier und Tuch scheinen an den unbedruckten Stellen durch.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageOps
from scipy import ndimage

SRC = Path(sys.argv[1])
OUT = Path(__file__).parent.parent / 'public' / 'art'
SUITS = 'hdsc'  # Herz, Karo, Pik, Kreuz
RANKS = {'j': 'B', 'q': 'D', 'k': 'K'}

# Farbe in der Vorlage -> Druckfarbe im Spiel
SEEN = {'paper': (246, 241, 230), 'black': (20, 18, 18), 'red': (208, 34, 30), 'ochre': (236, 182, 42), 'blue': (24, 72, 146)}
INK = {'paper': (241, 235, 220), 'black': (24, 21, 26), 'red': (184, 38, 30), 'ochre': (226, 164, 44), 'blue': (32, 62, 116)}
CREAM = (232, 227, 212)


def load(name, mode='RGB'):
    return Image.open(SRC / f'{name}.png').convert(mode)


def save(img, name, quality=84):
    img.save(OUT / f'{name}.webp', quality=quality, method=6)


def separate(img, inks):
    """Ordnet jedem Bildpunkt die nächste Druckfarbe zu und liefert je Farbe eine Maske."""
    px = np.asarray(img, dtype=np.float32)
    dist = np.stack([((px - SEEN[i]) ** 2).sum(-1) for i in inks])
    best = dist.argmin(0)
    return {ink: best == n for n, ink in enumerate(inks)}


def layer(masks, colors, size):
    """Druckt Masken übereinander; Verkleinern erst danach, das glättet die Kanten."""
    h, w = next(iter(masks.values())).shape
    rgba = np.zeros((h, w, 4), np.float32)
    for ink, color in colors.items():
        rgba[masks[ink]] = (*color, 255)
    a = rgba[..., 3:] / 255
    pre = Image.merge('RGBA', [Image.fromarray(c.astype(np.uint8)) for c in np.moveaxis(np.concatenate([rgba[..., :3] * a, rgba[..., 3:]], -1), -1, 0)])
    small = np.asarray(pre.resize(size, Image.BOX if size[0] * 2 < w else Image.LANCZOS), np.float32)
    alpha = small[..., 3:]
    rgb = np.where(alpha > 0, small[..., :3] * 255 / np.maximum(alpha, 1), 0)
    return Image.fromarray(np.clip(np.concatenate([rgb, alpha], -1), 0, 255).astype(np.uint8), 'RGBA')


def courts():
    for suit in SUITS:
        for rank in RANKS:
            img = load(rank + suit)
            if rank + suit == 'kh':
                img = ImageOps.mirror(img)  # der Schlüssel gehört auf die Seite ohne Eckzeichen
            w, h = img.size
            cw = round(h * 94 / 67)
            x = (w - cw) // 2
            masks = separate(img.crop((x, 0, x + cw, h)), ['paper', 'black', 'red', 'ochre', 'blue'])
            inks = {k: INK[k] for k in ('black', 'red', 'ochre', 'blue')}
            save(layer(masks, inks, (420, 299)), f'court-{SUITS.index(suit)}-{RANKS[rank]}', 88)


def tower_masks():
    masks = separate(load('towers'), ['paper', 'black', 'ochre'])
    drawn = ~masks['black']
    columns = np.flatnonzero(np.diff(np.concatenate([[0], drawn.any(0).astype(int), [0]])))
    runs = sorted(sorted(zip(columns[::2], columns[1::2]), key=lambda r: r[0] - r[1])[:3])
    for a, b in runs:
        rows = np.flatnonzero(drawn[:, a:b].any(1))
        cut = (slice(max(0, rows[0] - 8), rows[-1] + 9), slice(max(0, a - 8), b + 8))
        yield {k: m[cut] for k, m in masks.items()}


def towers():
    """Je Turm: hell auf Tuch, Fensterlicht einzeln, und mit Umriss auf Papier."""
    result = []
    for i, m in enumerate(tower_masks()):
        h, w = m['black'].shape
        size = (round(w * 640 / h), 640)
        save(layer(m, {'paper': CREAM}, size), f'tower-{i}')
        save(layer(m, {'ochre': INK['ochre']}, size), f'light-{i}')
        solid = ndimage.binary_fill_holes(ndimage.binary_dilation(~m['black'], iterations=5))
        full = {**m, 'black': m['black'] & solid}
        inked = layer(full, {'black': INK['black'], 'paper': INK['paper'], 'ochre': INK['ochre']}, size)
        save(inked, f'print-{i}')
        result.append((m, size))
    return result


def weave():
    """Webstruktur und Falten ohne die Beleuchtung des Fotos, Mittelwert 1."""
    px = np.asarray(load('cloth'), np.float32)
    light = np.stack([ndimage.gaussian_filter(px[..., c], 150, mode='nearest') for c in range(3)], -1)
    ratio = px / np.maximum(light, 1)
    grey = ratio.mean(-1, keepdims=True)
    return 1 + (grey + (ratio - grey) * .35 - 1) * .8


def lamp(w, h, cx, cy, reach):
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    d = np.hypot((x / w - cx) / reach[0], (y / h - cy) / reach[1])
    return .5 + .72 / (1 + d ** 2.4)


def cloths():
    dye = np.array([25, 42, 74], np.float32)
    fabric = weave()
    wide = fabric * dye * lamp(2048, 1152, .5, .42, (.62, .72))[..., None]
    save(Image.fromarray(np.clip(wide, 0, 255).astype(np.uint8)).resize((1920, 1080), Image.LANCZOS), 'cloth-wide', 60)
    turned = np.rot90(fabric)
    tall = turned * dye * lamp(1152, 2048, .5, .42, (.9, .6))[..., None]
    save(Image.fromarray(np.clip(tall, 0, 255).astype(np.uint8)).resize((1000, 1778), Image.LANCZOS), 'cloth-tall', 56)


def title():
    """Titelbild: vier Farben auf dasselbe Leinen gedruckt."""
    m = separate(load('title'), ['paper', 'black', 'ochre', 'blue'])
    w, h = 1600, 1200
    flat = layer(m, {'paper': CREAM, 'black': (15, 17, 30), 'ochre': INK['ochre'], 'blue': (35, 62, 110)}, (w, h)).convert('RGB')
    fabric = Image.fromarray(np.clip(weave() * 128, 0, 255).astype(np.uint8)).crop((250, 0, 1786, 1152)).resize((w, h), Image.LANCZOS)
    grain = np.asarray(fabric.convert('L'), np.float32)[..., None] / 128
    save(Image.fromarray(np.clip(np.asarray(flat, np.float32) * (.25 + .75 * grain), 0, 255).astype(np.uint8)), 'title', 66)


def star(draw, x, y, r, points=4):
    ring = [(r if k % 2 == 0 else r * .36, k * np.pi / points - np.pi / 2) for k in range(points * 2)]
    draw.polygon([(x + d * np.cos(a), y + d * np.sin(a)) for d, a in ring], fill=(*INK['paper'], 255))


def lattice(height, name):
    """Kartenrücken für kleine Karten: grobes Rautengitter mit Sternen, auch bei 30 Pixeln noch klar."""
    s = 8
    w, h = 100 * s, height * s
    card = Image.new('RGBA', (w, h), (*INK['paper'], 255))
    field = Image.new('RGBA', (88 * s, h - 12 * s), (*INK['red'], 255))
    draw = ImageDraw.Draw(field)
    fw, fh = field.size
    dx, dy = fw / 2, fh / (4 if height > 150 else 3)
    for n in range(-8, 9):
        for sign in (1, -1):
            x = fw / 2 + (n + .5) * dx
            draw.line([(x - sign * fh / dy * dx / 2, 0), (x + sign * fh / dy * dx / 2, fh)], fill=(*INK['paper'], 255), width=round(3.4 * s))
    rows = round(fh / dy) * 2
    for i in range(-rows, rows + 1):
        for j in range(-4, 5):
            if (i + j) % 2 == (0 if height > 150 else 1):
                star(draw, fw / 2 + j * dx / 2, fh / 2 + i * dy / 2, 9.5 * s)
    card.alpha_composite(field, (6 * s, 6 * s))
    save(card.convert('RGB').resize((300, height * 3), Image.LANCZOS), name, 82)


def back(masks, height, name):
    """Kartenrücken: drei Türme, untere Hälfte gedreht wie bei echten Karten."""
    s = 4
    w, h = 100 * s, height * s
    card = Image.new('RGBA', (w, h), (*INK['paper'], 255))
    red = INK['red']
    half = Image.new('RGBA', (90 * s, h // 2 - 5 * s), (*red, 255))
    hw, hh = half.size
    rng = np.random.default_rng(4)
    for i, x in enumerate((17, 45, 73)):
        m = masks[i][0]
        th = round(hh * (.8, .9, .8)[i])
        tw = round(m['black'].shape[1] / m['black'].shape[0] * th)
        tower = layer(m, {'paper': INK['paper'], 'ochre': INK['ochre']}, (tw, th))
        half.alpha_composite(tower, (max(0, min(hw - tw, x * s - tw // 2)), hh - th))
    # Sterne nur dort, wo Himmel ist
    draw = ImageDraw.Draw(half)
    taken = np.asarray(half)[..., 1] > 90
    for _ in range(600):
        x, y, r = rng.integers(12, hw - 12), rng.integers(10, int(hh * .72)), rng.choice([5, 7, 9])
        if taken[max(0, y - 14):y + 14, max(0, x - 14):x + 14].any():
            continue
        star(draw, x, y, r)
        taken[max(0, y - 16):y + 16, max(0, x - 16):x + 16] = True
    card.alpha_composite(half, (5 * s, 5 * s))
    card.alpha_composite(half.rotate(180), (5 * s, h - 5 * s - hh))
    save(card.convert('RGB'), name, 82)


def paper(name, w, h, strength):
    """Kartonstruktur: feine Fasern, sonst nichts."""
    rng = np.random.default_rng(7)
    grain = ndimage.gaussian_filter(rng.normal(size=(h, w)), (.6, 1.6), mode='wrap')
    clouds = ndimage.gaussian_filter(rng.normal(size=(h, w)), 22, mode='wrap')
    tone = grain / grain.std() * strength + clouds / clouds.std() * strength * .8
    save(Image.fromarray(np.clip(np.array(INK['paper']) + tone[..., None], 0, 255).astype(np.uint8)), name, 80)


def icon(masks):
    m = masks[1][0]
    size = 512
    img = Image.new('RGBA', (size, size), (*INK['red'], 255))
    h = 452
    w = round(m['black'].shape[1] / m['black'].shape[0] * h)
    img.alpha_composite(layer(m, {'paper': INK['paper'], 'ochre': INK['ochre']}, (w, h)), ((size - w) // 2 + 8, size - h))
    for n in (180, 512):
        img.convert('RGB').resize((n, n), Image.LANCZOS).quantize(64).save(OUT / f'icon-{n}.png', optimize=True)


def main(only):
    prints = towers()
    steps = {
        'courts': courts, 'cloths': cloths, 'title': title, 'icon': lambda: icon(prints),
        'back': lambda: (back(prints, 140, 'back'), lattice(180, 'back-tall'), lattice(140, 'back-small')),
        'paper': lambda: paper('paper', 240, 240, 1.6),
    }
    for name, step in steps.items():
        if not only or name in only:
            step()


main(sys.argv[2:])
