# Intervalltrainer

[Online spielen](https://phalincirachel.github.io/intervalltrainer/)

Ein diatonischer Gehörtrainer für Mikrofon und Kopfhörer oder Lautsprecher. Die App besteht aus einer eigenständigen `index.html` und läuft ohne Build, Anmeldung oder Server für Trainingsdaten.

## Spiel

Jedes Training beginnt mit C4, dem mittleren C. Die Tonfolge läuft in Fünferrunden zwischen A2 und E5 weiter. In 16 Levels kommen schrittweise größere diatonische Intervalle bis zur Dezime hinzu. Jede Intervallgröße wird mit ihren diatonischen Varianten freigeschaltet. Mit der Terz kommen die kleine und die große Terz hinzu. Weitere Levels festigen die bereits eingeführten Intervalle in beiden Richtungen. Nach einem falschen Ton wiederholt die App die Aufgabe. Der Kreis hält die erste nötige Wiederholung fest. Die Runde zählt den Ton als abgeschlossen, sobald er richtig nachgespielt wurde.

Bei jeder Aufgabe zählt die vorgespielte Tonhöhe in ihrer genauen Oktavlage. Die Intonationstoleranz beträgt ±42 Cent. Uneindeutige Signale und instabile Tonhöhen lösen keine Wertung aus.

Das Lernprofil wirkt über vier Ebenen auf die Aufgabenauswahl. Es erfasst die Intervallqualität, die Richtung, die Tonstufen und den vorhergehenden Ton. Selten gehörte Varianten übernehmen ihren Startwert aus den häufigeren Beobachtungen. Die App vereinfacht eine Runde nach einem Fehler und zieht sichere Ersttreffer bei schwierigeren Aufgaben für schnellere Stufenwechsel heran. Das Menü **Profil** ermöglicht den Export und Import als JSON. Audio wird vor Ort ausgewertet. Das gespeicherte Profil enthält Ergebnisse und Einstellungen.

Der Fortschrittsbalken verbindet das erreichte Level mit der Übungsbreite und den jüngsten Ersttreffern je Intervallqualität. Im letzten Level kommen selten geübte Intervalle häufiger vor. Die Leiste ist bei mindestens 95 % Ersttreffern im Mittel über alle Intervallqualitäten voll, sobald Level 16 erreicht ist und mindestens drei Erstversuche je Intervallqualität vorliegen.

## Lokal starten und prüfen

Im Projektordner einen lokalen Webserver starten und `http://localhost:8000` im Browser öffnen.

```sh
python -m http.server 8000
```

Die Tests für Intervallbewertung, adaptive Aufgabenauswahl und Tonsignale laufen mit Node.js ohne zusätzliche Pakete.

```sh
node tests/check.mjs
```

Die Tonerkennung schätzt den Grundton mit [YIN](https://www.ee.columbia.edu/~dpwe/e6820/papers/deChevK02-yin.pdf) und prüft Kandidaten zusätzlich anhand von Teiltönen. Während des Spiels hält sie kurz die gemessenen Teiltöne der zuletzt erkannten Eingabetöne im Arbeitsspeicher. Für die nächste Antwort schätzt sie deren Nachklang zusammen mit dem Echo des vorgespielten Tons. Sie prüft anhand spektraler Änderungen, zu welcher Tonhöhe ein neuer Anschlag gehört. Sobald ein Treffer feststeht, setzt sie den nächsten Zielton an. Der Aufnahmeweg verwendet nach Möglichkeit [AudioWorklet](https://www.w3.org/TR/webaudio/). Browser ohne diesen Weg verwenden einen AnalyserNode. Mikrofonzugriff erfordert einen [sicheren Browserkontext](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia).
