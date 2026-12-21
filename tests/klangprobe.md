# Klangprobe – Vergleich vom 21. Dezember 2026

Die 13 lokalen WAVs in `testsounds/` stammen aus der separaten `aufnahmetest.html`.
Die Dateien enthalten Mikrofon, Lautsprechersignal und ein zeitlich zugeordnetes
Aufgabenprotokoll. Sie bleiben lokal. Für die Reihenfolge zählt `createdAt` im WAV.

## Messung

```sh
node tests/klangprobe.mjs --holds
node tests/klangprobe.mjs --phase=9
```

Optional nimmt das Skript einzelne WAV-Pfade und gibt mit `--json` alle Entscheidungen
aus. Die Zeitwerte in `heard` sind Millisekunden ab Spielsignal. Bei reinen
Lautsprecheraufgaben beziehen sie sich auf den Beginn der Vorgabe.

Jede Aufgabe beginnt mit dem gemessenen Raumprofil und einem neuen Tracker. Zwischen
den Tönen derselben Antwort läuft die Erkennung durch. Bei Aufgaben ohne hörbare
Vorgabe gilt die Frage beim Spielen bereits als beendet. Die erste falsche Note,
eine automatische Wiederholung oder ein fehlender Ton machen die Aufgabe erfolglos.
Auch bei drei Tönen zählt eine vollständige Folge als ein Treffer.

Die Sollfolge ist die Spielanweisung. Es gibt keine unabhängige MIDI-Spur.
Der Test kann Verspieler und Erkennungsfehler daher nicht sicher auseinanderhalten.
Ein Wechsel zwischen aufeinanderfolgenden Fragen im laufenden Trainer ist ein
eigener Testfall. Die zweite Messung verschiebt nur den Start des Analyserasters
um einen halben Schritt und verwendet dieselben Aufnahmen.

## Vollständige Aufgaben im ersten Versuch

| Auswahl | Vorher (94fb771) | Mit neuer Erkennung |
| --- | ---: | ---: |
| Alle regulären Aufgaben | 601/728 | 691/728 |
| Alle regulären Aufgaben, 9 ms versetzt | 607/728 | 691/728 |
| Einzeltöne | 177/182 | 177/182 |
| e′ → f′, genau zwei Töne | 123/156 | 152/156 |
| Schnelle Paare | 58/104 | 92/104 |
| Davon e′ → e′ | 0/13 | 11/13 |
| Nachspielen mit Lautsprecher | 76/91 | 89/91 |
| Davon ThinkPhone | 57/63 | 63/63 |
| Chromebook, Roland bei 60 cm | 140/168 | 163/168 |
| Chromebook, Roland sehr leise bei 140 cm | 25/56 | 40/56 |
| ThinkPhone, Roland | 244/280 | 275/280 |
| ThinkPhone, echte Gitarre | 41/56 | 47/56 |
| ThinkPhone, Steinberg | 151/168 | 166/168 |

Die Zeilen überlappen sich. Beide Versionen lösten bei 65 reinen Lautsprecherproben
und 36 stummen Tastentests kein Urteil aus. Keine der 65 bewusst abweichenden oder
unvollständigen Antworten wurde als vollständig richtig gewertet. Beim zusätzlichen
Test mit nur einem gespielten Ton und einer erwarteten Wiederholung lieferten beide
Versionen in 2 von 177 Fällen nach einem passenden ersten Treffer einen weiteren
Treffer. Bei einem davon lag der erste Treffer schon vor dem Spielsignal.

## Grenzen

Die Aufnahmen wurden auch zur Entwicklung verwendet. Die Zahlen sind kein Nachweis
einer Fehlerquote pro Ton auf neuen Geräten. Der Nord Stage 2 war nicht vertreten.
Die Sekunde zwischen den Anschlägen wurde teils als Pause gespielt. Der Roland
hatte kein Haltepedal. Die Pedalaufgaben zählen als Tonfolgen und erlauben keinen
kontrollierten Vergleich der Pedalwirkung. Für die nächste Prüfung sind vor allem
eine neue freie Spielrunde, eine leise Quelle in größerem Abstand und echte
Gitarrensaiten mit hörbarem Loslassen interessant.
