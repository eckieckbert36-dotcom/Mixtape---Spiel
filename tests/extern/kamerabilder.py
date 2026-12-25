"""Erzeugt kurze Videos für Chromes simulierte Kamera.

neu-01..12  Karten, ausgeschnitten aus dem fertig gerenderten PDF
alt-01..12  direkte YouTube-Links, erzeugt mit dem QR-Encoder von OpenCV (fremder Encoder)
dazu Sonderfälle: fremde Adresse, unbekannte Karte, zwei Karten im Bild, leerer Tisch, unlesbarer Code
"""
import json, sys, subprocess, tempfile, pathlib
import numpy as np, cv2

root = pathlib.Path(__file__).resolve().parents[2]
out = pathlib.Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
W, H, N = 1280, 960, 10
rng = np.random.default_rng(42)
cards = sorted(json.loads((root / 'beispiele/Startkatalog.json').read_text('utf8'))['cards'], key=lambda c: c['code'])[:12]

with tempfile.TemporaryDirectory() as tmp:
    subprocess.run(['node', str(root / 'tools/druck.mjs'), tmp, str(root / 'beispiele/Startkatalog.json')], check=True, stdout=subprocess.DEVNULL)
    subprocess.run(['pdftoppm', '-r', '200', '-png', '-f', '1', '-l', '1', f'{tmp}/Mixtape-Karten-M01.pdf', f'{tmp}/p'], check=True)
    page = cv2.imread(str(next(pathlib.Path(tmp).glob('p*.png'))))
mm = 200 / 25.4

def pdf_card(i):
    x, y = 7.5 + (i % 3) * 65, 18.5 + (i // 3) * 65
    return page[int((y + .3) * mm):int((y + 64.7) * mm), int((x + .3) * mm):int((x + 64.7) * mm)].copy()

def cv_card(text, label=''):
    p = cv2.QRCodeEncoder_Params(); p.correction_level = cv2.QRCODE_ENCODER_CORRECT_LEVEL_M
    m = cv2.QRCodeEncoder.create(p).encode(text)
    m = m if m.ndim == 2 else m[:, :, 0]
    ys, xs = np.where(m < 128); m = m[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    m = cv2.copyMakeBorder(m, 4, 4, 4, 4, cv2.BORDER_CONSTANT, value=255)
    q = cv2.resize(m, (400, 400), interpolation=cv2.INTER_NEAREST)
    card = np.full((506, 506, 3), 255, np.uint8); card[10:410, 53:453] = q[:, :, None]
    cv2.putText(card, label, (330, 480), cv2.FONT_HERSHEY_DUPLEX, 1.2, (20, 20, 20), 2, cv2.LINE_AA)
    return card

def scene(items, frames=N, blur=1.0, noise=5):
    """items: Liste aus (Karte, Mitte x, Mitte y, Kantenlänge in px)."""
    base = cv2.GaussianBlur(rng.uniform(40, 120, (H, W, 3)).astype(np.float32), (0, 0), 25)
    base = (base - base.min()) / (base.max() - base.min()) * 60 + np.array([40, 60, 85], np.float32)
    poses = [(rng.uniform(-14, 14), rng.uniform(-.09, .09, 4)) for _ in items]
    for f in range(frames):
        img = base.copy()
        for (card, cx, cy, size), (ang, tilt) in zip(items, poses):
            a = np.deg2rad(ang + rng.normal(0, .5)); s = size / 2
            pts = np.array([[-s, -s], [s, -s], [s, s], [-s, s]]) * (1 + tilt)[:, None]
            pts = pts @ np.array([[np.cos(a), np.sin(a)], [-np.sin(a), np.cos(a)]]) + [cx + rng.normal(0, 3), cy + rng.normal(0, 3)]
            h, w = card.shape[:2]
            M = cv2.getPerspectiveTransform(np.float32([[0, 0], [w, 0], [w, h], [0, h]]), np.float32(pts))
            warped = cv2.warpPerspective(card, M, (W, H), flags=cv2.INTER_AREA)
            mask = cv2.warpPerspective(np.full((h, w), 255, np.uint8), M, (W, H))
            img[mask > 127] = warped[mask > 127]
        img *= np.linspace(.72, 1, W, dtype=np.float32)[None, :, None]
        img = cv2.GaussianBlur(img, (0, 0), blur) + rng.normal(0, noise, img.shape).astype(np.float32)
        yield np.clip(img, 0, 255).astype(np.uint8)

def write(name, frames):
    path = out / f'{name}.y4m'
    with open(path, 'wb') as fh:
        fh.write(f'YUV4MPEG2 W{W} H{H} F15:1 Ip A1:1 C420jpeg\n'.encode())
        for img in frames:
            fh.write(b'FRAME\n'); fh.write(cv2.cvtColor(img, cv2.COLOR_BGR2YUV_I420).tobytes())

# Der QR-Code sitzt auf der Karte etwas oberhalb der Mitte.
one = lambda card: [(card, W / 2 + rng.uniform(-25, 25), H * .42 + 60 + rng.uniform(-25, 25), rng.uniform(430, 640))]
for i, c in enumerate(cards):
    write(f'neu-{i + 1:02}', scene(one(pdf_card(i))))
    write(f'alt-{i + 1:02}', scene(one(cv_card(f"https://www.youtube.com/watch?v={c['legacyVideoIds'][0]}", f'{i + 1:02}'))))
write('leer', scene([]))
write('fremd', scene(one(cv_card('https://example.com/gewinnspiel?karte=1'))))
write('unbekannte-karte', scene(one(cv_card('MIX1-M01-0099'))))
write('unbekanntes-video', scene(one(cv_card('https://youtu.be/dQw4w9WgXcQ?t=10'))))
write('zwei-karten', scene([(pdf_card(0), W * .43, H * .45, 175), (pdf_card(1), W * .57, H * .45, 175)]))
write('eine-im-rahmen', scene([(pdf_card(2), W * .5, H * .455, 400), (pdf_card(3), W * .5, H * .455 + 405, 400)]))
# Datenbereich zerstört, Suchmuster und Taktlinien noch da
bad = pdf_card(4); bad[178:330, 215:390] = 255
write('unlesbar', scene(one(bad)))
write('unscharf', scene(one(pdf_card(5)), blur=3.2, noise=9))
cv2.imwrite(str(out / 'beispiel.png'), next(scene(one(pdf_card(0)), 1)))
print('Videos:', len(list(out.glob('*.y4m'))))
