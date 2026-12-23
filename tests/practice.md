# Tonerkennung am Instrument

## Was als Treffer zählt

Eine Aufgabe zählt, wenn alle geforderten Töne der ersten Antwort in der richtigen Reihenfolge erkannt wurden. Ein fehlender Ton, eine Wiederholung und ein als falsch gewerteter Ton sind verschiedene Ausgänge. Die Mikrofonanalyse schätzt den gespielten Ton. Erst danach vergleicht die Bewertung ihn mit der Aufgabe.

Die Aufnahmen bleiben lokal. Für die folgenden Befehle im Projektordner werden Node.js und die WAV-Dateien in `testsounds/` oder `debugging/` benötigt. Die Tests verändern die Dateien nicht.

## Praxistest

```sh
node tests/practice.mjs
node tests/practice.mjs --stress
```

Der erste Lauf prüft die Klangproben und die markierten Problemfälle gemeinsam. Mit `--issues-only` lassen sich die Problemfälle einzeln prüfen. Die 15 Zuordnungen in `tests/practice.mjs` stammen aus der [Auswertung der Mikrofonspuren](../debugging/erste/Auswertung-2026-12-22.md). Die früheren Formularangaben wurden dabei nicht als verlässliche Kennzeichnung behandelt. Bei fünf weiteren Aufnahmen fehlt eine eindeutige beanstandete Antwort. Der Test zählt sie separat.

Jeder markierte Fall läuft mit 18 Positionen des Analysefensters von −9 bis +8 ms. Die Aufnahme bleibt dabei identisch. Der gespeicherte Pegel des Pilotsignals stammt jeweils vom nächstgelegenen ursprünglichen Messzeitpunkt. Vor dem Ausschnitt liegende Nachklänge und Zustände lassen sich nur teilweise rekonstruieren.

Der ausführliche Lauf prüft zusätzlich folgende Situationen.

- Alle Klangproben mit 9 ms Zeitversatz.
- Halber Mikrofonpegel mit reproduzierbarem Rauschen und zusätzlichem Lautsprecherecho nach 89 ms.
- Überlagerte Einzeltöne desselben Instruments mit 170, 280 und 450 ms Abstand. Der erste Ton klingt weiter, während der zweite einsetzt. Jeweils eine Variante spielt absichtlich einen anderen zweiten Ton. Diese Mischung kann man mit `--overlap-only` separat prüfen.

Bei den Klangproben stammt die Sollfolge aus der Spielanweisung. Ohne eine unabhängige Tastenspur lässt sich ein Verspieler nicht immer von einem Erkennungsfehler unterscheiden. Ein ausgelassenes oder abweichendes Spiel darf nie als richtige vollständige Antwort durchgehen. Lautsprechervorgaben und stumme Tasten allein dürfen keine Antwort auslösen. Auch die Zahl falscher Wertungen und fehlender Töne muss beim Vergleich berücksichtigt werden.

## Neuronales Netz

```sh
node tests/online-amt.mjs --compare
node tests/online-amt.mjs --compare --all
```

Der erste Befehl vergleicht alle Aufgaben mit hörbarer Vorgabe sowie die Kontrollen für Lautsprecher, abweichende und unvollständige Antworten. Der zweite bezieht auch die übrigen Klangproben ein. Für einen kürzeren Test können einzelne WAV-Pfade ergänzt werden.

Alle Varianten erhalten die gleiche Mikrofonaufnahme. Das Netz allein verwendet das bisherige Auswertefenster ab 128 ms nach dem Spielsignal und fasst gleichzeitige Obertöne zusammen. Die kombinierte Auswertung verwendet die Prüfregeln des Trainers, einschließlich der Kontrolle einzelner Anschläge im Spektrum. Mehrere gleichzeitig gemeldete Tonhöhen dürfen keine Korrektur auslösen. Der Test simuliert die Zustellung der Netzblöcke zum nächsten Analyseschritt. Die tatsächliche Verzögerung und mögliche Aussetzer auf dem Telefon können abweichen.

## Messstand vom 23. Dezember 2026

| Prüfung | Vollständig | Als falsch gewertet |
|---|---:|---:|
| 13 ursprüngliche Klangproben | 698/728 | 9 |
| Dieselben Proben, 9 ms versetzt | 697/728 | 8 |
| Leiser, mit Rauschen und zusätzlichem Echo | 689/728 | 7 |
| Zwei Einzeltöne, Abstand 170 ms | 45/52 | 0 |
| Zwei Einzeltöne, Abstand 280 ms | 50/52 | 0 |
| Zwei Einzeltöne, Abstand 450 ms | 51/52 | 0 |

Der Rest umfasst fehlende Töne und Wiederholungen. In der ursprünglichen Messung erreichten die drei Roland-Klavieraufnahmen am ThinkPhone zusammen 167/168. Der sehr leise Roland am Chromebook aus 140 cm Abstand erreichte 40/56, die echte Gitarre 49/56. In jeder der drei Varianten blieben alle 65 absichtlich abweichenden oder unvollständigen Antworten ohne volle Anerkennung. Die 101 Lautsprecher- und stummen Tastenkontrollen lösten keine Antwort aus. Auch die 156 absichtlich abweichenden Mischungen wurden nie als vollständig richtig gewertet.

Bei den markierten Problemfällen waren 15 von 15 Antworten beim aufgezeichneten Zeitversatz vollständig. Über alle Zeitversätze fehlten bei 11 von 270 Durchläufen Töne, bei den übrigen 259 stimmte die erkannte Folge mit der Auswertung der Aufnahme überein. Kein Durchlauf lieferte eine abweichende Tonhöhe. Die elf unvollständigen Durchläufe verteilen sich auf die Aufnahmen von 20:28:30 und 20:46:27 UTC.

Beim Netzvergleich während der Entwicklung erreichten die klassische und die kombinierte Variante jeweils 89/91, das Netz allein 64/91. Jeweils dieselben sieben regulären Aufgaben pro Aufnahme hatten eine hörbare Vorgabe. Die Netzprüfung änderte zweimal den Ablauf, ohne die Zahl vollständiger Aufgaben zu erhöhen. Die anschließende Korrektur für einen rasch abfallenden Grundton ist in der obigen Tabelle enthalten. Die Messwerte stammen aus Entwicklungsdaten und erlauben keine Schätzung der Trefferquote auf unbekannten Geräten.

## Vergleich vom 23. Dezember 2026 mit 04f887b

`node tests/new-issues.mjs --stress` prüft 20 Versuche aus den 17 WAVs unter `debugging/neu`. Die Tonfolgen wurden aus Frequenzspitzen, Obertönen und zeitlichem Verlauf abgeleitet. MIDI fehlt. Drei Versuche enthalten vermutlich eine tatsächlich abweichende Taste. Eine richtige Erkennung dieser Abweichung zählt als Erfolg. Bei 16-11-49 und 16-12-38 folgt auf eine richtige Antwort die umgekehrte Tonfolge. Die Aufnahme belegt dort keinen Wertungsfehler.

| Test | Vorher | Nachher |
|---|---:|---:|
| Neue Versuche, ursprünglicher Zeitversatz | 5/20 | 20/20 |
| Neue Versuche, 18 Zeitversätze | 154/360 | 348/360 |
| Alte Diagnosefälle, 18 Zeitversätze | 259/270 | 263/270 |
| Klangproben | 698/728 | 700/728 |
| Klangproben mit 9 ms Versatz | 697/728 | 700/728 |
| Leiser mit Rauschen und Echo | 689/728 | 693/728 |
| Zwei überlappende Anschläge | 146/156 | 146/156 |
| Erster Anschlag während der Wiedergabe | 156/182 | 158/182 |
| Dabei falsche Taste akzeptiert | 1/182 | 0/182 |

`node tests/practice.mjs --stress --workers=4` prüft auch die zeitlich überlappenden Korrekturen. Dafür mischt der Test Einzelanschläge 90, 210 und bei Tonpaaren auch 330 ms nach dem geschätzten akustischen Beginn in die Lautsprecheraufnahme desselben Geräts. Geprüft wird der erste Ton. Ein zusätzlicher erkannter Ton gilt als Fehler. `--corrections-only` isoliert diesen Test. `practice-baseline.json` enthält die zuvor ungelösten Aufgaben pro Aufnahme und Variante. Jede zuvor gelöste reguläre Aufgabe und jeder zuvor erkannte Korrektureinsatz muss weiter gelingen. Mit `--detail` lassen sich Ergebnisse einzeln vergleichen.

Die neuen Aufnahmen sind Entwicklungsdaten. Die Offline-Wiedergabe rekonstruiert weder den vollständigen vorherigen Hall noch den zeitlichen Ablauf des neuronalen Netzes. Bei 16-11-33, 16-33-02 und 16-34-26 weicht die Tonhöhe in zusammen elf Zeitvarianten ab. Bei 16-30-03 bleibt eine Variante unvollständig. Für weitere Arbeiten zuerst diese Fälle und die 24 verpassten Korrektureinsätze prüfen. Unabhängige Live-Aufnahmen sind zur Beurteilung der Übertragbarkeit nötig.

## Fehler mit einem Klick melden

In den Einstellungen „Fehleraufnahme im Mikrofontraining aktivieren“ einschalten. Der Browser merkt sich die Einstellung auf diesem Gerät. Im Training direkt nach einer auffälligen Wertung oder Wiederholung auf „Fehler melden“ tippen. Jeder Klick startet einen eigenen lokalen WAV-Download. Das Häkchen zeigt den Start an. Es gibt kein Formular. Das Training und die Aufnahme laufen weiter. Eine Pause leert den Puffer.

Die WAV enthält die Mikrofonspur und die Vorgabetöne für die letzten drei vorgespielten Töne, höchstens 30 Sekunden. Im JSON-Abschnitt `JMET` stehen die Audioeinstellungen, die Zeitpunkte, die Messungen und die Entscheidungen der App. Ab Version 2 dokumentiert `state` die Anzeige, den Stand der Aufgabe und den Status des neuronalen Netzes zum Klickzeitpunkt. `trigger` beschreibt die Antwort, die zur aktuellen automatischen Wiedergabe geführt hat. `retry` folgt einer als falsch gewerteten Antwort. Bei `recovery` hat die App ohne Fehlerwertung wiederholt. `trigger.cause` unterscheidet den unbewerteten Startton, einen möglicherweise verpassten ersten Ton und eine vom Netz ausgelöste Wiederholung. Eine manuelle Wiederholung hat den Grund `repeat`.

Die Zuordnung unter `issue` ist ein automatischer Vorschlag. Bei der Analyse die tatsächlichen Anschläge mit `notes`, `events` und `frames` vergleichen. Bei sehr schneller Wiederholung kann die ursprüngliche Vorgabe bereits außerhalb des Ausschnitts liegen (`issue.index` ist dann null). `trigger.inClip` zeigt, ob der Entscheidungszeitpunkt noch in der Aufnahme liegt. Die Datei enthält keinen vom Spieler bestätigten Fehlergrund.

## MIDI als unabhängige Referenz

In den Einstellungen zuerst die Fehleraufnahme einschalten. Bei angeschlossenem Instrument optional „MIDI-Tasten zum Vergleich aufnehmen“ aktivieren, den Browserzugriff erlauben und den MIDI-Eingang wählen. Die Tasten steuern die Bewertung nicht. Auch nach dem Download werden weitere Anschläge im laufenden Training erfasst. Der WAV-Export enthält unter `meta.midi` die Anschläge und das Loslassen innerhalb des Ausschnitts, jeweils mit MIDI-Note, Kanal, Anschlagstärke und Zeitversatz in Sekunden. Das Mikrofon kann gegenüber der Taste verzögert sein.

```sh
node tests/replay-issues.mjs
```

Dieser Befehl zeigt die protokollierte Entscheidung, die erneute Mikrofonanalyse und gegebenenfalls die MIDI-Anschläge. Neue Aufnahmen sollten zunächst unabhängig von den Entwicklungsaufnahmen geprüft werden. Einen Teil neuer Spielrunden bis zur abschließenden Prüfung zurückzuhalten hilft dabei, die Übertragbarkeit auf weitere Instrumente zu beurteilen.
