#!/usr/bin/env python3
"""Kit de marque MASOVEX « MX » : génère les icônes d'un logiciel de la famille (MX-Market, MX-ERP, MX-Site…).
Usage : python3 brand/make-icons.py market|erp|site [dossier_de_sortie]   (nécessite Pillow)
Chaque produit = la marque MX commune + une pastille de couleur avec son pictogramme + un fond légèrement teinté."""
import sys, math, os
from PIL import Image, ImageDraw
HERE = os.path.dirname(os.path.abspath(__file__))
PRODUCTS = {  # couleur, couleur du fond teinté, pictogramme
  'market': ((217, 38, 28), (253, 240, 238), 'cart'),
  'erp':    ((16, 42, 94),  (236, 241, 250), 'gear'),
  'site':   ((0, 150, 136), (233, 248, 246), 'code'),
}
S = 1024  # dessin en grand puis réduction (anti-crénelage)
def glyph(d, kind, cx, cy, r, w=(255, 255, 255)):
    u = r / 10.0
    if kind == 'cart':
        pts = [(cx - 8*u, cy - 6*u), (cx - 5*u, cy - 6*u), (cx - 3*u, cy + 3*u), (cx + 5*u, cy + 3*u), (cx + 7*u, cy - 3*u), (cx - 4.4*u, cy - 3*u)]
        d.line(pts[:4], fill=w, width=int(1.7*u), joint='curve'); d.line([pts[3], pts[4], pts[5]], fill=w, width=int(1.7*u), joint='curve')
        for x in (cx - 1.5*u, cx + 4*u): d.ellipse([x - 1.6*u, cy + 5.2*u - 1.6*u, x + 1.6*u, cy + 5.2*u + 1.6*u], fill=w)
    elif kind == 'gear':
        for i in range(8):
            a = i * math.pi / 4; x, y = cx + math.cos(a) * 7.2*u, cy + math.sin(a) * 7.2*u
            d.ellipse([x - 2.1*u, y - 2.1*u, x + 2.1*u, y + 2.1*u], fill=w)
        d.ellipse([cx - 6.2*u, cy - 6.2*u, cx + 6.2*u, cy + 6.2*u], fill=w)
        return 'hole', (cx - 2.6*u, cy - 2.6*u, cx + 2.6*u, cy + 2.6*u)
    elif kind == 'code':
        t = int(1.8*u)
        d.line([(cx - 3*u, cy - 5.5*u), (cx - 8*u, cy), (cx - 3*u, cy + 5.5*u)], fill=w, width=t, joint='curve')
        d.line([(cx + 3*u, cy - 5.5*u), (cx + 8*u, cy), (cx + 3*u, cy + 5.5*u)], fill=w, width=t, joint='curve')
def build(key, out):
    color, tint, kind = PRODUCTS[key]
    m0 = Image.open(os.path.join(HERE, 'mx-mark.png')).convert('RGB').resize((S, S), Image.LANCZOS)
    m0 = m0.point(lambda v: v if v < 190 else min(255, 190 + int((v - 190) * 65 / 45)))   # fond gris clair -> blanc pur
    mark = Image.new('RGB', (S, S), (255, 255, 255)); mark.paste(m0, (0, -int(S * 0.14)))   # marque remontée : la pastille occupe le bas
    bg = Image.new('RGB', (S, S), tint)
    # la marque est sur fond blanc : on la multiplie avec la teinte pour que le fond prenne la teinte
    from PIL import ImageChops
    img = ImageChops.multiply(mark, bg)
    d = ImageDraw.Draw(img); r = 165; cx, cy = S - r - 70, S - r - 45
    d.ellipse([cx - r - 18, cy - r - 18, cx + r + 18, cy + r + 18], fill=(255, 255, 255))   # liseré blanc
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=color)
    res = glyph(d, kind, cx, cy, r * 0.82)
    if res and res[0] == 'hole': d.ellipse(res[1], fill=color)
    os.makedirs(out, exist_ok=True)
    for name, px in (('logo-mark-512.png', 512), ('logo-mark-192.png', 192), ('apple-touch-icon.png', 180), ('logo-mark.png', 96)):
        img.resize((px, px), Image.LANCZOS).save(os.path.join(out, name), optimize=True)
    print('icônes', key, '->', out)
if __name__ == '__main__':
    k = sys.argv[1] if len(sys.argv) > 1 else 'market'
    build(k, sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, '..', 'public'))
