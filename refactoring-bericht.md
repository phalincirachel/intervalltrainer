# Refactoring des Intervalltrainers

## Stand und Ergebnis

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

## Offene Befunde

1. Im simulierten asymmetrischen Raum bei 44,1 kHz erfasst die Trainingsmatrix bei einer kompletten Runde sechs statt fünf Antworten und nach zweimaligem falschem Anker mit Korrektur vier statt drei. Die zusätzlichen Ereignisse liegen bei 3.739 ms und 3.020 ms, jeweils bei MIDI 61,87. Beide sind auf dem unveränderten Stand reproduzierbar. Die Tests melden sie weiterhin als Fehler. Als Nächstes in `simulateTraining` die Echoreferenz und die Folgeaufgabe prüfen.
2. Nach dem Abschluss von `chromaticHarmony` öffnet `showTeacherEvents` den Abschlussdialog nach 1.200 ms auch dann, wenn inzwischen das Profil ersetzt wurde. Der Befund ist auf beiden Ständen reproduzierbar. Gemäß R07 bleibt die Korrektur ein eigener Auftrag.
3. Ein echtes Mikrofon, Bluetooth-Geräte, iOS Safari und das geladene neuronale Klaviermodell wurden nicht geprüft. Die automatisierten Audiovergleiche beruhen auf synthetischen Signalen und simulierten Geräten.
