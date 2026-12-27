"""Schneidet die gemalten Vorlagen für das Spiel zu.

Aufruf: python3 tools/art.py <Ordner mit den PNG-Vorlagen>
Braucht Pillow und NumPy. Die fertigen Bilder liegen schon in public/img,
das Skript ist nur nötig, wenn neue Vorlagen dazukommen.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

SRC = Path(sys.argv[1])
OUT = Path(__file__).parent.parent / 'public' / 'img'
SUITS = 'hdsc'  # Herz, Karo, Pik, Kreuz
RANKS = {'j': 'B', 'q': 'D', 'k': 'K'}
# Mitte des Gesichts (Anteil der Bildbreite)
FACE = {'kh': .49, 'qh': .45, 'jh': .46, 'kd': .53, 'qd': .48, 'jd': .53,
        'ks': .47, 'qs': .49, 'js': .41, 'kc': .48, 'qc': .47, 'jc': .45}


def load(name, mode='RGB'):
    return Image.open(SRC / f'{name}.png').convert(mode)


def save(img, name, quality=82):
    img.save(OUT / f'{name}.webp', quality=quality, method=6)


def trim(img):
    """Schneidet auf den sichtbaren Teil zu."""
    return img.crop(img.getchannel('A').point(lambda a: 255 if a > 12 else 0).getbbox())


def courts():
    for key, x in FACE.items():
        img = load(key)
        w, h = img.size
        cw = round(h * 92 / 132)
        left = min(max(round(w * x - cw / 2), 0), w - cw)
        img = img.crop((left, 0, left + cw, h)).resize((276, 396), Image.LANCZOS)
        img = img.filter(ImageFilter.UnsharpMask(1.2, 60, 2)).point(lambda v: min(255, round(255 * (v / 255) ** .86)))
        save(img, f'court-{SUITS.index(key[1])}-{RANKS[key[0]]}')


def gems():
    sheet = load('suits', 'RGBA')
    half = sheet.width // 2
    for i in range(4):
        x, y = i % 2 * half, i // 2 * half
        gem = trim(sheet.crop((x, y, x + half, y + half)))
        gem.thumbnail((184, 184), Image.LANCZOS)
        box = Image.new('RGBA', (192, 192))
        box.alpha_composite(gem, ((192 - gem.width) // 2, (192 - gem.height) // 2))
        save(box, f'gem-{i}', 88)


def towers():
    img = load('towers', 'RGBA')
    columns = np.asarray(img)[..., 3].max(axis=0) > 12
    edges = np.flatnonzero(np.diff(np.concatenate([[0], columns.astype(int), [0]])))
    runs = sorted(zip(edges[::2], edges[1::2]), key=lambda r: r[0] - r[1])[:3]
    for i, (a, b) in enumerate(sorted(runs)):
        tower = trim(img.crop((int(a), 0, int(b), img.height)))
        tower.thumbnail((420, 560), Image.LANCZOS)
        save(tower, f'tower-{i}')


def paper():
    """Pergament mit Fasern und dunklerem Rand."""
    rng = np.random.default_rng(7)
    w, h = 200, 280
    noise = np.zeros((h, w))
    for step, weight in ((40, 5), (14, 3), (4, 2), (1, 1.5)):
        small = rng.normal(size=(h // step + 2, w // step + 2)).astype('float32')
        noise += weight * np.asarray(Image.fromarray(small).resize((w, h), Image.BICUBIC))
    y, x = np.mgrid[-1:1:h * 1j, -1:1:w * 1j]
    edge = np.clip(np.maximum(abs(x), abs(y)) - .72, 0, 1) ** 1.6 * 210
    rgb = np.array([250, 240, 216]) + noise[..., None] * 1.1 - edge[..., None] * np.array([.75, 1, 1.5])
    save(Image.fromarray(np.clip(rgb, 0, 255).astype('uint8')), 'paper')


def icon():
    img = load('back')
    side = img.width * 80 // 100
    x, y = (img.width - side) // 2, (img.height - side) // 2
    img = img.crop((x, y, x + side, y + side))
    for size in (180, 512):
        img.resize((size, size), Image.LANCZOS).quantize(160).save(OUT / f'icon-{size}.png', optimize=True)


courts()
gems()
towers()
paper()
icon()
save(load('back').resize((300, 420), Image.LANCZOS), 'back')
save(load('table').resize((1920, 1080), Image.LANCZOS), 'table-wide', 76)
save(load('tall').resize((960, 1920), Image.LANCZOS), 'table-tall', 74)
save(load('title').resize((1600, 1200), Image.LANCZOS), 'title', 74)
