# Intervalltrainer

[Online spielen](https://phalincirachel.github.io/intervalltrainer/)

Ein diatonischer Gehörtrainer für Mikrofon und Kopfhörer oder Lautsprecher. Die App besteht aus einer eigenständigen `index.html` und läuft ohne Build, Anmeldung oder Server für Trainingsdaten.

## Spiel

Jedes Training beginnt mit C4, dem mittleren C. Die Tonfolge läuft in Fünferrunden weiter und erschließt den Tonraum zwischen A2 und E5 schrittweise. In 16 aufeinander aufbauenden Stufen kommt immer nur eine kleine neue Idee hinzu, während das Bisherige weiter geübt wird. Die ersten sechs Stufen bleiben ausschließlich bei Sekunden und Terzen – beginnend im engen Fünftonraum (C4–G4) über die Oktave und Dreiklangsterzen bis zu allen Terzen im vollen Tonraum. Erst ab Stufe 7 kommen reine Quarten hinzu, danach Quinten, Tritonus und schrittweise größere Intervalle bis zur Dezime. Nach einem falschen Ton wiederholt die App die Aufgabe. Der Kreis hält die erste nötige Wiederholung fest. Die Runde zählt den Ton als abgeschlossen, sobald er richtig nachgespielt wurde.

Du kannst den Zielton nachspielen, sobald du ihn hörst, auch während die Vorgabe noch klingt. Die App spielt standardmäßig einen sehr obertonarmen, weich einschwingenden Vorgabeton samt unhörbarem Ultraschall-Pilotsignal (~20 kHz, außerhalb des menschlichen Hörbereichs) und misst beim Start drei kurze Stütztöne ein, um Kopfhörer, Lautsprecher-Verzerrung, Latenz und Raumhall zu bestimmen und echte Klavieranschläge sicher vom eigenen Ton zu trennen. Sobald die App einen Treffer erkennt, spielt sie den nächsten Zielton und blendet die vorige Vorgabe aus. Mit **Wiederholen** hörst du den aktuellen Zielton erneut. Die Einstellung **Erst nach Vorgabe zuhören** ist optional und schaltet die Wertung erst nach Tonende und Nachhall frei; bereits früh angeschlagene, weiterklingende Klaviertöne werden danach trotzdem erkannt.

Bei jeder Aufgabe zählt die vorgespielte Tonhöhe in ihrer genauen Oktavlage. Die Standard-Intonationstoleranz beträgt ±36 Cent (einstellbar). Uneindeutige Signale und instabile Tonhöhen lösen keine Wertung aus.

Das Lernprofil bewertet jede Intervallqualität getrennt nach Richtung (aufwärts und abwärts) sowie nach Tonstufen und melodischem Kontext. Eine Stufe gilt erst als sicher, wenn die neuen Inhalte ausreichend oft gespielt wurden, die untere Konfidenzgrenze der jüngsten Ersttreffer mindestens 85 % erreicht und jede neue Intervallrichtung zuverlässig sitzt – Wiederholungen per Taste zählen nur halb. Nach einem Fehler schaltet der Trainer zunächst auf eine vertraute, einfachere Aufgabe zurück und greift das verfehlte Intervall kurz danach erneut auf. Bei anhaltenden Schwierigkeiten sinkt der Anteil neuer Aufgaben, und bei Bedarf geht es zur Festigung eine Stufe zurück. Das Menü **Profil** ermöglicht den Export und Import als JSON. Audio wird vor Ort ausgewertet. Das gespeicherte Profil enthält Ergebnisse und Einstellungen.

Der Fortschrittsbalken zeigt den Fortschritt durch alle 16 Stufen. In der letzten Stufe kommen selten oder unsicher geübte Intervallrichtungen häufiger vor. Die Leiste ist bei 100 %, sobald Stufe 16 erreicht ist, jede Intervallrichtung mindestens fünfmal geübt wurde und im Mittel mindestens 95 % Ersttreffer vorliegen.

## Lokal starten und prüfen

Im Projektordner einen lokalen Webserver starten und `http://localhost:8000` im Browser öffnen.

```sh
python -m http.server 8000
```

Die Tests für Intervallbewertung und adaptive Aufgabenauswahl sowie die Simulation verschiedener Geräte und Räume laufen mit Node.js ohne zusätzliche Pakete.

```sh
node tests/check.mjs
node tests/audio-matrix.mjs
```

Die Unit-Tests in `check.mjs` und alle 212 Simulationsfälle in `audio-matrix.mjs` prüfen Tonerkennung, Raumkalibrierung, nichtlineare Echoauslöschung und adaptiven Trainingsablauf.

Der Browsertest verwendet Chrome, Chromium oder Edge und Node.js ab Version 22. Er speist synthetische Töne und Lautsprecherecho in den Aufnahmeweg ein und prüft sowohl AudioWorklet als auch AnalyserNode. Falls der Browser an einem anderen Ort installiert ist, setze die Umgebungsvariable `CHROME_PATH` auf den Pfad zur ausführbaren Datei.

```sh
node tests/browser.mjs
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

Erlaube den Mikrofonzugriff, wenn dich der Browser nach dem Start darum bittet. Öffne die Seite über HTTPS oder lokal über `localhost`. Der Trainer wertet das Mikrofonsignal im Browser aus und verwendet dafür nach Möglichkeit AudioWorklet. Wenn dieser Aufnahmeweg ausfällt, versucht die App es mit AnalyserNode.
