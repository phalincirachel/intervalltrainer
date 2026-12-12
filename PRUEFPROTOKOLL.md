# Prüfprotokoll zum Intervalltrainer

## Nach der Umsetzung

Die Prüfungen liefen während der Entwicklung. Nach einzelnen Korrekturen wurden gezielt die betroffenen Fälle erneut geprüft.

| Bereich | Ergebnis |
| --- | --- |
| Lernmodell | Fehlerfreie Durchläufe bis zum Abschluss, Aufgabenfolgen mit festen Zufallswerten, getrennte Intervallqualitäten, eingeschränkter Tonraum, Zeitfilter und Profilübernahme überprüft. Beim Verkleinern und anschließenden Erweitern des Tonraums bleiben die einzelnen Lagen erhalten. |
| Tonerkennung | Im letzten vollständigen Durchlauf bestanden 196 von 196 Einzelkonstellationen, 12 von 12 frühen leisen Stimmen und 27 von 32 Trainingsfolgen. Die fünf übrigen Fälle betrafen verzerrten Nachhall. Nach der Korrektur blieben die zusätzlichen Wertungen in der gezielten Simulation aus. Auch die separat geprüfte leise Antwort e′ über einem nachklingenden g′ gelang. |
| Kalibrierung | Die drei automatisierten Prüfungen zu Segmentierung, vollständiger Analyse und kurzen Messungen bestanden. Das Zeitlimit der Analyse schließt die Aufnahmezeit aus. Die Kurzprüfung darf keine Einstellungen ersetzen. |
| Browser | Chrome mit simuliertem Mikrofon, AudioWorklet, AnalyserNode, Kalibrierungs-Worker, Erststart und Ringbedienung bei 360 und 1280 Pixeln Breite geprüft. Für frühe überlappende Sinustöne im Spieltest war der optionale Raum-Echofilter aktiv. |

**Offen bleibt der Vergleich am Instrument.** Es lagen keine lokalen Diagnoseaufnahmen von Android und Chromebook vor. Für die Gleichwertigkeit einer kurzen Kalibrierung fehlen die unabhängigen Vergleichsaufnahmen aus Abschnitt 6.3 des [Plans](UMSETZUNGSPLAN.md). Auch das Ziel von 30 Sekunden für die gesamte Kurzprüfung ist auf dem Zielgerät noch offen.

## Ausgangsmessung

Ausgangsstand `acc38d6`, 12. Dezember 2026, Windows, Node.js v24.12.0. Die Messungen betreffen die unveränderte App. Ergänzende Simulationen liefen im Arbeitsspeicher. Dieses Protokoll enthält auch die Angaben, mit denen sich die Fälle als Tests in den [Ausführungsplan](UMSETZUNGSPLAN.md) übernehmen lassen.

## Vorhandene Tests

| Aufruf oder Gruppe | Bestanden | Fehlgeschlagen | Beobachtung |
|---|---:|---:|---|
| `node tests/check.mjs` | 28 | 5 | Alle fünf Fehler betreffen Audio. Ein zweiter Lauf bestätigte sie. |
| `node tests/audio-matrix.mjs` · Tonhöhenerkennung | 158 | 10 | Zeitüberschreitungen und ausgebliebene Antworten, auch bei korrekten frühen Tönen |
| dieselbe Matrix · Training und Folgeaufgaben | 27 | 5 | Echo bei übersteuertem Lautsprecher, wiederholte falsche Töne nach Loslassen |
| dieselbe Matrix · frühe leise Stimme | 10 | 2 | MIDI 64 bei 44,1 und 48 kHz, Beginn 27 ms nach der Vorgabe |
| `node tests/testsuite.mjs` | 1 | 1 | Aufteilung der Tonleiter bestanden, Optimierung 63,17 statt mindestens 80 Punkte |

Damit bestanden 195 von 212 Fällen der Audiomatrix. Die ungewöhnliche Zahl der Fehler gehört zum Ausgangsstand. In [check.mjs](tests/check.mjs) beginnen die betroffenen Tests an den Zeilen 382, 513, 563, 596 und 863. Sie prüfen Mehrfachwertung einer Taste, verzerrtes Echo, rasche Halbtonwechsel, ausklingendes g′ bei Vorgabe e′ und unter anderem ein echtes g′ über ausklingendem c′. Beim Halbtonwechsel 64 → 65 war die Ergebnisliste leer. Der Testname allein verrät die Fehlerrichtung hier nicht.

Die Simulationen prüfen mögliche Ursachen. Sie erlauben keine Aussage darüber, wie häufig der Fehler bei einem bestimmten Schüler auftritt. Im Projekt lagen zwei JSON-Berichte, aber keine passenden Rohaufnahmen im WAV-Format. Die Browser- und Geräteabnahme bleibt Teil der späteren Umsetzung.

## Versuch A · Wie genau kehrt eine verfehlte Quarte zurück?

Die Skriptblöcke aus [index.html](index.html) wie in `tests/check.mjs` über Node `vm` laden. Je Durchgang ein frisches Profil und `Training(profile, randomSource(seed))` verwenden. Die 100 Startwerte sind 1 bis 100. Im ersten Durchlauf jede Aufgabe mit `submit(Zielton, 0.1, 0.5)` lösen. Einzige Ausnahme ist die erste Quarte in Stufe 7. Dort unmittelbar vorher einmal `submit(Zielton + 1, 0.12, 0.5)` aufrufen. Sobald `review` gesetzt ist, `nextRound()` aufrufen. Ab der nächsten eigenständigen Aufgabe zählen. Das sofort wieder vorgespielte Ziel nach dem Fehler zählt nicht als neue Aufgabe.

| Beobachtung | Verläufe von 100 |
|---|---:|
| Gleiche Qualität und Richtung in den nächsten fünf Aufgaben | 100 |
| Exakt derselbe Ausgangs- und Zielton in den nächsten fünf Aufgaben | 0 |
| Dasselbe geordnete MIDI-Paar in den nächsten zehn Aufgaben | 36 |
| Dasselbe geordnete MIDI-Paar in den nächsten zwölf Aufgaben | 47 |

Beim Startwert 1 wurde c′ → f′ verfehlt. Es folgte f′ → e′ → a′. Damit hatte der bisherige Planer durch e′ → a′ bereits eine reine Quarte aufwärts geliefert. c′ → f′ selbst kam erst in der zwölften Folgeaufgabe zurück. 69 der 100 Verläufe begannen die Quartübung mit g → c′. Die Stichprobe beschreibt also konkrete Folgen des jetzigen Planers und ist keine gleichmäßige Stichprobe aller Quarten.

Im zweiten Durchlauf dieselben Startwerte verwenden, diesmal durchgehend richtig antworten. In Stufe 11 nur die tatsächlich gestellten Sexten zählen. In allen Verläufen kamen beide Qualitäten vor. In 47 erschien die zweite Qualität schon bei der zweiten Sexte, in 90 spätestens bei der vierten und in einem erst bei der achten. Das erklärt, warum sich eine gemeinsame Freigabe mitunter wie eine getrennte Einführung anfühlt.

### Gegenprobe für den vorgeschlagenen Lehrgang

Für f bis c‴ und für den bisherigen Bereich A bis e″ habe ich die im Plan vorgesehenen Tonpaare mit `makeScale` und `makeInterval` im Arbeitsspeicher aufgezählt. Dabei wurden alle gerichteten Paare verschiedener Töne bis zur Dezime nach Stufenbereich und Lernziel gefiltert. Das prüft die verfügbaren Aufgaben. Die spätere Auswahl und die Dauer bis zum Aufstieg müssen noch separat getestet werden.

| Lernziel | Erreichbare gerichtete Paare | Folgerung |
|---|---:|---|
| Stufe 3, Dreiklangsterzen | 4 | Je Qualität und Richtung gibt es genau ein Paar. |
| Stufe 7, Quarten | 16 | Sieben reine und eine übermäßige Quarte je Richtung. |
| Stufe 8, Quinten | 14 | Sechs reine und eine verminderte Quinte je Richtung. |
| Stufe 11, Sexten | 28 im neuen, 24 im bisherigen Bereich | Beide Qualitäten können in mehreren Lagen erklingen. |
| Stufe 16, gesamte Mischung | je 252 | In beiden Bereichen gibt es 34 Kombinationen aus Qualität und Richtung. Die seltensten haben nur zwei Lagen pro Richtung. |

Eine feste Forderung nach drei verschiedenen Positionen für jede Qualität und Richtung würde selbst perfekten Spielern den Aufstieg versperren. Die Anzahl muss aus dem tatsächlich erreichbaren Vorrat folgen.

## Versuch B · Dasselbe kurze e′ zweimal spielen

Als Grundlage dient `simulateCue` im letzten Test von [check.mjs](tests/check.mjs). Die Testfunktion wie folgt für den Vergleich verwenden.

1. Das Modell für den verzerrenden Lautsprecher mit vier verzögerten Signalanteilen bei 160, 220, 310 und 410 ms beibehalten. 48 kHz Aufnahme, 12 kHz Analyse, Lautsprecherverstärkung 0,35, vorherige Einmessung über die drei Stütztöne. Die aktuelle `DEFAULT_PREFERENCES` auf den Tracker anwenden. `strictEcho` ist aus, der Piloton aktiv.
2. Die reine Vorgabe für MIDI 64 beginnt bei 0,12 s und dauert 0,32 s. Den Helfer `piano(64, start, 0.075, t)` aus demselben Test verwenden. Zum Loslassen das Signal mit `exp(-max(0, t - start - Haltedauer) / 0.035)` multiplizieren. Bei zwei Anschlägen beide Signale addieren. Die Hauptmessung verwendet 0,18 s Haltedauer.
3. Für jedes Zeitfenster `PitchTracker.process` mit eigener Spur einschließlich `sources: []` ausführen. Ab `responseAt` das echte `responseDecision` mit MIDI 64, gemessener Tonhöhe, Stabilitätszeit, `strongAttack` und Standardpräferenzen aufrufen. Die vereinfachten festen 60/110 ms des Testhelfers hierfür ersetzen. Die erste eindeutige Entscheidung bis zum Simulationsende bei 1,75 s protokollieren.
4. Dieselben Fälle als Gegenprobe ohne Lautsprecheranteil im Mikrofon und mit `speakerProfile.mode` auf `headphones` rechnen. Dieses Szenario bildet ideale Trennung ab. Es ändert zwei Bedingungen gemeinsam und isoliert daher keinen einzelnen Schwellwert.

| Anschläge ab Beginn der Vorgabe | Verzögerter Lautsprecher | Simulierte Kopfhörer |
|---|---|---|
| keine | keine Wertung | keine Wertung |
| einmal nach 220 ms | keine Wertung | richtig nach 87 ms |
| nach 220 und 820 ms | erste Wertung 117 ms nach dem zweiten Anschlag | erste Wertung 87 ms nach dem ersten Anschlag |
| nur nach 820 ms | richtig nach 117 ms | richtig nach 81 ms |

Von 0,34 bis vor 0,85 s verzeichnete der frühe Einzelanschlag mit Lautsprecher sechsmal `speaker-cue` und 22-mal `no-attack`. Ohne Spieler waren es dreimal bzw. 25-mal. Auch bei 110, 280 und 450 ms Haltedauer blieb der einzelne frühe Anschlag ohne Wertung. Bei 900 ms wurde er nach rund 951 ms erkannt. Diese Spur passt zur späten Prüfung eines noch klingenden Tons. Sie belegt keine allgemeine Mindesthaltedauer.

Im nächsten Test die beiden Faktoren getrennt variieren, die Grenzen des Zeitfensters in kleineren Schritten abtasten und nach der ersten Entscheidung weiterlaufen lassen, um Doppelwertungen zu erkennen. Für einen realen Vergleich kurze und gehaltene Antworten jeweils früh und spät spielen, mit und ohne vorher klingende Saite. In der lokalen Diagnose die erwarteten Anschläge zusätzlich markieren. Ein verpasster Ton fehlt naturgemäß in einer Liste ausschließlich erkannter Antworten.

## Versuch C · Wo die Kalibrierung Zeit verliert

`buildPhase1Plan()` erzeugt 24 Ereignisse über 30,97 s, darunter 22 einzelne Testtöne. Darauf folgen je 15 Töne legato und staccato. Die Oberfläche wählt standardmäßig 240 Sekunden Suchzeit. Der Node-Test verwendet einen eigenen Wert von 30 Sekunden.

| Abschnitt des synthetischen Testlaufs | Endzeit | Abschnittsdauer |
|---|---:|---:|
| Aufteilung, Akustik und Standardmessung | 15,0 s | 15,0 s |
| Vorauswahl mit 16 Varianten | 77,3 s | 62,3 s |
| Vollprüfung zweier Kandidaten | 148,7 s | 71,4 s |
| Robustheitsprüfung | 162,6 s | 13,9 s |
| Empfindlichkeit einzelner Parameter | 217,2 s | 54,6 s |
| Lautstärkematrix | 256,6 s | 39,4 s |

Die Zeiten stammen aus einem einzelnen Lauf, anfangs parallel zu weiteren Tests. Sie sind keine Geräteprognose. Der Test stoppte bei der Punktzahl. Seine späteren Prüfungen, darunter die Laufzeitanforderung unter 95 s, wurden nicht mehr ausgeführt. Die protokollierte Dauer überschreitet diese Grenze bereits. Allein das Auslagern der letzten beiden Auswertungen hätte hier noch 162,6 s übrig gelassen. Auch die Mindestzahl der Varianten und der Aufwand pro Vollprüfung gehören in die Überarbeitung.

### Zwei ältere Chromebook-Messungen

| Bericht vom 8. Dezember | Aufnahme | Analyse | Klavier relativ zum Lautsprecher | Standard → ausgewählter Kandidat |
|---|---:|---:|---:|---|
| [16:30](intervalltrainer-testsuite-chromebook-2026-12-08-16-30.json) | 75,53 s | 386,0 s | −6,3 dB | 72,28 → 88,93 Punkte |
| [16:43](intervalltrainer-testsuite-chromebook-2026-12-08-16-43.json) | 89,30 s | 481,8 s | +12,8 dB | 97,50 → 65,76 Punkte |

Beide Dateien enthalten `audioModel: 2`. Im aktuellen Code gilt Version 3. Im zweiten Bericht wurde beim ausgewählten Kandidaten einer von 20 falschen Halbtönen akzeptiert, beim Standard keiner. Bei der ersten Messung steigt die Erkennung früher Antworten von 17/24 auf 22/24, die kombinierte Staccatoquote sinkt von 97,4 % auf 94,7 %. Deshalb sollte jede Empfehlung neben der Gesamtpunktzahl die einzelnen Spielweisen und die tatsächlich übernehmbaren Einstellungen ausweisen. Die JSON-Dateien enthalten keine Rohsignale, mit denen sich eine verkürzte Aufnahme nachträglich gleichwertig prüfen ließe.
