# Kursformat

Die einzige Eingabedatei für einen normalen Kurs ist [app/content/course.json](../app/content/course.json). Sie enthält reines UTF-8-JSON. Keine Kommentare oder Kommas hinter dem letzten Element. [Die Probe](../tests/demo.json) zeigt eine vollständige Lektion. Die [Validierung](../app/content/validate.js) prüft beim Laden und im Terminal.

## Aufbau

| Objekt | Pflicht | Optional |
| --- | --- | --- |
| Raum | `id`, `title`, `courses` als Liste | Eine leere Liste ist ein gültiger Start. |
| Fach | `id` nur a–z, `title`, `lessons` mit mindestens einer Lektion | Termine gehören zum persönlichen Lernstand. |
| Lektion | `id`, `title`, `body`, `source`, `tasks`, `cards` | `requires` als Liste früherer Lektions-IDs im selben Fach, `weight` von 1 bis 3, `minutes` von 1 bis 10 |
| Karte | `id`, `front`, `back` | Ein Lerngegenstand pro Karte |
| Aufgabe | `id`, `title`, `prompt`, `fields`, `solution` | `hints` als Liste, `exam: true` für reservierte Prüfungsfälle, `family` als gemeinsame Kennung von Varianten |
| Feld | `label`, `type`, `answer` | `feedback` bei falscher Antwort, weitere Felder nach Typ |

IDs beginnen mit einem Kleinbuchstaben, sind höchstens 64 Zeichen lang und verwenden a–z, Ziffern und Bindestriche. Sie sind über alle Objekte hinweg eindeutig. Vermeide `alle`, `karten`, `prototype`, `constructor` und `optional-comparison`. Ändere niemals die Bedeutung einer bereits verwendeten ID. Die Raum-ID trennt lokale Lernstände.

Jede Lektion hat eine Kompetenz. Mindestens eine Karte oder Aufgabe ist erforderlich. Die ersten beiden Übungsaufgaben bilden den Einstieg. Der Rest gehört zum Übungspool. Für den vollständigen Lernweg braucht jede Lektion selbst lösbare Übungen. Ein reiner Kartenstapel ist über „Karten“ erreichbar. `source` ist eine sichtbare, knappe Fundstelle ohne private Pfade. Absätze durch eine Leerzeile trennen. `**Wort**` markiert Hervorhebungen, `| A | B |` Tabellenzeilen. Inline-Formeln im JSON mit doppeltem Backslash schreiben, etwa `"\\(x^2\\)"`.

## Felder

| Typ | Beispiel für den Feldinhalt | Auswertung |
| --- | --- | --- |
| `number` | `{"type":"number","label":"Länge","answer":1.5,"unit":"cm","tolerance":0.01}` | Zahl ohne Einheit eingeben. Absolute Toleranz, Standard 0. Dezimalkomma funktioniert. 1.234 gilt als 1234. |
| `text` | `{"type":"text","label":"Farbe","answer":["rot","rotfarben"]}` | Liste akzeptierter Kurzantworten. Großschreibung und Mehrfachleerzeichen sind egal. |
| `choice` | `{"type":"choice","label":"Wähle","options":["A","B","C"],"answer":0}` | Eine Option, erster Index 0 |
| `multi` | `{"type":"multi","label":"Wähle alle","options":["A","B","C"],"answer":[0,2]}` | Genau diese Auswahl, Reihenfolge egal |
| `essay` | `{"type":"essay","label":"Begründe","answer":["Regel genannt","Auf den Fall angewandt"]}` | Kriterien zur Selbstprüfung. Optionaler Prompt zum Kopieren, keine automatische fachliche Wertung. |

Mehrere Felder ergeben eine mehrteilige Aufgabe. Freitext und maschinell bewertete Felder für den Lernstand möglichst in getrennte Aufgaben legen. Bei einem Freitextfeld bleibt die ganze Übung ein Selbstvergleich. Prüfungen zählen jedes automatisch auswertbare Feld einmal. Eine Prüfung je Fach enthält alle mit `exam` reservierten Aufgaben. Es gibt keine automatische Notenumrechnung.

## Prüfen

`npm run audit:content` erzeugt die Inventur und Hinweise zu Lücken, doppelten Fragen und verräterisch langen richtigen Antworten. Vergleiche zusätzlich Varianten zwischen Lektionen und prüfe jeden Lösungsweg. Der Validator erkennt identische Prüfungsfragen und gemeinsame Familien innerhalb einer Lektion. Sinngleiche Aufgaben über Lektionsgrenzen erfordern einen menschlichen Abgleich.
