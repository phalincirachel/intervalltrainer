# Intervalltrainer

[Online spielen](https://phalincirachel.github.io/intervalltrainer/)

Ein diatonischer Gehörtrainer für Mikrofon und Kopfhörer oder Lautsprecher. Die App besteht aus einer eigenständigen `index.html` und läuft ohne Build, Anmeldung oder Server für Trainingsdaten.

## Training

Beim Öffnen der App kannst du direkt loslegen oder die Kalibrierung starten. Das Mikrofon wird schon beim Laden angefordert, damit die App sich vor deiner Auswahl einmessen kann. Das Training beginnt erst, wenn du „Los“ wählst. Das Zahnrad öffnet Tonraum, Klang, Kalibrierung und Lernprofil. Ein Klick in die Mitte pausiert das Spiel. Der Kreispfeil spielt den Zielton erneut vor. Über den äußeren Ring gelangst du zur Statistik. Beim Öffnen der Einstellungen oder der Statistik pausiert das Training.

Spiele den gehörten Ton in derselben Oktave nach. Die App akzeptiert standardmäßig eine Abweichung von bis zu 36 Cent. Du kannst schon während der Vorgabe einsetzen. Wenn das Mikrofon viel Lautsprecherton aufnimmt, probiere „Erst nach Vorgabe zuhören“ oder Kopfhörer. Die kurze Einmessung beim Start des Trainings gehört zum Lautsprecherschutz und läuft auch ohne ausführliche Kalibrierung.

Die Vorgabe dauert standardmäßig 200 ms. Beim Laden älterer Profile mit der bisherigen Standarddauer von 320 ms wechselt die App einmalig auf 200 ms. Eine andere eingestellte Dauer bleibt erhalten. Bei einer Mikrofon-Schwelle von −80 dB oder niedriger prüft die App auch noch leisere Töne. Dafür vergleicht sie die Frequenzspitzen eines Anschlags mit dem Klang kurz davor. Mehrere zusammenpassende Obertöne können einen schwachen Grundton belegen.

### Tonraum und Aufgaben

Die beiden Regler begrenzen den Tonraum auf weißen Tasten. Voreingestellt ist **f bis c‴**. Das mittlere C heißt c′. Wähle die beiden Grenzen und übernimm sie gemeinsam. Die App zeigt vorher an, wenn im gewählten Bereich Lernziele fehlen. Du kannst dort weiterüben. Für den vollständigen Lehrgang musst du den Bereich dann wieder erweitern.

Das Training beginnt mit einem Orientierungston, gewöhnlich c′. In 16 Stufen wächst die Auswahl von Sekunden im Fünftonraum bis zu Dezimen. Zu jeder neu eingeführten Intervallfamilie gehören alle im jeweiligen Ausschnitt möglichen diatonischen Varianten. Dazu zählen auch die übermäßige Quarte f′ → h′ und die verminderte Quinte h′ → f″. Die Statistik trennt beide ebenso wie große und kleine Intervalle und die beiden Richtungen.

Nach einem Fehler bleibt die Aufgabe offen, bis du den Ton triffst. Später kehrt die genaue Stelle mit vertrauten Zwischenschritten zurück. Nach einem einzelnen Fehler reicht eine selbstständig gelöste Wiederholung. Wenn dieselbe Stelle wiederholt Schwierigkeiten macht, übst du sie aus verschiedenen Ausgangslagen. Auf eine schwierige Quarte wie a′ → e′ folgen dann beispielsweise Quarten in anderen Lagen und eine spätere freie Kontrolle.

### Fortschritt und Tempo

- Eine Runde umfasst fünf Töne. Der Trainer passt die Aufgaben vom ersten Ton an laufend an. Nach jeder Runde kannst du eine Stufe weiterkommen. Auch nach einem schwierigen Start oder einer Pause kannst du jederzeit schneller vorankommen.
- Für den schnellen Aufstieg zählen die letzten bis zu zehn regulären Aufgaben und die letzten bis zu zehn Aufgaben einschließlich Hinwegen und Übungen, auch über Stufengrenzen hinweg. Beide Wertungen müssen mindestens 90 % erreichen. Dafür brauchst du mindestens sechs reguläre Versuche insgesamt. In der aktuellen Stufe brauchst du mindestens vier selbstständige Treffer beim neuen Stoff, mindestens zwei Tonstufenpaare und jede geforderte Variante in beiden Richtungen. Offene Fehler werden zuerst geübt.
- Wenn du mehr Übung brauchst, kannst du auch mit 85 % in beiden Wertungen über jeweils bis zu 30 Aufgaben der aktuellen Stufe aufsteigen. Dafür brauchst du mindestens zehn reguläre Aufgaben, je nach Stufe acht bis zwölf Aufgaben zum neuen Stoff und Treffer in verschiedenen Lagen. Eine Aufgabe kann für beide Mindestzahlen zählen. Pro geforderter Intervallvariante und Richtung zählen die letzten drei bis fünf regulären Versuche im gewählten Tonraum. Hier brauchst du mindestens 80 %.
- Eine selbst gewählte Wiederholung gibt für die Wertung einen halben Punkt. Die Statistik weist selbstständige Ersttreffer gesondert aus.
- Lob gilt der einzelnen Intervallqualität. Dazu braucht es mindestens acht reguläre Versuche, beide Richtungen und mindestens 90 % selbstständige Treffer.
- Der Ring schließt sich in der letzten Stufe bei ausreichender Vielfalt, mindestens fünf Wertungen je Qualität und Richtung und einer durchschnittlichen Trefferquote von mindestens 95 %. Der erste Abschluss bleibt im Profil erhalten.
- Antwortzeiten helfen bei der Auswahl bereits sicherer Intervalle. Die App verwendet nur eindeutig erkennbare Anschläge bei selbstständigen Ersttreffern. Pausen, Hilfen und Ausreißer werden ausgefiltert. Nach wiederholten Fehlern ruht die Zeitmessung für die betreffende Stelle bis zum dritten selbstständigen Treffer. Ab acht verwertbaren Messungen erscheint der Median. Das Tempo hat keinen Einfluss auf Aufstieg und Punkte.

Unter „Profil“ kannst du den Lernstand als JSON sichern und wieder einlesen. Version 4 speichert die Ergebnisse lokal einschließlich Tonraum, geübter Lagen und Zeiten. Das Profil enthält keine Tonaufnahmen. Profile der Version 3 behalten den bisherigen Tonraum A bis e″. Über „Standard“ kannst du zu f bis c‴ wechseln. Beim Wechsel des Tonraums beginnt die laufende Stufenwertung neu. Erreichte Stufen und bereits geübte Lagen bleiben gespeichert.

## Kalibrierung

Wähle beim ersten Besuch „Messung auswählen“ oder später die Kalibrierung im Zahnradmenü. Die Aufnahme bleibt im Browser. Eine WAV-Datei wird nur auf Wunsch exportiert.

| Messung | Ablauf | Ergebnis |
| --- | --- | --- |
| Freie Töne | Kurz still sein, dann fünf bis acht einzelne Töne mit Pausen spielen. Mindestens vier verschiedene Töne wählen und jeweils zwei kurz und zwei länger spielen. | Zeigt, was das Mikrofon erfasst hat. |
| Kurzprüfung | Vier Töne gebunden spielen, anschließend die umgekehrte Folge kurz absetzen. Im Standardbereich sind das c′, e′, f′, g′ und zurück. | Prüft die erkannten Töne und mögliche Verwechslungen. Unklare Abschnitte lassen sich einzeln wiederholen. |
| Vollständige Kalibrierung | Testtöne abwarten, dann c′ bis c″ und zurück spielen, einmal gebunden und einmal abgesetzt. | Kann nach Gegenproben eine Änderung der Audioeinstellungen vorschlagen. |

Nur die vollständige Messung bietet eine Übernahme an. Lass dafür Lautstärke und Mikrofonverarbeitung so eingestellt wie beim Üben. Die Analyse lässt sich abbrechen. Eine Empfehlung wird erst auf deinen Klick übernommen. Solange die Seite geöffnet ist, kannst du die vorherigen Einstellungen wiederherstellen. Der ausführliche Parametervergleich ist optional.

## Lokal starten und prüfen

Im Projektordner einen lokalen Webserver starten und `http://localhost:8000` im Browser öffnen.

```sh
python -m http.server 8000
```

Die Tests für Intervallbewertung und adaptive Aufgabenauswahl sowie die Simulation verschiedener Geräte und Räume laufen mit Node.js ohne zusätzliche Pakete.

```sh
node tests/check.mjs
node tests/audio-matrix.mjs
node tests/testsuite.mjs
```

Die Tests prüfen Lerndaten, Aufgabenwahl und Kalibrierung. Die Audiomatrix simuliert 240 Fälle mit unterschiedlichen Tonhöhen, Eingangspegeln und Lautsprecherverzerrungen. Für einen Vergleich am eigenen Instrument sind zusätzliche reale Aufnahmen nötig.

### Mehrere Instrumente und Raumpositionen

Für die lokalen Aufnahmetests brauchst du Node.js ab Version 22 und FFmpeg im Suchpfad oder den Pfad zur ausführbaren Datei in der Umgebungsvariable `FFMPEG`. Die Tests lesen die Aufnahme lokal und lassen sie unverändert.

```sh
node tests/thirds.mjs --series
node tests/thirds.mjs --series --matrix
```

Die Aufnahme `neue20261214_185255.m4a` enthält neun Durchgänge mit f, c′, g′, h′, c″, d″, e″ und f″. Der Test verlangt für jeden der 72 Anschläge genau eine richtige Wertung innerhalb einer halben Sekunde und vor dem nächsten Anschlag. Eine zusätzliche Wertung, auch in den Pausen, lässt den Test scheitern.

Der Blindtest gibt der Erkennung keine Tonfolge vor. Der geführte Test spielt nach jeder Wertung die nächste Vorgabe oder wiederholt sie bei einem Fehler. Für die Echosimulation mischt er das Signal der App mit fünf verzögerten Reflexionen zur Aufnahme. Die Matrix kombiniert neun Varianten mit drei zeitlichen Versätzen und zwei Abtastraten (48 und 44,1 kHz). Sie prüft auch den zehnfachen und den auf ein Zehntel reduzierten Aufnahmepegel. Die Skalierung erfasst auch das aufgenommene Rauschen. Die Simulation bildet die tatsächliche Mikrofonverarbeitung und Lautsprecherverzerrung des Handys nur näherungsweise ab.

### Terzen auf dem Klavier

Falls die ältere ThinkPhone-Aufnahme `20261214_144457.m4a` vorliegt, lässt sie sich separat prüfen.

```sh
node tests/thirds.mjs
node tests/thirds.mjs --matrix
```

Der erste Durchlauf wertet die Aufnahme ohne Kenntnis der Solltöne aus. Im zweiten Durchlauf setzt der Test nach jeder Wertung eine neue Vorgabe wie beim Training. Er mischt dabei kein Lautsprechersignal hinzu. Beide Durchläufe verwenden den Originalpegel und die Standardeinstellungen der App. Die Option `--matrix` prüft zusätzlich acht zeitliche Versätze bei jeweils 48 und 44,1 kHz.

Die Aufnahme enthält 20 gebundene und 19 abgesetzte Töne von f bis c‴ und zurück. Nur im gebundenen Durchgang erklingt c‴ zweimal. Jeder Anschlag muss innerhalb einer halben Sekunde genau einmal in der richtigen Oktave erkannt werden. Jede weitere Wertung zählt als Fehler. Die Zeitmarken und die Tonfolge gelten nur für diese Aufnahme und stehen ausschließlich im Test.

### Browsertests

Der Browsertest verwendet Chrome, Chromium oder Edge und Node.js ab Version 22. Er speist synthetische Töne und Lautsprecherecho in den Aufnahmeweg ein und prüft sowohl AudioWorklet als auch AnalyserNode. Falls der Browser an einem anderen Ort installiert ist, setze die Umgebungsvariable `CHROME_PATH` auf den Pfad zur ausführbaren Datei.

```sh
node tests/browser.mjs
node tests/testsuite-browser.mjs
```

## Live-Diagnose

Öffne die Trainingsseite mit `?debug=1`. **1 Minute nichts spielen** startet das Training und die Aufnahme. Der Trainer wiederholt die Vorgabe etwa alle sechs Sekunden. Bleib auch dann still, wenn er selbst zur nächsten Aufgabe wechselt.

Sobald **2 Minuten normal spielen** aktiv ist, tippe darauf und trainiere wie gewohnt über mehrere Runden. Nach Ablauf der Zeit lädt der Browser die WAV-Datei herunter. Mit **Diagnose-Log speichern** kannst du sie auch früher herunterladen oder den Download wiederholen.

Die Aufnahme bleibt bis zum Download im Browser. Der linke Kanal enthält das Mikrofonsignal für die Tonhöhenerkennung, der rechte die Wiedergabereferenz aus dem AudioWorklet oder aus AnalyserNode. Bei fehlender Wiedergabereferenz rekonstruiert der Trainer das Signal aus den geplanten Vorgaben. Der Replay verwendet dieselben Eingangsdaten wie das Training und kann ältere Aufnahmen mit der aktuellen Tonerkennung auswerten.

Für die Vorschau auf einem anderen Gerät im selben WLAN kann Windows die Trainingsseite lokal über HTTPS bereitstellen. Starte im Projektordner `.\tests\serve-flight.ps1 -Address <IPv4-Adresse-des-PCs>`. Das Skript zeigt den Link zum WLAN-Check und zur HTTPS-Vorschau an. Letztere verwendet ein selbstsigniertes Zertifikat für die angegebene lokale Adresse. Mit `-Port 443 -CheckPort 80` laufen beide Seiten auf den Standard-Webports.

Lege die `flight-*.wav`-Dateien in den Projektordner oder übergib ihre Pfade an das Replay. `--trace` zeigt zu jeder Wertung in der Ruhephase das Protokoll samt den bis zu 20 vorausgegangenen Frames. Der Browsertest mit `--flight-full` wartet beim AudioWorklet auf die vollständige Aufnahmedauer.

```sh
node tests/flight-recordings.mjs --trace
node tests/real-stress.mjs
node tests/browser.mjs --flight-only
```

## Mikrofon

Erlaube den Mikrofonzugriff, wenn dich der Browser beim Laden der Seite darum bittet. Öffne die Seite über HTTPS oder lokal über `localhost`. Der Trainer wertet das Mikrofonsignal im Browser aus und verwendet dafür nach Möglichkeit AudioWorklet. Wenn dieser Aufnahmeweg ausfällt, versucht die App es mit AnalyserNode.
