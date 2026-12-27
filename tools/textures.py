"""Erzeugt die Tisch-Texturen (Holz, Filz) rechnerisch. Nur nötig, wenn man sie ändern will:
   python3 tools/textures.py   (braucht numpy und Pillow)"""
import os
import numpy as np
from PIL import Image, ImageFilter

OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'img')
rng = np.random.default_rng(7)


def noise(h, w, cells_y, cells_x):
    small = Image.fromarray(rng.random((max(2, cells_y), max(2, cells_x))).astype(np.float32))
    return np.asarray(small.resize((w, h), Image.BICUBIC))


def ramp(t, stops):
    t = np.clip(t, 0, 1)
    pos = [s[0] for s in stops]
    return np.stack([np.interp(t, pos, [s[1][c] for s in stops]) for c in range(3)], -1)


def plank(h, w):
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    # Jahresringe: lang gezogene, verbogene Linien; ein Astloch biegt sie zur Seite.
    warp = (noise(h, w, 3, 5) - .5) * 90 + (noise(h, w, 6, 14) - .5) * 26
    kx, ky, size = rng.uniform(.1, .9) * w, rng.uniform(.25, .75) * h, rng.uniform(16, 30)
    d = np.sqrt(((x - kx) / 3.2) ** 2 + (y - ky) ** 2)
    knot = np.exp(-(d / size) ** 2)
    rings = y + warp + np.sign(y - ky) * knot * 34
    grain = .5 + .5 * np.sin(rings * .33 + noise(h, w, 8, 6) * 5)
    grain = grain ** 1.6
    fibre = noise(h, w, h, w // 90) * .6 + noise(h, w, h // 2, w // 40) * .4
    pores = (noise(h, w, h, w // 26) > .86) * .22
    tone = rng.uniform(-.07, .09)
    v = .27 + tone + grain * .24 + (fibre - .5) * .34 + (noise(h, w, 2, 4) - .5) * .16 - pores
    v -= np.exp(-(d / (size * .45)) ** 2) * .34
    # Gefaste Kanten: oben Licht, unten Schatten, dann die Fuge.
    edge = np.minimum(y, h - 1 - y)
    v += np.exp(-((y - 5) / 2.5) ** 2) * .16
    v *= 1 - .75 * np.exp(-(edge / 2.4) ** 2)
    v *= 1 - .3 * np.exp(-((h - 1 - y) / 9) ** 2)
    return v


def wood(size=1500, planks=8):
    h = size // planks + 1
    v = np.vstack([plank(h, size) for _ in range(planks)])[:size]
    scratches = np.zeros_like(v)
    for _ in range(60):
        y0, x0, n = rng.integers(0, size), rng.integers(0, size - 200), rng.integers(40, 190)
        slope = rng.uniform(-.35, .35)
        xs = np.arange(n)
        ys = np.clip((y0 + xs * slope).astype(int), 0, size - 1)
        scratches[ys, x0 + xs] += rng.uniform(.03, .1)
    rgb = ramp(v + scratches, [(0, (12, 6, 3)), (.25, (45, 25, 13)), (.5, (88, 53, 28)), (.75, (134, 86, 47)), (1, (186, 132, 80))])
    img = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8)).filter(ImageFilter.UnsharpMask(1.2, 60, 0))
    img.save(os.path.join(OUT, 'wood.webp'), quality=66, method=6)


def felt(size=320):
    """Nahtlos kachelbar: Rauschen im Frequenzraum gefiltert."""
    f = np.fft.fftfreq(size)
    fx, fy = np.meshgrid(f, f)
    r = np.sqrt(fx ** 2 + fy ** 2)
    def band(lo, hi):
        spec = np.fft.fft2(rng.standard_normal((size, size))) * np.exp(-(r / hi) ** 2) * (1 - np.exp(-(r / lo) ** 2))
        n = np.real(np.fft.ifft2(spec))
        return n / n.std()
    v = .46 + band(.08, .32) * .085 + band(.01, .05) * .035
    v += (rng.random((size, size)) > .994) * .14
    rgb = ramp(v, [(0, (5, 20, 17)), (.5, (21, 62, 49)), (1, (62, 120, 92))])
    Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8)).save(os.path.join(OUT, 'felt.webp'), quality=70, method=6)


wood()
felt()
