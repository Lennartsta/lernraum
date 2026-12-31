# Architektur

Die Anwendung besteht aus ES-Modulen ohne externe Laufzeitpakete. Die Browserquelle liegt in `app/`. Der lokale Server liefert nur definierte Dateitypen aus diesem Ordner aus. `scripts/offline.mjs` folgt statischen Modulimporten und erzeugt eine einzelne HTML-Datei mit Import Map. Neue Imports einzeilig mit relativen Pfaden und doppelten Anführungszeichen schreiben. Nach dem Hinzufügen von Modulen beide Auslieferungswege testen.

| Schicht | Verantwortung |
| --- | --- |
| `app/content/course.json` | Alle Kursdaten. Die Demo wird getrennt aus `tests/demo.json` geladen. |
| `app/content/validate.js` und `catalog.js` | Schema prüfen, IDs und Abhängigkeiten auflösen, Karten, Kompetenzen, Prüfungspool und Lernwege bilden. Optionale Register für andere Aufgabenformate bleiben leer. |
| `app/core/guided-learning.js` | `getGuidedContext` setzt Einheiten fort oder erstellt sie mit `buildDay`. `advanceGuidedStep` schließt einen Schritt ab. |
| `app/core/study-load.js` und `study-pace.js` | Aufwand und täglicher Bedarf bei gesetzten Terminen. Kalendertage beziehen sich auf Europe/Berlin. |
| `app/core/grade.js`, `practice-evidence.js` und `learning-engine.js` | Feldprüfung, Übungsversuch, Kompetenzstufen, Sicherungen, Kartenwarteschlange. |
| `app/core/fsrs.js` und `flashcard-history.js` | Gedächtnismodell, nächste Termine und Zusammenführung von Bewertungsbelegen. |
| `app/app.js` | Hash-Navigation, Darstellung, Eingaben und lokaler Speicher pro Raum-ID. |
| `app/features/` und `server/` | Wiederverwendbare Bausteine für eigene Gruppen- und Kontoanwendungen. Siehe [Server](server/README.md). |

## Vom Inhalt zum Nachweis

1. `validate` kontrolliert die Daten vor dem Aufbau. `LESSON_INDEX` weist Übungen und Karten einer Lektion zu. Reservierte Prüfungsfälle sind im Übungspool abwesend.
2. `dailyStudyPlan` schätzt den Bedarf. `buildDay` verteilt Zeit zwischen fälligen Wiederholungen, gemischten Aufgaben, neuem Stoff und Karten. Budget und Tagesziel sind verschiedene Größen.
3. Die Oberfläche speichert Zwischeneingaben als Entwurf. Erst die Abgabe führt zur Wertung. `recordPracticeAttempt` ruft `recordAttempt` einmal auf und ergänzt die Lernwegbeobachtung. Der aktive Schritt wird anhand von Sitzung, Startzeit und Position zugeordnet.
4. Die Kartenbewertung läuft über `rateFlashcard` und `recordCardRecall`. Der Termin und die Kompetenzstufe haben unterschiedliche Bedeutungen. Probeprüfungen bleiben in `runs` getrennt.
5. `upgradeState` normalisiert Daten aus dem Speicher. `mergeStates` steht in der optionalen Kontoschicht bereit. Die Standardoberfläche nutzt lokale Speicherung mit Prüfung auf konkurrierende Änderungen.

## Erweiterungen

Neue Aufgabenformen brauchen ein Schema, die Eingabe, eine prüfbare Auswertung, Einbindung ins Lernmodell, eine Prüfungssicht ohne Hilfen und Tests. Ein Eintrag in einem optionalen Register allein genügt nicht. Inhalte und fachliche Sonderfälle bleiben im eigenen Kursmodul. Der Kern darf weder eine feste Fächerzahl noch bestimmte Termine voraussetzen.
