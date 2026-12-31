# Dein erster eigener Lernraum

## 1 · Lege eine Arbeitskopie an

Installiere [Node.js](https://nodejs.org/) ab Version 22.12. Auf GitHub kannst du über **Code → Download ZIP** den Ordner herunterladen und entpacken. Öffne diesen Ordner in einem Editor mit Coding-Agent. Das ist der Ordner, in dem `package.json` liegt. Öffne dort das Terminal.

Mit `npm run demo` startet eine Probe. Besuche [die Probe](http://127.0.0.1:4174/) und wähle „Einheit starten“. Gib bei einer Aufgabe absichtlich eine falsche Antwort ein. Prüfe, korrigiere, decke eine Karte auf und bewerte sie. Unter „Lernstand“ kannst du einen Prüfungstermin eintragen und eine Sicherung laden oder herunterladen. Stoppe die Probe mit Strg+C.

## 2 · Wähle einen kleinen, prüfbaren Einstieg

Sammle eine Stoffabgrenzung, eine Erklärung, eine Übung und möglichst eine verlässliche Lösung. Lege nur Unterlagen, die du so verarbeiten darfst, in den lokalen Ordner `material/`. Halte Zugangsdaten, fremde Namen und Lernstände aus Agentenaufträgen heraus. Auch ein lokal geöffneter Agent kann Daten an einen externen Dienst übertragen.

Notiere, was jemand am Ende selbst tun können soll. „Den Begriff kennen“ wird konkret, wenn jemand zwei ähnliche Fälle unterscheiden und die Entscheidung erklären muss. Markiere Pflichtstoff, freiwillige Themen und ungeklärte Fragen getrennt.

## 3 · Gib den ersten Auftrag

Kopiere [diesen Auftrag](../prompts/00-START.md) in den Agenten. Ergänze Fach, Lernziel, Quellen und erlaubte Hilfsmittel. Prüfe zuerst die vorgeschlagene Stoffkarte. Vergleiche eine Fundstelle mit dem Original und lasse ungesicherte Aussagen offen. Beauftrage danach eine einzige Lektion. Die [weiteren Aufträge](../prompts/README.md) helfen beim Ausbau.

Ohne Agent kannst du [tests/demo.json](../tests/demo.json) als Formvorlage nutzen. Öffne [course.json](../app/content/course.json), übernimm die Struktur und ersetze die Probedaten durch deine eigenen Texte. Weitere Hinweise stehen im [Kursformat](KURSFORMAT.md).

## 4 · Prüfe die erste Lektion

```sh
npm run check
npm run audit:content
npm start
```

Öffne [deinen Kurs](http://127.0.0.1:4173/). Ein Fehler im Terminal nennt meist die betroffene ID. Ein Hinweis bezeichnet einen Prüfbedarf. Eine Meldung über null Fächer ist nur vor dem Befüllen richtig. Lade nach Änderungen die Seite neu.

- Findest du das neue Thema unter „Fächer“ und in einer frischen Einheit unter „Heute“? Teste frische Stände in einem eigenen Browserprofil.
- Löse die Aufgabe, ohne den Schlüssel zu lesen. Versuche danach einen naheliegenden Denkfehler. Prüfe auch die Rückmeldung.
- Decke die Karte auf. Funktioniert die Frage morgen noch ohne den Text der Lektion?
- Öffne „Prüfen“. Wurde die dortige Aufgabe während des Übens wirklich zurückgehalten?

## 5 · Erweitern und sichern

Erst nach der Gegenprobe folgen weitere Lektionen. Bestehende IDs behalten ihre Bedeutung. Sichere vor Umbauten unter „Lernstand“ deinen Stand. Lokaler Server, Demo und Datei können verschiedene Browserspeicher haben. Übertrage deinen Stand bei Bedarf per Sicherung in dieselbe Raum-ID.

Für unterwegs erstellt `npm run offline` im Hauptordner `lernraum.local.html`. Nach Änderungen neu erzeugen. Die Datei enthält den Kurs samt Lösungen. Behandle sie wie die zugrunde liegenden Quellen.

**Privat bleiben** — Die Ordner `material/`, `private/` und `backups/` sind von Git ausgenommen. Die Kursdatei selbst wird von Git erfasst. Veröffentliche deine Kopie nur, wenn alle enthaltenen Texte und Daten dafür freigegeben sind. Prüfe auch die Git-Historie.
