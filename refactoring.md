# Refactoring des Intervalltrainers

**Ziel** ist ein verhaltensgleiches Refactoring in kleinen, überprüfbaren Änderungen. Ein Entwickler soll eine Entscheidung über die Tonhöhe, die Bewertung einer Antwort oder die Speicherung einer Lektion jeweils an einer klar erkennbaren Stelle ändern und isoliert testen können.

**Bezugsstand** ist `bf072d1` auf `main` einschließlich der anschließenden lokalen Änderungen an `index.html` (Git-Blob `e4da02494869`). Berücksichtigt sind acht Modi, die Akkordbegleitung, Fortschrittsrekorde und die geänderte Mikrofonverwaltung. Alle Pakete sind Arbeitsaufträge. Die Beispiele mit neuen Funktionsnamen sind Vorschläge. Prüfe vor dem Einsatz die aktuellen Symbole und ihre Aufrufer.

**Empfohlener Einstieg** ist R00 bis R03. Danach lässt sich die Profilmigration mit echten Vergleichswerten prüfen. Bei knappem Zeitbudget folgen R05 und R13. Sie beseitigen doppelte Berechnungen in zwei voneinander unabhängigen Bereichen. Für einen isolierten Eingriff an der Begleitung zuerst R02 lesen und dann R06a, R10 und R14a heranziehen. Die empfindliche Tonerkennung kommt zuletzt.

## Arbeitsweise für ein LLM

1. Lies `AGENTS.md`, die Tabelle unten, die Verträge des betroffenen Bereichs und das Paket mit seiner exakten ID, etwa `### R06a `. Suche im Code nach dessen Symbolen. Prüfe, welche Voraussetzungen bereits im aktuellen Stand erfüllt sind.
2. Ermittle vor der Änderung die Aufrufer, die gelesenen und geschriebenen Felder und die extern sichtbaren Ergebnisse. Führe die passenden kurzen Tests am unveränderten Stand aus. Fehlt ein Nachweis, ergänze erst einen Test für das heutige Verhalten.
3. Bearbeite pro Teilschritt eine zusammenhängende Änderung. Verschiebe bestehende Ausdrücke möglichst wörtlich. Ein Umbau der Datenstruktur, neue Grenzwerte oder eine Fehlerkorrektur bekommen jeweils einen eigenen begründeten Auftrag. Behalte vorhandene Änderungen anderer bei.
4. Prüfe erst den engsten Fall und dann die für den betroffenen Bereich genannten Prüfungen. Vergleiche mit der Ausgangsmessung. Ein leerer Testfilter, ein übersprungener Browser oder ein abgebrochener Lauf zählen nicht als Erfolg.
5. Prüfe `git diff --stat`, `git diff --check` und nur die betroffenen Ausschnitte. Protokolliere Ergebnis, Restunsicherheit und nächste ID im Arbeitsbericht. Bei einem Auftrag über mehrere Pakete arbeite nach erfolgreicher Prüfung weiter.

### Kopiervorlage für einen Einzelauftrag

```text
Bearbeite R03 aus refactoring.md im aktuellen Repository.
Lies AGENTS.md und prüfe R02 anhand der vorhandenen Tests.
Suche die genannten Symbole. Liste vor dem Umbau ihre Verträge auf.
Schreibe zuerst die fehlenden Charakterisierungstests und führe sie aus.
Setze die Teilschritte in Reihenfolge um. Bewahre die öffentliche API.
Prüfe die Abnahmekriterien, danach die für die geänderten Skripte fälligen Tests.
Berichte geänderte Symbole, Testergebnisse, Abweichungen und nächste ID.
Verändere keine Test-Sollwerte, um eine unerklärte Abweichung zu verdecken.
```

### Ein Paket gezielt nachschlagen

Das folgende PowerShell-Beispiel gibt nur das angeforderte Paket aus. Für eine andere Aufgabe `$id` ändern. Die Tabellenzeile nennt die Vorgänger. Bei langen Paketen zuerst die Symbole und die Abnahme lesen.

```powershell
$id = 'R06a'
$reader = [System.IO.File]::OpenText((Resolve-Path -LiteralPath 'refactoring.md').Path)
try {
  $found = $false
  while ($null -ne ($line = $reader.ReadLine())) {
    if ($found -and $line -match '^#{1,3} ') { break }
    if ($line.StartsWith("### $id ")) { $found = $true }
    if ($found) { $line.Substring(0, [Math]::Min(500, $line.Length)) }
  }
  if (-not $found) { throw "Paket $id fehlt" }
} finally {
  $reader.Dispose()
}
```

### Reihenfolge und Abhängigkeiten

Die Nummern geben eine empfohlene Reihenfolge an. Die Spalte „Benötigt“ nennt die fachlichen Voraussetzungen. Jede Zeile ist einzeln beauftragbar. Ein hohes Risiko bedeutet, dass ein Fehler Lernstände, Zeitverhalten, Audio oder mehrere Ausführungskontexte betreffen kann.

| ID | Ergebnis | Benötigt | Risiko |
|---|---|---|---|
| R00 | Ausgangsstand und Testauswahl festhalten | – | gering |
| R01 | Gemeinsamer Skriptlader für zwei Node-Tests | R00 | gering |
| R02 | Acht reproduzierbare Trainingsverläufe | R00 | gering |
| R03 | Profilversionen und Audioeinstellungen getrennt einlesen | R02 | hoch |
| R04 | Speicherzugriffe, Profiltausch und Import abgrenzen | R03 | hoch |
| R05 | Tasteneingabe und Antwortverarbeitung entflechten | R02 | mittel |
| R06 | Auswahlregeln in `Training.plan` und `planPair` trennen | R02 | hoch |
| R06a | Phrasenlänge, Stimmführung und Akkordwahl einzeln prüfen | R02 | hoch |
| R07 | Rundenabschluss und Moduswechsel absichern | R04, R05, R06, R06a | hoch |
| R08 | Fortschritt und Statistik aus denselben Daten bilden | R02 | mittel |
| R09 | Regler und sprachabhängige Anzeige vereinheitlichen | R08 | mittel |
| R10 | Start, Kalibrierung und Stoppen einer Sitzung ordnen | R00 | hoch |
| R11 | Wiedergabe, Mikrofon und Tastenantwort koordinieren | R05, R10 | hoch |
| R12 | Integration der optionalen Klavierassistenz absichern | R11 | hoch |
| R13 | Gemeinsame Audiofilter und Abtastrate | R00 | mittel |
| R14 | AudioWorklet und Analyser gemeinsam konfigurieren | R10, R13 | hoch |
| R14a | Akkordbegleitung, Vorschau und Tracker synchron halten | R06a, R10 | hoch |
| R15 | Diagnoseaufzeichnung und Dateiformate absichern | R14 | hoch |
| R16 | Tatsächlichen Analyse-Worker und Abbruchpfade testen | R01, R14 | hoch |
| R17 | Bewertung, Empfehlung und Übernahme trennen | R03, R16 | hoch |
| R18 | Modusanimation und Renderer entkoppeln | R07 | hoch |
| R19 | Layout, Tastatur und Bedienhilfen stabilisieren | R09, R11, R18 | mittel |
| R20 | Einzelne Schritte aus `PitchTracker.process` lösen | R11, R14, R15 | hoch |
| R21 | Referenzwahl der Echokompensation isolieren | R14a, R20 | hoch |
| R22 | Optional den Median ohne temporäre Arrays berechnen | R20, Messbedarf | hoch |
| R23 | Vollständigen Vergleich und Übergabe durchführen | umgesetzte Pakete | mittel |

## Architektur und feste Verträge

Die Hauptanwendung bleibt direkt als `index.html` nutzbar. Es gibt keinen Build-Schritt. JavaScript, CSS, WebGL 1.0, Web Audio und die Node-Tests bleiben ohne neue npm-Abhängigkeiten. Die vorhandene optionale Integration unter `amt/` bleibt separat. Andere HTML-Seiten und die ausgelieferten Modelldateien liegen außerhalb dieses Umbaus.

| Bereich in `index.html` | Ungefähre Zeilen am Ausgangsstand | Zuständigkeit nach dem Umbau |
|---|---:|---|
| `style` und `body` | 9–2238 | Layout, native Bedienelemente, Dialoge, sichtbare und zugängliche Texte |
| `training-model` | 2239–7508 | Tonraum, Lehrplan, Harmonie, Profilschema, Lernfortschritt, Auswahl und Benotung |
| `pitch-analysis` | 7509–12576 | Frequenzanalyse, Kalibrierung, Echo von Vorgabe und Begleitung, Anschläge und Kandidaten |
| `browser-audio` | 12577–14118 | Signalerzeugung, Pad-Stimmen, Routing, Erfassung, Wiedergabe und Freigabe |
| `flight-recorder` | 14119–14604 | Diagnoseereignisse, Ringpuffer und WAV-Format |
| `testsuite-engine` | 14605–16363 | Audio-Check, Szenarien, Optimierung und Bericht |
| `application` | 16370–23050 | Sitzung, Adapter, Darstellung, Interaktionen und Audio-Check-Dialog |

### Ausführungskontexte

- **Browser.** Die sechs klassischen Skripte teilen sich lexikalische Bindungen. `const` und `let` sind hier nicht automatisch Eigenschaften von `window`. Behalte Schreibweise, Reihenfolge und IDs der öffnenden `<script id="…">`-Tags bei. Der Block `piano-samples` enthält Daten. Lasse ihn bytegenau unverändert.
- **Node.** `tests/check.mjs` kompiliert auch `application`, führt den Block aber nicht aus. `tests/testsuite.mjs` überspringt ihn ganz. `tests/analyze-recording.mjs` lädt für `loadAppPitchEngine` nur Modell und Tonanalyse. `tests/thirds.mjs` nutzt die ersten drei Blöcke. Neue gemeinsam benötigte Helfer müssen vor ihren Verbrauchern erreichbar sein.
- **Analyse-Worker.** `buildWorkerScript` verbindet `training-model`, `pitch-analysis`, `browser-audio` und `testsuite-engine` in dieser Reihenfolge. DOM, Speicher, Recorder und `application` stehen dort nicht zur Verfügung. Browser-APIs in Methoden erst bei deren Aufruf verwenden.
- **AudioWorklet.** `workletSource()` liefert eigenen Quelltext. Konstanten über `processorOptions` übergeben. `interval-capture` kennt keine umgebenden Hilfsfunktionen der Seite.
- **Klavierassistenz.** `amt/assist.mjs?v=5` wird als Modul geladen. Es liest laufend Bindungen der klassischen Skripte. Ein pauschaler Wechsel zu ES-Modulen oder das Einschließen der gesamten Anwendung in eine Funktion würde diese Zugriffe unterbrechen.

### Weg einer Antwort

```text
promptNote → PracticeAudio.cue → PitchTracker.cue (nur mit Mikrofon)
    │
    ├─ AudioWorklet / AnalyserNode → PracticeAudio.analyse
    │  → PitchTracker.process → handleFrame → ggf. pianoAssist.frame
    │  → gradeMicrophone → Training.submit / applyAnswer
    │
    └─ Taste / Tap / Buchstabe → playKey → submitPianoKey → Training.submitKey
                                      ↓
       Training.applyAnswer → ggf. answerPair → record / recordPair
       → ggf. finishRound → handleAnswer → nächste Wiedergabe / render / speichern
```

`PitchTracker` liefert Beobachtungen. Die Zielnote entscheidet über die Bewertung in `Training`. Die Anwendung verwaltet Zeitpunkte und Nebenwirkungen. Diese Trennung verhindert, dass die erwartete Antwort bei einer Umstrukturierung unbemerkt in die Tonhöhenschätzung einfließt.

| Wert | Einheit oder Identität | Kritische Stelle |
|---|---|---|
| `time`, `start`, `end`, `join`, `lastJoin`, `responseAt`, `partAt` | Sekunden der AudioContext-Zeit | Mikrofon und virtuelle Tasten haben unterschiedliche Freigaberegeln |
| `stableFor` und `elapsed` | Sekunden, `elapsed` kann `null` sein | Messung ungültig lassen, fehlende Zeit nicht in null Sekunden umwandeln |
| Präferenzen mit `Ms`, `performance.now()` | Millisekunden | Erst an der jeweiligen Grenze umrechnen |
| `context.sampleRate`, `analysisRate` | Samples pro Sekunde | Nach Dezimierung verschiedene Raten |
| `task.id` und `cue.playbackId` | Aufgabe und einzelne Wiedergabe | Wiederholung behält die Aufgabe und erhält eine neue Wiedergabe-ID |
| `training.trainingMode` und `training.mode` | Lektion und Schlüssel für Reaktionszeiten | `training.mode` stammt aus `timeMode` und kann z. B. auf `-speaker` enden |
| `profile.points` | gespeicherte ganze Punkte | `fmtPoints` zeigt den zehnfachen Wert mit `BigInt` an |
| `task.notes` und `task.chord.voices` | nachzuspielende Töne und klingende Begleitstimmen | In der Harmonie kann eine Aufgabe einen, zwei oder drei Zielklänge haben. `training.paired` ist dort falsch. |
| `stagePeak` und `peakProgress` | bisheriger Stufen- und Gesamtfortschritt im Intervall [0, 1] | Rohwerte bleiben für die Leistungsbeurteilung verfügbar. R03 und R08 beschreiben die Grenzen. |
| `openedWallAt` und `lastFrameWallAt` | Millisekunden ab `performance.now()` | Die Prüfung der Mikrofonaktivität muss auch bei angehaltener Audiozeit funktionieren. |

## Prüfungen

### R00 Ausgangsstand und Testauswahl

**Arbeitsbereich** ist das Repository-Stammverzeichnis. Dieses Paket ändert keine Produktivdateien. Prüfe mit PowerShell 5.1 zuerst Branch, lokale Änderungen, Node-Version und relevante Symbole.

```powershell
git status --short --branch
git log -1 --format='%h %s'
git hash-object index.html
node --version
Select-String -LiteralPath 'index.html' -Pattern '^    (class Training |function parseProfile\(|class PitchTracker |class PracticeAudio |function createArmillary3D\()' |
  Select-Object -First 20 |
  ForEach-Object { '{0} {1}' -f $_.LineNumber, $_.Line.Trim().Substring(0, [Math]::Min(460, $_.Line.Trim().Length)) }
```

Lies gezielt Fenster von 50 bis 200 Zeilen. Begrenze ausgegebene Zeilen auf 500 Zeichen. Überspringe eingebettete Audiodaten vor jeder Ausgabe, auch bei Diffs. Zeige bei Tests die Zusammenfassung und im Fehlerfall die relevanten Details. Bewahre den Prozess-Exitcode. Verwende keine vollständigen Dateiausgaben oder automatischen Neuformatierungen.

**Messungen** mit Node `v24.12.0` und `tests/check.mjs` im Stand `14e79cf26d3a`. Beim ersten Befehl mit `index.html` im Stand `5f746ddb61ca` bestanden 16 von 18 Fällen. Die fünf Fälle in `piano-judge.mjs` bestanden. Nach der lokalen Änderung der Fortschrittsberechnung im Stand `e4da02494869` bestanden beim kürzeren Kontrolllauf 12 von 14 Fällen. Dieselben zwei Fälle scheiterten erneut. Das sind Teilprüfungen. Für Node wird mindestens Version 22 benötigt.

```powershell
node --test-name-pattern="older profiles|piano sound defaults|piano keys score|only the first error|after the anchor|direct stage jump|Issue recorder|three-note prompts|pair speaker guard|without retreating|diatonic harmony keeps|harmony and chromaticHarmony graduate|all selectable timbres|80s chord pad" tests/check.mjs
node tests/piano-judge.mjs
# Kürzerer Kontrolllauf für Lernen, Fortschritt, Profil und Erkennung
node --test-name-pattern="older profiles|piano sound defaults|piano keys score|only the first error|after the anchor|direct stage jump|Issue recorder|three-note prompts|pair speaker guard|without retreating" tests/check.mjs
```

Führe jeden Befehl einzeln aus und prüfe jeweils `$LASTEXITCODE`. Bei `spawn EPERM` durch die Prozessisolation funktioniert für diese einzelne Datei unter Node 24 auch `node --test-name-pattern="piano keys score" tests/check.mjs`. Den gewünschten Filter einsetzen und die Trefferzahl kontrollieren.

| Prüfgruppe | Befehl oder Filter |
|---|---|
| Profil | `older profiles\|v3 migration\|piano sound defaults\|direct stage jump\|migrate old profiles\|refactor profile` |
| Training | `refactor round\|after the anchor\|only the first error\|piano keys score\|note pairs require order\|triples graduate\|Octave-independent` |
| Planung | `refactor round\|post-miss round\|adaptive pedagogy\|Focus-Boost\|later intervals\|two-key range` |
| Harmonie | `harmony and chromaticHarmony graduate\|diatonic harmony keeps\|refactor harmony` |
| Fortschritt | `without retreating\|diatonic harmony keeps\|direct stage jump\|refactor progress` |
| Klang | `all selectable timbres\|80s chord pad\|refactor pad` |
| Signale | `three-note prompts\|pair speaker guard\|pair recognition\|a late pilot\|room calibration\|partitioned echo\|3-anchor calibration\|refactor DSP` |
| Diagnose | `Issue recorder` und bei Browseränderungen `node tests/browser.mjs` |
| Oberfläche | `node tests/browser.mjs` |
| Assistenz | `node tests/piano-judge.mjs` und der Integrationstest aus R12 |
| Audio-Check | `node tests/testsuite.mjs` und `node tests/testsuite-browser.mjs` |
| Kern | `node tests/check.mjs` nach Änderungen an mindestens einem der fünf Kernskripte |

Die Filter stehen für das Argument von `--test-name-pattern` mit `|` als Alternation. Beispiel für die Profilgruppe in PowerShell.

```powershell
node --test --test-name-pattern="older profiles|v3 migration|piano sound defaults|direct stage jump|migrate old profiles|refactor profile" tests/check.mjs
```

Für Änderungen nur an `application`, CSS oder HTML ist die Browserprüfung entscheidend. Bei WebGL zusätzlich R18 beachten. Verwende bei Bedarf `$env:CHROME_PATH` für ein lokal installiertes Chrome, Chromium oder Edge. Schwere Benchmarks nur bei DSP-Änderungen oder ausdrücklichem Auftrag einsetzen. Keine lokalen Aufnahmen als Testdaten einchecken.

#### Zwei reproduzierte Fehler vor dem Umbau

```powershell
node --test-name-pattern="without retreating|direct stage jump" tests/check.mjs
```

**A · Lernprotokoll.** Bei Seed 8 auf Stufe 4 enthält `newLog` nach der erfolgreichen Anfangsrunde `[1, 1, 1]` und nach zwölf weiteren Runden `[1, 1, 1, 0, 0, 0]`. Der Test bei Zeile 876 verlangt ausschließlich Nullen. Das Fenster fasst zehn Einträge. Nur ein Teil der Aufgaben schreibt einen neuen Wert. Die ersten Treffer liegen noch darin. Die Stufe bleibt 4 und `ready` ist falsch.

**B · Gespeichertes Profil.** Nach dem Sprung von 1 auf 11 und zurück scheitert der Zeichenkettenvergleich bei Zeile 3072. `stagePeak` steht nach dem Einlesen weiter vorn unter den Objektschlüsseln. Der Vergleich der beiden geparsten JSON-Daten war vollständig gleich. Der folgende Schleifendurchlauf im Test nennt zudem nur sechs Modi.

**Vorschlag für einen separaten Testschritt vor R03.** Reproduziere beide Fälle zuerst. Falls die beschriebenen Verträge noch gelten, trenne die Teständerung von der Produktivänderung. Bei A direkt nach dem ersten `playRound(game)` die ersten drei Werte sichern.

```js
const warmupLog = [...profile.newLog];
assert.deepEqual(warmupLog, [1, 1, 1]);
```

Ersetze nur die Prüfung von `profile.newLog.every(...)` durch die Prüfung beider Abschnitte. Behalte die bisherigen Aussagen zu Schwierigkeit, Aufstieg, Fokus und sichtbarem Fortschritt.

```js
const failedLog = Array.from(profile.newLog).slice(warmupLog.length);
assert.deepEqual(Array.from(profile.newLog).slice(0, warmupLog.length), warmupLog);
assert.deepEqual(failedLog, [0, 0, 0]);
```

Bei B die vollständigen Profilvergleiche durch `assertProfileData(restored, p)` und `assertProfileData(reparsedMulti, multi)` ersetzen. Die Schleife über `multi.mode` liest `for (const mode of runInContext('TRAINING_MODES', context))`. Das prüft auch beide Harmonie-Modi. Die Reihenfolge von Listen und jeder Feldwert bleiben Teil des Vergleichs.

```js
function assertProfileData(actual, expected) {
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), JSON.parse(JSON.stringify(expected)));
}
```

Beide modifizierten Testfälle liefen im Speicher mit dem unveränderten Modell durch. Die Dateien im Repository enthalten weiterhin die ursprünglichen Tests. Prüfe mit einer absichtlich veränderten Kopie, dass ein fehlender `stagePeak` und ein zusätzlicher Treffer weiterhin auffallen. Beim Vergleich von gespeicherten Texten in R04 und WAV-Bytes in R15 gilt weiterhin exakte Gleichheit.

#### Welche Beispiele bereits erprobt wurden

Die folgenden Ergebnisse stammen aus temporären Vergleichen im Speicher beim Erstellen des Plans. Sie dienen als Orientierung für die nächsten Tests. Im Repository müssen die Tests bei Umsetzung des jeweiligen Pakets noch angelegt werden.

| Pakete | Vergleich am Bezugsstand | Grenze der Aussage |
|---|---|---|
| R02 bis R07 | Alle acht Startfolgen, Profilleser, Fortschrittsfelder, Tastenzuordnung und Bonus. Für R06a zusätzlich 100 Aufgaben auf fünf Stufen in beiden Harmonie-Modi. | Die 100 Aufgaben wurden korrekt beantwortet. Fehlversuche und Vorschau gesondert vergleichen. |
| R08 bis R14a | Anzeigegrenzen, neun Reglerbindungen, Startverzögerungen, Filterkette und wiederholter Akkord. | Die Audioknoten waren Testdoppel. Sichtprüfung und Gerätewechsel stehen aus. |
| R15 bis R17 | Zwölf bytegleiche WAV-Ausgaben, Fehlernachricht aus dem produktiven Worker-Quelltext und fünf Fälle der Freigabeentscheidung. | Der Worker lief in einer Node-VM. Browserstart, erfolgreicher Analyseablauf und Abbruch bleiben separat zu prüfen. |
| R20 bis R22 | 80 synthetische Frames mit Diagnosedaten, fünf Fälle der Referenzwahl und 800 Medianvergleiche. | Keine Aussage über die Laufzeit im Browser oder eine Verbesserung der Tonerkennung. |

**Abnahme.** Basiscommit, Node-Version, passende Prüfgruppen und vorhandene Fehler sind bekannt. Vergleiche bei der Abnahme mit demselben Befehl. Bewerte nach einer separaten Testkorrektur den neuen Ausgangsstand erneut.

### R01 Skriptlader der Node-Tests vereinheitlichen

**Dateien** sind `tests/check.mjs`, `tests/testsuite.mjs` und neu `tests/trainer-context.mjs`. Beide Tests extrahieren dieselben klassischen Skripte. Die Unterschiede bei `application` bleiben ausdrücklich erhalten.

1. Behalte das bestehende Laden der HTML-Zeichenkette in den beiden Tests bei. Verschiebe nur Extraktion, Kompilierung und Ausführung in den Helfer.
2. Ersetze die jeweilige Schleife durch den unten gezeigten Aufruf. Importiere dort aus `node:vm` weiterhin `runInContext`. Prüfe vor dem Entfernen weiterer Imports ihre Verwendungen.
3. Lasse die anwendungsspezifischen `runInContext`-Abfragen in den Tests. `loadEngine` aus `tests/analyze-corpus.mjs` hat bewusst eigene eingebaute Objekte und Zeitmessung. Behalte diesen Kontext separat.

```js
// Neue Datei tests/trainer-context.mjs
import assert from 'node:assert/strict';
import { Script, createContext } from 'node:vm';

const expectedIds = [
  'training-model', 'pitch-analysis', 'browser-audio',
  'flight-recorder', 'testsuite-engine', 'application',
];

export function createTrainerContext(html, { compileApplication = false } = {}) {
  const blocks = [...html.matchAll(/<script id="([^"]+)">([\s\S]*?)<\/script>/g)];
  assert.deepEqual(blocks.map(match => match[1]), expectedIds);
  const context = createContext();
  for (const [, id, source] of blocks) {
    if (id === 'application' && !compileApplication) continue;
    const script = new Script(source, { filename: id });
    if (id !== 'application') script.runInContext(context);
  }
  return context;
}
```

```js
// Import in beiden Dateien
import { createTrainerContext } from './trainer-context.mjs';
```

In `check.mjs` lautet der Ersatz `const context = createTrainerContext(html, { compileApplication: true });`. In `testsuite.mjs` lautet er `const context = createTrainerContext(html);`.

**Abnahme.** Teste den Schnelltest aus R00 und `node tests/testsuite.mjs`. Prüfe mit künstlichen, kurzen Skriptblöcken, dass fehlende oder doppelte IDs auffallen, ein Syntaxfehler in `application` nur bei aktivierter Kompilierung auffällt und kein DOM-Code läuft. Frische Aufrufe erhalten getrennte Kontexte.

### R02 Acht Trainingsverläufe als Referenz sichern

**Einfügeort** ist `tests/check.mjs` hinter `randomSource`. Verwende den vorhandenen Generator. `playRound` macht pro Aufgabe nur eine Einreichung und deckt damit die Mehrtonaufgaben dieses Vergleichs nicht ab.

Die Werte wurden am Ausgangsstand mit Seed 41 und `submitKey` gemessen. Sie prüfen die komplette erste Runde einschließlich des Punktestands nach dem Bonus und der bis dahin verbrauchten Zufallszahlen. Globale Aufgaben-IDs bleiben aus dem Vergleich heraus.

```js
function firstRoundTrace(mode) {
  const p = createProfile();
  p.chromaticUnlocked = true;
  p.mode = mode;
  let draws = 0;
  const next = randomSource(41);
  const g = new Training(p, () => { draws++; return next(); });
  const tasks = [];
  for (let i = 0; i < 5; i++) {
    const task = g.current;
    const notes = Array.from(task.notes ?? [task.note], n => n.midi);
    tasks.push(notes.join('-'));
    for (const [j, midi] of notes.entries()) {
      const expected = j === notes.length - 1 ? 'correct' : 'partial';
      assert.equal(g.submitKey(midi, .42), expected);
    }
  }
  assert.ok(g.review);
  return [tasks.join(' '), p.points, draws];
}

test('refactor round preserves eight opening sequences and RNG use', () => {
  const cases = {
    diatonic: ['60 62 64 65 64', 131, 6],
    chromatic: ['60 61 63 61 60', 131, 9],
    pairs: ['60-62 62-64 65-64 64-65 67-65', 155, 41],
    chromaticPairs: ['60-61 61-63 65-64 64-62 62-60', 155, 195],
    triples: ['60-62-64 64-65-64 64-65-67 67-69-71 71-69-67', 155, 57],
    chromaticTriples: ['60-61-60 60-62-64 64-65-66 66-64-63 63-61-60', 155, 111],
    harmony: ['60 64 67 72 67', 131, 17],
    chromaticHarmony: ['60 64 67 72 67', 131, 17],
  };
  for (const [mode, expected] of Object.entries(cases)) {
    assert.deepEqual(firstRoundTrace(mode), expected, mode);
  }
});
```

Lege zusätzlich einen Test für die Reihenfolge der Freischaltung an. `TRAINING_MODES` legt die Reihenfolge der Modi in Teilen der UI fest. Die fachliche Folge kommt aus `completionTarget`. Die Spalte „Zustand“ bezieht sich auf `modeState(p, mode)`.

| Modus | Stufen bei Standardumfang | Zustand | Abschluss führt zu |
|---|---:|---|---|
| `diatonic` | 16 | `p` | `pairs` |
| `pairs` | 14 | `p.pairs` | `triples` |
| `triples` | 10 | `p.triples` | `harmony` |
| `harmony` | 16 | `p.harmony` | `chromatic` |
| `chromatic` | 12 | `p.chromatic` | `chromaticPairs` |
| `chromaticPairs` | 20 | `p.chromaticPairs` | `chromaticTriples` |
| `chromaticTriples` | 18 | `p.chromaticTriples` | `chromaticHarmony` |
| `chromaticHarmony` | 16 | `p.chromaticHarmony` | `null` |

**Abnahme.** Gruppe Training. Prüfe `completionTarget({ type: 'complete', mode })` gegen jede Tabellenzeile sowie ein fremdes Ereignis gegen `null`. Für `modeStageCount` und `modeState` bei Bedarf `runInContext('({modeStageCount, modeState})', context)` im Test verwenden. Bei einer Abweichung zuerst die erste unterschiedliche Aufgabe und die Zahl der Zufallsaufrufe vor dieser Aufgabe vergleichen.

## Lernstand und Training

### R03 Profilversion und Audiomodell trennen

**Symbole** in `training-model` sind `createProfile`, `parseProfile`, `DEFAULT_PREFERENCES`, `PREFERENCE_RANGES`, `readDiatonicMemory`, `validateHistory`, `validateChromaticState` und `readStageJumpState`.

**Erstes Risiko.** Die Version des Profils und `preferences.audioModel` sind zwei unabhängige Angaben. Ein Profil der Version 5 kann alte Audioeinstellungen enthalten. Die Migration liest gezielt bekannte Felder in ein neues Profil ein. Ein flaches Kopieren der Eingabe würde diese Prüfung umgehen.

1. Sichere die vorhandenen Sonderfälle vor dem Umbau. Füge folgenden Test in `tests/check.mjs` nahe `older profiles` ein.
2. Teile `parseProfile(text)` in den öffentlichen Einstieg und `profileFromData(data)`. Die bisherige Logik ab der Formatprüfung wandert vollständig in `profileFromData`. Der Einstieg bleibt `function parseProfile(text) { return profileFromData(JSON.parse(text)); }`.
3. Extrahiere ab der Timbre-Prüfung bis einschließlich der `boolKeys`-Schleife `readPreferences(raw, target)`. Aufruf ist `readPreferences(data.preferences, profile.preferences)`. Ersetze in diesem Block nur `data.preferences` durch `raw` und `profile.preferences` durch `target`. Der Helfer mutiert die vorbelegten Standardwerte und verwendet keine Browser-APIs.
4. Löse erst anschließend den Block für Version 5 in `readVersion5Modes(data, profile)` aus. Behalte die Reihenfolge der Validierung und der Ausnahmen. Modusspezifische Daten folgen erst nach Prüfung der Basisdaten.

```js
test('refactor profile keeps audio migration independent of version', () => {
  function restore(audioModel, extra = {}) {
    const p = createProfile();
    Object.assign(p.preferences, {
      audioModel, cueDurationMs: 320, nextDelayMs: 300,
      volume: 125, difficulty: 1.6, speakerGuard: false, pianoSound: false,
    }, extra);
    return parseProfile(JSON.stringify(p)).preferences;
  }
  assert.equal(restore(2).speakerGuard, true);
  assert.equal(restore(2).pianoSound, false);
  assert.equal(restore(3).cueDurationMs, 200);
  assert.equal(restore(3).nextDelayMs, 500);
  assert.equal(restore(4).cueDurationMs, 320);
  assert.equal(restore(4).nextDelayMs, 500);
  assert.equal(restore(5).nextDelayMs, 300);
  assert.equal(restore(5).volume, 100);
  assert.equal(restore(5).difficulty, 2);
  assert.equal(restore(5, { volume: '12' }).volume, 70);
  assert.equal(restore(5, { speakerGuard: 'false' }).speakerGuard, true);
});
```

| Profilversion | Beizubehaltendes Verhalten |
|---|---|
| 1 und 2 | Punkte, Rundenzahl, zulässige Präferenzen und diatonisches Gedächtnis lesen, Lehrplan neu beginnen |
| 3 | Fähigkeiten lesen, Tonraum 45–76 wiederherstellen, Stufenprotokolle bei 7 bis 11 zurücksetzen |
| 4 | Historie validieren, Freischaltung aus dem Abschluss ableiten |
| 5 | Modus und Freischaltstatus prüfen, optionale Teilzustände lesen, Studien, Fortschrittsrekorde und Stufensicherungen je Modus validieren |
| Unbekannt oder defekt | Bestehende Ausnahme auslösen, keinen teilweise gelesenen Zustand zurückgeben |

**Erweiterungen innerhalb von Version 5.** Alte v5-Profile können beide Harmonie-Zweige vermissen. `createProfile` legt sie an. Für `harmony` werden `readDiatonicSkills` und `validateHistory` mit beiden Flags auf `true` und der Länge von `HARMONY_STAGES` aufgerufen. Für `chromaticHarmony` gilt das entsprechend für `validateChromaticState` und `CHROMATIC_HARMONY_STAGES`. Diese Flags beschreiben das Speicherformat. Die Laufzeitmerkmale `paired` und `triple` weichen davon ab.

`readPreferences` enthält auch die Prüfung von `padTimbre` gegen `PAD_TIMBRES`. Gültig sind `juno`, `velvet` und `glass`. `padLevel` durchläuft `PREFERENCE_RANGES`. Null Prozent muss stumm bleiben. Prüfe getrennt alle Werte von `TIMBRES` und `AUTO_TIMBRE`. `readStageJumpState` akzeptiert fehlende Rekorde und endliche Werte von 0 bis 1. Gespeichert werden nur positive Werte. Der folgende Test ergänzt den Bestand.

```js
test('refactor progress preserves mode peaks and rejects corrupt snapshots', () => {
  const p = createProfile();
  p.mode = 'harmony';
  p.preferences.padLevel = 0;
  p.harmony.peakProgress = .72;
  p.harmony.stagePeak = .6;
  p.harmony.stageBackups = {
    2: { stageNew: 0, stageLog: [], newLog: [], stagePeak: .31 },
  };
  const read = () => parseProfile(JSON.stringify(p));
  const copy = read();
  assert.equal(copy.preferences.padLevel, 0);
  assert.equal(copy.harmony.peakProgress, .72);
  assert.equal(copy.harmony.stagePeak, .6);
  assert.equal(copy.harmony.stageBackups[2].stagePeak, .31);
  assert.equal(copy.chromaticHarmony.peakProgress, undefined);
  for (const bad of [-.01, 1.01, '0.5', null]) {
    p.harmony.stageBackups[2].stagePeak = bad;
    assert.throws(read);
  }
});
```

**Abnahme.** Profil, Fortschritt, Harmonie und Kern. Ergänze einen ungültigen Modus und fehlende optionale Teilzustände. `parseProfile(JSON.stringify(p))` erzeugt unabhängige Listen und erhält die erlaubten Lernstände. Die Tabellen mit `Object.create(null)` behalten ihren Prototyp. Die Ausgabe bleibt `format: 'intervalltrainer'` mit `version: 5` und `audioModel: 5`.

### R04 Speichern, Import und Profiltausch abgrenzen

**Symbole** in `application` sind `readProfile`, `saveProfile`, `replaceProfile`, der Listener für `profile-file`, `reset` und `storage`. Trenne das Schreiben des Textes von der UI-Meldung. Ein Speicherobjekt als Parameter erlaubt einen Test mit selbst definierten `getItem`-, `setItem`- und `removeItem`-Methoden.

```js
// In application neben saveProfile. PROFILE_STORAGE bleibt unverändert.
function writeStoredProfile(storage, current, mode, discardLegacy) {
  const snapshot = mode === current.mode ? current : { ...current, mode };
  const text = JSON.stringify(snapshot);
  storage.setItem(PROFILE_STORAGE, text);
  if (storage.getItem(PROFILE_STORAGE) !== text) throw Error('Speicherfehler');
  if (discardLegacy) {
    for (const key of LEGACY_PROFILE_STORAGES) storage.removeItem(key);
  }
}

function saveProfile({ discardLegacy = false, mode = profile.mode } = {}) {
  try {
    writeStoredProfile(localStorage, profile, mode, discardLegacy);
  } catch {
    setNotice('notice.saveFailed');
  }
}
```

1. Belasse den Zugriff auf `localStorage` innerhalb von `try`. Schon das Lesen der Eigenschaft kann scheitern. Die Lesereihenfolge bleibt v5, v4, v3, v2, v1. Der erste Wert ungleich `null` entscheidet. Bei einem nicht lesbaren, nicht leeren Text bleibt die Sicherung unter `intervalltrainer.profile.v5.unreadable` erhalten. Teste den Fall einer gültigen älteren Kopie neben einer beschädigten v5.
2. Im Import nach `await file.text()` zuerst die Identität von `input.files[0]` prüfen. Danach einmal `const data = JSON.parse(content);` und `const imported = profileFromData(data);` ausführen. `data.version === 3` steuert den Hinweis. Größenlimit 4.000.000 Byte, Fehlerbehandlung und `finally` beibehalten.
3. `replaceProfile` bleibt für Stoppen, Leeren alter Meldungen und Timer, Schließen der Dialoge, Verwerfen veralteter Audio-Check-Daten, Neubau von `Training` und sofortige Darstellung zuständig. Gliedere diese Folge in lokale Helfer. Behalte den Zeitpunkt von `profile = replacement` bei.
4. Prüfe getrennt den Reset mit `discardLegacy: true` und den tabübergreifenden `storage`-Listener. Veraltete Ereignisse und reine Sprachwechsel dürfen keinen fremden Lernstand installieren.

**Abnahme.** Profil und Oberfläche. Simuliere einen schreibgeschützten Speicher und ein falsches Ergebnis beim Zurücklesen. In beiden Fällen bleiben alte Schlüssel erhalten. `saveProfile({ mode: 'pairs' })` darf vor dem visuellen Moduswechsel `profile.mode` im Speicher der laufenden Seite nicht verändern. Eine beschädigte Importdatei lässt die laufende Lektion unangetastet.

### R05 Genau eine Tonhöhenzuordnung je Tastenantwort

**Symbole** sind `Training.submit`, `submitKey`, `applyAnswer`, `answerPair`, `submitPianoKey` und `matchesKeyTarget`. Aktuell berechnen Modell und Diagnose die nächste Lage eines Buchstabens mit derselben Formel.

```js
// In training-model bei checkAnswer. target und midi sind MIDI-Zahlen.
function keyAnswerMidi(target, midi, pitchClassOnly) {
  return pitchClassOnly ? target + mod(midi - target + 6, 12) - 6 : midi;
}
```

1. In `Training.submitKey` die Prüfungen auf Aufgabe und Ganzzahl beibehalten. Danach `midi = keyAnswerMidi(target, midi, pitchClassOnly);` verwenden. In `submitPianoKey` nur den gleichlautenden Ausdruck im Recorder-Aufruf ersetzen. `target` und `part` wie bisher **vor** der Einreichung lesen. Die Aufgabe kann bei der Rückkehr bereits den nächsten Ton enthalten.
2. `matchesKeyTarget` entscheidet über die frühe Eingabe vor einer Wiederholung. Diesen Test separat lassen. Sichere insbesondere `keyAnswerMidi(60, 6, true) === 54`, `keyAnswerMidi(60, 11, true) === 59` und `keyAnswerMidi(60, 72, false) === 72`.
3. In einem zweiten Schritt `Training.applyAnswer` bis einschließlich `if (this.paired || (task.notes && task.notes.length > 1))` stehen lassen. Ersetze den Rest durch `return this.answerSingle(task, midi, elapsed, answer);`. Verschiebe den bisherigen Rest wörtlich in die neue Methode. Behalte die Rundung an den vorhandenen Stellen. Eine einstimmige Harmonieaufgabe läuft über `answerSingle`, mehrtönige Harmonieaufgaben über `answerPair`.

| Ergebnis des Modells | Wann es vorkommt | Reaktion der Anwendung |
|---|---|---|
| `null` | keine Aufgabe, unsichere oder instabile Eingabe, unterdrückte Doppelwertung | keine neue Wiedergabe oder Wertung |
| `repeat` | falscher Anker, einmalige Mikrofonkorrektur bei zuerst gehörtem zweiten Ton oder entsprechende Assistenz | erneute Vorgabe mit `recovery` ohne manuellen Hilfepunkt |
| `partial` | richtiger Zwischenton | selbe Aufgabe, neuer Index und `cue.partAt`, keine neue Vorgabe |
| `wrong` | wertbarer Fehler | erster Fehler wird gewertet, Folgeversuche behalten die Fehlmarkierung |
| `correct` | abgeschlossene Aufgabe einschließlich gelungener Korrektur | nächste Aufgabe oder Rundenabschluss |

**Abnahme.** Training, Kern und Oberfläche. Buchstaben prüfen Tonklassen, Klaviertasten die exakte Lage. `octaveIndependent` und `octaveAvoidMidi` gelten auf dem bisherigen Mikrofonpfad. Für Wiederholungen `ASSISTED = .5` und nach einer Korrektur den bestehenden Punktezuschlag prüfen. Bei Paaren und Dreierfolgen keine Bewertung eines noch unbeantworteten Folgetons.

### R06 Entscheidungsreihenfolge der Aufgabenplanung sichtbar machen

**Symbole** sind `Training.plan`, `planPair`, `pickEasyEdge`, `pickEasyPhrase`, `addNextTask`, `syncBoosts`, `findStudy` und `updateStudy`. Die Auswahl hängt von Historie, Tonraum, Reihenfolge der Kandidaten und dem exakten Verbrauch von `this.random()` ab.

**Erste Extraktion** im Block `training-model` vor der Klasse `Training`. Ersetze in `plan` die vier Deklarationen von `guided` bis `focus` durch `const focus = singlePlanFocus(st, s);`.

```js
function singlePlanFocus(st, stage) {
  const guided = st.attempts.slice(-10);
  const sinceRegular = guided.findLastIndex(a => !practiceRole(a.role));
  const recentDrills = guided.slice(sinceRegular + 1)
    .filter(a => a.role === 'correction').length;
  if (recentDrills >= 2 || guided.length - sinceRegular > 9) return null;
  return st.focus.find(f => stage.edges.some(e => e.position === f.pos));
}
```

**Weitere Teilschritte** jeweils mit eigenem Vorher-Nachher-Vergleich durchführen.

1. In `plan` den ersten Entlastungszweig von `hasHarder && this.shouldCushionRound(...)` bis vor den Korrekturzweig isolieren. Er darf ein Ergebnis oder `null` liefern. Nur bei einem Ergebnis vorzeitig zurückkehren. Die Unterscheidung von `relief` und `review` bei reinen Fokusfehlern bewahren.
2. Korrektur, Kontrast, Transfer, Aufwärmen, Vorgriff, Fokus und normale Gewichtung in ihrer aktuellen Reihenfolge belassen. Jeweils nur einen Zweig mit genau benannten Eingaben herauslösen. Schreibzugriffe etwa auf `contrastedFocus` und `sessionWarmup` an der bisherigen Stelle ausführen.
3. In `planPair` zuerst die Auswahl für `this.preview` isolieren. Die Sonderregel für zwei verfügbare Töne im Dreiermodus bleibt davor. `reachable` behandelt stille und klingende Kanten verschieden. Ein leerer Direktvergleich fällt auf die bisherige Zielliste zurück.
4. Bei `record` und `recordPair` zunächst nur getrennte Tests für denselben Fehlertyp anlegen. Vergleiche `attempts`, `focus`, `studies`, `evidence` und `timing`. Vereinheitliche ausschließlich Berechnungen, die in beiden Pfaden dieselben Voraussetzungen und Nebenwirkungen haben.

**Abnahme.** Planung, Training und Kern. Ergänze zur ersten Runde längere Läufe mit Seeds 1, 41 und 71. Spiele mindestens einen Fehler nach dem Anker, zwei Fehler in einer Runde, eine Vorschau mit Rückkehr und eine enge Tonlage. Vergleiche je Schritt `notes` bzw. `note`, `role`, `interval.position` falls vorhanden, `status`, `review` und die Ereignisfolge. Ein unveränderter Endpunktestand allein reicht dafür nicht.

### R06a Harmonieaufgaben und Stimmführung trennen

**Symbole** im Modell sind `harmonyCurriculum`, `Training.addHarmonyTask`, `harmonyComfortLevel`, `HarmonyEngine.candidates`, `commit`, `scoreVoiceLeading` und `solveVoicing`. Die Hauptgefahr ist eine geänderte Auswahl durch einen zusätzlichen Zufallsaufruf oder einen zu frühen Schreibzugriff auf `engine.prev`.

1. Ergänze R02 um Verläufe für beide Harmonie-Modi auf den Stufen 1, 3, 8, 13 und 16. Stelle vor `new Training` die Stufe am richtigen `modeState` ein. Notiere je Aufgabe `role`, MIDI-Folge, `chord.id`, `inv`, Kopien von `voices` und `pcs`, `obligation` sowie die Anzahl der Zufallsaufrufe. Vergleiche dieselben Eingaben bei fehlerfreien Antworten, nach zwei Fehlern und in einer Vorschau. Die Tonfolgen der ersten Stufe allein decken keine Stimmwechsel ab.
2. Ziehe zuerst nur die lokale Funktion `preferPhraseLen` als Methode von `Training` heraus. Sie bleibt an denselben beiden Aufrufstellen im Startzweig und in der Kandidatenschleife. Das Filtern zählt erreichbare Noten einschließlich verschiedener Oktavlagen. Ein Set von Tonklassen hätte eine andere Größe.

```js
// Methode in Training neben harmonyComfortLevel
harmonyPhraseLength(stage, allNotes, chord) {
  const pcs = chordTargetPcs(chord, this.chromatic);
  const count = allNotes.filter(n => pcs.includes(mod(n.midi, 12))).length;
  if (stage.noteCount === 1 || count < 2) return 1;
  if (!this.chromatic && pcs.length === 1) return 1;
  if (stage.noteCount === 2 || count < 3) return 2;
  if (stage.final && this.random() < .25) return 2;
  return 3;
}
```

Ersetze `preferPhraseLen(choice.chord)` durch `this.harmonyPhraseLength(s, allNotes, choice.chord)` und `preferPhraseLen(ch.chord)` analog. Entferne `prevNoteCount` und die lokale Funktion nach Prüfung aller Verwendungen. Prüfe am finalen Dreitonfall Zufallswerte von .249 und .25. Nur der erste ergibt zwei Töne. Bei zu wenigen erreichbaren Tönen darf kein Zufallswert verbraucht werden.

3. Trenne als Nächstes den Startzweig in `addHarmonyAnchor`. Die Kandidaten mit `forceRoot`, die modale Tonika, a-Moll auf Stufe 3, die Rückfälle bei fehlender Verbindung und der Zeitpunkt von `commit` bleiben erhalten. Bei Folgeaufgaben bleiben zunächst die Gewichtung von Fähigkeiten, die Rangfolge der Kanten, die Begrenzung der Kandidaten und das Sortieren zusammen.
4. Isoliere erst danach die abschließende Verfeinerung mit `solveVoicing(engine.prev, …)`. Erhalte den Rückfall auf die gewählte Variante, wenn keine Lösung gefunden wird. Pro angelegter Aufgabe darf genau ein `commit` erfolgen. `prev.voices` und die Stimmen in `task.chord` müssen voneinander unabhängig bleiben. `VOICING_CACHE` darf nicht durch Sortieren im Aufrufer verändert werden.

**Abnahme.** Harmonie, Planung, Training und Kern. Den vorhandenen Test über alle 16 Stufen beider Modi ausführen. Die Akkorde auf Stufe 3, der Übergang zu zwei und drei Tönen, die erlaubten Akkorde in der letzten Stufe und die Erleichterung nach Fehlern bleiben gleich. Vergleiche zusätzlich bei gleichem Seed eine frische Instanz mit einer Instanz nach bereits gefülltem Cache.

### R07 Runden beenden und die nächste Lektion konsistent speichern

**Symbole** sind `finishRound`, `nextRound`, `takeEvents`, `handleAnswer`, `showTeacherEvents`, `switchTrainingMode` und `pendingModeSave`.

1. Extrahiere ausschließlich die Bonusformel aus `finishRound`. Ersetze `flowBonus` und `bonus` durch `const bonus = roundBonus(graded, hits, cleanRound, this.cleanRounds);`. Der Aufruf bleibt nach der Aktualisierung der Serie. `cleanRound` wird weiterhin anhand von Vorschau, mindestens vier bewerteten Aufgaben, Treffern und Fehlmarkierungen ermittelt.

```js
function roundBonus(graded, hits, cleanRound, streak) {
  const flowBonus = cleanRound ? Math.min(15, (streak - 1) * 5) : 0;
  return graded ? 20 + hits * 4 + (hits === graded ? 15 : 0) + flowBonus : 0;
}
```

2. Halte die Reihenfolge fest. Außerhalb der Vorschau zuerst bei `status.ready` aufsteigen, danach bei vorhandener Engine `harmonyEngine.advanceRound(this.stage)` aufrufen. Fehler lösen keinen automatischen Stufenabstieg aus. Nun Fokuszähler und Rundenzahl aktualisieren, danach Serie, Bonus und `review`. `training.current` ist bei gesetztem `review` leer. Vor `nextRound()` die Ergebnisse für `spawnRoundDrop` sichern.
3. Extrahiere in `application` den Erfolgszweig von `handleAnswer` als `handleCompletedTask()`. Lass `saveProfile()` für falsche Antworten im Fehlerzweig. Die Funktion für Erfolg muss das Speichern einschließlich des frühen Ausstiegs bei `nextMode` selbst übernehmen. Prüfe, dass ein regulärer Speichervorgang direkt nach `saveProfile({ mode: nextMode })` den Folgemodus nicht überschreibt.
4. `takeEvents()` leert die Liste. Übergib dieselbe entnommene Liste an die Ermittlung des Zielmodus und `showTeacherEvents(events)`. `onSwap` tauscht die Lektion, `onDone` schreibt eine ausstehende Änderung. `pagehide` sichert sie bei vorzeitigem Verlassen. Bei einem Abschluss wird der Zielmodus bereits während der Feier gespeichert.

5. Beim Abschluss mit Folgemodus öffnet `onDone` nach `flushSave` den Meilensteindialog. Ohne `sphere3d` folgen `applySwap` und `onDone` direkt aufeinander. Beim Abschluss von `chromaticHarmony` bleibt der Modus erhalten. Der Dialog folgt nach 1.200 ms mit `nextMode === null`. Prüfe in diesem Zeitfenster auch einen Profilwechsel. Falls sich ein veralteter Dialog öffnen lässt, protokolliere das als getrennten Fehler.

**Abnahme.** Training, Planung, Harmonie, Fortschritt, Kern und Oberfläche. Erwarte `roundBonus(4,4,true,1) === 51`, `roundBonus(5,5,true,4) === 70`, `roundBonus(5,3,false,0) === 32` und bei null bewerteten Aufgaben null. Prüfe regulären Wechsel, Abschluss, sofortigen Wechsel, fehlende `sphere3d`, Neuladen während der Feier und beide letzten Modi. Pro erfolgreichem Rundenschluss genau eine Gutschrift.

## Darstellung und Bedienung

### R08 Fortschritt und Statistik aus dem Modell ableiten

**Symbole** in `application` sind `render`, `renderSettings`, `renderStatisticsContent` und `expandedStatsRows`. `renderStatisticsContent` liest den Fortschritt aus `ui['progress-value'].textContent` zurück. Andere Ansichten berechnen ihn selbst.

**Vertrag für den Fortschritt.** Charakterisiere zuerst die folgenden Fälle in `tests/check.mjs`. Das Rendern bleibt frei von Änderungen am Profil.

| Fall | Zu erhaltendes Ergebnis |
|---|---|
| Serie von Fehlern | `rawStageLocalProgress`, `rawOverallProgress` und die Trefferquote können sinken. `overallProgress` berücksichtigt weiter `peakProgress`. `stageStatus` entscheidet mit den Leistungsdaten über den Aufstieg. |
| Rekordwerte | `stageLocalProgress` begrenzt den gespeicherten Spitzenwert regulär auf .98, in der letzten Stufe auf .99. `overallProgress` begrenzt den Rekord auf .99, bei freiem und abgeschlossenem Kurs auf 1. Die Begrenzung des Rekords erfolgt vor dem Vergleich mit dem Rohwert. |
| Manueller Sprung und Rückkehr | `jumpToStage` sichert vor dem Wechsel den lokalen Höchstwert mit den Stufenprotokollen. Bei Rückkehr wird er wiederhergestellt und der verwendete Sicherungseintrag entfernt. Der Gesamtwert gehört dem jeweiligen Modus. |
| Zu kleiner Tonraum | `course(...).blocked` begrenzt die Gesamtanzeige auf .99. In `renderSettings` zeigt `completed` separat 100 % mit Stern. Diese bestehende Unterscheidung erhalten. |

1. Teste zunächst die Übereinstimmung von Anzeige und Modell beim Öffnen, nach Fokuswechsel, Stufensprung und Sprachwechsel. Bei Abweichungen die auslösende Renderreihenfolge klären. Lasse die Aufrufe von `recordProgressPeak` in der Modelllogik an ihren bisherigen Stellen.

   In `record` und `recordPair` gilt vor der Aktualisierung die Bedingung `st.peakProgress === undefined` und am Ende `value > 0`. Bereits vorhandene frühe Rückgaben bleiben erhalten. `recordProgressPeak` reicht `rawLocal` als drittes Argument an `rawOverallProgress` weiter. Ein zweiter Aufruf von `stageStatus` für denselben Rohwert würde hier die bereits eingesparte Arbeit wieder einführen. Teste eine alte Speicherung ohne Rekord, danach Fehler, Hilfe und Treffer.
2. Extrahiere die Berechnung neben `renderSettings`. Verwende sie für `render`, die Modusangaben in `renderSettings` und die Statistik. Der Fortschrittsring benötigt den ungerundeten Wert. Sichtbare Prozentzahl und ARIA verwenden das abgerundete Ergebnis.

```js
function progressDisplay(progress) {
  const fill = progress >= 1 ? 100 : Math.min(99, progress * 100);
  return { fill, percent: Math.floor(fill) };
}

// In render anstelle der bisherigen lokalen Berechnungen
const { fill, percent } = progressDisplay(overallProgress(profile));
```

3. Für die Statistik `const { percent: pctNum } = progressDisplay(overallProgress(profile));` verwenden. Ersetze `fmtPct(pctText)` durch `fmtPct(pctNum)`. Der Stern bei `modeState(...).completed` bleibt eine separate Anzeige. Verwende für den Ring weiter `fill / 100`.
4. Hebe `readDir` aus der Schleife über `orderedIvKeys` heraus. Trenne dann `buildIntervalRows(profile, stage, tMode)` von der Darstellung. Ermittle darin `mState`, `posMap`, `poolAll` und Intervallschlüssel mit den bisherigen Modusregeln. Gib pro Zeile `ivKey`, `sample`, `up`, `down`, `inPool` und `practiced` zurück. Formatiere `label` erst beim Aufbau der UI aus `sample` und `ivKey`.
5. Teile die DOM-Erzeugung entlang der vorhandenen Abschnitte in Kopfbereich, Lernhinweise, Fokus, Intervallmatrix und spätere Stufen auf. Nutze das vorhandene `el` mit `textContent`. Belasse offene Zeilen in `expandedStatsRows`. Keine Listener bei jedem Öffnen erneut an dauerhaft vorhandene Elemente binden.

**Abnahme.** Oberfläche und Browserteil des Audio-Checks. Bei 0, 0,125, 0,999 und 1 sind die Ganzzahlen 0, 12, 99 und 100. Bei 0,125 steht der Ring auf 12,5 %. Übe beide Richtungen mit Fehler, Hilfe und Treffer. Nur `value === 1` erhöht die Trefferzahl, `ASSISTED` bleibt separat. Ohne Versuch bleibt die Quote `null`. Texte und Zahlen nach einem Sprachwechsel erneut prüfen.

### R09 Regler und Sprachwechsel vereinheitlichen

**Symbole** sind `bindSlider`, `renderSettings`, `showPhase`, `setLanguage`, `I18N` und `langListeners`. Führe eine gemeinsame Liste nur für die neun bereits gleichartig gebundenen Regler ein. Platziere sie bei `modeId` vor der ersten Verwendung.

```js
const preferenceSliders = [
  ['cue-duration', 'cueDurationMs', 'ms'],
  ['listen-gap', 'listenGapMs', 'ms'],
  ['cue-release', 'cueReleaseMs', 'ms'],
  ['next-delay', 'nextDelayMs', 'ms'],
  ['mic-threshold', 'micThresholdDb', 'dB', syncTrackerSettings],
  ['stable-correct', 'minStableCorrectMs', 'ms'],
  ['stable-wrong', 'minStableWrongMs', 'ms'],
  ['commit-cooldown', 'commitCooldownMs', 'ms', syncTrackerSettings],
  ['tuning-tolerance', 'tuningToleranceCents', 'cents'],
];

function renderPreferenceSliders(p) {
  for (const [id, key, unit] of preferenceSliders) {
    ui[id].value = p[key];
    const value = Math.round(p[key]);
    ui[id + '-value'].textContent = unit === 'cents'
      ? '±' + value + (isDe() ? ' Cent' : ' cents')
      : value + ' ' + unit;
  }
}
```

- Ersetze die neun `bindSlider`-Aufrufe nach Definition der Funktion durch `for (const [id, key, , onLive] of preferenceSliders) bindSlider(id, key, onLive);`. `renderPreferenceSliders(p)` ersetzt die korrespondierenden Wertzuweisungen. Der Aufruf für `listen-gap-row` und `is-dimmed` bleibt erhalten.
- `PREFERENCE_RANGES` ist weiterhin die Quelle der Grenzen. `input` ändert den aktuellen Wert und gegebenenfalls den Tracker. `change` speichert. Lautstärke, Schwierigkeit, Checkboxen und Rekalibrierung behalten ihre eigenen Nebenwirkungen. Auch `pad-level`, `pad-timbre` und `timbre` bleiben separat. Die Klangvorschau und das Abblenden von `pad-settings-row` außerhalb der Harmonie-Modi werden in R14a geprüft.
- Ziehe den identischen Ausdruck für `session-label` aus `showPhase` und `setLanguage` in `sessionLabelKey(phase, active)`. Priorität haben `opening`, dann eine aktive Sitzung, dann `paused`, dann Start. Lasse `t(...)` beim Rendern auswerten. `lastStatusKey` kann bei freiem Text `null` sein.
- Verschiebe danach je Dialog zusammengehörige feste DE/EN-Texte in `I18N`. Prüfe vorab die jeweilige Sprache, Platzhalter und zugängliche Beschriftung. Die Reihenfolge von `syncStaticTranslations`, `render` und `langListeners` bewahren.

**Abnahme.** Oberfläche und `node tests/testsuite-browser.mjs`. Jeder Regler hat genau einen `input`- und einen `change`-Pfad. Alle neun Felder, deutsche und englische Toleranztexte, Zurücksetzen, Live-Schwelle, ein offener Statistikdialog und die Sprachumschaltung beim Warten auf das Mikrofon bleiben bedienbar.

## Sitzung und Eingabepfade

### R10 Lebensdauer einer Sitzung ordnen

**Symbole** sind `showWelcome`, `dismissWelcome`, `toggleSession`, `calibrateActiveSession`, `beginTraining`, `stopSession`, `audioRouting.open` und `PracticeAudio.close`. Die sichtbare Phase, die Mikrofonberechtigung und das geöffnete Willkommensfenster sind unabhängige Zustände.

| Ausgangslage und Ereignis | Erwartetes Ergebnis |
|---|---|
| Sichtbarer Start mit Willkommen | Vorbereitung kann vor dem Klick laufen. Die erste Aufgabe wartet auf die Startabsicht. |
| Klick während der Vorbereitung | `startRequested` vormerken. Nach erfolgreicher Vorbereitung genau einmal beginnen. |
| Vorbereitung abgeschlossen, noch kein Klick | `welcomeReady` setzen. Keine Vorgabe starten. |
| Klavier offen, keine aktive Flugaufzeichnung und keine erzwungene Kalibrierung | `playbackOnly` ohne Tracker. Der Timer steuert den Wechsel zu `listen`. |
| Abbruch in `opening` | `idle` und Freigabe. Ein verspäteter Stream wird wieder gestoppt. |
| Unterbrechung beim Spielen | `paused` oder der bestehende spezifische Fehlerzustand. Offene Tonfolge zurücksetzen. |
| Audio-Check aus dem Willkommen | Übung schließen, Rückkehrabsicht erhalten, eigene Aufnahme starten lassen. |

1. Ergänze in `tests/browser.mjs` mit `boot` und `eventually` zunächst die Folge „Start A, Abbruch, Start B, verspätete Antwort von A“. Halte die erste Berechtigung oder Kalibrierung mit einem kontrollierbaren Promise offen. Prüfe Track-Zustände, Anzahl der Vorgaben und den Besitzer der aktuellen Sitzung.
2. Extrahiere `createPracticeSession(recorder)` mit den beiden bisherigen Callbacks aus `toggleSession`. Behalte `audio === session` in beiden Callbacks. Weise `audio` vor dem ersten `await` zu. Keine neue globale Sitzungskopie einführen.
3. Extrahiere den gemeinsamen Abschnitt für die sichtbare Kalibrierung. Die Entscheidung, ob kalibriert wird, das vorherige `waitForMic`, der Willkommenspfad und die nachfolgende Vorgabe bleiben beim jeweiligen Aufrufer.

```js
// Ersatz des gemeinsamen Blocks in toggleSession und calibrateActiveSession
async function showCalibration(session, runAnchors, runRoom) {
  ui.card.dataset.calibrating = 'true';
  showPhase('opening', 'status.calibrating');
  try {
    await session.calibrate({
      anchors: runAnchors,
      room: runRoom,
      timbre: currentTimbre(),
    });
  } finally {
    delete ui.card.dataset.calibrating;
  }
}
```

An beiden Stellen folgt auf `await showCalibration(session, runAnchors, runRoom);` die Identitätsprüfung `if (audio !== session) return;`. `runRoom` ergibt sich jeweils aus `profile.preferences.echoCanceller || isHarmonyMode(profile.mode)`. Prüfe den Sonderfall, dass A im `finally` die Anzeige einer neuen Kalibrierung B löscht. Einen vorbestehenden Fehler separat reproduzieren. Eine mögliche Korrektur löscht nur bei `audio === session`.

4. Unterteile `stopSession` in Abbruch der Eingabe, Schließen der Medien und Zurücksetzen der Anzeige. Die Reihenfolge von `restartPair`, `pianoSound.damp`, Assistenz-Trennung, `close` und `recorder.finish` erhalten. Audiozeit und Recorder bleiben bis zum Abschluss erreichbar. `audio` und `cue` vor der abschließenden UI-Aktualisierung leeren. Wake Lock freigeben.
5. Prüfe `visibilitychange`, `devicechange` und `pagehide` einzeln. Der Audio-Check besitzt eigene Timer, Streams und eine eigene Freigabe. Beim Start zuerst die Vorschau stoppen und `PracticeAudio.flushClosing()` ausführen. Ein laufender Vorschaukontext darf ausschließlich in `playbackOnly` übernommen werden. Für Mikrofonbetrieb den alten Kontext schließen und einen frischen verwenden.
6. Sichere die zeitkritischen Schritte von `audioRouting.open`. `ctx.resume()` muss synchron aus der Benutzeraktion starten. Danach auf die Aufnahme und das Resume-Promise warten, `session.closed` prüfen und gegebenenfalls erneut fortsetzen. `statechange` behandelt `suspended` und `interrupted`. `close` entfernt den Listener. Die Prüfung mit Audio-Doppeln deckt die tatsächliche Mikrofonumschaltung unter iOS Safari nur teilweise ab.

| Übergang | Kontrollpunkte für Tests mit steuerbarer Uhr |
|---|---|
| Virtuelles Klavier schließen | Ohne Tracker oder bei gestörtem Mikrofon `stopSession('idle', 'status.ready', { fadePad: false })` und neue Sitzung. Mit gesundem Mikrofon denselben Tracker behalten und `pianoEchoUntil` begrenzen. |
| `isMicHealthy()` | Mindestens ein aktiver, nicht stummgeschalteter Track. Vor dem ersten Frame zählt `openedWallAt`, danach `lastFrameWallAt`. 1.500 ms sind noch zulässig, 1.501 ms zu lang. Den Sonderwert 0 beim Öffnen separat prüfen. |
| `close(true)` mit laufender Begleitung | Tracks, Worklet und Listener sofort freigeben. Pad über .28 s ausblenden. Der Kontext wird nach 330 ms oder beim früheren `flushClosing()` geschlossen. Danach enthält `pendingCloses` diesen Eintrag nicht mehr. |
| `close(false)` und erneuter Aufruf | Ohne Wartezeit schließen. Zweites Schließen muss folgenlos sein. Einen neuen Kontext darf kein Timer der alten Sitzung schließen. |

**Abnahme.** Oberfläche und Browserteil des Audio-Checks. Teste verweigerte Erlaubnis, getrenntes Mikrofon, Routenwechsel, doppeltes Stoppen und Start mit offenem Klavier. Bei Änderungen an `browser-audio` zusätzlich Kern. Weder ein abgelöster Aufruf noch ein Timer der vorigen Sitzung darf eine neue Vorgabe abspielen.

### R11 Vorgabe, Tonerkennung und Bewertung entflechten

**Symbole** sind `promptNote`, `handleFrame`, `gradeMicrophone`, `handleAnswer`, `answerableKeyTask` und `repeatPrompt`. Ziehe zuerst nur die Startverzögerung heraus.

```js
function promptDelayMs(reason, nextDelayMs) {
  if (reason === 'start') return Math.max(nextDelayMs, FIRST_QUESTION_DELAY_MS);
  if (reason === 'follow-up' || reason === 'recovery' || reason === 'retry') {
    return nextDelayMs;
  }
  return 0;
}
```

`promptNote` verwendet `const startDelayMs = promptDelayMs(reason, p.nextDelayMs);`. Belasse `retry` für die Phasenwahl. Bei 500 ms Einstellung ergeben sich 900 ms für `start`, 500 ms für die drei genannten Folgefälle und 0 ms etwa für `repeat`, `diagnostic-repeat` und `settings`. `PracticeAudio.cue` addiert seine eigene kurze Vorlaufzeit.

**Zweiter Schritt.** Teile `handleFrame` an folgenden Grenzen. Arbeite mit dem bestehenden `trace` oder Einzelwerten. Kein zusätzliches Objekt je Frame erzeugen.

| Reihenfolge | Aufgabe | Was erhalten bleiben muss |
|---:|---|---|
| 1 | `annotateFrameTrace` nur bei vorhandenem Trace | Wiedergabe, Rolle, Teilindex, Phase, Ziel, Anker und Assistenzstatus vor der Bewertung |
| 2 | Gültigkeit der Vorgabe prüfen | `opening`, fehlende Vorgabe, falsche Aufgaben-ID, Zeitpunkt vor Start und `audio.tracker.prompt !== cue` führen zu `no-cue` samt Diagnostik |
| 3 | `updateListeningFeedback` | Lücke über 0,12 s entwertet die Zeit. Tor, Abklingen, Pegel und bisherige Drosselung der Anzeige erhalten |
| 4 | Eigenes Klavier und Nachklang | `piano-open` und `piano-echo` unterdrücken Mikrofonantworten mit der bisherigen Ausnahme für `FlightRecorder` |
| 5 | Unsicherheit und Assistenz | Hinweis auf unklare Note zeitabhängig belassen. `unresolved` vor `pianoAssist.frame` behandeln |
| 6 | Tor, Tonhöhe und Überlappung | `before-listen`, `no-pitch` und `pair-overlap` bleiben getrennte Diagnosen |
| 7 | `gradeMicrophone` | Einreichung und Nebenwirkungen erst hier abschließen |

**Zeitvertrag.** Mikrofonzeit bezieht sich auf `cue.partAt ?? (cue.strictEcho ? cue.openAt : task.firstStart)`. Die Tastenzeit bezieht sich auf `cue.partAt ?? task.firstStart` und wird bei null begrenzt. Bewahre `playerAt === null`. Der erste Start einer Aufgabe überlebt Wiederholungen. `cue` bleibt dasselbe Objekt wie `tracker.prompt`. Eine Kopie würde die Identitätsprüfung scheitern lassen.

**Inaktivität.** Prüfe `scheduleInactivityHint` mit einer steuerbaren Uhr. Der Timer startet mit der Vorlaufzeit plus der tatsächlichen Vorgabedauer plus `RESPONSE_TIME_LIMIT_SEC * 1000`. Eine offene erste Note wird zum Anker mit `timeInvalid`. Bei fortgeschrittener Folge erscheint ein Hinweis. Prüfe die Identität von `training.current` und die zulässigen Phasen im Callback. Beim Stopp, bei einer neuen Aufgabe und bei einer Wiederholung darf kein alter Hinweis erscheinen.

Teste in `recordTime` und beiden Profilvalidatoren die Zeitgrenzen 0, 15 und 15,001 Sekunden. Nur 15 liegt im zulässigen Intervall, sofern die übrigen Bedingungen erfüllt sind. Eine weiterhin richtige Tonhöhe bleibt unabhängig von der Speicherung der Reaktionszeit bewertbar.

**Abnahme.** Oberfläche, Training und Assistenz. Bei Mikrofonantworten erst Diagnose schreiben, dann Assistenz bestätigen, `tracker.commit` ausführen und schließlich `handleAnswer` aufrufen. Bei `null` entfällt dieser Abschluss. Prüfe frühe korrekte Taste bei Retry, falsche frühe Taste, erneuten Anschlag, Überlappung, zweiten und dritten Ton und Antwort während einer ausklingenden Vorgabe. Die Prüfung muss auf beiden Erfassungspfaden laufen.

### R12 Optionale Klavierassistenz absichern

**Grenze** zwischen `index.html`, `amt/assist.mjs` und `amt/judge.mjs`. Der Server in `tests/browser.mjs` liefert im Ausgangsstand nur Anfragen an `/?case=…` aus. Ein bestandener Browserlauf belegt deshalb den Betrieb ohne geladenes Assistenzmodul. `tests/piano-judge.mjs` prüft die Entscheidungslogik separat.

1. Behalte diese Fälle. Ergänze einen eigenen Browserfall, der ausschließlich die zwei Module über eine feste Zuordnung von URL-Pfad zu lokaler Datei als JavaScript ausliefert. Ermittle den Pfad ohne Querystring, damit `?v=5` und `?v=3` funktionieren. In allen anderen Fällen muss der bisherige Server unverändert reagieren.
2. Setze vor dem Laden des Dokuments für diesen Test `localStorage.setItem('ear.pianoAssist.v1', '0')`, etwa über `Page.addScriptToEvaluateOnNewDocument`. So wird das Modul geladen, ohne das Modell zu starten. Entferne die Testinjektion nach dem Fall und prüfe das API im Seitenkontext.

```js
// In tests/browser.mjs nach dem Laden des speziellen Testfalls
assert.equal(await page.evaluate(`
  ['connect', 'disconnect', 'frame', 'committed'].every(
    name => typeof window.pianoAssist?.[name] === 'function'
  ) && !get('net-toggle').checked && !get('piano-net').hidden
`), true);
```

3. Kapsle anschließend in `amt/assist.mjs` zunächst nur die Prüfung in `current()`. Trenne Gültigkeit von Sitzung und Vorgabe von der fachlichen Freigabe. Behalte die Prüfung von `tap.session`, `lastCue`, `tracker.prompt`, `cue.taskId`, `gateOpen`, `phase`, `pianoOpen` und `pianoEchoUntil`. Werte den aktuellen Zustand bei jedem Aufruf aus.
4. Eine regulär richtige Antwort bleibt synchron. Prüfe mit einem kontrollierten Testdoppel für verspätete Ergebnisse die Rückgaben `original`, `repeat` und `supported` sowie den Wechsel der Aufgabe. `supported` entwertet die Zeit und übergibt `null` als Dauer. `disconnect` löscht ausstehende Entscheidungen. Keine spätere Aufwertung einer bereits abgeschlossenen Aufgabe.

5. Trenne bei `connect` und `disconnect` die Eigentümerschaft der Audioquelle. Eine vorhandene `session.microphone` wird wiederverwendet. Beim Abbau nur ihre Verbindung zu `firstFilter` lösen. Ausschließlich bei `ownSource` darf die Assistenz alle Ausgänge der Quelle trennen. Prüfe mit protokollierenden Knoten auch den Fehlerpfad während des Aufbaus. Das Hauptmikrofon muss nach dem Abschalten der Assistenz weiterhin Frames liefern.
6. Prüfe in beiden Überlappungstests `training.paired || task.notes?.length > 1`. Ein Einzeltontreffer über einem Akkord und der zweite Ton einer Harmoniephrase benötigen verschiedene Behandlung.

**Abnahme.** Assistenz und Oberfläche. Modul fehlt, Modul geladen und ausgeschaltet sowie verspätetes Ergebnis werden getrennt geprüft. Das echte Netz mit Mikrofon, Modell und Worker bleibt ein gesonderter Integrationstest. Erfolgreiche Tests mit einem Doppel ausdrücklich als solche ausweisen.

## Browser-Audio und Diagnose

### R13 Filter und Abtastrate gemeinsam festlegen

**Fundstelle.** `PracticeAudio.open` in `browser-audio` und `SuiteAudioSession.open` im Audio-Check von `application` erzeugen jeweils zwei nahezu identische Filterketten und berechnen denselben Dezimierungsfaktor. Das ist der erste geeignete gemeinsame Baustein. Eine Basisklasse für beide Sitzungen ist hierfür unnötig.

**Einfügeort** vor `class PracticeAudio` in `browser-audio`. Die Funktionen greifen nur beim Aufruf auf einen AudioContext zu.

```js
function captureStride(sampleRate) {
  return Math.max(1, Math.round(sampleRate / 12000));
}

function connectCaptureBand(context, source) {
  const high = context.createBiquadFilter();
  high.type = 'highpass';
  high.frequency.value = 36;
  high.Q.value = .707;
  const low = context.createBiquadFilter();
  low.type = 'lowpass';
  low.frequency.value = Math.min(3900, context.sampleRate * .19);
  low.Q.value = .707;
  source.connect(high).connect(low);
  return low;
}
```

1. Ersetze in `PracticeAudio.open` die lokale Filterfunktion und ihre Aufrufe durch den folgenden Block. `microphone` bleibt für den ungefilterten Piloteingang verfügbar. Behalte `this.microphone = microphone` vor dem Filteraufbau bei. Die Assistenz greift auf genau diesen Knoten zu.

```js
const lowpass = connectCaptureBand(context, microphone);
const refLowpass = connectCaptureBand(context, this.output);
const stride = captureStride(context.sampleRate);
```

2. In `SuiteAudioSession.open` entsprechend `ctx` als Kontext übergeben und `this.stride = captureStride(ctx.sampleRate);` setzen. Die Berechnung der jeweiligen `analysisRate` bleibt erhalten. Der Ausgangspegel startet im Training bei 0 und im Audio-Check bei 1.
3. Übertrage nur diese Verdopplung. `audioRouting.open` steuert weiter die Geräteauswahl. Der Regelbetrieb entnimmt `refRingSize` dem Canceller, der Audio-Check berechnet seine eigene Größe.

**Test nach der Extraktion** in `tests/check.mjs` mit einem kleinen Ersatz für den Browser-Audiographen.

```js
test('refactor DSP keeps capture rates and filter order', () => {
  const { captureStride, connectCaptureBand } =
    runInContext('({ captureStride, connectCaptureBand })', context);
  for (const [rate, stride, expected] of [
    [16000, 1, 16000], [44100, 4, 11025], [48000, 4, 12000], [96000, 8, 12000],
  ]) {
    assert.equal(captureStride(rate), stride);
    assert.equal(rate / stride, expected);
    const path = [];
    function makeNode() {
      return { frequency: {}, Q: {}, connect(next) { path.push(next); return next; } };
    }
    const ctx = { sampleRate: rate, createBiquadFilter: makeNode };
    const output = connectCaptureBand(ctx, makeNode());
    assert.equal(output, path[1]);
    assert.deepEqual(path.map(n => [n.type, n.frequency.value, n.Q.value]), [
      ['highpass', 36, .707], ['lowpass', Math.min(3900, rate * .19), .707],
    ]);
  }
});
```

**Abnahme.** Signale, Kern, Oberfläche und Audio-Check. Prüfe getrennte Filterinstanzen für Mikrofon und Referenz. Bei 44,1 kHz muss der Tracker mit 11.025 Hz arbeiten. Der Test mit Ersatzknoten prüft Anschlüsse und Parameter. Echte Browserpfade werden weiterhin separat geprüft.

### R14 Worklet-Konfiguration und Analyser-Lesepuffer teilen

**Symbole** sind `workletSource`, `PracticeAudio.setupWorklet`, `setupAnalyser`, `analyse`, `SuiteAudioSession.open` und `ingest`. Die beiden Senken haben unterschiedliche Argumentreihenfolgen und Zeitmodelle.

```js
// Neuer Helfer in browser-audio, nur einmal beim Aufbau eines Knotens aufrufen
function captureNodeOptions(stride, refSize, diagnostic) {
  return {
    numberOfInputs: 3, numberOfOutputs: 1, outputChannelCount: [1],
    channelCount: 1, channelCountMode: 'explicit',
    processorOptions: {
      size: CAPTURE_SIZE, refSize, interval: ANALYSIS_INTERVAL, stride, diagnostic,
      pilotFreqs: PILOT_CANDIDATES, pilotGuardOffset: PILOT_GUARD_OFFSET,
      pilotWindow: PILOT_WINDOW,
    },
  };
}
```

| Eigenschaft | Training | Audio-Check |
|---|---|---|
| Optionen | `captureNodeOptions(stride, this.tracker.canceller.refRingSize, Boolean(this.recorder))` | `captureNodeOptions(this.stride, this.refRingSize, true)` |
| Senke | `analyse(samples, time, reference, capture, pilot)` | `ingest(samples, reference, time, capture, pilot)` |
| Bei Zeitsprung zwischen zwei Analyser-Lesevorgängen | einmal beide Kanäle erneut lesen | Messung verwerfen |
| Referenz | fortlaufender Referenzring mit rekonstruiertem Ende | seit dem letzten Messpunkt neu eingetroffene Samples |
| Ende der Sitzung | Kalibrierung lösen, `interval` beenden | `timer` und aktive Quellen stoppen |

1. Ersetze nur das dritte Argument der beiden `new AudioWorkletNode`-Aufrufe. Behalte `processorerror`, Meldungen, `try/finally` für Objekt-URLs und `closed` nach `addModule` bei. Eingang 0 ist das gefilterte Mikrofon, 1 die gefilterte Referenz und 2 das rohe Mikrofon für den Piloten.
2. Extrahiere anschließend aus `setupAnalyser` die lokale Funktion `capture` als `createCaptureReader(context, node, size, stride, silent)`. Die zurückgegebenen Namen bleiben `output`, `read` und `downsample`. Passe im Audio-Check die Aufrufe `micR.down()` und `refR.down()` sowie die Zugriffe auf `.out` entsprechend an. Entferne die dortige `makeReader`-Definition erst nach dem Umstellen beider Kanäle.
3. Erhalte die kleinste passende Zweierpotenz für `fftSize` und die Obergrenze `Math.floor(32768 / stride)` für das Referenzfenster. Lege Roh- und Ausgabepuffer beim Aufbau an. Gib bei jedem Lesen dieselben Puffer zurück. Belasse Zeitgeber und Synchronisation in den beiden Sitzungen.
4. In `SuiteAudioSession.ingest` lässt sich das viermalige Kopieren als `appendSamples(samples, reference, delta)` bündeln. Bestimme `delta` weiterhin getrennt aus `capture.sampleEnd` oder `firstFrameTime`. Erhalte den rechtsbündigen Ausgleich kurzer Referenzen. Teste ersten Frame, Wiederholung, Lücke und erschöpften Puffer.
5. In `PracticeAudio.analyse` weiter vor der Prüfung auf verfrühte oder vertauschte Frames aufzeichnen. Nur gültige Frames an `tracker.process` weitergeben. `recorder.afterFrame` kommt erst nach `onFrame`. Die über `postMessage` übertragenen ArrayBuffer darf der Worklet nach der Übergabe nicht wiederverwenden.

**Abnahme.** Signale, Diagnose, Kern, Oberfläche und Audio-Check. Pro Pfad mit und ohne Recorder testen. Ein abgelehntes `addModule` muss den Analyser-Pfad aktivieren. Kein zweiter Timer, keine doppelte Übergabe, keine Wertung aus veralteten Frames. Der Abstand bleibt `ANALYSIS_INTERVAL = .018`, das Analysefenster `FRAME_SIZE = 1024` und die Erfassung `CAPTURE_SIZE = 3072`.

### R14a Akkordbegleitung, Vorschau und Tracker synchron halten

**Symbole** sind `renderPadChord`, `PAD_PRESETS`, `PracticeAudio.cue`, `playPad`, `touchPad`, `schedulePadMaster`, `fadeOutPad`, `PitchTracker.setPad` und `CleanEchoCanceller.setPad`. Die Vorschau erzeugt einen endlichen Klang. Die laufende Übung hält einzelne Stimmen über Aufgaben hinweg. Erhalte diese unterschiedlichen Lebensdauern.

1. Sichere den Fall einer Akkordwiederholung vor dem Umbau. Das folgende Beispiel in `tests/check.mjs` verwendet die echte Entscheidung in `playPad` mit einem vereinfachten Ausgang. Eine erneute Stimmenerzeugung würde den Test scheitern lassen.

```js
test('refactor pad keeps common voices on a repeated chord', () => {
  const Practice = runInContext('PracticeAudio', context);
  const session = new Practice(() => {}, () => {});
  const sent = [];
  session.context = { currentTime: 2 };
  session.outputLevel = .6;
  session.tracker = { setPad: info => sent.push(info) };
  const state = session.padState;
  state.start = 1;
  state.preset = 'juno';
  const held = {};
  state.notes.set(60, held);
  state.notes.set(64, {});
  session.schedulePadMaster = (at, gain, preset, smooth) => {
    assert.equal(smooth, true);
    state.fadeEnd = at + 3;
    return state.fadeEnd;
  };
  session.createPadNote = () => assert.fail('unexpected new voice');
  session.playPad([64, 60, 60], 'juno', 65, 2.5, .04);
  assert.equal(state.notes.get(60), held);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].start, 1);
  assert.equal(sent[0].end, state.fadeEnd);
  assert.equal(sent[0].latency, .04);
  assert.equal(sent[0].sameVoices, true);
  assert.deepEqual(Array.from(sent[0].voices), [64, 60]);
});
```

2. Ziehe nur das identische `tracker?.setPad` der Zweige für bereits klingende Stimmen in eine Methode von `PracticeAudio`. Rufe in `playPad` die Methode mit `this.reportHeldPad(vList, fadeEnd, gainVal, latency)` auf. In `touchPad` ist das letzte Argument `this.reportedLatency`. Das bestehende `schedulePadMaster` bleibt an beiden Stellen. Die Auswertung von `vList.map` bleibt hinter der optionalen Verkettung.

```js
reportHeldPad(voices, end, gain, latency) {
  this.tracker?.setPad({
    start: this.padState.start, end, latency, voices,
    freqs: voices.map(midiToHz),
    referenceGain: this.outputLevel, padGain: gain,
    continuous: true, sameVoices: true,
  });
}
```

3. Teste danach die drei übrigen Fälle. Beim ersten Akkord setzt `attackEnd` die Einschwingzeit. Beim Wechsel mit demselben Preset bleiben gemeinsame Knoten erhalten. Auslaufende Stimmen werden .215 s ausgeblendet und im Tracker bis `start + .32` berücksichtigt. Bei einem Presetwechsel werden auch gemeinsame Tonhöhen neu aufgebaut. Prüfe Knotenidentität, `fadingVoices`, Frequenzen, Gain und absolute Zeiten.
4. Erhalte den Unterschied zwischen `cue` ohne aktive Begleitung und dem direkten Aufruf von `playPad` mit Pegel 0. Die bestehenden Ausblendzeiten sind .28 und .22 Sekunden. Die Begrenzung schneller `touchPad`-Aufrufe und `clearPad(now + f)` bleiben bestehen. Der Wechsel zum virtuellen Klavier ohne Tracker muss weiter Ton ausgeben.
5. Prüfe `playTimbrePreview` und `playPadPreview` mit wechselnden Einstellungen. Stoppe vor Sitzungsbeginn den laufenden Vorschauklang. Bei `renderReference` müssen `mixSampledPianoLeg` und `mixStruckSynthLeg` im jeweiligen Ausführungskontext funktionieren. Prüfe die acht Klangfarben und `auto` getrennt. Greife bei der Prüfung der Sample-Wiedergabe nur auf numerische Resultate zu.

**Abnahme.** Klang, Harmonie, Signale, Kern und Oberfläche. Prüfe synthetisch und im Browser die Folge „gleicher Akkord, Akkordwechsel mit gemeinsamem Ton, Pegel 0, erneuter Start, unmittelbarer Stopp“. Reine Begleitung löst keine Wertung aus. Ein gespielter Zielton über dem Akkord muss erkennbar bleiben. Für Änderungen an der Signalverarbeitung zusätzlich die Matrix aus R20 verwenden.

### R15 Diagnoseformate erhalten und gemeinsame WAV-Struktur extrahieren

**Symbole** sind `FlightRecorder`, `IssueRecorder`, `diagnosticAudio`, `encodeFlightWav` und `encodeSuiteWav`. Die ersten beiden Recorder unterscheiden sich in Lebensdauer und Aufbewahrung. Die gemeinsame Struktur liegt im Dateiformat.

| Format | Version | Vertrag |
|---|---:|---|
| `intervalltrainer-flight` | 1 | Wiedergabefähige Diagnose mit Ereignissen, Frames und ggf. separaten Messfenstern |
| `intervalltrainer-issue` | 2 | Letzte drei hörbare Noten im Zeitlimit, Auslöser, aktuelle Auswahl und optionale MIDI-Ereignisse |
| `intervalltrainer-audiocheck-wav` | 2 | Aufnahme mit Plan und Start- beziehungsweise Endindizes der Messphasen |

1. Erzeuge für den Vergleich zwei kurze synthetische Kanäle im Speicher. Verwende ungerade und gerade Längen der UTF-8-Metadaten, auch mit Umlauten. Verwende dieselben Metadaten einschließlich festgelegter Zeitstempel auf beiden Seiten des Vergleichs.
2. Extrahiere `encodeStereoFloatWav(wavRate, frames, audio, meta, mic, ref)` im Block `flight-recorder`. Verschiebe aus `encodeFlightWav` die JSON-Kodierung und den Block ab `const header = new DataView` einschließlich `fourCC`, `chunk`, Padding und Blob-Aufbau. Verwende dort `audio.byteLength` in beiden Größenberechnungen. Bisher liefert ein Aufrufer `Uint8Array`, der andere `DataView`.
3. Behalte `encodeWindows` und die Berechnung der Fenstergrößen im Flight-Adapter. `encodeSuiteWav` verschachtelt weiterhin selbst die beiden Kanäle und baut sein eigenes `meta` auf. An der Stelle des bisherigen Headers verwendet es den neuen Helfer mit leeren Zusatzfenstern.

```js
// Ende von encodeFlightWav, sobald audio, mic und ref bereitstehen
return encodeStereoFloatWav(wavRate, frames, audio, meta, mic, ref);
```

```js
// Ende von encodeSuiteWav, direkt nach der Konstruktion von meta
const empty = new Uint8Array(0);
return encodeStereoFloatWav(wavRate, len, audioData, meta, empty, empty);
```

4. Prüfe je Byte die Ausgaben von alt und neu. Bei einem Fehler nur den Index, die Chunk-ID und erwartete sowie tatsächliche Länge ausgeben. Die vorhandenen Leser `readDiagnosticWav` aus `tests/analyze-recording.mjs` und `replayFlight` aus `tests/flight-recordings.mjs` bleiben unabhängige Gegenproben. Bei einem isolierten Node-VM-Test `Blob` und `TextEncoder` im Testkontext bereitstellen.
5. Als eigenen Schritt den Block zur Notenauswahl in `IssueRecorder.mark` von `latest` bis `selected` in einen Helfer verschieben. Übergib Noten, Frames, Ereignisse, Auslöser und aktuelle Zeit. Der jüngste Treffer hat bis 1,5 s Vorrang, sofern die neue Note keine eigene Tonhöhenevidenz hat. Die bisherigen Ausnahmen für `before-listen` und `no-cue` erhalten.

**Abnahme.** Diagnose, Kern und Audio-Check. RIFF/WAVE, IEEE-Float 32 Bit, zwei Kanäle in der Reihenfolge Mikrofon und Referenz, 8 Byte je Frame, `fact`, `data`, `JMET` mit geradem Abschluss und optionale `MICF` und `REFF` prüfen. Keine Erweiterung um Geräte-IDs. Bei `IssueRecorder.finish` werden MIDI-Listener gelöst und Ringdaten überschrieben. Prüfe die Grenze von 30 Sekunden, zwei aufeinanderfolgende Exporte und eine Korrektur nach einem automatischen Replay.

## Audio-Check und Worker

### R16 Den produktiven Worker prüfen und Abbrüche beherrschen

**Fundstelle.** `tests/testsuite-browser.mjs` setzt für `workerCheck` eine eigene Version des Workers zusammen. Der Test prüft darin `buildPhase1Plan(70)`. Die echte Nachrichtenbehandlung aus `buildWorkerScript` kann dabei fehlerhaft sein, obwohl der Test besteht.

1. Verschiebe `buildWorkerScript` ohne Änderung seines Inhalts aus der anonymen Audio-Check-Funktion in den umgebenden `application`-Block, direkt vor diese Funktion. Es liest nur Dokumentblöcke und erzeugt Quelltext. `launchAnalysis` und der Test greifen nun auf denselben Builder zu. Registriere kein zusätzliches Objekt auf `window`.
2. Behalte die bestehende Prüfung des Plans als unabhängige Kontrolle. Ergänze einen Aufruf des echten Workers mit absichtlich ungültiger Eingabe. So ist nachweisbar, dass der Worker startet, `run` annimmt und Fehler als Nachrichten zurückgibt. Vermeide Abhängigkeiten vom genauen Fehlerwortlaut des Browsers.

```js
// In tests/testsuite-browser.mjs bei workerCheck, evalJs wartet mit true auf das Promise
const failureType = await evalJs(`(async () => {
  const blob = new Blob([buildWorkerScript()], { type: 'text/javascript' });
  const url = URL.createObjectURL(blob);
  let worker, timer;
  try {
    worker = new Worker(url);
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(Error('worker timeout')), 5000);
      worker.onerror = e => reject(Error(e.message));
      worker.onmessage = ({ data }) => {
        if (data.type !== 'progress') resolve(data.type);
      };
      worker.postMessage({ type: 'run', recording: null, budgetSeconds: 1, lang: 'de' });
    });
  } finally {
    clearTimeout(timer);
    worker?.terminate();
    URL.revokeObjectURL(url);
  }
})()`, true);
assert.equal(failureType, 'error');
```

3. Ergänze danach den Erfolgsfall mit einer synthetischen Aufnahme nach dem Muster von `tests/testsuite.mjs`. Übertrage nur zur Laufzeit erzeugte Werte. Prüfe mindestens eine `progress`-Nachricht ohne großes `report`-Feld und genau ein `done` mit dem Bericht. Eine fehlende Funktion darf den Negativtest aus Schritt 2 allein nicht zum einzigen Nachweis machen.
4. Isoliere in `launchAnalysis` die Erzeugung des Workers, die Nachrichtenverarbeitung und die Ergebnisdarstellung. Ein gemeldetes `type: 'error'` zeigt den Analysefehler. Ein Laufzeitfehler des Workers oder fehlende Worker-Unterstützung startet den vorhandenen Hauptthread-Pfad. Prüfe die Freigabe der Objekt-URL auch bei fehlgeschlagener Konstruktion. Dokumentiere etwaige vorbestehende Lecks gesondert.
5. `activeWorker === worker` schützt den Worker-Pfad. `analysisId` und `fallbackStop` schützen `runMainThreadFallback`. `stopWorkerOnly` verwirft den Lauf, `abortAll` beendet zusätzlich Aufnahme und Wake Lock. Erhalte die unterschiedlich langen Pausen für die Ereignisverarbeitung in Worker und Hauptthread.

**Abnahme.** Audio-Check. Für beide Wege „Analyse starten, abbrechen, neue Analyse starten, altes Ergebnis zustellen“ prüfen. Kein alter Bericht darf `lastReport` überschreiben, einen neuen Wake Lock freigeben oder `renderResults` aufrufen. Bei Abbruch und Schließen laufen weder Aufnahme noch Analyse weiter.

### R17 Optimierung und Übernahme trennen

**Symbole** sind `runOptimizationPipeline`, `evaluationSteps`, `safeUpgrade`, `configKey`, `generateDiagnosis` und der Listener für `sui.applyPrefsBtn`. Arbeite von außen nach innen, damit Zeitbudget und Reihenfolge der Kandidaten messbar bleiben.

1. Extrahiere zuerst die reine Freigabeentscheidung direkt hinter der Robustheitsprüfung. `winner` ist hier bereits das Ergebnis dieser Prüfung. Bei verweigerter Freigabe weiterhin `winner = initial` vor Diagnose und Bericht setzen.

```js
function canApplyWinner(winner, initial, recording, coverage, browserMatch) {
  return winner !== initial && !recording.meta?.clippingDetected &&
    coverage.complete && browserMatch;
}
```

2. Behalte `const browserMatch = …` im Aufrufer. Auch `leadStatus` benötigt diese Information. Ersetze allein die nächste Zuweisung durch `const canApply = canApplyWinner(winner, initial, recording, suite.coverage, browserMatch);`. Teste alle vier Ausschlussgründe einzeln. `safeUpgrade` bleibt vorgelagert. Prüfe auch die Meldung für geänderte Browserfilter. Ein abgebrochener Robustheitsvergleich qualifiziert keinen Kandidaten.
3. Verschiebe dann nacheinander Segmentierung, Konfigurationsbildung und Berichtserstellung in benannte Funktionen. Halte Startzeit, gemeinsamen Endzeitpunkt, Cache aus `configKey` und Störung, Auswertungszähler, `shouldStop` sowie `maybeYield` im bisherigen Ablauf. `evaluationSteps` bleibt unterbrechbar.
4. In der UI zuerst `lastReport.canApply` und den Vergleich der aktuellen Präferenzen mit `cachedRecording.preferences` beibehalten. Erst danach `previousAudio` sichern. Nur die heute übernommenen Präferenzen aus `winner.config.prefs` kopieren. `audioModel`, `octaveIndependent`, `pianoSound` und `difficulty` bleiben unangetastet. Wiederherstellen muss den gesicherten Zustand zurückbringen.

**Abnahme.** Audio-Check, Kern und bei geänderter Oberfläche die Browserprüfung. Prüfe sichere Standardwerte, eine unsichere Konfiguration, verstimmtes Klavier, fehlende Noten, Clipping, abweichende Browser-Verarbeitung, Abbruch, Übernahme und Wiederherstellung. Berichtsformat `intervalltrainer-audiocheck-report` Version 2 bleibt erhalten. Bei zeitbegrenzten Läufen keine exakte Zahl untersuchter Kandidaten verlangen. Vergleiche bei identischen Kandidaten die Messwerte und Freigabeentscheidungen.

## WebGL, CSS und Eingaben

### R18 Moduswechsel aus dem Zeichenablauf lösen

**Symbole** innerhalb von `createArmillary3D` sind `renderFrame`, `setMode`, `syncPalette`, `computeTransforms`, `tracePackets`, `syncReplayOverlay`, `initWebGL`, `drawFallback2D`, `loop` und `kick`. Der Wechsel der Lektion hängt aktuell an der Animation. Ein Fehler im zeitlichen Ablauf kann den Lernstand betreffen.

1. Sichere in `tests/browser.mjs` zuerst die öffentlich beobachtbaren Zustände über `sphere3d.getModeState()` und `getSpinState()`. Prüfe Wechsel zwischen Einzelton, Paar, Dreierfolge und Harmonie in beiden Tonsystemen. `targetHarmony` steuert `halo` und beeinflusst `kite`. Beim Wechsel muss `state.harmony` vor `onSwap` gesetzt sein. Ergänze Versuche für `instant`, einen aktiven Modus und den Dialog nach der Abschlussanimation.
2. Extrahiere ausschließlich den vorhandenen `if (m.active)`-Block von der Initialisierung von `m.started` bis zur Ausführung von `done?.()` als lokale Funktion `advanceModeMorph(m, dtRaw, calm)`. Platziere sie in der Closure neben `renderFrame`. In `renderFrame` bleibt `const m = state.morph;` stehen. Direkt danach folgt `advanceModeMorph(m, dtRaw, calm);`. Der spätere Aura-Code verwendet `m` weiter.
3. Bewahre die erste Zeitprobe ohne Fortschritt, die Begrenzung auf 0,08 s pro Animationsschritt, die Interpolationsformel und den Wechsel bei `u >= .5`. `m.swapped` vor dem Callback setzen. Am Ende `m.active` zurücksetzen, beide Callback-Referenzen leeren und erst dann `done` aufrufen. Bei `instant` und identischem Ziel die bestehenden synchronen Wege erhalten.
4. Löse im nächsten Schritt nur die Aura-Berechnung in `syncAura(m, calm)` aus. Die Farbinterpolation und die Reihenfolge `computeTransforms → tracePackets → syncReplayOverlay → Aura → Zeichnen` bleiben bestehen. Matrizen, Quaternionen, Lichtimpulse, Geometriepuffer und zwischengespeicherte Style-Werte bleiben in derselben Closure. Keine Objekte für die Übergabe je Frame zusammenbauen.
5. Trenne später Shader-Kompilierung, Programmerstellung und Pufferanlage innerhalb von `initWebGL`. Alle GPU-Ressourcen müssen nach `webglcontextrestored` neu entstehen. `cage.dirty` und Größenabgleich erhalten. Bei verlorenem Kontext läuft die Moduszeit weiter. Der 2D-Pfad gilt für fehlenden WebGL-Kontext beim Start.

**Browserprüfung.** `tests/browser.mjs` startet standardmäßig mit `--disable-gpu`. Ergänze für den gezielten zweiten Durchlauf eine Option über eine Umgebungsvariable. Ersetze in der Argumentliste allein den bisherigen Eintrag `'--disable-gpu'` durch `...graphicsFlags`. Die übrigen Argumente bleiben gleich.

```js
// In tests/browser.mjs unmittelbar vor spawn
const graphicsFlags = process.env.TRAINER_WEBGL === '1'
  ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  : ['--disable-gpu'];
```

```js
// Nach einem erfolgreichen boot, nur im gezielten WebGL-Lauf
if (process.env.TRAINER_WEBGL === '1') {
  await eventually(() => page.evaluate(`(() => {
    const canvas = get('sphere-canvas');
    const gl = canvas.getContext('webgl');
    return !!sphere3d && !!gl && !gl.isContextLost() &&
      gl.drawingBufferWidth > 2 && gl.drawingBufferHeight > 2;
  })()`), 'WebGL context or drawing buffer missing');
  assert.equal(await page.evaluate(
    "get('sphere-canvas').getContext('webgl').getError()"
  ), 0);
}
```

Nach Einbau des Schalters kann der zweite Lauf in einer eigenen PowerShell gestartet werden.

```powershell
$env:TRAINER_WEBGL = '1'
node tests/browser.mjs
```

Erzwinge den 2D-Fall in einem getrennten Test vor dem Seitenaufbau. Fange `getContext('webgl')` nur für `#sphere-canvas` ab und gib dort `null` zurück. Alle anderen Aufrufe gehen an die ursprüngliche Methode. Entferne das Testskript nach dem Fall. Prüfe einen echten 2D-Kontext und eine vollständig abgeschlossene Modusanimation.

**Abnahme.** Oberfläche, gezielter WebGL-Lauf und erzwungener 2D-Lauf. Prüfe zusätzlich die gerenderte Szene anhand vergleichbarer Screenshots. Ein gültiger Kontext allein belegt keine sichtbare Zeichnung. Teste Größenwechsel, Drag, Replay-Überlagerung, reduzierte Bewegung, verdeckte Seite und, sofern verfügbar, `WEBGL_lose_context` mit Wiederherstellung. Ein vollständiger Wechsel löst `onSwap` und `onDone` je einmal in dieser Reihenfolge aus. Keine zweite Animationsschleife nach Rückkehr.

### R19 Interaktionen und CSS schrittweise vereinfachen

**Symbole** sind `.dial`, `#session`, `#replay`, `#stats-open`, `.round-slots`, `#piano-keys`, `keyShape`, `portraitKey`, `pressPianoKey`, `pendingTap` und `cancelPianoTap`.

1. Lege vor jeder CSS-Verschiebung Referenzansichten mit gleicher Sprache, gleichem Modus und demselben Dialogzustand fest. Nutze die bestehenden CDP-Größen 375 × 667 und 667 × 375 sowie eine Desktopansicht. Teste unmittelbar beiderseits der betroffenen Media-Query-Grenze.
2. Bearbeite pro Schritt einen Selektorbereich. Fasse nur nachweislich identische Deklarationen zusammen. Die Kaskade für `body[data-mode]`, `data-phase`, `data-calibrating` und offene Dialoge erhalten. Dokumentiere bei überlappenden Regeln, welche Reihenfolge nötig ist. Die Variablen `--paper`, `--accent` und `--glow` bleiben die Schnittstelle zu `applySphereTheme`.
3. Trenne die geometrische Auswahl der Klaviertaste von `playKey`. Übergib bereits gemessene Rechtecke an einen reinen Helfer. In Hochformat Hals und Vorderseite einer weißen Taste getrennt betrachten. Keine zusätzliche Layoutmessung im Animationsloop.
4. Beim Touch beginnt der Ton mit `pointerdown`. Die Wertung erfolgt auf `pointerup` nur bei gleicher Pointer-ID, Vorgabe, Aufgabe und Zielnote. Verwende den ursprünglichen Zeitstempel. Zwei Finger, `pointercancel` und Fokusverlust verwerfen `pendingTap`. Belasse die eigenen Regeln für Mausklick und Buchstaben.
5. Prüfe Tastaturbedienung, Fokus nach dem Schließen eines Dialogs, `aria-expanded`, `aria-pressed`, `aria-current`, `aria-valuenow` und `role="status"` in DE und EN. Ein unsichtbarer Replay-Knopf darf kein Tippen auf die Statistik abfangen.

**Abnahme.** Oberfläche und Browserteil des Audio-Checks. Bei Anpassungen an `.dial` oder Canvas zusätzlich R18. Prüfe das Treffen schwarzer und weißer Nachbartasten, gehaltene Töne, Pinch-Zoom ohne Wertung, Fokuswechsel und den Zugriff auf Start, Replay und Statistik. Layoutänderungen, die sich nur gestalterisch begründen lassen, getrennt behandeln.

## Tonerkennung und Echokompensation

Für R20 bis R22 gilt eine zusätzliche Prüfung. Nutze bei den jeweiligen DSP-Änderungen die vorhandenen synthetischen Fälle und `node tests/audio-matrix.mjs` mit derselben Auswahl und Laufzeitumgebung vor und nach dem Eingriff. Für eine erste Eingrenzung unterstützt das Skript `AUDIO_SUITE` mit `regression`, `training`, `early` oder `all`. Dokumentiere die tatsächliche Auswahl. Die vollständige Matrix ist mit `all` prüfbar.

### R20 Tonwechsel in PitchTracker.process isolieren

**Fundstelle.** `PitchTracker.process(input, time, reference, trace, pilot)` reicht am Bezugsstand von Zeile 10560 bis 11450. Ein sinnvoller erster Schnitt liegt direkt nach der Echokompensation. Er hat wenige Eingaben und eine prüfbare Wirkung auf dieselbe Vorgabe.

1. Schreibe zunächst einen Test über `cue` und `process`. Verwende eine synthetische Dreierfolge. Prüfe vor und nach den beiden Übergängen die aktive Grundfrequenz, `onLast`, den Zeitpunkt der Hörfreigabe und die Objektidentität. Wiederhole mit verzögertem Eingangssignal. Falls du die Diagnose mit vergleichst, initialisiere je Testframe `const trace = { sources: [] };`. Der Canceller schreibt in diese Liste.
2. Lass `let echoState = this.echoWindowState(time);` und `const pair = this.prompt?.secondBase ? this.prompt : null;` in `process` stehen. Nachfolgende Prüfungen verwenden `pair` etwa für `inPair`. Verschiebe nur `if (pair && !pair.onLast)` bis unmittelbar vor die Felder von `trace.room` in eine Methode der Klasse.

```js
advancePromptTone(pair, time, echoState) {
  if (!pair || pair.onLast) return echoState;
  const arrival = pair.pilotFirstSeen ?? pair.speakerFirstSeen ?? echoState.acousticStart;
  const delay = Math.max(0, arrival - pair.start);
  const onLast = time >= pair.lastJoin + delay;
  if (onLast || time >= pair.join + delay && pair.base !== pair.secondBase) {
    pair.onLast = onLast;
    pair.base = onLast ? pair.lastBase : pair.secondBase;
    pair.referenceLevel = null;
    pair.overlap = null;
    pair.peakCueAmp = 0;
    pair.tailMinFund = Infinity;
    this.clearAttack();
    return this.echoWindowState(time);
  }
  return echoState;
}
```

Setze an Stelle des verschobenen Blocks `echoState = this.advancePromptTone(pair, time, echoState);`. Spätere Neuzuweisungen bleiben erhalten. Die erste Berechnung erfolgt nach `updatePilotState` und `canceller.process`. Die zweite Berechnung erfolgt nur nach einem tatsächlichen Tonwechsel.

3. Ergänze nach der Extraktion einen kleinen Grenztest. Er isoliert die Verzögerung von der sonstigen Analyse.

```js
test('refactor DSP changes prompt tones only after acoustic arrival', () => {
  const tr = new PitchTracker(12000);
  const q = tr.cue({
    start: 1, end: 1.77, base: midiToHz(60),
    secondBase: midiToHz(62), thirdBase: midiToHz(64), pureCue: true,
  });
  q.pilotFirstSeen = 1.05;
  const original = tr.echoWindowState(1);
  assert.equal(tr.advancePromptTone(q, q.join + .049, original), original);
  assert.equal(q.base, midiToHz(60));
  tr.advancePromptTone(q, q.join + .051, original);
  assert.equal(q.base, midiToHz(62));
  assert.equal(q.onLast, false);
  tr.advancePromptTone(q, q.lastJoin + .051, original);
  assert.equal(q.base, midiToHz(64));
  assert.equal(q.onLast, true);
  assert.equal(tr.prompt, q);
});
```

4. Erst danach weitere getrennte Schritte erwägen. Verschiebe die zusammenhängenden Diagnosezuweisungen in `writeEchoTrace(trace, ec, echoState)` unter demselben `if (trace)`. Behalte Kalibrierung, Anschlagserkennung, Oktavkonflikte und Stabilitätsprüfung vorerst in ihrer Reihenfolge. Ändere pro Vergleich nur einen dieser Bereiche.

**Abnahme.** Signale, Kern, Audio-Matrix und Oberfläche. Zu identischen synthetischen Eingaben `pitchReason`, `midi`, `stableFor`, `strongAttack`, `playerAt`, `unresolved` und Zeitpunkt der ersten Wertung vergleichen. Gleiche Anzahl und Reihenfolge der Wertungen sind erforderlich. Keine Zielnote in `process` einführen. Schleifen dürfen keine neuen Arrays, Spreads, Closures oder Ergebnisobjekte je Sample oder Frame benötigen.

### R21 Referenzwahl in CleanEchoCanceller isolieren

**Symbole** sind `CleanEchoCanceller.process`, `buildSyntheticRef`, `alignRoomEcho`, `subtractRoomEcho` und `measureDelay`. Der Canceller behält die Wahl einer synthetischen Referenz zwischen Frames. Eine stumme Referenz außerhalb des aktiven Wiedergabefensters darf diese Entscheidung nicht neu setzen.

1. Lass die Entfernung abgelaufener Quellen, das Kopieren nach `this.clean`, `rawLevel` und die Berechnung von `hasSources` und `padActive` am Anfang von `process`. Der frühe Rücksprung gilt nur bei `!hasSources && !padActive`.
2. Ziehe nur die Prüfung von `last` bis zur Zuweisung an `this.useSyntheticReference` in eine Methode mit folgender Form. `refRing` wurde bereits auf die Mindestlänge geprüft.

```js
updateReferenceMode(refRing, time, padActive) {
  const last = this.sources.at(-1);
  const activeRender = last
    ? time > last.start + .035 && time < Math.min(last.end - .16, last.cancelledAt)
    : padActive && time > this.pad.start + .12 &&
      time < Math.min(this.pad.end - .4, this.pad.cancelledAt);
  if (refRing && activeRender) {
    const tail = Math.round(.02 * this.sampleRate);
    let power = 0;
    for (let i = refRing.length - tail; i < refRing.length; i++) {
      power += refRing[i] ** 2;
    }
    this.useSyntheticReference = Math.sqrt(power / tail) < .00004;
  }
}
```

3. Rufe `this.updateReferenceMode(refRing, time, padActive);` vor `const missingReference = !refRing || this.useSyntheticReference;` auf. Belasse die Erzeugung der Ersatzreferenz, `trace.referenceSource` und die Prüfung von `this.room.syntheticReference` im Aufrufer. Bei gleichzeitig vorhandener Vorgabe und Begleitung hat `last` Vorrang, auch wenn nur das Pad in seinem aktiven Messfenster liegt.
4. Prüfe getrennt die exakten Grenzen am Anfang, Ende und Abbruch der Wiedergabe. Erzeuge Fälle mit fehlender, zu kurzer, stiller und aktiver Referenz. Wechsle innerhalb derselben Instanz zwischen ihnen. Bei `null` wird für diesen Frame eine synthetische Referenz verwendet, ohne das gespeicherte Flag zwangsläufig zu ändern.
5. Betrachte die lineare Raumfilterung erst als eigenen Folgeschritt. Behalte Rundung, Reihenfolge der Summen, Verzögerung, Fenstergrenzen, Doppelsprache und Pufferidentität bei. Keine gleichzeitige Änderung an Frequenzschwellen oder der Lautsprechersperre.

6. Prüfe bei 12 kHz eine konstante Referenz von .00003 und .00005 über mindestens 240 Samples am Ende eines gültigen Puffers. Innerhalb des Messfensters setzt nur der erste Wert das Flag auf `true`. Prüfe eine isolierte Begleitung zusätzlich mit `!hasSources && padActive` als drittem Argument von `subtractRoomEcho`. `cancelPadPartials`, `padEchoWindow` und `isPadResidualPitch` bleiben unangetastet.

**Abnahme.** Signale, Klang, Kern, Audio-Matrix und Diagnose. Vergleiche `referenceSource`, `echoLevel`, `rawLevel`, `padEchoLevel`, `doubleTalk` und `suppressedBands` sowie die ausgegebenen Kandidaten. Bei reiner Lautsprecherwiedergabe darf keine neue Antwort entstehen. Eine frühe echte Antwort muss weiter genau einmal gezählt werden.

### R22 Optional den Median ohne temporäre Arrays berechnen

**Entscheidung vorab.** Das ist eine Leistungsoptimierung. Sie lohnt sich, wenn Messungen die wiederholten Arrays in `PitchTracker.process` als relevante Quelle von Speicherbelegungen zeigen. Fehlt dieser Nachweis, R22 als „ausgelassen“ kennzeichnen und R23 ausführen. Für ein rein strukturelles Refactoring genügt R20.

**Fundstelle.** Unmittelbar nach `this.stable.push(...)` und der Begrenzung auf 25 Einträge folgen `slice(-5)`, `map` und `sort`. Die folgenden Berechnungen von `stableFor` und `strongAttack` lesen die chronologische Reihenfolge. Sortiere deshalb ausschließlich die letzten maximal fünf MIDI-Werte in einem separaten Puffer. Prüfe vorab, dass beim Aufruf mindestens ein Eintrag existiert und alle verwendeten Werte endlich sind. Ist das ungeklärt, die alte Berechnung beibehalten.

1. Lege im Konstruktor von `PitchTracker` neben `this.stable = [];` einmal `this.recentMidiScratch = new Float64Array(5);` an. Der Puffer gehört einer Instanz. `Float64Array` bewahrt die Genauigkeit von JavaScript-Zahlen. Das folgende Beispiel gehört in `pitch-analysis` direkt vor `class PitchTracker`.

```js
function recentStableMidi(stable, scratch) {
  const n = Math.min(5, stable.length);
  const start = stable.length - n;
  for (let i = 0; i < n; i++) {
    const value = stable[start + i].midi;
    let j = i;
    while (j > 0 && scratch[j - 1] > value) {
      scratch[j] = scratch[j - 1];
      j--;
    }
    scratch[j] = value;
  }
  return (scratch[Math.floor(n / 2)] + scratch[Math.floor((n - 1) / 2)]) / 2;
}
```

2. Ersetze nur die drei Zeilen von `const recent = this.stable.slice(-5)` bis einschließlich `const midi = …` durch `const midi = recentStableMidi(this.stable, this.recentMidiScratch);`. Belasse `push`, `shift`, das Leeren bei einer Zeitlücke und die übrigen Felder der Einträge unverändert. Im selben Schritt keine zurückgegebenen Beobachtungsobjekte wiederverwenden. Die Assistenz kann diese bis zu einer späteren Entscheidung behalten.
3. Lege den folgenden direkten Vergleich in `tests/check.mjs` an. Er verwendet absichtlich die alte Berechnung als unabhängige Referenz. Die wechselnde Fenstergröße deckt auch irrtümlich mitgelesene Reste des Puffers ab.

```js
test('refactor DSP matches the last five pitches without reordering frames', () => {
  const median = runInContext('recentStableMidi', context);
  const rnd = randomSource(41);
  const scratch = new Float64Array(5);
  for (const n of [25, 1, 5, 2, 4, 3, 6, 12]) {
    for (let k = 0; k < 100; k++) {
      const stable = Array.from({ length: n }, (_, i) =>
        Object.freeze({ time: i * .018, midi: k % 5 ? 60 + rnd() : 61 }));
      Object.freeze(stable);
      const sorted = stable.slice(-5).map(f => f.midi).sort((a, b) => a - b);
      const expected = (sorted[Math.floor(sorted.length / 2)] +
        sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
      assert.equal(median(stable, scratch), expected);
    }
  }
});
```

4. Vergleiche vor und nach dem Eingriff mehrere Durchläufe mit derselben synthetischen Eingabe im selben Browser. Nutze eine Aufwärmphase, anschließend gleiche Laufzeiten und abwechselnde Reihenfolge. Erfasse Anzahl der Kandidaten, zugewiesenen Speicher und Laufzeitverteilung für `process`. Verwende den Browser-Profiler außerhalb der Messung der Laufzeiten. Keine Zeitmessung und kein Logging in der Sampleschleife hinterlassen.

**Abnahme.** Signale, Klang, Kern, Audio-Matrix und Oberfläche. Neben dem direkten Vergleich müssen Kandidaten, Zeitpunkt der ersten Wertung und alle Entscheidungen für die gleichen Signale übereinstimmen. Berichte die tatsächlichen Messwerte mitsamt Streuung. Bei einem Verlust an Genauigkeit, einer Verschlechterung oder einem unklaren Nutzen die Änderung an der Produktionsfunktion weglassen.

## Abschluss und Übergabe

### R23 Auswirkungen prüfen und den nächsten Schritt festhalten

**Ziel** ist ein nachvollziehbarer Nachweis für die tatsächlich bearbeiteten Pakete. R23 eignet sich auch nach einem einzelnen Paket. Verwende die Ergebnisse von R00 und dieselben Testdaten. Die vollständige Ausführung aller Pakete ist keine Voraussetzung.

1. Prüfe zuerst `git status --short`, `git diff --stat` und `git diff --check`. Kontrolliere neu angelegte Dateien gesondert. Bei bereits vorgemerkten Änderungen den vorgemerkten Stand getrennt betrachten. Vergleiche nur eigene, betroffene Ausschnitte. Keine Audiodaten, privaten Profile oder erzeugten Diagnosedateien in den Bericht aufnehmen.
2. Führe für jede berührte Grenze die engste passende Gruppe aus R00 aus. Nach Änderungen an den fünf Kernskripten genügt ein gemeinsamer abschließender vollständiger Kernlauf für den integrierten Stand. Halte jeden fehlgeschlagenen, abgebrochenen oder übersprungenen Test fest. Ein Erfolg im VM-Kontext deckt die Seite, den Mikrofonzugriff und die GPU jeweils nur mit ergänzenden Prüfungen ab.
3. Wähle aus der Tabelle die durch die Änderung berührten Abläufe. Verwende reproduzierbare Eingaben, getrennte Testprofile und identische Ausgabegeräte für Vorher und Nachher. Schließe Dialoge und Sitzungen abschließend und prüfe auf laufende Timer, Worker, Tracks und doppelte Listener.

| Bereich | Kürzester aussagekräftiger Ablauf | Beobachtung |
|---|---|---|
| Lernstand | Treffer und Fehler, Stufensprung, Speichern, Neuladen und Rückkehr | Rohwerte, Spitzenwerte, Einträge der Stufensicherung, Punkte und aktive Lektion |
| Wahl der Aufgaben | Alle acht Startfolgen, anschließend eine schwierige Harmoniestufe, Fehler, Korrektur und Vorschau | Reihenfolge, Zufallsaufrufe, Akkordstimmen, Teilantworten und Bonus |
| Sitzung | Erlaubnis verzögern, abbrechen, neu starten, Klavier öffnen und schließen, Mikrofon unterbrechen | Genau eine aktive Sitzung und keine Wertung aus der alten Sitzung |
| Klang und Diagnose | Gleicher Akkord, Akkordwechsel, leise Antwort, reines Echo und synthetischer Export | Aktive Stimmen, Freigabezeit, Antwortzahl, Chunk-Längen und Bytevergleich |
| Audio-Check | Aufnahme, Abbruch, Neustart, übernehmbare Empfehlung und Wiederherstellung | Nur das aktuelle Ergebnis erscheint. Die ursprünglichen Präferenzen kehren zurück. |
| Darstellung | DE und EN, Hoch- und Querformat, Moduswechsel mit Abschluss und Dialog, WebGL und 2D bei Rendereränderungen | Fokus, Fortschritt, Lesbarkeit, Bedienung und korrekter Modus nach Neuladen |

**Bei einer Abweichung.** Vergleiche zuerst den ersten abweichenden Schritt. Bei einer anderen Tonfolge prüfe zuerst die Eingaben, dann die Zahl und Reihenfolge der Zufallsaufrufe. Bei einer anderen Wertung vergleiche die erste abweichende Phase, `playbackId`, Audiouhr und Kandidaten. Bei einem Profilunterschied prüfe Schlüssel, Typ, Wert und Listenreihenfolge. Ändere einen Sollwert nur mit unabhängig begründeter fachlicher Änderung.

**Rücknahme.** Trenne die Charakterisierungstests von der Extraktion. Lässt sich eine Regression nicht direkt beseitigen, nimm nur die betroffene eigene Extraktion gezielt zurück. Erhalte fremde Änderungen und bereits hilfreiche, zum alten Verhalten passende Tests. Wiederhole den Reproduktionsfall. Halte den ersten abweichenden Wert und die kleinste noch offene Änderung fest.

**Kopiervorlage für den Arbeitsbericht**

```text
Paket und Status           R__ · erledigt / teilweise / offen / ausgelassen
Bezugsstand                Commit, lokale Abweichungen, Node und ggf. Browser
Veränderte Stellen         Datei, Skript-ID und Funktionsnamen
Erhaltener Vertrag         Eingabe, beobachtbares Ergebnis, relevante Grenze
Prüfungen vorher           Befehl, Trefferzahl, Fehler und übersprungene Fälle
Prüfungen nachher          Befehl, Trefferzahl, Fehler und übersprungene Fälle
Erster Unterschied         Fall, Schritt, Soll, Ist oder „keiner beobachtet“
Offene Nachweise           z. B. Mikrofonwechsel unter iOS Safari
Nächstes Paket             ID und erfüllte Voraussetzungen
```

**Abnahme.** Für jede bearbeitete ID sind Ergebnis und offene Nachweise erkennbar. Aus einem dokumentierten Altfehler ist keine neu entstandene Regression geworden. Ein nachfolgendes LLM kann mit der nächsten ID, den genannten Symbolen und einem passenden Testbefehl weiterarbeiten.
