# Intervalltrainer

[Online spielen](https://phalincirachel.github.io/intervalltrainer/)

Ein diatonischer Gehörtrainer für Mikrofon und Kopfhörer oder Lautsprecher. Die App besteht aus einer eigenständigen `index.html` und läuft ohne Build, Anmeldung oder Server für Trainingsdaten.

## Spiel

Jedes Training beginnt mit C4, dem mittleren C. Die Tonfolge läuft in Fünferrunden weiter und erschließt den Tonraum zwischen A2 und E5 schrittweise. In 16 aufeinander aufbauenden Stufen kommt immer nur eine kleine neue Idee hinzu, während das Bisherige weiter geübt wird. Die ersten sechs Stufen bleiben ausschließlich bei Sekunden und Terzen – beginnend im engen Fünftonraum (C4–G4) über die Oktave und Dreiklangsterzen bis zu allen Terzen im vollen Tonraum. Erst ab Stufe 7 kommen reine Quarten hinzu, danach Quinten, Tritonus und schrittweise größere Intervalle bis zur Dezime. Nach einem falschen Ton wiederholt die App die Aufgabe. Der Kreis hält die erste nötige Wiederholung fest. Die Runde zählt den Ton als abgeschlossen, sobald er richtig nachgespielt wurde.

Warte auf **Nachspielen**. Die Wertung beginnt nach dem vorgespielten Ton und einer kurzen Pause, die sich bei verzögerter Lautsprecherausgabe verlängern kann. Bei jeder Aufgabe zählt die vorgespielte Tonhöhe in ihrer genauen Oktavlage. Die Intonationstoleranz beträgt ±42 Cent. Uneindeutige Signale und instabile Tonhöhen lösen keine Wertung aus.

Das Lernprofil bewertet jede Intervallqualität getrennt nach Richtung (aufwärts und abwärts) sowie nach Tonstufen und melodischem Kontext. Eine Stufe gilt erst als sicher, wenn die neuen Inhalte ausreichend oft gespielt wurden, die untere Konfidenzgrenze der jüngsten Ersttreffer mindestens 85 % erreicht und jede neue Intervallrichtung zuverlässig sitzt – Wiederholungen per Taste zählen nur halb. Nach einem Fehler schaltet der Trainer zunächst auf eine vertraute, einfachere Aufgabe zurück und greift das verfehlte Intervall kurz danach erneut auf. Bei anhaltenden Schwierigkeiten sinkt der Anteil neuer Aufgaben, und bei Bedarf geht es zur Festigung eine Stufe zurück. Das Menü **Profil** ermöglicht den Export und Import als JSON. Audio wird vor Ort ausgewertet. Das gespeicherte Profil enthält Ergebnisse und Einstellungen.

Der Fortschrittsbalken zeigt den Fortschritt durch alle 16 Stufen. In der letzten Stufe kommen selten oder unsicher geübte Intervallrichtungen häufiger vor. Die Leiste ist bei 100 %, sobald Stufe 16 erreicht ist, jede Intervallrichtung mindestens fünfmal geübt wurde und im Mittel mindestens 95 % Ersttreffer vorliegen.

## Lokal starten und prüfen

Im Projektordner einen lokalen Webserver starten und `http://localhost:8000` im Browser öffnen.

```sh
python -m http.server 8000
```

Die Tests für Intervallbewertung, adaptive Aufgabenauswahl und Tonsignale laufen mit Node.js ohne zusätzliche Pakete.

```sh
node tests/check.mjs
```

Die Tonerkennung schätzt den Grundton mit [YIN](https://www.ee.columbia.edu/~dpwe/e6820/papers/deChevK02-yin.pdf). Bei einem schwachen Grundton helfen benachbarte Obertöne, die richtige Oktavlage zu bestimmen. Während der Wiedergabe misst die App, wann und wie stark der Referenzton am Mikrofon ankommt. Nach der Wiedergabe berücksichtigt sie den gemessenen Nachhall und nachklingende Instrumententöne, um neue Anschläge zu erkennen. Sobald ein Treffer feststeht, spielt sie den nächsten Zielton. Der Aufnahmeweg verwendet nach Möglichkeit [AudioWorklet](https://www.w3.org/TR/webaudio/). Browser ohne diesen Weg verwenden einen AnalyserNode. Mikrofonzugriff erfordert einen [sicheren Browserkontext](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia).
