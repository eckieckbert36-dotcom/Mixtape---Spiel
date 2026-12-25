# Mixtape

Web-App für eigene QR-Musikkarten: scannen, hören, raten, Karten verwalten und drucken.
**App:** https://eckieckbert36-dotcom.github.io/Mixtape---Spiel/  
**Verwaltung:** https://eckieckbert36-dotcom.github.io/Mixtape---Spiel/verwaltung.html

Alles läuft im Browser. Es gibt keinen Server mit Datenbank, kein Konto, kein Tracking und keine KI im Betrieb.

## Schnellstart am PC

Du brauchst nur [Node.js](https://nodejs.org) ab Version 20. Für den Betrieb gibt es keine weiteren Abhängigkeiten.

```
npm start          baut dist/ und startet http://localhost:8080
npm run build      baut nur dist/, das ist der fertige Ordner für den Webspeicher
npm test           Unit-Tests
```

Auf dem PC funktioniert die Kamera unter `localhost`. Auf dem Handy braucht sie eine HTTPS-Adresse.

## Veröffentlichen

### Einmalig einrichten, zum Beispiel mit GitHub Pages

1. Lege auf github.com ein **öffentliches** Repository an und lade den Inhalt dieses Ordners hoch, auch den versteckten Ordner `.github`.
2. Öffne *Settings → Pages* und wähle bei *Source* den Eintrag *GitHub Actions*.
3. Nach ein bis zwei Minuten steht dort die Adresse, etwa `https://name.github.io/mixtape/`.

Alternativ lädst du den fertigen Ordner `dist/` zu einem beliebigen Anbieter für statische HTTPS-Seiten.
Mixtape benutzt nur relative Adressen und läuft auch in einem Unterordner.

### Katalog ändern, ohne Code anzufassen

1. Öffne `…/verwaltung.html` und bearbeite die Karten. Das ist ein **Entwurf auf diesem Gerät**.
2. *Veröffentlichen → katalog.json speichern*.
3. Öffne auf GitHub den Ordner `public/katalog`, wähle *Add file → Upload files*, zieh die Datei hinein und bestätige mit *Commit changes*.
4. *Veröffentlichung prüfen*. Erst wenn die App „ist online“ meldet, bekommen andere Geräte die Fassung beim nächsten Start.

Ein ungültiger Katalog bricht den Ablauf ab, die alte Fassung bleibt online.
**Zurück zur vorigen Fassung:** *Veröffentlichen → Frühere Fassungen → Wiederherstellen*, dann neu veröffentlichen.
Ändern kann den Katalog nur, wer Schreibrechte in deinem GitHub-Repository hat. Die Webseite selbst kann nichts schreiben.

## Spielen

1. HTTPS-Link öffnen, Betriebsart wählen, *Karte scannen*.
2. Karte in den Rahmen halten. Danach *Pause*, *Von vorn* oder *Nächste Karte*.
3. Karte umdrehen, oder *Lösung anzeigen* zweimal antippen.

- **YouTube mit Spielleitung:** Eine Person hält das Handy von der Gruppe weg. Der Player zeigt Titel und Werbung, auch Sperrbildschirm und Bluetooth-Anzeige können den Titel verraten. Startet kein Ton, tippe auf *Musik starten* oder direkt auf den Player.
- **Alle raten mit:** Vorher unter *Einstellungen → Audiodateien zuordnen* eigene Dateien auswählen. `M01-0007.mp3` wird von selbst zugeordnet. Mixtape legt eine Kopie im Browser ab, nach einem Neustart ist keine neue Auswahl nötig. Der Browser darf diesen Speicher räumen, vor allem im privaten Modus und auf dem iPhone, wenn Mixtape nicht auf dem Home-Bildschirm liegt.
- **Installieren:** Android, Chrome: Menü → *App installieren*. iPhone, Safari: *Teilen → Zum Home-Bildschirm*.
- **Alte Karten:** Die zwölf vorhandenen Karten mit YouTube-Link funktionieren in Mixtape weiter, auch nach einem Quellentausch. Die normale Handykamera öffnet weiterhin den gedruckten Link.

## Musiklink tauschen

*Verwaltung → Karten → Song anklicken*. Neue Quelle eintragen, *Vorhören*, nach oben schieben, *Speichern*, veröffentlichen. QR-Codes und Altkennungen bleiben gleich.
Läuft beim Spielen eine Quelle nicht, speicherst du am Handy unter *Einstellungen* einen Bericht und lädst ihn in der Verwaltung unter *Prüfen*.

## Songs importieren, Backup

- **CSV:** *Import und Backup*. Die Vorschau zeigt Zeilennummern, Fehler und Konflikte. Vorhandene Angaben werden nur mit deinem Haken überschrieben.
- **Backup:** *JSON-Backup speichern* sichert alles, *Backup wiederherstellen* spielt es als Entwurf ein. Audiodateien gehören nicht dazu.

## Drucken

A4 hochkant, **100 %**, beidseitig, lange Kante. Drucke zuerst den Testbogen und trage einen Versatz der Rückseite ein.
Ist eine Rückseite falsch bedruckt, korrigiere den Song und klicke auf *Ersatzkarte drucken*.
Die neuen Codes (`MIX1-M01-0001`) sind für Mixtape gedacht, andere Karten-Apps lesen sie möglicherweise nicht.

## Kosten und Grenzen

- **Kosten:** GitHub Pages ist für öffentliche Repositories im kostenlosen Tarif enthalten. YouTube-Einbettung kostet nichts. Eine eigene Domain wäre freiwillig.
- **Öffentlich:** Katalog und Repository kann jeder lesen, der die Adresse kennt. Lade nie Audiodateien hoch.
- **YouTube:** braucht Internet, kann Werbung zeigen, Videos sperren oder regional blockieren. Auf dem iPhone kann je Karte ein zusätzlicher Tipp nötig sein.
- **QR-Decoder:** Android-Chrome bringt eine eigene Erkennung mit, das iPhone nutzt den mitgelieferten Decoder in `public/js/core/qr-decode.js`. Er ist für Mixtape geschrieben und nicht aus einer gepflegten Fremdbibliothek übernommen. Ein Tausch, etwa gegen `zxing-wasm`, betrifft nur `public/js/scan/decoder-worker.js`.
- **Nicht enthalten:** Original-Hitster-Karten (keine offene, dokumentierte Zuordnung gefunden) und Spotify (die Entwicklerregeln schließen Quizspiele aus).
- **Regelmäßige Linkprüfung:** nicht eingebaut. Der zulässige Weg wäre die YouTube Data API mit eigenem Schlüssel außerhalb der Webseite. Prüfe vorher Kontingent und Bedingungen.

## Aufbau

```
public/            die App, hier liegt auch katalog/katalog.json
  js/core/         Kartencodes, Katalog, CSV, QR, PDF (ohne Browser testbar)
  js/scan, play    Kamera und Wiedergabe
  js/ui            Spiel und Verwaltung
tools/             Bauen, lokaler Server, Katalog und Druck auf der Kommandozeile
tests/             unit (Node), e2e (Chromium über Playwright), extern (Python-Prüfungen)
beispiele/         Startkatalog, Karten-PDF, Testbogen, Vorschau-Datei
TESTBERICHT.md     was geprüft ist und was auf echten Geräten noch offen ist
```

Browsertests: `npm install`, `npx playwright install chromium`, dann `npm run test:browser`. Sie und `npm run test:druck` brauchen zusätzlich Python mit numpy, opencv-python und pdfplumber sowie Poppler, qpdf und ZBar.
Die Schrift Fira Sans steht unter der SIL Open Font License (`public/fonts/OFL.txt`).
