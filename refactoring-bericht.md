# Refactoring des Intervalltrainers

## Nachtrag vom 27. Dezember 2026

Die folgenden Korrekturen und die neue Sekundenregel entstanden nach dem ursprünglichen Refactoring. Der Vergleich für den Nachtrag bezieht sich auf `510a6bc`. Die damaligen Messwerte und Befunde stehen weiter unten.

### Tonerkennung

- Die beiden zusätzlichen Treffer bei 44,1 kHz ließen sich bereits mit einer einzelnen D4-Vorgabe ohne Spieler reproduzieren. Beim Ausklingen drehte sich die Phase des Grundtons in Mikrofon und Raumvorhersage gemeinsam. `CleanEchoCanceller` erkennt diese Bewegung jetzt als Lautsprecherecho, wenn auch Pegel und Korrelation dazu passen und kein unabhängiger Anschlag vorliegt.
- Eine gespielte Antwort im Nachhall konnte die geschätzte Verzögerung um eine Schwingungsperiode verschieben. Bei gemessener Kompression wird die Ausrichtung deshalb während des Übergangs zwischen zwei Vorgaben beibehalten. Acht zusätzliche Fälle in `tests/audio-matrix.mjs` prüfen Stille, leise und kräftige Stimme sowie einen gehaltenen Klavierton bei 44,1 und 48 kHz. Die Grenzen für Erkennungszeit und Tonhöhe sind unverändert.

### Was aus `daa8915` fehlte

In `510a6bc` fehlten die Klasse `ChordListener`, der Aufruf über `processOverPad`, die Übernahme der gemessenen Raumimpulsantwort für diesen Weg und die Lautstärkeabsenkung beim Zuhören. Zwei zugehörige Tests waren noch vorhanden und scheiterten bereits mit der unveränderten Datei aus `510a6bc`.

Für den direkten Vergleich lief die originale `index.html` aus `daa8915` mit identischer Eingabe gegen den korrigierten Stand. Der Test nutzte dieselbe Einstellung wie `PracticeAudio.cue` bei hörbarer Akkordbegleitung. Die Raumkalibrierung blieb je nach Fall aktiv, die separate Auslöschung des Vorgabetons war ausgeschaltet.

| Simulierte Umgebung | `daa8915` mit `ChordListener` | Korrigierter Stand |
|---|---:|---:|
| Kopfhörer | 9/9 | 9/9 |
| Laptop mit Kalibrierung | 9/9 | 9/9 |
| Laptop ohne Kalibrierung | 9/9 | 9/9 |
| Übersteuerter Lautsprecher | 2/9 | 9/9 |
| Asymmetrische Verzerrung | 2/9 | 9/9 |
| Gesamt | 31/45 | 45/45 |

Die frühere Klasse löste bei beiden Verzerrungsarten schon ohne Spieler falsche Antworten aus. Deshalb bleibt die Tonerkennung im bestehenden `PitchTracker`. Sinkt die Lautstärke nach der Kalibrierung, prüft `isPadResidualPitch` die Stärke und Phase des Tons im Mikrofon gegen die vorhergesagte Begleitung. So zählt ein durch zu starke Subtraktion entstandener Restton nicht als eigene Antwort.

Die Lautstärkekurve aus `daa8915` ist wieder aktiv. Beim Zuhören sinkt der Pegel der Begleitung innerhalb von 300 ms auf 40 Prozent und in den nächsten zwei Sekunden auf 20 Prozent. Die Tests sichern zusätzlich leise Antworten, reine Wiedergabe ohne Spieler und die Folge D–E–F über C-Dur ab.

### Aufgaben, Dialoge und erster Seitenaufruf

- Im vierten Modus `harmony` genügt bei einer Sekunde ein Akkordton in der Zweier- oder Dreierfolge. Bei Einzeltonaufgaben bildet der vorherige Ton mit dem neuen Ton das Intervall. Die normale Auswahl, die Wiederholung nach Fehlern und die Lernziele berücksichtigen die Regel. Die sieben anderen Modi behalten ihre bisherigen Intervalle und Lernziele.
- Ein Modus- oder Profilwechsel löscht den ausstehenden Timer für den Abschlussdialog. Beim Ersetzen des Profils schließt auch ein bereits sichtbarer Abschlussdialog. Ohne Wechsel erscheint er weiterhin nach der vorgesehenen Feier.
- Der Startdialog steht vor den großen Skripten. Während der Übertragung sind noch nicht verfügbare Aktionen gesperrt. Bei einem Abbruch oder nach zehn Sekunden erscheint eine Schaltfläche zum Neuladen. Die unveränderten elf Klavierklänge stehen am Ende der HTML-Datei. Der Browser kann die Bedienung schon vorher freigeben. Die Lernpläne verwenden gemeinsam vorbereitete Stufen für den Standardtonumfang.
- Im abschließenden lokalen Chrome-Vergleich mit leerem Cache, 650.000 Byte/s und 35 ms Netzwerklatenz erschien der Startdialog im Median nach 200 statt 2.550 ms. Die Bedienung war nach 2.097 statt 2.565 ms bereit. Gemessen wurden drei Aufrufe je Stand. Die Übertragungsdauer der ganzen Datei hängt weiter von der Verbindung ab.

### Abschlussprüfung zum Nachtrag

- `node tests/check.mjs` bestand mit 126 von 126 Tests. Die Vergleichsfolgen für den vierten Modus berücksichtigen die neue Sekundenregel. Die sieben anderen Modi behalten ihre bisherigen Vergleichswerte.
- `node tests/audio-matrix.mjs` bestand mit 248 von 248 Fällen. Davon prüfen 196 die Tonerkennung, 40 das Training mit Folgeaufgaben und 12 frühe leise Stimmen.
- `node tests/browser.mjs` bestand mit 62 von 62 Prüfungen. Darunter sind der abgebrochene Erstaufruf mit anschließendem Neuladen und der Abschlussdialog bei Profil- und Moduswechsel. Der gezielte WebGL-Lauf bestand mit 20 von 20 Prüfungen.
- `node tests/piano-judge.mjs` bestand mit 6 von 6 Tests, `node tests/testsuite.mjs` mit 5 von 5. `node tests/testsuite-browser.mjs` bestand mit beiden Aufnahmewegen und dem Analyse-Worker.
- Bei 687 vorbereiteten Analyseframes mit Dreitonfolgen, intakter, stummer oder fehlender Referenz blieben die Diagnosedaten gleich. Unter paralleler Testlast betrug der Median der CPU-Zeit pro Frame zunächst 0,341 ms vorher und 0,342 ms nachher. Ohne parallele Tests ergaben 30 abwechselnde Durchläufe mit je 20.610 Frames pro Stand denselben Median von 0,274 ms. Das ist eine lokale Stichprobe mit simulierten Signalen.

## Ursprüngliches Refactoring und Ergebnis

Verglichen wurde mit `bd6d22f` auf `main` und dem unveränderten Git-Blob `08f28b4cdb3f` von `index.html`. Der Ausgangsstand war neuer als die Vorlage in `refactoring.md`. Die Tests liefen unter Windows mit Node 24.12.0 und Chrome 159.0.8154.113. Die Seite bleibt ohne Build und ohne neue Bibliotheken direkt nutzbar. Die eingebetteten Klavierdaten blieben bytegleich.

In 1.864 synthetischen Analyseframes stimmten Beobachtungen, Diagnosedaten, aktive Tonhöhe, Hörfreigabe und Wahl der Echoreferenz mit dem Ausgangsstand überein. Verglichen wurden Dreitonfolgen bei 11.025 und 12.000 Hz, mit und ohne Antwort, mit intakter, stummer, zu kurzer und fehlender Referenz. Die unveränderte Audio-Matrix erzeugte vor und nach dem Umbau dieselbe Ausgabe einschließlich der Fehler.

| Messung | Vorher | Nachher |
|---|---:|---:|
| Direkte Erkennungstests | 196/196 | 196/196 |
| Erkennungslatenz in diesen Tests, Minimum / Median / Maximum | 88 / 149 / 213 ms | 88 / 149 / 213 ms |
| Frühe leise Stimme mit aktueller Ankerwertung | 12/12 | 12/12 |
| Trainingsmatrix mit aktueller Ankerwertung | 30/32 | 30/32 |
| Median der CPU-Zeit je Frame im lokalen Vergleich | 0,392 ms | 0,380 ms |

Für die CPU-Messung liefen sechs synthetische Szenarien je Stand im selben Node-Prozess. Nach zwei Aufwärmdurchläufen wechselte die Reihenfolge der beiden Stände über zehn Messrunden mit je 699 Frames. Gemessen wurde die CPU-Zeit des Threads für die Verarbeitung vorbereiteter Frames ohne Diagnose. Die Messwerte streuen. Der Vergleich zeigt in dieser Stichprobe keine Verlangsamung. Er erlaubt keine Garantie für andere Geräte, Browser oder dauerhafte Systemlast.

## Änderungen und Prüfgrenzen

R00 bis R21 sowie R23 sind bearbeitet. In `index.html` betreffen die Änderungen `training-model`, `application`, `browser-audio`, `flight-recorder`, `testsuite-engine` und `pitch-analysis`. Die Reihenfolge der Skripte blieb erhalten.

| Paket | Geänderte Stellen und Prüfung |
|---|---|
| R00–R02 | Der erste Testfilter aus R00 bestand vorab mit 18 von 18 Fällen. Die zwei im Plan genannten alten Fehler waren bereits korrigiert. `tests/trainer-context.mjs` prüft Skriptfolge und Ausführungskontexte. Die Tests sichern acht Anfangsrunden, Zufallsaufrufe und Freischaltfolge. |
| R03–R04 | `profileFromData`, `readPreferences`, `readVersion5Modes` und `writeStoredProfile` trennen Migration, validierten Import und Speicherzugriff. Geprüft wurden fehlende Teilprofile, fehlerhafter Import, Schreibfehler, beschädigte v5 neben älterer Kopie, Rücklesen und veraltete Speicherereignisse. |
| R05–R07 einschließlich R06a | `keyAnswerMidi`, `answerSingle`, die Auswahlmethoden von `Training`, `harmonyPhraseLength`, `addHarmonyAnchor`, `commitHarmonyTask`, `roundBonus` und `handleCompletedTask` trennen Auswahl und Wertung. 95 Verläufe über jeweils zehn Aufgaben stimmen mit dem Ausgangsstand überein. Ein im ersten Kernlauf fehlender Parameter für `planDirectBoost` wurde ergänzt. |
| R08–R09 | `progressDisplay`, `buildIntervalRows`, die Statistikabschnitte, `preferenceSliders` und `sessionLabelKey` vereinheitlichen Daten und Darstellung. Die Statistik wurde in allen acht Modi auf Deutsch und Englisch geprüft. |
| R10–R11 | `createPracticeSession`, `showCalibration`, `stopSession`, `promptDelayMs`, `annotateFrameTrace` und `updateListeningFeedback` grenzen die Sitzungsphasen ab. Eine alte Kalibrierung kann die neue Anzeige nicht mehr löschen. Geprüft wurden verspätete Freigabe, Neustart, Unterbrechung und Antwortzeiten. |
| R12, `amt/assist.mjs` | `hasCurrentCue` prüft die aktuelle Wiedergabe. `disconnectTap` gibt die eigenen Anschlüsse frei. Das Modul blieb im Browser ausgeschaltet. Verspätete Urteile, Fehler beim Aufbau und Aufräumen wurden mit Testdoppeln geprüft. |
| R13–R14a | `captureStride`, `connectCaptureBand`, `captureNodeOptions` und `createCaptureReader` werden von Übung und Audio-Check geteilt. Die beiden Zeitmodelle bleiben getrennt. Sechs Vergleiche der Aufnahmepuffer mit Wiederholung, Lücke und Kapazitätsgrenze waren gleich. `reportHeldPad` erhält gemeinsame Stimmen. Die Tests prüfen Wiederholung, Wechsel, Ausblenden, Stummschaltung und Vorschau. |
| R15 | `encodeStereoFloatWav` und `selectIssueNote` trennen Dateiformat und Diagnoseauswahl. 24 synthetische WAV-Vergleiche mit unterschiedlichen Längen, Umlauten und optionalen Fenstern waren bytegleich. |
| R16–R17 | Der Browser prüft den produktiven `buildWorkerScript` mit fehlerhafter und erfolgreicher Eingabe. `createAnalysisWorker` gibt die Objekt-URL auch bei fehlgeschlagener Konstruktion frei. Abbruch, Neustart, verspätete Nachrichten, Hauptthread-Ersatz, Übernahme und Wiederherstellung wurden geprüft. `segmentRecording`, `analysisConfigs`, `canApplyWinner` und `buildAnalysisReport` lassen Auswertungsreihenfolge und Zeitbudget bestehen. |
| R18–R19 | `advanceModeMorph`, `syncAura`, Shader- und Pufferfunktionen sowie `withinPortraitTolerance` sind getrennt. Geprüft wurden SwiftShader, Wiederherstellung des WebGL-Kontexts, erzwungenes 2D, Moduswechsel, Tasten, Gesten und Dialoge. Die Vergleichsbilder bei 375 × 667, 667 × 375 und 1280 × 760 waren bei gleicher Sprache, Lektion und Animationszeit bytegleich. CSS und Layout blieben unverändert. |
| R20–R21 | `advancePromptTone`, `writeEchoTrace` und `updateReferenceMode` enthalten die vorherigen Entscheidungen. Grenzwerte, Abtastraten, Summenreihenfolge, Kandidatenwahl, Anschlags- und Stabilitätsprüfung blieben erhalten. Keine neuen Puffer oder Rückgabeobjekte im Analysepfad. |
| R22 | Ausgelassen, wie im Plan für diesen Fall vorgesehen. Es gibt keinen Messnachweis für einen relevanten Engpass der Medianberechnung. |
| R23 | Vergleich, Prüfungen und offene Befunde sind hier dokumentiert. |

## Testergebnisse und Einordnung

- `node tests/check.mjs` bestand mit 123 von 123 Tests. Vier Prüfungen für Tonpaare und Dreierfolgen erwarteten frühere Stufenzahlen oder veraltete Grenzen für stille Intervalle. Die korrigierten Fälle wurden zuerst mit dem ursprünglichen Modell geprüft. Diatonische Stufen verwenden Tonschritte und chromatische Stufen Halbtonabstände.
- `node tests/piano-judge.mjs` bestand mit 6 von 6 Tests (vorher 5 von 5), `node tests/testsuite.mjs` mit 5 von 5 (vorher 4 von 4). `node tests/testsuite-browser.mjs` bestand einschließlich des echten Analyse-Workers und beider Aufnahmewege.
- `node tests/audio-matrix.mjs` hat zwei verbleibende Fehler. Der alte Test erwartete Punkte für den Startton und wertete falsche Anker als benotete Fehler. Die App vergibt für den Anker null Punkte und fordert bei einem Fehler eine Wiederholung an. Eine perfekte erste Einzeltonrunde bringt 131 Punkte. Die korrigierten Gruppen `AUDIO_SUITE=training` und `AUDIO_SUITE=early` liefen gegen beide Stände. Dadurch entfielen 34 von 36 Fehlermeldungen. Alle Zeit- und Tonhöhengrenzen blieben bestehen.
- Die Browsertests berücksichtigen den aktuellen Willkommensdialog, die bewegliche Replay-Schaltfläche, die erneute Ankeraufgabe nach dem Öffnen des Mikrofons und den Abschlussdialog. Bei den ersten Läufen scheiterten alte Erwartungen an die Wertung des Starttons und den Mikrofonneustart. Die 18 gezielten Oberflächenprüfungen mit `TRAINER_UI_ONLY=1` bestanden sowohl mit dem Standardrenderer als auch mit `TRAINER_WEBGL=1`.
- `node tests/browser.mjs` bestand im abschließenden Lauf mit 60 von 60 Prüfungen. In zwei früheren Läufen unter paralleler Testlast scheiterte je ein zeitkritischer AudioWorklet-Fall. Ohne gleichzeitige Benchmarks lagen der gehaltene Ton C4 mit 24 ms Echo bei 137 ms und die kurze Antwort bei 143 ms vom Anschlag bis zur nächsten Vorgabe. Die AnalyserNode-Werte betrugen 159 und 165 ms. Die Ursache der Schwankungen unter Last ist nicht abschließend geklärt.
- `git diff --check` meldete keine Fehler.

## Befunde zum Zeitpunkt des Refactorings

Die Punkte 1 und 2 sind im Nachtrag oben behoben. Die Einschränkungen aus Punkt 3 gelten weiterhin.

1. Im simulierten asymmetrischen Raum bei 44,1 kHz erfasst die Trainingsmatrix bei einer kompletten Runde sechs statt fünf Antworten und nach zweimaligem falschem Anker mit Korrektur vier statt drei. Die zusätzlichen Ereignisse liegen bei 3.739 ms und 3.020 ms, jeweils bei MIDI 61,87. Beide sind auf dem unveränderten Stand reproduzierbar. Die Tests melden sie weiterhin als Fehler. Als Nächstes in `simulateTraining` die Echoreferenz und die Folgeaufgabe prüfen.
2. Nach dem Abschluss von `chromaticHarmony` öffnet `showTeacherEvents` den Abschlussdialog nach 1.200 ms auch dann, wenn inzwischen das Profil ersetzt wurde. Der Befund ist auf beiden Ständen reproduzierbar. Gemäß R07 bleibt die Korrektur ein eigener Auftrag.
3. Ein echtes Mikrofon, Bluetooth-Geräte, iOS Safari und das geladene neuronale Klaviermodell wurden nicht geprüft. Die automatisierten Audiovergleiche beruhen auf synthetischen Signalen und simulierten Geräten.
