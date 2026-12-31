# Lernraum

Baue aus deinen eigenen Unterlagen einen Lernweg. **Heute** plant eine Einheit anhand deiner Zeit, deiner bisherigen Antworten und deiner Prüfungstermine. Karten kommen zur Wiederholung zurück. Offene Aufgaben kannst du später weiterbearbeiten.

Der Lernraum startet leer. Zum Ausprobieren gibt es eine getrennte Probe mit einer kurzen Lektion über Zahlenfolgen.

## In zwei Minuten ausprobieren

Installiere [Node.js](https://nodejs.org/) ab 22.12. Du brauchst weder ein Konto noch einen KI-Schlüssel. Öffne das Terminal und führe diese Befehle aus.

```sh
git clone https://github.com/Lennartsta/lernraum.git
cd lernraum
npm run demo
```

Öffne [die Probe](http://127.0.0.1:4174/), starte **Heute** und beantworte eine Aufgabe. Mit Strg+C beendest du den Server. Alternativ erzeugt `npm run offline -- --demo` die Datei `demo.local.html` zum direkten Öffnen.

## Eigenes Fach anlegen

1. Lies [die Schritt-für-Schritt-Anleitung](docs/START.md). Für private Materialien arbeitest du in einer lokalen Kopie oder einem neuen privaten Repository.
2. Öffne den Projektordner in deinem Coding-Agenten und kopiere den [Startauftrag](prompts/00-START.md). Du kannst auch [die Kursdatei selbst bearbeiten](docs/KURSFORMAT.md).
3. Prüfe mit `npm run check` und öffne nach `npm start` [deinen Lernraum](http://127.0.0.1:4173/). Für eine einzelne transportable HTML-Datei nutze `npm run offline`.

## Was enthalten ist

| Bereich | Was du bekommst |
| --- | --- |
| Heute | Tagesbedarf, 10 bis 60 Minuten pro Einheit, Prüfungstermine, Voraussetzungen, Wiedervorlage, Fortsetzen |
| Fächer | Erklärungen mit Formeln und Tabellen, Suche, Zahl, Kurztext, Einfach- und Mehrfachauswahl, Freitext mit Kriterien, mehrteilige Aufgaben und Hinweise |
| Karten | FSRS-5, vier Bewertungen, Wiederholungsintervalle und getrennte Lernnachweise |
| Prüfen | Eigene reservierte Aufgaben, Zeitlimit, Entwürfe, Abgabe und Auswertung. Der Antwortschlüssel liegt lokal im Kurs. Nur zur Selbstprüfung. |
| Lernstand | Lokaler Speicher, Sicherung und Wiederherstellung. Leere, geratene und unterstützte Antworten werden getrennt behandelt. |
| Serverbausteine | [Kontenabgleich, Gruppenräume, Lernliga, Datenbankschema und Anmeldeschutz](server/README.md) für eigene Integrationen. Die lokale Oberfläche hat keine Anmeldung oder Live-Gruppen. |

Die Oberfläche ist für das offene Kursformat neu aufgebaut. Fachspezifische Simulationen, Medien, Lehrmaterial und eine produktive Hosting-Konfiguration sind nicht enthalten. Ein eigener Kurs wird vollständig an den Browser ausgeliefert. Wer ihn veröffentlicht, veröffentlicht auch alle Lösungen.

## Anleitung und Qualitätsprüfung

- [Aufträge zum Kopieren](prompts/README.md) und [acht Qualitätsdurchläufe](docs/QUALITAET.md)
- [Aufgabenregeln](AUFGABEN.md), [Gestaltung](DESIGN.md) und [Lektorat mit Einzelrubrik](audit/pass6/PROMPT.md)
- [Architektur](ARCHITECTURE.md), [Regeln für Beiträge](AGENTS.md) und [offene Arbeiten](ROADMAP.md)
