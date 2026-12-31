# Ersten Kurs anlegen

Ersetze die Angaben in eckigen Klammern und kopiere den folgenden Auftrag.

```text
Ich möchte einen Lernraum für [Fach] aufbauen. Die Zielgruppe ist [Vorwissen]. Am Ende soll sie [konkrete Leistung] können. Nutze ausschließlich die dafür freigegebenen Unterlagen in [Ordner]. Erlaubte Hilfsmittel sind [Angabe oder ungeklärt]. Arbeite nur in meiner lokalen Kopie.

Lies AGENTS.md, AUFGABEN.md, docs/KURSFORMAT.md und die dort relevanten Regeln. Untersuche die Kursdatei und tests/demo.json, bevor du etwas änderst. Prüfe, welche Materialien lesbar sind. Übernimm keine fremden Aufgaben, personenbezogenen Angaben oder vertraulichen Inhalte ohne entsprechende Freigabe.

Erstelle zuerst eine kleine Stoffkarte nach prompts/01-STOFF.md. Zeige mir den vorgeschlagenen Einstieg mit Fundstelle und den offenen Fragen. Warte auf meine Auswahl, wenn die Abgrenzung unklar ist. Bei eindeutigem Auftrag baue eine Pilotlektion in app/content/course.json mit eigener Erklärung, aktiven Übungen, Karten und einem getrennten Prüfungsfall nach prompts/02 bis 05. Erhalte vorhandene Fächer und IDs. Verwende keine Inhalte aus der Probe.

Prüfe den Einstieg über Heute, eine richtige und eine falsche Antwort, den Kartenabruf und die Trennung des Prüfungsfalls. Führe npm run check und npm run audit:content aus. Erkläre in Alltagssprache, wie ich das Ergebnis öffne, was ich fachlich kontrollieren sollte und welche Kompetenz als Nächstes fehlt. Veröffentliche nichts.
```
