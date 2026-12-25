"""Prüft Druck-PDFs nach dem Rendern: 1, 12, 13 und 25 Karten, farbig und in Graustufen, mit und ohne Versatz.

Jede Seite wird mit Poppler gerendert. Die QR-Codes werden aus den Pixeln gelesen, mit OpenCV oder ZBar,
also mit fremden Decodern. Danach wird je Platz die gespiegelte Zelle der Rückseite gelesen und verglichen.
Braucht python3 mit numpy, opencv, pdfplumber sowie pdftoppm und node."""
import json, pathlib, subprocess, sys, tempfile
import cv2, numpy as np, pdfplumber
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import zbar_ct

root = pathlib.Path(__file__).resolve().parents[2]
MM = 72 / 25.4
JS = '''
import fs from "node:fs";
const u=(p)=>new URL(p,"%(root)s/");
const {addCard,addEdition,emptyCatalog,CatalogIndex}=await import(u("public/js/core/catalog.js"));
const {buildCardsPdf,printableCards}=await import(u("public/js/core/print.js"));
const {nodeFonts}=await import(u("tools/druck.mjs"));
const base=JSON.parse(fs.readFileSync(u("beispiele/Startkatalog.json")));
const extra=[["Ein außergewöhnlich langer Songtitel mit Ümläuten, Kommas und (Klammern), der über mehrere Zeilen läuft und trotzdem lesbar bleibt","Ein Orchester mit sehr langem Namen feat. Mötley Crüe, Sigur Rós & Beyoncé"],["Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft","Łódź Đorđe Şıx"],["Кино","Группа крови"]];
for(let i=12;i<25;i++){const [t,a]=extra[i-12]??["Titel "+(i+1),"Interpret "+(i+1)];addCard(base,{edition:"M01",song:{title:t,artist:a,year:1950+i}})}
const idx=new CatalogIndex(base),all=printableCards(idx,idx.activeCards("M01").map(k=>k.code));
const out="%(out)s";fs.writeFileSync(out+"/soll.json",JSON.stringify(all));
for(const n of [1,12,13,25]) for(const [name,opt] of [["farbe",{}],["sw",{color:false}],["versatz",{offset:{x:1.5,y:-2}}]]){
 const r=await buildCardsPdf(all.slice(0,n),nodeFonts(),opt);fs.writeFileSync(`${out}/${n}-${name}.pdf`,r.bytes);if(r.warnings.length)console.log(n,name,r.warnings)}
'''
fails = []
def check(ok, text):
    if not ok: fails.append(text); print('  FEHLER', text)

def read_qr(img):
    t = cv2.QRCodeDetector().detectAndDecode(img)[0]
    return t or next(iter(zbar_ct.read(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY))), '')

with tempfile.TemporaryDirectory() as tmp:
    subprocess.run(['node', '--input-type=module', '-e', JS % {'root': root.as_uri(), 'out': tmp}], check=True)
    want = json.loads(pathlib.Path(tmp, 'soll.json').read_text('utf8'))
    for n in (1, 12, 13, 25):
        for name in ('farbe', 'sw', 'versatz'):
            pdf = pathlib.Path(tmp, f'{n}-{name}.pdf')
            subprocess.run(['qpdf', '--check', str(pdf)], check=True, stdout=subprocess.DEVNULL)
            dpi = 150; px = dpi / 25.4
            subprocess.run(['pdftoppm', '-r', str(dpi), *(['-gray'] if name == 'sw' else []), '-png', str(pdf), str(pdf.with_suffix(''))], check=True)
            pages = sorted(pathlib.Path(tmp).glob(f'{n}-{name}-*.png'))
            check(len(pages) == 2 * -(-n // 12), f'{pdf.name}: Seitenzahl {len(pages)}')
            dx, dy = (1.5, -2) if name == 'versatz' else (0, 0)
            read = good = 0
            with pdfplumber.open(pdf) as doc:
                for p in doc.pages: check(abs(p.width / MM - 210) < .1 and abs(p.height / MM - 297) < .1, f'{pdf.name}: Format')
                for sheet in range(len(pages) // 2):
                    front, back = cv2.imread(str(pages[2 * sheet])), cv2.imread(str(pages[2 * sheet + 1]))
                    for slot in range(12):
                        r, c = divmod(slot, 3); i = sheet * 12 + slot
                        x, y = 7.5 + c * 65, 18.5 + r * 65
                        cell = front[int((y + .5) * px):int((y + 64.5) * px), int((x + .5) * px):int((x + 64.5) * px)]
                        bx, by = 7.5 + (2 - c) * 65 + dx, 18.5 + r * 65 + dy
                        text = doc.pages[2 * sheet + 1].crop((max(0, bx) * MM, max(0, by) * MM, min(210, bx + 65) * MM, min(297, by + 65) * MM)).extract_text() or ''
                        if i >= n:
                            check(cell.min() > 200, f'{pdf.name}: Platz {i + 1} vorn nicht leer'); check(text.strip() == '', f'{pdf.name}: Platz {i + 1} hinten nicht leer: {text!r}')
                            continue
                        k = want[i]; code = read_qr(cell); read += code == k['code']
                        check(code == k['code'], f"{pdf.name}: {k['code']} gelesen als {code!r}")
                        flat = ''.join(text.replace('-\n', '').split())
                        ok = str(k['year']) in flat and all(w in flat for w in k['title'].split()) and all(w in flat for w in k['artist'].split()) and k['code'][5:] in flat
                        check(ok, f"{pdf.name}: Rückseite zu {k['code']} passt nicht: {text!r}"); good += ok
                        # Text bleibt mindestens 4 mm vom Schnitt entfernt
                        for w in doc.pages[2 * sheet + 1].crop((max(0, bx) * MM, max(0, by) * MM, min(210, bx + 65) * MM, min(297, by + 65) * MM)).extract_words():
                            check(w['x0'] / MM >= bx + 4 and w['x1'] / MM <= bx + 61, f"{pdf.name}: {k['code']} Text zu nah am Rand: {w['text']}")
                        if name == 'farbe' and slot == 0 and sheet == 0:
                            g = cv2.cvtColor(cell, cv2.COLOR_BGR2GRAY); xs = np.where((g[int(4 * px):int(46 * px)] < 128).any(0))[0]
                            size = (xs[-1] - xs[0]) / px; module = size / 21
                            quiet = (xs[0] / px + .5) / module
                            check(abs(size - 31.86) < .4, f'QR-Breite {size:.1f} mm'); check(quiet >= 4, f'Ruhezone {quiet:.1f} Module')
            print(f'{pdf.name:16} {len(pages)} Seiten, {read}/{n} QR-Codes aus Pixeln gelesen, {good}/{n} Rückseiten passend')
print('Alles bestanden' if not fails else f'{len(fails)} Fehler'); sys.exit(bool(fails))
