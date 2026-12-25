"""Vergleicht den Mixtape-Decoder mit OpenCV und ZBar an 300 verzerrten Bildern.
Aufruf: python3 tests/extern/decoder_vergleich.py   (braucht numpy, opencv, libzbar und node)"""
import json, pathlib, random, subprocess, sys, tempfile
import numpy as np, cv2
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import zbar_ct
root = pathlib.Path(__file__).resolve().parents[2]
random.seed(7); np.random.seed(7)
W = H = 640
cat = json.loads((root / 'beispiele/Startkatalog.json').read_text('utf8'))
ids = [c['legacyVideoIds'][0] for c in cat['cards']][:12]
js = f'import {{encodeQR}} from "{(root / "public/js/core/qr-encode.js").as_uri()}";const o={{}};for(let i=1;i<=40;i++){{const t="MIX1-M01-"+String(i).padStart(4,"0");o[t]=encodeQR(t,{{level:"Q"}}).modules.map(r=>r.map(Number))}}console.log(JSON.stringify(o))'
own = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', js]))
def foreign(t):
    p = cv2.QRCodeEncoder_Params(); p.correction_level = random.choice([0, 1, 2]); m = cv2.QRCodeEncoder.create(p).encode(t)
    m = (m < 128).astype(int); m = m if m.ndim == 2 else m[:, :, 0]; ys, xs = np.where(m); return m[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
LEVELS = {'leicht': (.10, .6, 3, 1.0), 'mittel': (.22, 1.4, 9, .75), 'schwer': (.34, 2.3, 16, .5)}
with tempfile.TemporaryDirectory() as tmp:
    tmp = pathlib.Path(tmp); truth = []
    for lv, (tilt, blur, noise, contrast) in LEVELS.items():
        for k in range(100):
            if k % 2 == 0: t = 'https://www.youtube.com/watch?v=' + random.choice(ids); m = foreign(t)
            else: t = random.choice(list(own)); m = np.array(own[t])
            card = (np.kron(1 - np.pad(m, 4), np.ones((12, 12))) * 255).astype(np.uint8); c = card.shape[0]; b = int(c * 1.45); o = int(c * .22)
            big = np.full((b, b), 250, np.uint8); big[o:o + c, o:o + c] = card
            size = random.uniform(.55, .95) * W; a = random.uniform(-45, 45) if k % 3 else random.uniform(0, 360)
            pts = np.array([[-1, -1], [1, -1], [1, 1], [-1, 1]]) * size * .4 @ cv2.getRotationMatrix2D((0, 0), a, 1)[:, :2].T
            pts *= 1 + np.array([[random.uniform(-tilt, tilt)] for _ in range(4)]) * .6; pts += [W / 2 + random.uniform(-30, 30), H / 2 + random.uniform(-30, 30)]
            M = cv2.getPerspectiveTransform(np.float32([[0, 0], [b, 0], [b, b], [0, b]]), np.float32(pts))
            bg = cv2.GaussianBlur(np.random.uniform(20, 140, (H, W)), (0, 0), 18); bg = (bg - bg.min()) / (bg.max() - bg.min()) * 110 + 25
            mk = cv2.warpPerspective(np.ones((b, b), np.float32), M, (W, H)); img = cv2.warpPerspective(big.astype(np.float32), M, (W, H), flags=cv2.INTER_AREA) * mk + bg * (1 - mk)
            img = (128 + (img - 128) * contrast) * np.linspace(random.uniform(.45, 1), 1, W)[None, :] * np.linspace(1, random.uniform(.6, 1), H)[:, None]
            img = np.clip(cv2.GaussianBlur(img, (0, 0), blur) + np.random.normal(0, noise, img.shape), 0, 255).astype(np.uint8)
            img = cv2.imdecode(cv2.imencode('.jpg', img, [1, 80])[1], 0); (tmp / f'{len(truth)}.raw').write_bytes(img.tobytes()); truth.append([t, lv])
    (tmp / 't.json').write_text(json.dumps(truth))
    run = f'''import fs from "fs";import {{decodeGray}} from "{(root / "public/js/core/qr-decode.js").as_uri()}";const T=JSON.parse(fs.readFileSync("{tmp}/t.json"));const ms=[];
    const r=T.map(([t],i)=>{{const g=new Uint8Array(fs.readFileSync("{tmp}/"+i+".raw"));let hit=false,bad=false;for(const v of [0,1,2]){{const a=performance.now();const c=decodeGray(g,640,640,{{variant:v}});ms.push(performance.now()-a);hit||=c.some(x=>x.text===t);bad||=c.some(x=>x.text!==t)}}return[hit,bad]}});ms.sort((a,b)=>a-b);console.log(JSON.stringify({{r,median:ms[ms.length>>1],max:ms.at(-1)}}))'''
    res = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', run])); det = cv2.QRCodeDetector()
    print(f"{'Stufe':8} {'Bilder':>6} {'Mixtape':>8} {'OpenCV':>7} {'ZBar':>5}")
    for lv in LEVELS:
        rows = [i for i, x in enumerate(truth) if x[1] == lv]; cv = zb = 0
        for i in rows:
            im = np.frombuffer((tmp / f'{i}.raw').read_bytes(), np.uint8).reshape(H, W); cv += det.detectAndDecode(im)[0] == truth[i][0]; zb += truth[i][0] in zbar_ct.read(im)
        print(f"{lv:8} {len(rows):6} {sum(res['r'][i][0] for i in rows):8} {cv:7} {zb:5}")
    print(f"Fehlleser: {sum(x[1] for x in res['r'])}. Zeit je Bild: Median {res['median']:.0f} ms, höchstens {res['max']:.0f} ms (dieser Rechner)")
