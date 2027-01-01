# Klänge
und Tonerkennung

Vergleich mit der Klangerzeugung von Version 2026.12.31.6. Die vorläufige Auswahl für das Mikrofontraining in Version
2027.01.01 gilt jeweils für die diatonischen und chromatischen Kurse. „Automatisch“ spielt denselben Sinuston wie
die manuelle Wahl.

##
Was gemessen wurde

In 4.326 simulierten Versuchen liefen 2.748 richtige Antworten, 525 absichtlich falsche Töne und 1.053 Durchgänge ohne
Antwort durch die Erkennung. Die App erzeugte Fragetöne und vierstimmige Pads in einem OfflineAudioContext mit 48 kHz. Der
PitchTracker verarbeitete das simulierte Mikrofonsignal mit 12 kHz. Die Tests berücksichtigten die klangspezifische
Kalibrierung, die Freigabe der Erkennung und die Prüfung auf
überlappende Töne.

Pro Vergleich blieben Tonhöhen, Einsatzzeiten, simulierte Anschlagstärke, Raumreflexionen und Rauschen gleich. Die
Antworten waren synthetische, klavierähnliche Töne. Nur vollständig und in der richtigen Reihenfolge erkannte Folgen zählen
als Treffer. Eine Entscheidung vor dem Einsatz zählt als Fehler. Die Spalte „Ohne Antwort“ zählt jede Entscheidung trotz
Stille auf Spielerseite, auch eine
fälschliche Fehlermeldung.

Die Messwerte beschreiben diese Fälle. Die Versuche teilen sich Tonfolgen und Raummodelle. Unterschiede von einem Treffer
können Zufall sein. Für einzelne Geräte, Räume oder akustische Instrumente lässt sich daraus keine verlässliche
Trefferwahrscheinlichkeit ableiten.

## Ohne Pad

| Frageton | Einzeltöne | Paare | Dreierfolgen | Ohne Antwort |
| --- | ---: | ---: | ---: | ---: |
| Sinus | 67/67 | 39/40 | 46/52 | 1/54 |
| Klavier | 65/67 | 37/40 | 44/52 | 10/54 |
| Filz | 67/67 | 39/40 | 46/52 | 0/54 |
| E-Piano | 62/67 | 40/40 | 44/52 | 0/54 |
| Glocke | 65/67 | 39/40 | 46/52 | 0/54 |
| Holz (Marimba) | 67/67 | 40/40 | 46/52 | 0/54 |
| Harfe | 66/67 | 40/40 | 44/52 | 0/54 |
| Flötenorgel | 62/67 | 40/40 | 46/52 | 0/54 |

Beim Klavier entfielen acht der zehn unbegründeten Entscheidungen auf Einzeltöne, zwei auf Dreierfolgen. Der Sinus löste
bei starkem Echo einmal ohne Antwort aus, bei einer Dreierfolge mit gleichem Anfangs- und Endton. Alle acht Klänge
erkannten jeweils 24 von 24 absichtlich falschen
Tönen als falsch.

## Mit Pad

Treffer bei je 54 richtigen Antworten mit 70 % Lautstärke und 65 % Pad-Pegel. Die drei Spalten entsprechen den drei
auswählbaren Akkordklängen.

| Frageton | 80er Warm-Pad | Samt-Streicher | Warme Orgel |
| --- | ---: | ---: | ---: |
| Sinus | 48 | 45 | 49 |
| Klavier | 45 | 44 | 43 |
| Filz | 44 | 43 | 46 |
| E-Piano | 47 | 46 | 49 |
| Glocke | 44 | 41 | 46 |
| Holz (Marimba) | 43 | 40 | 44 |
| Harfe | 44 | 43 | 45 |
| Flötenorgel | 45 | 43 | 44 |

Für fünf Kombinationen kamen je 36 richtige Antworten bei 80 % Lautstärke und 95 % Pad-Pegel hinzu. Mit Sinus erreichten
das 80er Warm-Pad 79/90, die Samt-Streicher 76/90 und die Warme Orgel 81/90. Mit E-Piano erreichten das 80er Warm-Pad 76/90
und die Warme Orgel 80/90. Bei allen fünf Kombinationen blieb die Erkennung in je 33 Durchgängen ohne Antwort still. Mit
Sinus und Samt-Streichern erkannte sie 20/21 falsche Töne als falsch, bei den anderen vier
Kombinationen jeweils 21/21.

##
Vorläufige Auswahl

Ohne Pad bleiben je Länge die Klänge verfügbar, die mindestens so viele Treffer wie Sinus und höchstens ebenso viele
Entscheidungen ohne Antwort hatten. Der Akkordkurs mit stummem Pad verwendet die gemeinsame Auswahl für alle drei Längen.
Mit hörbarem Pad bleiben Sinus, das 80er Warm-Pad und die Warme Orgel verfügbar. Hier gilt die vorsichtige Auswahl auch bei
knappen Unterschieden.

Die App behält gespeicherte Vorlieben. Beim Wechsel in einen passenden Kurs oder zur Bildschirmklaviatur ohne Mikrofon
stehen sie wieder bereit. Der Browser-Test in `tests/browser.mjs` prüft die Umschaltung. Die akustischen Messreihen gehören
nicht zum automatischen
Oberflächentest.
