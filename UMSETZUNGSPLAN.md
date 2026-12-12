# Intervalltrainer · Ausführungsplan

Stand 12. Dezember 2026, ausgehend von `acc38d6`. Die diatonische Fassung ist inzwischen umgesetzt. Die [Anleitung](README.md) beschreibt die Bedienung. Das [Prüfprotokoll](PRUEFPROTOKOLL.md) unterscheidet den Ausgangsstand von den späteren Prüfungen und nennt die noch offenen Gerätemessungen. Das [Gestaltungskonzept zur Sphärenharmonie](SPHAERENHARMONIE.md) ist ein eigener Entwurf für später.

Verfehlt ein Schüler a′ → e′, soll er genau diese absteigende Quarte bald wieder hören. Während der Trainer mit ihm die Stelle übt, zählt er weiter mit, welche anderen Quarten schon gelingen. Über den Aufstieg entscheiden selbstständig gelöste Aufgaben aus verschiedenen Lagen. Die Geschwindigkeit beeinflusst später nur die Aufgabenauswahl.

## Reihenfolge und Abhängigkeiten

| Paket | Ergebnis | Baut auf |
|---|---|---|
| [1 · Wertung](#wertung) | Für jede Aufgabe festlegen, welcher Anschlag zählt | aktuellem Stand |
| [2 · Erkennung](#erkennung) | Ersten Anschlag zuverlässiger erkennen und Kalibrierungsempfehlungen prüfen | 1 |
| [3 · Lehrgang](#lehrgang) | Tonraum, Intervallfamilien und 16 Stufen aus demselben Tonvorrat berechnen | 1 |
| [4 · Unterricht](#unterricht) | Lernprofil, gezielte Wiederholung, Aufstieg und Lob gemeinsam umstellen | 3 |
| [5 · Tempo](#tempo) | Antwortzeiten robust messen und das Üben nach 100 % fortsetzen | 2 und 4 |
| [6 · Kalibrierung](#kalibrierung) | Kurze Kalibrierung gegen die vollständige Messung prüfen | 2 |
| [7 · Bedienung](#bedienung) | Startfenster, Einstellungen, Ring und Statistik zusammenführen | 3 bis 6 |
| [8 · Abnahme](#abnahme) | Profile, Browser, Geräte und Lernverläufe im Zusammenspiel abnehmen | 7 |

Beginne mit 1 und 2. Die bestehende Erkennung übersieht manche Anschläge und wertet in anderen Fällen das eigene Echo. Beides verfälscht das Lernprofil. Während Vergleichsaufnahmen noch fehlen, können 3 und 4 mit vorgegebenen Antworten entwickelt werden. Für 6 darf die Arbeit an der Messdauer schon nach 2 beginnen. Baue in 7 zuerst die gemeinsame Oberfläche. Eine noch ungeprüfte Kurzkalibrierung lässt sich dort vorläufig durch die geführte Fassung ersetzen.

Bestehende Struktur beibehalten. Die Anwendung läuft aus einer `index.html`. Node-Tests und der Analyse-Worker laden benannte Skriptblöcke daraus. Logik für Aufgaben, Statistik und Profil gehört in `training-model`, Signalauswertung in `pitch-analysis`, Aufnahmesteuerung in `browser-audio`, Kalibrierung in `testsuite-engine` und Bedienung in `application`. Bei Änderungen an diesen Grenzen alle Lader mitprüfen. Neue Zahlen für Übungsabstände, Zeitfilter und Laufzeitziele sind Startwerte für Versuche. Bestehende Schwellen sind ausdrücklich als solche bezeichnet.

<a id="wertung"></a>

## 1 · Eine Aufgabe eindeutig verfolgen

1. Zuerst die [Ausgangstests](PRUEFPROTOKOLL.md) auf dem Arbeitsstand wiederholen. Fehler mit Testnamen und betroffener Audiokonfiguration festhalten. Die dort beschriebenen beiden Simulationen als feste Tests übernehmen. Bei abweichendem Stand zuerst die Differenz erklären.
2. In `Training.addTask` eine Aufgabenkennung vergeben. Jede Wiedergabe in `promptNote` bekommt zusätzlich eine eigene Kennung und einen Grund. Die Aufgabe bleibt bei automatischer Korrektur, manuellem Wiederholen und Pause dieselbe. Veraltete Frames oder Rückmeldungen früherer Sitzungen verwerfen.
3. In `handleFrame` vor `Training.submit` die aktuelle Aufgabe festhalten. `submit` kann synchron die nächste Aufgabe anlegen und die Stufe wechseln. Deshalb Ergebnis, Zeit, Intervall, Stufe und Rolle genau der abgeschlossenen Aufgabe zuordnen. In einem gemeinsamen Auswertungsschritt entscheiden, welche Zähler sich ändern.

| Ereignis | Richtigkeit und Profil | Zeit |
|---|---|---|
| Startton ohne Intervall | nur Orientierung und bisherige Rundenpunkte | keine |
| Unsicherer, zu kurzer oder als Echo verworfener Kandidat | Aufgabe offen lassen, keine Korrektur auslösen | bei plausibler, aber verworfener Spielerantwort als unklar markieren |
| Erster eindeutiger Fehler | einmal 0 eintragen, dieselbe Aufgabe erneut vorspielen | für diese Aufgabe sperren |
| Weitere Fehler oder spätere richtige Korrektur | kein zweiter Eintrag, bei Erfolg Aufgabe abschließen | gesperrt lassen |
| Richtiger Erstversuch mit Wiederholtaste | bisheriges Gewicht 0,5, in der Statistik als Hilfe ausweisen | keine |
| Richtiger Erstversuch ohne Hilfe | einmal 1 eintragen | nur nach den Filtern in Paket 5 |

Prüfe die Folge „falsch, falsch, richtig“ und die Folge „unklar, wiederholen, richtig“. Sie müssen genau einen Ergebniseintrag mit 0 bzw. 0,5 erzeugen. Das spätere Loslassen einer Taste darf weder Punkte noch eine weitere Aufgabe auslösen.

<a id="erkennung"></a>

## 2 · Warum der zweite Anschlag eher ankommt

In einer Simulation mit verzögertem Lautsprecher blieb ein kurzes e′ 220 ms nach Beginn der Vorgabe ohne Wertung. Ein zweites e′ 820 ms nach Beginn wurde nach rund 117 ms erkannt. Auch das späte e′ allein funktionierte. Damit ist eine zeitabhängige Ursache im Programm reproduzierbar. Die konkrete Ursache am Instrument ist ohne zugehörige Aufnahme offen.

### 2.1 Die Entscheidung eingrenzen

Im Normalbetrieb kann die Anzeige bereits „Nachspielen“ melden, wenn `cue.responseAt` erreicht ist. Bei aktiver Lautsprechererkennung kann `classifyAgainstSpeakerCue` die gleiche Tonhöhe während der direkten Wiedergabe oder bei aktivem Pilotsignal dennoch verwerfen. `blockSamePitchDuringDirect` ist standardmäßig aktiv. Wird der Kandidat ohne stabile Vorgeschichte abgewiesen, kann `PitchTracker.process` den Anschlag verwerfen. Die spätere Prüfung durch `detectSustainedPlayer` setzt genügend Restklang nach dem Hall voraus. Ein kurzes Staccato kann dann schon verklungen sein. Ein neuer Anschlag liefert wieder einen deutlichen Pegelanstieg.

Erweitere die vorhandene Diagnose unter `?debug=1`. Pro Wiedergabe die Zeiten von Vorgabe, tatsächlicher Freigabe, direktem Schall, Pilotende, Hallende, möglichem Anschlag, erstem stabilen Kandidaten und Wertung auf derselben Audiouhr erfassen. Bei Ablehnung Grund, geschätzte Tonhöhe, Pegel relativ zur Schwelle und Stabilitätsdauer mitführen. Im normalen Training genügen wenige Werte im Arbeitsspeicher. Rohaufnahmen bleiben der ausdrücklich gestarteten lokalen Diagnose vorbehalten.

| Spur im Protokoll | Nächster Versuch |
|---|---|
| `before-listen`, Pilot noch aktiv | Strengen Modus, tatsächliches Freigabefenster und Anzeige vergleichen. Frühe gehaltene Töne nach der Freigabe gesondert prüfen. |
| `speaker-cue` oder `echo-band`, danach `no-attack` | Kurzen und gehaltenen Gleichklang mit identischer Lautsprecheraufnahme vergleichen. Dann den Klavieranteil weglassen. |
| `recent-commit`, `held-note`, `held-neighbour` oder `ringing-swell` | Vorigen Ton, Abklingen, echte Tastenfreigabe und erneuten Anschlag getrennt simulieren. Die Standardsperre von 200 ms bezieht sich auf einen schon gewerteten, fast gleichen Ton. |
| `below-floor`, `low-clarity`, `semitone-clash` oder `unstable` | Signalpegel, Nachbarton, Oktave und zeitlichen Verlauf prüfen. Bei zu wenigen stabilen Frames die Aufnahmelücken messen. |

### 2.2 Änderungen in dieser Reihenfolge testen

1. Die vorhandenen Fälle mit Doppelwertung und Echo ohne Spieler isolieren. Voreinstellungen, zeitliche Abstände der Audioframes, Wiedergabereferenzen und Kalibrierpfade zwischen Test und Livebetrieb vergleichen. Abweichende Testannahmen dokumentieren. Begründete Schutzfälle beibehalten.
2. Für den verpassten ersten Anschlag einen eng begrenzten Versuch in `PitchTracker` anlegen. Nur bei zusätzlicher, vom gemessenen Lautsprechersignal unterscheidbarer Energie einen möglichen Spieleranschlag samt Zeit und kurzer Evidenz bis zur nächsten sicheren Prüfung merken. Pegelsprung, unabhängige Obertöne, Referenz und vorherigen Klang gemeinsam prüfen. Allein die Übereinstimmung mit dem Zielton reicht nie. Bei neuer Vorgabe, Ablauf oder widersprechendem Ton den Kandidaten löschen.
3. Bei ausklingenden Vorgängern die vorhandene Trennung und die Freigabe nach erneutem Anschlag separat verbessern. Gegenproben mit gehaltener Saite, Schwebungen, Halbton und Oktave sind Pflicht. Pro Versuch nur einen Mechanismus ändern. Keine globale Lockerung von Intonation, Mindestdauer, Mikrofonpegel oder Echoschutz.
4. Wo eine sichere Trennung akustisch nicht gelingt, die Aufgabe offen lassen. Nach wiederholtem Verdacht dezent „Bitte noch einmal nach dem Ausklingen spielen“ anbieten. Im strengen Modus die Anzeige an die tatsächliche Freigabe koppeln. Eine technische Unsicherheit erzeugt weder einen pädagogischen Fehler noch einen langsamen Zeitwert.

Abnahme mit den Testfällen aus dem Protokoll. Kein Treffer bei reiner Vorgabe, kein doppelt gewerteter Anschlag, kein falscher Halbton oder Oktavton als richtig. Frühe richtige, späte richtige und echte falsche Antworten getrennt vergleichen. Das frühe kurze e′ soll genau einmal zählen. Löst die App durch die Änderung auch bei reiner Wiedergabe aus, den Versuch verwerfen, den Fall als offen führen und um erneutes Spielen nach dem Ausklingen bitten.

### 2.3 Die Empfehlung der Testsuite absichern

Diese Korrekturen vor jeder Verkürzung vornehmen. Im älteren Chromebook-Bericht von 16:43 schneidet die ausgewiesene Empfehlung mit 65,76 Punkten und einem falsch akzeptierten Halbton schlechter ab als der Standard mit 97,50 Punkten und keinem solchen Fehler.

- In `runOptimizationPipeline` die bereits vollständig geprüfte Ausgangskonfiguration unabhängig von der Vorauswahl immer in den Endvergleich aufnehmen. Bei bestehenden Profilen auch die tatsächlich genutzten Einstellungen prüfen. In `configKey` alle wirksamen Suchparameter aufnehmen, insbesondere das bisher fehlende `blockSamePitchDuringDirect`. Ein Test muss für jede veränderbare Achse zwei unterschiedliche Schlüssel ergeben.
- `evaluateConfig` behandelt einige leere Testgruppen momentan wie volle Trefferquoten. Fehlende Messungen als „unbekannt“ markieren. In `buildScenarioSuite` keinen fehlenden Klavierton durch einen beliebigen anderen Ton mit umetikettierter MIDI-Nummer ersetzen. Echte, synthetisch veränderte und fehlende Fälle getrennt ausweisen.
- Empfehlung und „Übernehmen“ müssen dieselbe Konfiguration betreffen. Der bisherige Knopf übernimmt nur Einstellungen, lässt die Lautstärke stehen und überspringt interne DSP-Änderungen. Deshalb die tatsächlich übernehmbare Kombination mit unveränderter Lautstärke und wirksamen DSP-Standardwerten erneut prüfen. Nur geprüfte Audioparameter übernehmen. Tonraum und Lernprofil bleiben unangetastet.
- Eine schlechtere oder unvollständig geprüfte Lösung darf den Ausgangszustand nicht verdrängen. Zuerst Eigen-Auslösungen, Nachhall und falsch angenommene Töne ausschließen, danach Treffer pro Spielweise, Fehlwertungen und Latenz vergleichen. Auch Robustheitstests berücksichtigen. Falls keine sichere Verbesserung vorliegt, die bisherigen Werte behalten und den Grund anzeigen. „Vorherige Einstellungen wiederherstellen“ vorsehen.

<a id="lehrgang"></a>

## 3 · Tonraum und diatonischer Lehrgang

### 3.1 Zwei Grenzen, ein Tonvorrat

Den letzten genannten Wunsch als Voreinstellung für neue Profile verwenden. Das kleine f bis zum dreigestrichenen c entspricht **f bis c‴, MIDI 53 bis 84**. Die ersten Aufgaben bleiben im Fünftonraum c′ bis g′. Die Einstellung begrenzt den gesamten Lehrgang. Daneben zeigt das Menü den aktuell geübten Ausschnitt. Die [Open Music Academy](https://openmusic.academy/docs/8dLy5qjKvQu4CywuKCDNrL/die-benennung-der-toene) stellt die Oktavbezeichnungen gegenüber.

1. In den Einstellungen einen Regler mit zwei Griffen für „Tiefster Ton“ und „Höchster Ton“ vorsehen. Beide per Tastatur einzeln bedienbar machen und den Namen vorlesen lassen, etwa „dreigestrichenes c“. Auf den Stammtönen in C-Dur einrasten. Als anfängliche technische Grenzen MIDI 45 bis 84 anbieten, damit auch der bisherige Bereich A bis e″ erhalten bleibt. Ein Zurücksetzen stellt f bis c‴ ein.
2. Deutsche Anzeige zentral formatieren. Testwerte sind 45 = A, 53 = f, 59 = h, 60 = c′, 69 = a′, 71 = h′, 72 = c″, 76 = e″ und 84 = c‴. Einstellungen, Statistik, Diagnosetexte und Kalibrierungsanweisungen gemeinsam umstellen. MIDI bleibt intern maßgeblich. `INPUT_RANGE` enthält Frequenzen in Hertz. Diese Grenzen nicht auf die Übungstöne beschneiden, sonst lassen sich falsche Oktaven schlechter erkennen.
3. Die global vorberechneten Werte `SCALE`, `FIRST_NOTE`, `INTERVALS_FROM_NOTE` und `STAGES` in einer reinen Funktion aus Tonart, Modus und gewähltem Bereich aufbauen. Für das Profil einen vollständigen Katalog gültiger Schlüssel behalten. Je Sitzung denselben Satz von Notenobjekten für alle Maps verwenden oder durchgängig MIDI als Schlüssel wählen. Gleich aussehende, neu erzeugte Objekte treffen die bisherigen Map-Einträge nicht.
4. Pro Stufe den vorgesehenen Ausschnitt ins gewählte Fenster legen. Bei Bedarf um ganze Oktaven versetzen, dann auf erreichbare Stammtöne begrenzen. Mit c′ starten, wenn es im Ausschnitt liegt, sonst mit dem nächstgelegenen verfügbaren c, ersatzweise dem mittleren Stammton. Änderungen erst mit „Übernehmen“ aktivieren. Aktive Sitzung pausieren, alte Wege verwerfen, neuen Tonvorrat einmal berechnen und mit einem ungewerteten Orientierungston fortsetzen. Bereits verbuchte Ergebnisse behalten.
5. Für jede erreichbare Note mindestens einen erlaubten Folgeton und für jedes Lernziel einen erreichbaren Weg prüfen. Grenzfälle vor dem Übernehmen anzeigen. Bei weniger als zwei Tönen die Eingabe korrigieren lassen. Fehlen Varianten oder ganze Familien, ein eingeschränktes Üben anbieten, z. B. „In diesem Bereich sind keine Dezimen möglich“. Den vollen Lehrgang an der letzten erreichbaren Stufe zur Festigung offenhalten. Weder fehlende Anforderungen heimlich streichen noch endlos ein unmögliches Ziel suchen. Erweiterung des Tonraums direkt anbieten. Auch eine verschwundene Erweiterungsstufe ohne neue Lage erkennen.

### 3.2 Gemeinsam einführen, präzise auswerten

Im heutigen Code sind kleine und große Sexten ab Stufe 11 zugelassen. Bei der Auswahl können trotzdem mehrere Aufgaben derselben Qualität hintereinander entstehen. Bei Quarten und Quinten erzwingt der Lehrgang tatsächlich eine Trennung bis Stufe 10. Die Änderung betrifft deshalb sowohl `STAGES` als auch `Training.addNextTask`.

| Stufen | Vorgeschlagene Einführung und Steigerung | Was als neuer Stoff zählt |
|---|---|---|
| 1 und 2 | Kleine und große Sekunden erst c′–g′, dann c′–c″ | zunächst alle Sekunden, dann Wege außerhalb des ersten Ausschnitts |
| 3 und 4 | Beide Terzen zuerst im C-Dur-Dreiklang, danach auf allen Stufen der Oktave | Dreiklangsterzen, anschließend übrige Terzen |
| 5 und 6 | Sekunden und Terzen erst g–e″, dann im gewählten Gesamtbereich | Aufgaben mit mindestens einem neu erreichten Ton, auch oberhalb e″ |
| 7 | Reine und übermäßige Quarten im Bereich g–c″ | alle Quarten, einschließlich f′ → h′ |
| 8 | Reine und verminderte Quinten in demselben Bereich | alle Quinten, einschließlich h → f′ |
| 9 | Quarten und Quinten auf den gesamten Tonraum ausdehnen | beide Familien mit mindestens einem Ton außerhalb von g–c″ |
| 10 | Quarten und Quinten im Wechsel nach verschiedenen Anlauftönen | eine Quarte nach einer Quinte oder umgekehrt, in beiden Richtungen |
| 11 und 12 | Kleine und große Sexten, danach kleine und große Septimen | jeweils die ganze neue Familie |
| 13 bis 15 | Reine Oktave, beide Nonen, beide Dezimen | jeweils die ganze neue Familie |
| 16 | Alle Familien im gewählten Gesamtbereich mischen | offene Lagen und Richtungen festigen, anschließend flüssiger spielen |

Ab Stufe 9 gilt im Vorschlag der gesamte gewählte Bereich. Vertraute Aufgaben bleiben in jeder Stufe verfügbar. Die bisherige Zahl von 16 Stufen erleichtert den Profilwechsel. Die ehemalige Tritonusstufe 10 erhält eine neue Aufgabe. Hier hängt `isNew` vom vorherigen Intervall ab. Die möglichen Zweierfolgen beim Aufbau prüfen und im Planer den vorausgehenden Schritt berücksichtigen. Ein Filter über isolierte Kanten würde entweder keine oder falsche Ziele liefern.

Für die Freigabe die Familie über `steps` wählen. `makeInterval` behält Qualität über `steps:span`, Richtung, Tonstufen und vorherigen Ton. Die übermäßige Quarte `3:6` und die verminderte Quinte `4:6` bleiben dadurch trotz sechs Halbtönen unterscheidbar. Ein neuer Positionsschlüssel enthält Modus, Tonart und die beiden geordneten MIDI-Werte. Die spätere chromatische Variante erhält eigene Regeln und einen eigenen Namensraum.

Bei Einführung einer Familie innerhalb der ersten vier passenden Aufgaben jede erreichbare Qualität mindestens einmal einplanen, sofern keine akute Korrektur läuft. Falls dazu ein anderer Ausgangston nötig ist, mit erlaubten Schritten dorthin führen. Danach seltene Qualitäten gezielt nachholen. Keine starre Halbierung der Aufgaben zwischen einer einzigen Tritonuslage und vielen reinen Lagen. Die Einführungsmeldung benennt einmal die Familie. Qualitätsbezogene Meldungen folgen erst nach der Antwort, damit sie nichts verraten.

Prüffälle in `tests/check.mjs` anpassen. Die bisherige Erwartung „Stufe 7 nur reine Quarten“ bewusst ersetzen. Für jede Stufe die erreichbaren Varianten in beiden Richtungen testen, außerdem f–c‴, den Altbereich, ein Fenster ohne c′ sowie einen zu engen Ausschnitt. MIDI 84 zusätzlich in `tests/audio-matrix.mjs` mit leisem Anschlag, Nachbarton und falscher Oktave abdecken.

<a id="unterricht"></a>

## 4 · Eine schwierige Stelle üben und den Lernerfolg prüfen

### 4.1 Erst die Daten trennen

In `recordAttempt` zwei Fragen getrennt beantworten. Wo braucht der Schüler noch Hilfe? Und was beherrscht er auch nach einem Wechsel der Aufgabe? Alle eindeutigen Erstversuche informieren die Übungsauswahl. Für den Aufstieg zählen reguläre Aufgaben einschließlich freier Übertragungen und späterer Kontrollfragen. Eng geführte Wiederholungen und eigens konstruierte Hinwege bleiben in der Übungsstatistik. Das schützt vor einem Aufstieg durch Auswendiglernen und vor einem Abstieg durch viele Versuche an einer einzigen Stelle.

Die Aufgabe erhält ihre Rolle vor der Antwort. Ein normal gestelltes a′ → e′, das den Übungsbedarf erst auslöst, bleibt somit ein regulärer Fehler. Künftige reguläre Aufgaben bleiben auch während einer Förderung möglich. `stageLog`, `newLog`, `stageNew`, `skillReadiness`, `struggling`, `finalMastery` und Lob müssen ihre Werte aus der jeweils vorgesehenen Historie lesen. In den letzten Versuchen neben dem Wert auch Position, Richtung, Übungsrolle und Anlaufton aufbewahren. Die bisherigen geglätteten Schätzungen aus `estimateSuccess` helfen bei der Auswahl leichter Aufgaben. Für angezeigte Trefferquoten eignen sie sich nicht.

### 4.2 So klingt eine Fördersequenz

Beispiel in Stufe 7. a′ → e′ ist eine reine Quarte abwärts (69 → 64). Von a′ nach e″ ginge es eine Quinte aufwärts. Die Oktavlage ist Teil der Aufgabe.

| Zeitpunkt | Mögliche Tonfolge ab dem zuletzt erreichten Ton | Absicht |
|---|---|---|
| Nach dem Fehler | e′ erneut vorspielen, richtige Antwort abwarten | Den ursprünglichen Fehler genau einmal zählen. |
| Erste Rückkehr | e′ → g′ → a′ → **e′** | Über eine vertraute Terz und Sekunde zur exakt selben Quarte zurückfinden. |
| Zweite Rückkehr | e′ → f′ → a′ → **e′** | Dieselben Eckpunkte mit anderem Anlauf hören. |
| Benachbarte Lagen | e′ → g′ → d′ → f′ → c′ | g′ → d′ und f′ → c′ als verwandte Quarten prüfen. |
| Weiter entfernte Lage | c′ → d′ → a | Die gleiche Aufgabe in einem tieferen Register lösen. |
| Spätere Kontrolle | nach mehreren gemischten Aufgaben wieder a′ → e′ | Prüfen, ob die ursprüngliche Stelle ohne unmittelbare Vorbereitung gelingt. |

Die Tabelle zeigt einen erlaubten Verlauf. Der Planer muss vom letzten gespielten Ton ausgehen. Er darf weder die Melodie versetzen noch ein in dieser Stufe unzulässiges Intervall einstreuen.

### 4.3 Regeln für den Planer

1. In `Training.submit` beim ersten bestätigten Fehler einen Auftrag für die genaue Position anlegen. Weitere Fehler derselben offenen Aufgabe erhöhen die Priorität nicht. Ein neuer Fehler an derselben Stelle in einer späteren Aufgabe erhöht sie. Höchstens einen Schwerpunkt gleichzeitig und drei weitere vorgemerkte Stellen führen. Beim Zusammenlegen Häufigkeit und Alter berücksichtigen.
2. In `plan` und `addNextTask` zunächst ein bis drei sichere Zwischenschritte suchen. `movesUntil` auf das exakte Zielpaar anwenden. Der kürzeste Rückweg wäre oft nur die schwierige Umkehrbewegung. Deshalb zuerst im Teilgraphen der vertrauten Sekunden und Terzen suchen. Wenn nötig auf weitere erlaubte Intervalle erweitern. Mit jedem Schritt die Restdistanz im gewählten Graphen verringern. Am Ausgangston das geplante Intervall wählen. Die bisherige Wiederholungsstrafe darf diesen Schritt nicht verdrängen.
3. Nach einem einmaligen Patzer genügt zunächst eine erfolgreiche selbstständige Rückkehr und eine spätere Kontrolle. Bei zwei Fehlern unter den letzten vier getrennten Aufgaben derselben Position intensiver üben. Als Startwert zwei selbstständige Treffer in den letzten drei gezielten Aufgaben mit zwei Anläufen anstreben, soweit erreichbar. Hilfe über die Wiederholtaste zählt dafür nicht.
4. Dann zuerst nahe Ausgangstöne derselben Qualität und Richtung, danach andere Lagen und Richtungen wählen. Bei seltenen Varianten wie f′ → h′ die verfügbaren Oktavlagen oder verschiedene Anläufe nutzen. Erst nach mindestens fünf fremden Aufgaben die ursprüngliche Position als normale Kontrollfrage einstreuen. Gelingt sie, Auftrag schließen. Bei erneutem Fehler einen Schritt zurückgehen.
5. Nach spätestens zwei gezielten Rückkehrversuchen wieder mindestens eine reguläre Aufgabe wählen. Sind Wege zu lang, eine Stelle unerreichbar oder die Versuche wiederholt erfolglos, den Auftrag vertagen, eine leichte Aufgabe anbieten und später wieder prüfen. Kein unendlicher Vorrang vor offenen Stufenzielen. Bei `nextRound` den Schwerpunkt erhalten, bei Stufen- und Bereichswechseln neu auf Erreichbarkeit prüfen. Wege selbst nie speichern.
6. Über mehrere Aufgaben wiederkehrende Schwierigkeiten anhand bestehender Schlüssel für Richtung, Tonstufen und Kontext suchen. Beispielsweise erst nach zwei Fehlern in mindestens vier vergleichbaren regulären Aufgaben einen bestimmten Anlauf höher gewichten. Hat das Problem mehrere Lagen, nach der lokalen Stabilisierung genau diesen Anlauf übertragen. Einzelfälle und Antwortzeit allein lösen keine intensive Fehlerfolge aus.

### 4.4 Aufstieg, Abschluss und Lob

Die bisherige Absicherung gegen zufällige 100 % bleibt. `stageStatus` prüft das stufenspezifische Minimum `minNew`, die Wilson-Untergrenze von 85 % über höchstens 30 jüngste Wertungen und je neuer Qualität und Richtung mindestens fünf Aufgaben mit mindestens 85 % im jüngsten Fenster von bis zu acht. Die Wilson-Rechnung mit halben Hilfepunkten ist eine konservative Spielregel. Die Oberfläche sollte daraus keine statistische Gewissheit ableiten.

Ergänze in `stageStatus` eine Prüfung der Vielfalt. Für jede neu eingeführte Familie alle im Stufenausschnitt erreichbaren diatonischen Tonstufenpaare mindestens einmal selbstständig lösen lassen. Für diese Übersicht darf dasselbe Paar in Gegenrichtung oder anderer Oktave zusammengefasst werden. Beispielsweise deckt a′ → e′ die Tonstufen e und a ab. Die Quarte d′ → g′ bleibt offen.

Zusätzlich je Qualität und Richtung als Startwert drei verschiedene, selbstständig richtig gelöste MIDI-Paare verlangen. Bei weniger erreichbaren Paaren alle verlangen und, wenn möglich, zwei Anläufe prüfen. Die Mindestanzahl an Versuchen bleibt bestehen. Für Erweiterungsstufen die neuen Lagen prüfen. Bei Stufe 10 zählen nur passende Zweierfolgen. Ein aktuell wiederholt misslungenes Paar braucht zusätzlich eine gelungene freie Kontrolle.

Die Abdeckung getrennt vom kurzen Trefferfenster pro Stufe speichern. Sonst kann ein seltener Nachweis verloren gehen, während der Schüler eine andere Lage übt. `stageStatus` muss auch fehlende Paare ausgeben. `plan` führt gezielt zu ihnen, sobald die benötigte Richtung bereits sicher ist. Bei einer einzigen erreichbaren Lage reichen unterschiedliche Anläufe. Ein dauerhaft unerfüllbares Kriterium ist ein Fehler im Stufenaufbau.

Den Aufstieg wie bisher am Rundenende prüfen. Ein offener Förderauftrag allein hält die Stufe nicht fest. Bleibt ein Problem außerhalb des neuen Stufenbereichs, beim nächsten passenden Abschnitt wieder aufnehmen. Den Rückschritt anhand regulärer Ergebnisse auslösen, wie bisher bei unter 60 % der letzten zwölf oder unter 50 % der letzten acht neuen Aufgaben. Die Statistik soll den fehlenden Nachweis nennen, etwa „Quarten abwärts gelingen bisher von zwei verschiedenen Ausgangstönen. Probiere einen dritten.“

Für Stufe 16 die bestehende Regel von mindestens fünf Aufgaben je Qualität und Richtung und im Mittel 95 % mit der Vielfalt je Richtung kombinieren. Frühere reguläre Nachweise im gewählten Bereich anrechnen. Die Berechnung in `overallProgress` und die Anzeige müssen dieselben Bedingungen verwenden. Vor dem Abschluss höchstens 99 % anzeigen. Den ersten vollständigen Abschluss als Meilenstein speichern. Aktuellen Stand und einmal erreichten Abschluss getrennt anzeigen, falls die Leistung später sinkt.

Für `recordAccuracyMilestone` die bisherige Schwelle von 90 % ab acht Wertungen beibehalten, getrennt nach `steps:span`. Die genannten 75 % waren ein Beispiel. Für die Meldung „Ersttreffer“ nur echte selbstständige Treffer im Zähler verwenden. Ein unterstützter Versuch bleibt im Nenner. Beide Richtungen sollen vertreten sein. Heute werden die beiden Listen zusammengelegt, ohne dies zu prüfen. Ausgezeichnet wird jede Qualität einmal. 8/8 kleine Sexten und 0/8 große Sexten dürfen niemals Lob für große Sexten auslösen.

### 4.5 Profilwechsel ohne Verlust

Einmal gemeinsam mit Tonraum und Zeitdaten auf Version 4 umstellen. `createProfile`, `parseProfile`, `readProfile`, `saveProfile`, Import, Export, Zurücksetzen und `storage`-Ereignisse gemeinsam testen. Alte Versionen 1 bis 3 lesen und die bisherige Sonderbehandlung von 1 und 2 beibehalten. Bei v3 Punkte, Runden, Stufe, bekannte Qualitätsdaten, Lob und Einstellungen erhalten. Bestehende v3-Profile starten zur Wahrung ihres bisherigen Übungsumfangs bei A bis e″ und können f bis c‴ per „Standard“ wählen.

Unbekannte Positionen und Zeiten bleiben leer. Keine erfundenen Nachweise aus Durchschnittswerten erzeugen. Bei verändertem Stufenziel dessen lokale Zähler neu beginnen und das erklären. Bereits erreichte Stufen bleiben offen. Nachweise außerhalb des neuen Bereichs nur aus der aktuellen Prüfung ausblenden. Bei erweitertem Bereich die hinzugekommenen Lagen gezielt nachholen.

Historien begrenzen, MIDI-Werte, Schlüssel, Längen und endliche Zeiten prüfen. Beschädigte Importe verwerfen, bevor das aktive Profil ersetzt wird. Die vorherige Speicherung erst nach erfolgreichem Schreiben und Lesen der neuen Version ablösen. Bei Speicherfehlern im Arbeitsspeicher weiterüben und den Export anbieten.

<a id="tempo"></a>

## 5 · Antwortzeit als zweite Beobachtung

Heute landet in `task.elapsed` die Zeit von der letzten Vorgabe bis zur bestätigten Wertung. Die Verzögerung der Erkennung geht in diesen Wert ein. Beim erneuten Vorspielen beginnt die Messung von vorn. Ein zögerlicher Schüler und eine verzögerte Erkennung können damit gleich aussehen.

1. Auf der Audiouhr den Beginn der ersten Vorgabe und den Beginn des später bestätigten Spieleranschlags verknüpfen. Nur einen zuverlässig dem Spieler zugeordneten Anschlag verwenden. Ein vom Lautsprecher ausgelöstes `attackAt`, eine erst spät erkannte gehaltene Taste oder die Zeit der endgültigen Wertung sind keine brauchbaren Ersatzwerte. Die Differenz zwischen Anschlag und Bestätigung getrennt als technische Verzögerung protokollieren.
2. Im normalen Modus ab Vorgabebeginn messen, bei „Erst nach Vorgabe zuhören“ ab tatsächlicher Freigabe. Früh gespielte, erst danach erkannte Töne im strengen Modus ohne Zeit werten. Verschiedene Modi und wesentliche Änderungen des Audioaufbaus mit getrennten Vergleichswerten behandeln. Bei fehlender belastbarer Zeit bleibt die richtige Antwort gültig.
3. Nur reguläre, richtige Erstversuche ohne Hilfe messen. Nach dem ersten Fehler den Zeitwert vollständig verwerfen, auch wenn weitere Fehlversuche folgen. Bei wiederholten Fehlern einer Position die Tempoanzeige dort aussetzen, bis wieder drei reguläre Ersttreffer vorliegen. Pause, Tabwechsel, Einstellungen, Testton, Wiederholen, Gerätewechsel und Aufnahmelücken entwerten die laufende Messung.
4. Für Pausen ohne Tastendruck als Startregel Zeiten über 15 Sekunden aus dem Zeitprofil ausschließen. Nach acht gültigen Beobachtungen zusätzlich Werte oberhalb des persönlichen Medians plus dem Größeren aus drei Sekunden und sechs medianen absoluten Abweichungen abweisen. Diese Schranke nur auf auffällig lange Werte anwenden. Einzelne lange Pausen dürfen die Vergleichsreihe nicht verschieben. Bei systematisch langsamem Spiel die Grenze anhand der Verteilung überprüfen.
5. Je Qualität und Richtung höchstens 20 gültige Werte halten. Den Median erst ab acht Werten in den Details zeigen, darunter „Noch zu wenige Zeitmessungen“. Als Vergleich dient die eigene typische Zeit in derselben Betriebsart bei ähnlicher Intervallgröße. Fehlt ein belastbarer Vergleich, entfällt der Einfluss. Zeitvorteile durch bloße Wiederholung derselben Stelle vermeiden.
6. Anfangs ausschließlich nach Richtigkeit auswählen. Bei sicherer Richtung und mehreren langsamen Antworten als Versuch maximal 5 % mehr Auswahlgewicht vergeben. Nach dem ersten Gesamtabschluss bis zu 20 % zulassen. Beispielsweise erst eingreifen, wenn vier der letzten sechs gültigen Zeiten den persönlichen Vergleich um mindestens 25 % überschreiten. Bei sinkender Genauigkeit hat Festigung Vorrang. Zeit verändert weder Punkte noch Lob, Aufstieg oder den Schließpunkt des Rings.

Beim ersten Gesamtabschluss einmal melden „Du hast alle Stufen geschafft. Jetzt kannst du daran arbeiten, die Töne schneller zu finden.“ Weiterüben bleibt möglich. In der Statistik die letzten beiden ausreichend großen Zeitfenster vergleichen. Keine laufende Stoppuhr im Spiel. Tests mit einer künstlichen Audiouhr müssen zeigen, dass eine Minute Pause, fünf Fehler derselben Aufgabe und eine längere technische Bestätigung den Median nicht verschlechtern.

<a id="kalibrierung"></a>

## 6 · Kürzere Kalibrierung mit einer verlässlichen Ausweichmöglichkeit

Die App misst beim normalen Start bereits mit drei kurzen Stütztönen das Tonumfeld. Diese automatische Messung gehört zum Lautsprecherschutz und bleibt auch bei „Direkt loslegen“ aktiv, soweit die Einstellungen sie vorsehen. Die ausführliche Testsuite prüft zusätzlich echte Instrumententöne und viele alternative Parameter. Sie ist der zeitaufwendige Teil.

**Empfehlung** · Zuerst die Rechenzeit der bisherigen Suite verringern. Anschließend die kurze geführte Aufnahme als Vergleich entwickeln und die freie Variante gegen beide prüfen. Die erste Ansicht darf wenige frei gewählte Töne anbieten, sobald die Messung selbst erkennt, wann sie mehr Material benötigt.

### 6.1 Rechenzeit unabhängig von der Spieldauer kürzen

- Segmentierung, Raumprüfung, Ausgangskonfiguration, Vorauswahl, Endprüfung, Robustheit und Zusatzgrafiken separat messen. In einem lokalen Test mit einem Suchbudget von 30 Sekunden dauerte die Analyse 256,6 Sekunden. Die letzten 94 Sekunden gingen in Empfindlichkeitskurven und Lautstärkematrix. Diese beiden Auswertungen im kurzen Pfad nur auf „Ausführliche Diagnose“ berechnen. Die vollständige Suite behält sie.
- Bei der kurzen Suche mit den tatsächlich übernehmbaren Einstellungen beginnen. Die notwendigen Echo-, Nachhall-, Halbton-, Oktav- und Überlappungstests reservieren. Wenn die Ausgangslösung diese Prüfungen erfüllt und keine auffällige Schwäche hat, Suche früh beenden. Sonst nur Parameter untersuchen, die zur Fehlergruppe passen. Niedrige Trefferquote bei Überlappung etwa getrennt von allgemeiner Mikrofonempfindlichkeit behandeln.
- Die feste Mindestzahl teurer Varianten in `runOptimizationPipeline`, die nachgelagerten Schleifen und einzelne lange `evaluateConfig`-Aufrufe berücksichtigen. Vor jeder Variante anhand der gemessenen Laufzeit prüfen, ob genug Zeit für die Endprüfung bleibt. Zwischen Szenarien Abbruch zulassen. Doppelte Auswertungen nur bei gleicher Aufnahme, vollständiger Konfiguration, Testgruppe und Störung wiederverwenden.
- Bei Zeitablauf die letzte vollständig geprüfte sichere Lösung behalten. Bei Abbruch ohne eine solche Lösung die Einstellungen unverändert lassen. Worker und Ausführung im Hauptthread müssen dasselbe Ergebnis liefern und alte Rückmeldungen nach einem Abbruch ignorieren. Messziel für den ersten Prototyp sind höchstens 30 Sekunden vom Mikrofonstart bis zum Ergebnis auf dem Zielgerät. Eine Überschreitung mit Grund ausweisen, keine notwendige Gegenprobe dafür streichen.

### 6.2 Was der Schüler sieht

| Phase | Kurze Anweisung | Messung und Reaktion |
|---|---|---|
| 1 von 3 | „Bitte kurz still sein. Du hörst gleich einige Töne.“ | Ruhepegel und drei Stütztöne messen, wenige repräsentative Vorgaben und den Ausklang prüfen. Bei Übersteuerung oder fehlendem Signal sofort nur diese Phase wiederholen. |
| 2 von 3 | „Spiele nacheinander einige verschiedene Töne auf dem Klavier. Spiele ein paar kurz und halte die anderen etwas länger.“ | Zunächst 5 bis 8 Einzeltöne anstreben. Gültige Anschläge live zählen, nach ausreichender Abdeckung automatisch beenden. Bei Bedarf gezielt „Noch zwei kurze Töne“ oder „Bitte einen etwas tieferen Ton“ anfordern. |
| 3 von 3 | „Lass den letzten Ton ausklingen. Wir prüfen die Erkennung.“ | Nachhall speichern, Qualität und Gegenproben prüfen. „Einstellungen passen“, „Geprüfte Einstellungen übernehmen“ oder eine konkrete fehlende Probe anbieten. |

Die freie Aufnahme braucht einen eigenen Segmentierer für einzelne Anschläge. Der vorhandene `segmentRecordedScale` erwartet eine feste Folge aus 15 Tönen. Die freie Aufnahme dort hineinzuzwingen würde falsche Tonbezeichnungen produzieren. Bei freien Tönen mindestens vier verschiedene stabile Tonhöhen, zwei kurze und zwei gehaltene Antworten, ausreichend Pegel über dem Rauschen und verwertbare Ausklänge als erste Kriterien testen. Ein Mikrofon kann bei frei gewählten Tönen die Absicht des Spielers nicht unabhängig überprüfen.

| Variante | Wofür sie sich eignet | Wann ergänzen |
|---|---|---|
| Freie Töne | Pegel, Rauschen, typische Anschläge, Klangdauer und grobe Lagen | bei Akkorden, unklarer Tonhöhe, zu ähnlichen Tönen oder fehlendem unabhängigen Sollton |
| Kurze geführte Folge | bekannte Tonhöhen, Halbtonnachbarn und gebundene Übergänge prüfen | etwa c′–e′–f′–g′ gebunden und g′–f′–e′–c′ kurz, nur fehlenden Abschnitt wiederholen |
| Vollständige Suite | Vergleichsmessung mit c′–c″–c′ je einmal gebunden und abgesetzt | wenn die kurze Messung unsicher bleibt, ein schwieriges Gerät vorliegt oder ausführliche Diagnose gewünscht ist |

Die geführte Kurzfolge parametrisiert Tonliste, Sollfolge, Beschriftungen, Livefortschritt und erwartete Testanzahl gemeinsam. Fehlende Solltöne dürfen keinen fiktiven Erfolg erzeugen. Bei einem Instrument mit engem Bereich passende Töne im verfügbaren Ausschnitt anbieten. Eine Zusatzprobe mit bewusst getrennten Anschlägen und eine mit gebundenem Wechsel vorsehen, wenn gerade diese Spielweisen unklar bleiben.

### 6.3 Wann darf die kurze Variante Standard werden?

Bei gleichen Geräte- und Lautstärkeeinstellungen die volle und die kurzen Varianten abwechselnd durchführen. Suchmaterial und unabhängige Kontrollaufnahmen trennen. Kontrollfälle umfassen Chromebook und weiteres Gerät, Lautsprecher und Kopfhörer, leises und kräftiges Klavier, Hall, Halbtöne, falsche Oktave, Legato, Staccato, frühe Antworten, Wiederanschlag und reine Stille während der Wiedergabe. Ausfälle und notwendige Nachmessungen zur Gesamtdauer zählen.

Pro Konstellation die Zahl der richtigen Erstanschläge, fälschlich als richtig gewerteten Töne, falschen Fehlermeldungen, Eigen-Auslösungen, Doppelwertungen sowie Median und 95. Perzentil der Erkennungslatenz berichten. Gleiche Testfälle paarweise vergleichen. Die kurze Variante darf in den Schutzfällen keinen Fehler erzeugen und bei Trefferquote und Latenz keine belastbare Verschlechterung zeigen. Bei kleinen Stichproben oder widersprüchlichen Ergebnissen zusätzliche unabhängige Durchläufe vorsehen. Ein ähnlicher Gesamtscore genügt nicht. Bis zum Nachweis bleibt die kürzeste geprüfte geführte Variante verfügbar, nötigenfalls die bisherige Tonleiter.

<a id="bedienung"></a>

## 7 · Eine ruhige Trainingsansicht

### Erster Besuch

Beim Laden ohne vorhandenes Profil und ohne gespeicherte Erstentscheidung ein Fenster „Wie möchtest du starten?“ mit „Kalibrierung starten“ und „Direkt loslegen“ zeigen. Erst nach der Auswahl das Mikrofon anfordern. „Direkt loslegen“ ruft aus diesem Klick unmittelbar den normalen Start mit den Voreinstellungen auf. „Kalibrierung starten“ führt in Phase 1. Nach dem Ergebnis gibt es „Training starten“. Bei Abbruch sind erneuter Versuch und Direktstart erreichbar.

Die Auswahl lokal getrennt vom exportierbaren Lernprofil speichern. Bestehende Profile überspringen das Fenster. Bei blockiertem Speicher die Entscheidung für den laufenden Besuch behalten. Bei Mikrofonverweigerung einen verständlichen Hinweis und erneuten Start anbieten. Öffnen des Fensters allein gilt noch nicht als Auswahl. Die Kalibrierung bleibt im Zahnrad erreichbar. `?debug=1` soll weiterhin direkt zur Diagnose führen.

### Bedienelemente und Zustände

| Ort | Verhalten |
|---|---|
| Oben rechts | Ein Zahnrad öffnet Tonraum, Klang, Lautstärke, Kalibrierung, Profil und die aufklappbaren erweiterten Audioeinstellungen. Testton, Export, Import und Zurücksetzen bleiben erreichbar. |
| Mitte | Vorhandenes `#session` mit „Start“, beim Öffnen „Abbrechen“, im Spiel „Pause“, nach Pause „Weiter“. `showPhase` bleibt die gemeinsame Quelle für Bild, Text und Bedienbarkeit. |
| Innenring | Ein deutliches Kreispfeilsymbol mit eigener großer Trefferfläche ruft `repeatPrompt` genau einmal auf. Nur in der Hörphase aktiv. Die zugängliche Beschriftung lautet „Zielton wiederholen“. |
| Außenring | Zeigt den bisherigen Gesamtfortschritt mit gut lesbarer Prozentzahl. Schließt sich beim Gesamtabschluss. Ein Klick öffnet die Statistik. Die Stufennummer bleibt klein sichtbar, die Details stehen in der Statistik. |
| Unter dem Ring | Kurzer Status, fünf Rundensymbole und dezentes Feedback. Die nächste Vorgabe wartet weder auf einen Hinweis noch auf eine Animation. |

Drei getrennte, gleichrangige Schaltflächen anlegen. Kreisförmige Trefferflächen dürfen sich nicht überlagern. Außenring als eigener Statistikknopf mit zugänglichem Namen und separater Fortschrittsanzeige umsetzen. Keine ineinander verschachtelten Buttons. Auf kleinen Bildschirmen darf der Wiederholpfeil an den unteren Rand des Innenrings rücken. Tastaturfokus, Eingabetaste, Leertaste, Escape und Rückkehr zum Auslöser testen. Beim Schließen eines Dialogs keine unbeabsichtigte Wiederholung auslösen.

Beim Öffnen der Statistik oder Einstellungen eine laufende Aufgabe pausieren und die Zeitmessung entwerten. Bei „Weiter“ dieselbe offene Aufgabe wieder aufnehmen. Eine bereits vermerkte Fehlantwort bleibt erhalten. Erneutes Vorspielen eines schon gehörten Ziels als Hilfe kennzeichnen. Keine zweite Mikrofonaufnahme neben der Kalibrierung starten. Beim Schließen, Tabwechsel oder Geräteverlust ausstehende Aktionen über die Sitzungskennung absichern.

### Statistik

Oben die aktuelle Stufe und das nächste erreichbare Lernziel nennen. Darunter je Familie eine aufklappbare Zeile mit Qualität, Richtung, selbstständigen Treffern von n Versuchen, Hilfen, geübten Lagen und typischer Antwortzeit. Ein Beispiel für eine Detailzeile lautet „Reine Quarte abwärts · 7 von 8 selbstständig · 3 Lagen · Zeit noch offen“. Gezielte Übungsaufgaben separat zugänglich machen. Einzelne Antworten als „1 von 1 · noch wenig Daten“ darstellen. Die Quoten und der Gesamtfortschritt brauchen jeweils eine eigene Bezeichnung.

Bei kleinen Stichproben auf exakte Ranglisten verzichten. Erst bei ausreichenden Daten einen Vergleich mit der eigenen früheren Zeit anzeigen. Das Fenster darf keine noch zu lösende Aufgabe verraten. Statistik beim Öffnen berechnen, den Ring bei Ergebnissen oder Profiländerungen aktualisieren. Das spätere [Farb- und Ornamentkonzept](SPHAERENHARMONIE.md) bleibt außerhalb dieses Umsetzungsschritts.

<a id="abnahme"></a>

## 8 · Abnahme und Übergabe

| Test | Entscheidende Prüfungen |
|---|---|
| `node tests/check.mjs` | Familien und Richtungen, Profilversionen, eine Wertung pro Aufgabe, genaue Rückkehr, Verteilung der Lagen, Hilfen, Lob und Zeitfilter. Die fünf bestehenden Audiofehler einzeln nachverfolgen. |
| `node tests/audio-matrix.mjs` | Alle bisherigen Gruppen und neue Fälle bis c‴. Ohne Spieler keine Wertung. Bei Spielerantworten Zahl, Tonhöhe und Zeitpunkt der Entscheidungen prüfen. |
| `node tests/testsuite.mjs` | Vollständige Suite weiter prüfen. Kurze Modi gesondert testen, einschließlich fehlender Tonhöhen, schlechterer Empfehlung, Zeitüberschreitung und Abbruch. |
| `node tests/browser.mjs` und `node tests/testsuite-browser.mjs` | Browsertests für erste und spätere Besuche, neue Wege ins Menü, Ringzonen, Dialoge, Pause, Profilwechsel, Worker-Ausfall, AudioWorklet und AnalyserNode erweitern. |
| `node tests/flight-recordings.mjs --trace` und `node tests/real-stress.mjs` | Mit passenden lokalen WAV-Dateien wiederholen. Aufnahmen und Replay-Version dokumentieren. Fehlen sie, die Prüfung als offen ausweisen. |

Für den Planer dieselben 100 Zufallsfolgen wie im Prüfprotokoll verwenden. Nach einem einzigen Fehler muss bei erreichbarem Rückweg die genaue Position innerhalb der nächsten fünf Aufgaben vorkommen. Eine nur gleichartige Quarte reicht nicht. Zusätzlich je einen perfekten, dauerhaft unsicheren, nur in einer Lage erfolgreichen und langsamen, aber fehlerfreien Verlauf simulieren. Ein perfekter Verlauf muss alle erreichbaren Stufen schaffen. Wenn eine Stufe hängen bleibt, fehlenden Nachweis und Weg dorthin ausgeben. Erst den Auswahlfehler prüfen, bevor Schwellen geändert werden.

Vor der Freigabe auf schmalem Mobilbildschirm und Desktop per Maus, Tastatur und Touch prüfen. Nach Neuladen, Import und einem Bereichswechsel dürfen keine unerreichbare Aufgabe, doppelte Erfolgsmeldung oder leere Statistik entstehen. Die Bedienung mit reduzierter Bewegung muss vollständig funktionieren. Abschließend die tatsächlich geprüften Änderungen in `README.md` nachführen. Tests mit unveränderten Fehlern, neue Fehler und ausstehende Geräteprüfungen im Übergabebericht getrennt benennen.
