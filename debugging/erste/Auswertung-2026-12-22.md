# Roland Stage Piano und ThinkPhone, 22. Dezember 2026

In 15 der 20 Ausschnitte hat die damalige Erkennung eine plausible Zweitonantwort abgelehnt, wiederholt oder unvollständig erfasst. Beim erneuten Durchlauf erkennt die geänderte Tonerkennung in diesen 15 Fällen beide Töne. Die Auswahl besteht aus markierten Problemfällen. Daraus lässt sich keine allgemeine Trefferquote ableiten.

## Was im Signal auffällt

Bei fünf Antworten auf **h′** meldete die App **h**, also eine Oktave zu tief. Im Mikrofon sind um 494 und 988 Hz stabile Linien zu sehen. Der zweite Teilton ist oft lauter als der Grundton. Beim Anschlag kommt kurz viel Energie im Bereich um 230 bis 250 Hz hinzu. Das ergibt für den bisherigen Detektor einen plausiblen tieferen Grundton. Die Aufnahme allein klärt nicht, ob der tiefe Anteil von der Tastaturmechanik, dem Raum oder einem anderen Geräusch stammt.

Bei weiteren Aufgaben war der erste Ton noch zu hören, als der zweite einsetzte. Beispielsweise enthält die Aufnahme von 20-48-13 nach dem d′ ein deutliches a′ bei 440 Hz. Die direkte Schätzung fand das a′, die nachfolgende Filterung verwarf es mehrfach. Die neue Prüfung vergleicht den Pegel einzelner Frequenzen vor und nach dem Anschlag und prüft, ob Grundton und Obertöne zusammenpassen. Die Lösung der Aufgabe geht in diese Prüfung nicht ein.

## Einzelbefunde

Die Uhrzeiten entsprechen den UTC-Zeitstempeln in den Dateinamen. Die gestrichenen Töne sind deutsch benannt. Das kleine h hat MIDI-Nummer 59, h′ die Nummer 71 und c″ die Nummer 72. Die Tabelle bezieht sich auf die Antwort, die im Mikrofon zu hören ist. Beim Markieren lief oft schon die nächste Vorgabe.

| Datei, UTC | Vorgabe | Ursprünglicher Verlauf | Neuer Durchlauf ohne Netz |
|---|---|---|---|
| 20-26-12 | c″ → h′ | c″ blieb in der Ausklingphase der Vorgabe unbestätigt | beide Töne |
| 20-27-53 | h′ → c″ | h statt h′, Netz meldete ebenfalls h | beide Töne |
| 20-28-30 | a′ → g′ | kurzes g′ neben dem ausklingenden a′, unsicherer als die anderen Fälle | beide Töne |
| 20-29-07 | h′ → a′ | h statt h′ | beide Töne |
| 20-31-03 | h′ → g′ | h statt h′, Netz meldete ebenfalls h | beide Töne |
| 20-41-07 | h → e′ | richtige Antwort, danach e′ → h in umgekehrter Reihenfolge | beide Töne, früherer Fehler nicht im Ausschnitt |
| 20-42-55 | g′ → c″ | das Netz bestätigte c″ erst nach einem weiteren Anschlag bei 1,76 s | c″ bereits beim ersten Anschlag bei 0,84 s erkannt |
| 20-43-57 | g′ | nur rund 0,15 Sekunden, keine auswertbare Antwort | offen |
| 20-45-28 | h′ → c″ | erst c″ stabil erkannt, neutrale Wiederholung | beide Töne |
| 20-45-51 | h′ → g′ | erst g′ stabil erkannt, neutrale Wiederholung | beide Töne |
| 20-46-27 | h′ → c″ | h statt h′ | beide Töne |
| 20-48-13 | d′ → a′ | a′ trotz stabiler Frequenz verworfen | beide Töne |
| 20-49-08 | d′ → g | g und dessen Obertöne nicht stabil zugeordnet | beide Töne |
| 20-49-39 | a → e′ | beim Zusammenklang eine Oktave unter dem kleinen a gewertet | beide Töne |
| 20-51-11 | e′ → a′ | richtige Antwort, danach a′ → e′ in umgekehrter Reihenfolge | beide Töne, früherer Fehler nicht im Ausschnitt |
| 20-51-54 | c′ → f | f deutlich, kein sicher abgrenzbarer eigener c′-Anschlag | nur f |
| 20-53-13 | a → g | Detektor wechselte zwischen g und g′ | beide Töne |
| 20-53-56 | a′ → e″ | sehr leises e″ unter einem lauteren Störgeräusch | beide Töne |
| 20-54-22 | h′ → f′ | erst f′ stabil erkannt, neutrale Wiederholung | beide Töne |
| 20-54-39 | h′ → f′ | h statt h′ | beide Töne |

Die beschriebene Sexte **f′ → a** kommt unter den rekonstruierbaren Vorgaben nicht vor. Die beiden letzten Ausschnitte enthalten h′ → f′.

## Was das neuronale Netz entschieden hat

Sechs Dateien enthalten ein Ereignis der Netzprüfung. Fünfmal blieb die ursprüngliche Entscheidung bestehen (`original`). Einmal ergänzte das Netz c″ (`supported`). Keine der sechs protokollierten Prüfungen löste selbst eine Wiederholung aus. Die damalige Anzeige zählte auch Wartezeiten für eine Zweitprüfung. Aus einer fehlenden Prüfung lässt sich nicht schließen, dass das Netz ausgeschaltet war. Künftige Fehlerberichte protokollieren den aktiven Zustand und die tatsächlich übernommene Antwort.

## Nachvollziehen

Die Untersuchung verwendet den linken Mikrofonkanal, den rechten Vorgabekanal und die zeitlich zugeordneten Messwerte. Vorausgewählte Fehlerarten und Zielnoten sind keine verlässlichen Angaben zum gespielten Ton. Der Befehl `node tests/replay-issues.mjs` im Projektordner zeigt die Vorgabe, die ursprünglich erkannten MIDI-Töne in eckigen Klammern und die neu erkannten Töne. Mit `node tests/replay-issues.mjs debugging 4` lassen sich beispielsweise die Messwerte für 20-31-03 anzeigen.

Der Nachtest nutzt das gespeicherte Lautsprecherprofil und die Mikrofonspur. Er berücksichtigt die Zeit bis zur geschätzten Ankunft der nächsten Vorgabe am Mikrofon. Frühere Nachklänge, der vollständige Zustand des Live-Detektors und das separate Eingangssignal des Netzes fehlen. Das Ergebnis gilt für diese Ausschnitte. Einen erneuten Test am Instrument kann es nicht ersetzen.
