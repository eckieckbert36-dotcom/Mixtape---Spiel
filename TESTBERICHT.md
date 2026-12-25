# Testbericht, 25. Dezember 2026

Umgebung der automatischen Tests: Linux-Server ohne Kamera, Lautsprecher und Zugang zu YouTube. Chromium 159 (Playwright), Node 22, Handyansicht 390 × 780.
**Kein Test lief auf einem echten Handy. Echte YouTube-Wiedergabe wurde nicht getestet.**

## Bestanden

| Art | Umfang | Ergebnis |
|---|---|---|
| Unit-Tests | Codes, Linkprüfung, Katalog, CSV, Wiedergabesteuerung, QR, Werkzeuge | 49 von 49 |
| Browsertests Spiel | echter Browser, simulierte Kamera, nachgebauter YouTube-Player, echte Wiedergabe lokaler Dateien | 29 von 29 |
| Browsertests Umdrehen und Kartencheck | echter Browser, nachgebauter YouTube-Player | 6 von 6 |
| Browsertests Verwaltung | echter Browser, von der Änderung bis zum zweiten Gerät | 8 von 8 |
| Druck | 12 PDFs, QR-Codes aus gerenderten Pixeln mit OpenCV und ZBar gelesen | 153 von 153 Karten |
| Druckdatei der 12 neuen Editionen | 24 Seiten, QR-Code vorn gegen Jahr, Titel und Interpret der Rückseite | 144 von 144 Karten |

„Simulierte Kamera“ heißt: Chromium bekommt über die normale Kameraschnittstelle Videobilder mit schräg liegenden, verrauschten Karten. Die neuen Karten stammen aus dem gerenderten PDF, die alten Codes aus einem fremden QR-Encoder.

### Abnahmeliste

| Punkt | Geprüft als | Stand |
|---|---|---|
| Zwölf alte Links und zwölf neue Codes ergeben denselben Song, auch nach Quellentausch | Codeprüfung, simulierte Kamera | bestanden |
| Keine Titel vor der Auflösung, lokale Wiedergabe verrät nichts | Browsertest über Seite, Attribute und Medieninfos | bestanden, Sperrbildschirm offen |
| Verweigerte Kamera, unlesbarer Code, unbekannte Karte, mehrere Codes | simulierte Kamera | bestanden |
| Ersatzquelle, Ausfall aller Quellen, Verbindungsabbruch, blockiertes Autoplay | simulierte Fehler, getrennt | bestanden |
| 30 Scans mit Wiederholungen | Chromium 159 auf dem Server | 30 von 30 Starts, Median 0,42 s vom Tippen bis „Läuft“ (0,35 bis 0,65 s) **mit nachgebautem Player**, keine Eingriffe, nie zwei Titel, Kamera jedes Mal frei |
| Fremde URL wird nicht geöffnet, kein Schreibzugriff auf den Katalog | Browsertest, Serverantwort 405 | bestanden, Rechte bei GitHub offen |
| Import, Export, Backup mit Altkennungen, Sonderzeichen, mehreren Quellen | Codeprüfung, Browsertest | bestanden |
| PDFs mit 1, 12, 13 und 25 Karten | nach dem Rendern, farbig, grau und mit Versatz | bestanden, Papierdruck offen |
| Zweites Gerät bekommt neue Fassung, vorherige wiederherstellbar | zwei getrennte Browserprofile | bestanden |

### QR-Decoder im Vergleich (300 künstlich verzerrte Bilder)

| Störung | Mixtape | OpenCV | ZBar |
|---|---|---|---|
| leicht | 100 | 100 | 98 |
| mittel | 100 | 86 | 7 |
| schwer | 41 | 5 | 0 |

Kein Bild wurde falsch gelesen.

### Katalog Version 2

Stand der ersten Prüfung: 156 Karten in 13 Editionen mit 195 Quellen. Am 25.12.2026 hat GitHub alle Quellen über YouTubes oEmbed abgefragt: Alle Videos sind vorhanden und zum Einbetten freigegeben. Titel und Kanal passen, vier Abweichungen habe ich einzeln geprüft (bürgerlicher Name, ausgeschriebene Abkürzung, Filmtitel).
**Nicht geprüft:** ob die Videos in Deutschland laufen, ob ein Video mit Sprache oder Geräuschen beginnt, und der Klang. Ich konnte nichts anhören. Bei älteren Titeln kann eine Quelle eine spätere Aufnahme derselben Gruppe sein.

### Jahreszahlen, Katalog Version 3

Am 25.12.2026 mit MusicBrainz und Wikidata verglichen. Von den 156 Karten der Version 2 bestätigten beide Datenbanken 129, bei 12 kannte Wikidata das Lied nicht und MusicBrainz bestätigte das Jahr. 15 wichen in mindestens einer Datenbank ab und wurden einzeln geprüft: 14 stimmen, meist lagen Album und Single in verschiedenen Jahren oder die Datenbank meinte eine andere Fassung.
Bei einer Karte nennen gute Quellen zwei verschiedene Jahre. `PAR-0005` ist deshalb archiviert, `PAR-0013` ersetzt sie und ist von beiden Datenbanken bestätigt. Kein Jahr musste geändert werden. Alle 156 aktiven Karten stehen auf „belegt“ mit Quellenlink.

### Die zwölf ersten Video-IDs

Am 25.12.2026 lieferte YouTubes oEmbed-Schnittstelle zu allen zwölf IDs Titel und Kanal, beide passen zum Datensatz. Bei Karte 5 heißt der Kanal „Pierre Baigorry“, das ist der bürgerliche Name von Peter Fox.
Das belegt Existenz und Zuordnung, **nicht** die Abspielbarkeit in Deutschland. Alle Quellen stehen deshalb auf „ungeprüft“.
Jahreszahlen: Karte 9 ist belegt (Single Dezember 2013). Karte 4 trägt einen Hinweis, weil eine frühere Fassung schon 2012 auf YouTube stand. Die übrigen zehn sind seit Katalog Version 3 belegt.

## Prüfung der veröffentlichten Seite, 25. Dezember 2026

Adresse: https://eckieckbert36-dotcom.github.io/Mixtape---Spiel/, geöffnet mit einem Browser im Rechenzentrum, ohne Kamera.

- Der Ablauf auf GitHub baut und veröffentlicht die Seite. Spiel und Verwaltung laden, der Katalog steht auf „Version 1, aktuell“.
- Der echte YouTube-Player lädt auf der Seite. Der Herkunftsfehler 153 trat nicht auf.
- **Wiedergabe weiter ungeprüft:** YouTube meldete für die Karten 1 und 2 den Fehler 150. Derselbe Fehler kam auf Googles eigener Demoseite mit Googles Demovideo. YouTube verweigert diesem Testbrowser also die Wiedergabe. Über deine Karten sagt das nichts aus, sie bleiben „ungeprüft“.
- Dabei gefunden und behoben: Startete der Player vor der Verbindung mit der App, konnte eine frühe Fehlermeldung verloren gehen. Die Ersatzquelle wäre dann nicht von selbst eingesprungen.
- Erste Rückmeldung von einem Android-Handy: Karte 7 wurde erkannt. Weil der Modus „Alle raten mit“ aktiv war, fehlte dort der Weg zur Musikquelle. Er ist jetzt ergänzt.
- Ebenfalls behoben: Ein App-Update konnte die Seite neu laden, wenn direkt nach dem Start schon eine Runde begonnen hatte. In 70 von 70 Versuchen kam die neue Version nach Schließen und erneutem Öffnen an. Beim bloßen Neuladen im selben Tab hält Chromium manchmal noch die alte Version.

- Kartencheck auf der veröffentlichten Seite mit echtem YouTube-Player gestartet: Der Player erscheint, Ablehnungen werden erkannt und gezählt. Weil YouTube diesem Testbrowser alles verweigert, ist der Erfolgsfall nur mit nachgebautem Player geprüft. Daraus entstand eine Sicherung: Werden die ersten sechs Karten alle abgelehnt, stoppt der Check und meldet nichts als defekt.
- Dabei gefunden und behoben: Ab dem zweiten Video meldet der echte Player eine Sperre noch während des Ladens. Mixtape verwarf die Meldung, deshalb sprang die Ersatzquelle nicht ein und die Karte blieb bei „Musik wird geladen“ stehen. Der nachgebaute Player verhält sich jetzt genauso. Mit der alten Fassung fallen die Tests dafür durch, mit der neuen bestehen sie.
- Zweite Rückmeldung vom selben Handy: YouTube läuft, aber nicht bei allen zwölf Karten. Alle zwölf haben jetzt zusätzlich das offizielle Video als Ersatzquelle.

## Offen, nur mit echten Geräten möglich

Bitte nach der Veröffentlichung auf einem Android-Handy mit Chrome und einem iPhone mit Safari prüfen:

1. Den Kartencheck für alle 156 Karten laufen lassen. Vibriert es am Ende? Bleibt der Bildschirm mit der Vorderseite nach unten an?
2. Startet YouTube ohne zusätzlichen Tipp? Auf dem iPhone rechne ich mit einem Tipp je Karte.
3. 30 Scans am Stück, dabei Gerät, Browser, Startzeiten und Eingriffe notieren.
4. Werbung vor dem Song: Zählt das Zeitlimit erst ab der Musik?
5. „Alle raten mit“: Was zeigen Sperrbildschirm und Bluetooth-Lautsprecher?
6. Installation auf dem Home-Bildschirm, Start ohne Netz, Audiodateien nach einem Neustart.
7. Testbogen drucken: 65 mm und 100 mm nachmessen, Versatz ablesen, Karte scannen.
8. Eine Änderung am Katalog über die GitHub-Website veröffentlichen und auf dem Handy prüfen.

Der eingebaute Android-Decoder fehlt in der Testumgebung. Mit `?decoder=eigen` an der Adresse erzwingst du auf jedem Gerät den mitgelieferten Decoder.

## Geprüfte Vorgaben

- **YouTube, Mindestfunktionen:** mindestens 200 × 200 Pixel, nichts über dem Player, Start erst bei sichtbarem Player, Herkunftsangabe. Eingehalten, bei vier Bildschirmgrößen gemessen. Empfohlen sind 480 × 270 Pixel, das passt auf kein Handy im Hochformat.
- **YouTube, Entwicklerrichtlinien:** Ratespiele sind dort nicht verboten. Eingehalten: keine Hintergrundwiedergabe, keine getrennte Tonspur, Links auf Nutzungsbedingungen und Datenschutz.
- **Spotify:** Die Entwicklerregeln schließen Spiele einschließlich Quizspielen aus. Nicht eingebaut.
- **Abweichung:** Gewünscht war eine gepflegte Decoder-Bibliothek. Sie ließ sich hier nicht installieren, deshalb liegt ein eigener Decoder bei.
