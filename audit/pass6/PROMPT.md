# Pass 6 · Sprachliches, didaktisches und technisches Lektorat

Lies [AGENTS.md](../../AGENTS.md), [AUFGABEN.md](../../AUFGABEN.md), [DESIGN.md](../../DESIGN.md) und [RUBRIC.md](RUBRIC.md). Arbeite in einem eigenen Branch. Beschränke Änderungen auf das beauftragte Paket. Im reinen Prüfauftrag bleiben alle Dateien unverändert.

## Inventur und Wiederaufnahme

Führe `npm run audit:content` aus. Erfasse Lektionen, Aufgaben, Felder, Hinweise, Rückmeldungen, Lösungen, Karten und Prüfungsfälle. Vergleiche den aktuellen Text samt Bewertung und Darstellung mit dem zuletzt geprüften Stand. Bei „Pass 6 fortsetzen“ nutze den letzten dokumentierten Stand und bearbeite die nächste offene ID. Neue und geänderte Zweige kommen zurück in die Prüfung. Unveränderte, doppelt geprüfte Einträge bleiben geschlossen.

## Einzelreview

Bündele die Lektüre in zusammengehörige Pakete von etwa zehn bis dreißig kurzen Einträgen. Lange Erklärungen brauchen kleinere Pakete. Protokolliere das Urteil für jeden Eintrag.

Lade zusammengehörige Inhalte gebündelt (z. B. 10–30 kurze Aufgaben oder Karten, bei langen Explainern weniger). Beurteile jeden Inhalt einzeln, mit einer eigenen Entscheidung pro ID. Änderungen nach individueller Prüfung paketweise speichern. Keine pauschalen Rewrites. Gemeinsame Textvorlagen einmal vollständig prüfen und die abweichenden Verwendungskontexte kontrollieren. Rein numerische Varianten nicht einzeln lesen, aber jeden bedeutungsrelevanten Textzweig und repräsentative sprachliche Grenzfälle prüfen.

Dann jeden Inhalt einzeln:
1. Vollständigen nutzersichtbaren Text lesen. Aufgaben zunächst ohne Lösung und interne Metadaten.
2. Lernziel, Vorwissen und konkretes mögliches Missverständnis ermitteln.
3. Entscheiden: unverändert / gezielt korrigieren / Klärungsbedarf. Bei jeder Aufgabe und jedem Explainer auch das unten definierte technische Lektorat durchführen.
4. Nur notwendige Stellen ändern. Keine Änderung allein wegen persönlicher Stilpräferenz.
5. Geänderten Inhalt erneut lesen. Bedeutung, fachliche Genauigkeit, Lernziel, Schwierigkeit und Konsistenz mit der Bewertung prüfen. Tatsächliche Darstellung nur bei relevantem Render- oder Interaktionsrisiko zusätzlich prüfen.
6. Ergebnis pro ID erfassen. Anschließend den nächsten Inhalt beurteilen. Technisches Schreiben, Log-Sicherung und Tests dürfen gebündelt erfolgen.

### Drei Prüftiefen
- A – Kompakt: kurze Aufgaben, Karten und Antwortoptionen vollständig lesen und individuell auf Verständlichkeit, Eindeutigkeit und fachliche Plausibilität prüfen. Bei guten Inhalten keine ausführliche Begründung.
- B – Standard: normale Explainer, Rechenaufgaben, Tipps und Musterlösungen auf fehlende Denkschritte, Vorwissen, Fachsprache und Konsistenz prüfen. Gezielter Quellenabgleich und Validierung bei Änderungen oder Unsicherheit.
- C – Tiefenprüfung: komplexe Explainer, Generatoren, interaktive oder auffällige Inhalte und fachliche Unklarheiten mit der vollständigen Rubrik, relevanten Quellen, unabhängiger Kontrolle fachlicher Aussagen und bei Bedarf gerenderten Ausgaben prüfen.

Bei Unsicherheit oder entdeckten Problemen stets in eine höhere Prüftiefe wechseln. Nicht vor dem Lesen pauschal als unproblematisch einstufen. Jede sprachlich unterschiedliche Vorlage und jeder bedeutungsrelevante Zweig wird geprüft. Skripte dürfen inventarisieren, gezielt bereits einzeln entschiedene Änderungen anwenden und testen, aber nicht eigenständig massenhaft Texte umschreiben. KI-basierte Verständlichkeitsprüfung ist kein echter Nutzertest.

## Prüfkriterien
### Fehlercheck bei jeder Aufgabe

Behebe aufgabenspezifische Fehler direkt im selben Durchgang, einschließlich Varianten und Hilfen. Prüfe bei bereits lektorierten Inhalten mit bekanntem Befund gezielt die betroffene Interaktion nach. Beginne die Inventur nicht neu.

1. Rechne unabhängig nach. Teste eine korrekte Lösung, einen plausiblen Zahlendreher, eine falsche Einheit und eine fachlich erlaubte Rundung. Prüfe bei mehrstufigen Aufgaben eine konsistente Folgerechnung nach falschem Start. Bei Generatoren auch Grenzwerte, Nullfälle und unlösbare Kombinationen prüfen.
2. Öffne jeden Tipp und jede Formel vor der Abgabe. Ersetze verräterische Mini-Beispiele durch andere Zahlen oder eine andere Situation. Unveränderte Originalquellen separat erhalten.
3. Gib nur den ersten Schritt falsch ein. Unberührte Felder bleiben lösbar, richtige Eingaben bleiben beim Korrigieren erhalten. Gib zuerst eine verständliche Regel und eine Gelegenheit zur Korrektur. Die vollständige Lösung folgt auf ausdrücklichen Wunsch. Bei null richtigen Antworten keine Erfolgsmeldung.
4. Prüfe Entwurf, Reload, Abgabe, erneutes Öffnen und „Nächste Aufgabe“. Achte auf vorausgefüllte Antworten, verlorene Eingaben, ungewollte Fachwechsel und doppelt angerechnete Leistungen. Bei neuen Varianten müssen Aufgabe und Hilfe zu den sichtbaren Zahlen passen.
5. Prüfe den Einstieg über Heute, die zugehörigen Karten und gegebenenfalls den Prüfungsbogen. Welche Vorkenntnis fehlt einem Anfänger? Welche falsche Vorstellung ist am Ergebnis erkennbar? Ergänze bei eindeutiger Diagnose eine passende Gegenprobe mit neuen Werten. Reservierte Prüfungsfälle dürfen vorher keine Lösung verraten.

Halte Gegenprobe und Ergebnis im bestehenden technischen Prüfprotokoll fest. Tausche bei gemeinsam genutzten Komponenten die fehlerhafte Regel zentral aus, soweit das im Auftrag liegt. Übergreifende Planungs- oder Speicherprobleme mit ID, Route, Eingabe, Soll und Ist in OPEN_FINDINGS.md und der Roadmap verknüpfen. Betroffene Punkte bis zum erfolgreichen Nachtest offen lassen.

### Allgemein
Natürliches Deutsch für erwachsene Einsteiger*innen. Einheitliche du-Anrede, Gendersternchen oder neutrale Formen nach bestehenden Regeln. Fachbegriffe und Notationen der Vorlesung erhalten. Unklare Bezüge, fehlende Annahmen, Nominalstil, unnötige Anglizismen, KI-Floskeln und redundante Absicherungssprache gezielt prüfen. Keine starre Satz- oder Wortlänge, kein erzwungenes Schema, keine künstliche Umgangssprache.

### Explainer
Kernidee früh verständlich machen. Vorwissen berücksichtigen. unbekannte Fachbegriffe im richtigen Moment erläutern. Fehlende gedankliche Zwischenschritte sichtbar machen: Warum folgt B aus A? Warum diese Formel? Woher kommt der Wert? Was bedeutet das Ergebnis? Konkrete Beispiele, Analogien oder Gegenbeispiele nur bei erkennbarem Nutzen. Grenzen der Analogie beachten. Text, Grafik und Formel zusammen verständlich halten. Erklärungstiefe an Anfänger und Fortgeschrittene anpassen. Nicht bloß Definitionen wiederholen. Interne Kontrollfrage: Kann jemand anschließend erklären, begründen oder anwenden? Nicht automatisch neue Aufgaben hinzufügen.

### Aufgaben
Eindeutiger Arbeitsauftrag, nachvollziehbare Ausgangslage, notwendige Angaben, Zeitpunkte, Einheiten, Rundung und Antwortformat. Fachliche Herausforderung erhalten: selbstständige Methodenwahl und Auswahl relevanter Angaben nicht durch zusätzliche Lösungshinweise zerstören. Ausdrücklich zur Übernahme freigegebene Originalaufgaben wortgetreu erhalten. Nötige Verständnis- oder Bedienhilfe separat kennzeichnen, Quellenfehler dokumentieren. Antwortoptionen auf Mehrdeutigkeit, Grammatik, plausible Distraktoren und unbeabsichtigte Hinweise prüfen. Keine künstlich gleichen Längen. Interaktive Arbeitsaufträge mit tatsächlicher Bedienung abgleichen. Gruppenaufträge eindeutig zwischen individueller und gemeinsamer Arbeit unterscheiden.

### Formeln: ausschließlich Vorlesung und Übung
Gleiche jede sichtbare Formel und jeden gezeigten Rechenweg mit den Unterlagen der zuständigen Lehrperson ab: Formel, Rechenoperation, Vorzeichen, Exponenten, Symbole und Bezeichnungen. Maßgeblich ist die im betreffenden Kurs verwendete Form, auch wenn ein anderer Ausdruck mathematisch äquivalent ist. Nicht ungeprüft dieselbe Notation auf andere Kurse übertragen.

Das gilt für Aufgaben, Erklärungen, Karten, Diagrammbeschriftungen, Generator-Textzweige, Tipps, Formelhilfen, Musterlösungen und unmittelbares Feedback. Auch bereits lektorierte Inhalte mit abweichender Form als gezielte Nachprüfung erfassen, nicht erneut als komplettes Einzelreview zählen. Kursquelle und Fundstelle beim Abgleich knapp protokollieren. Bei fehlender oder widersprüchlicher Quelle Klärungsbedarf notieren, keine eigene Ersatzformel einführen. Originalwortlaut und bestehende Bewertungen bleiben geschützt. Bei belegter Abweichung die Erläuterung getrennt korrigieren.

### Technisches Lektorat: Bearbeiten statt bloß lesen
Prüfe für jede Aufgabe und jeden Explainer aus Lernerperspektive: Ist klar, was ich selbst tun soll? Kann ich es auf der Seite tun und meinen Versuch überprüfen? Wählt die Anwendung dafür diejenige Interaktion, die den fachlichen Denkschritt am besten übt? Erst die aktuelle Oberfläche und die vorhandenen Lernraum-Bausteine prüfen, nicht von Folientext oder Dateityp ausgehen.

- Setze sinnvolle Verbesserungen beim Lektorieren **direkt** um. Ein Vermerk allein genügt nicht. Rechenaufgaben mit eindeutig prüfbaren Ergebnissen bekommen Eingabefelder und eine Prüfung. Bei Rechentabellen möglichst direkt an den fachlich relevanten Zellen. Bei Zuordnungen, Abläufen oder Entscheidungen passende Bedienelemente einsetzen. Bei offenen Begründungen einen eigenen Versuch und einen nachvollziehbaren Vergleich ermöglichen, keine Scheingenauigkeit durch Worttreffer. Bei Explainern Interaktion dort ergänzen, wo eine Entscheidung, Vorhersage oder Parameteränderung tatsächlich etwas lehrt. Normale Karteikarten brauchen keinen Umbau, wenn aktiver Abruf und Selbstbewertung bereits funktionieren.
- Bevorzugt vorhandene Eingabe-, Prüf-, Tabellen- und Simulationsbausteine verwenden. Fehlt ein wiederkehrendes Format, einen gemeinsamen kleinen Baustein bauen und am konkreten Inhalt einsetzen. Keine dekorative Interaktion, keine unnötigen Klicks und keine Vereinfachung zum Multiple Choice, wenn der eigenständige Rechen- oder Denkweg das Lernziel ist.
- Bei freigegebenen Originalaufgaben Wortlaut und Quellenbezug unangetastet lassen. Darüber oder daneben einen klar gekennzeichneten Arbeitsauftrag in Alltagssprache und eine interaktive Arbeitsfläche ergänzen. Einheiten, Eingabe- und Rundungsregeln nennen, wenn sie für die Aufgabe relevant sind. Lösung und Tipps nicht vorwegnehmen.
- Teilantworten unterscheiden: richtig, falsch, leer oder ungültig. Korrigieren und erneut prüfen lassen, ohne richtige Eingaben zu löschen. Deutsches Zahlenformat und fachlich zulässige Antworten annehmen. Rückmeldung verständlich und nicht nur über Farbe vermitteln.
- Jede neue oder geänderte Interaktion an der tatsächlich verwendeten Route im Browser prüfen: leer, teilweise richtig, falsch, richtig und erneuter Versuch. Mobile Breite, Tastaturbedienung und die jeweils relevanten Sonderfälle. Bewertungslogik, Aufgaben-ID und Fortschrittszuordnung auf Regression prüfen. Im Prüfprotokoll belegte Ergebnisse festhalten.
- Pro ID knapp ausweisen: Interaktion war bereits geeignet / verbessert und geprüft / bewusst nicht sinnvoll / offen mit konkretem Blocker. Bereits sprachlich geprüfte IDs ohne diesen Nachweis sind **technisch offen**, nicht vollständig erledigt. Gemeinsam genutzte Bausteine und Wiederholungsfälle gebündelt testen. Ausnahmen pro ID nachvollziehbar festhalten. Bei Ausschnitten oder fehlenden Ausgangsdaten keine Lösungen raten.

### Hinweise, Lösungen, Feedback
Tipp soll einen sinnvollen nächsten Schritt ermöglichen, nicht ungewollt die ganze Lösung verraten. Musterlösung erklärt Herkunft der Werte, nicht offensichtliche Rechenschritte und Bedeutung des Ergebnisses, soweit für das Lernziel nötig. Fachliche Referenz: Originalmaterialien. Feedback konkret und handlungsorientiert. Keine unbelegten Diagnosen über Denkfehler. Beobachtbare Abweichung von vermuteter Fehlerursache unterscheiden. Kurze Bestätigungen dürfen bleiben, wenn sie genügen.

### Karteikarten
Jede Karte einzeln prüfen: ein klarer Lerngegenstand, eindeutige Frage, aus dem Gedächtnis abrufbare Antwort, verständliche Erklärung des Fachbegriffs, Beispiel nur wenn hilfreich. Keine künstlichen Wortlimits oder pauschalen Lückentexte. Keine wichtigen Fachbegriffe durch ungefähre Umschreibungen ersetzen. Karten im jeweiligen cards-Abschnitt der Kursdatei bearbeiten. IDs und Fortschrittszuordnungen erhalten.

## Änderungen und Abnahme
Lokale Content-, Didaktik- und nötige Interaktionsänderungen. Keine produktiven Daten oder Architekturänderungen. IDs und fachliche Aussagen, Formeln, Variablen, Platzhalter und Antwortwerte grundsätzlich erhalten. Für neue Eingaben passende, quellengeprüfte Bewertung ergänzen. Bestehende Bewertungssemantik nicht unbeabsichtigt ändern. Fachlich unsichere oder außerhalb dieses Auftrags liegende Probleme separat dokumentieren. Gemeinsame Vorlagen nur nach Prüfung aller betroffenen Kontexte ändern.

Prüfe geänderte Interaktionen, Formeln und Tabellen im Browser. Kontrolliere nach jedem Thema den Diff und die Tests. Führe vor Übergabe npm run check aus. Dokumentiere Umfang und ausgefallene Prüfungen.

## Dokumentation und Wiederaufnahme
Speichere die Arbeitsprotokolle lokal unter `private/pass6/`. Die feste Rubrik liegt hier im Repo.

- inventory.json: alle IDs, Typ, Fach, Thema, Quelle, Status. Nach Möglichkeit Inhaltsfingerabdruck.
- review-log.jsonl: vorhandenes Schema beibehalten, pro Inhalt eine Entscheidung. Unverändert: ID und Status genügen, zusätzlich technisch notwendige Pflichtfelder. Geändert: ID, Problem, konkrete Verbesserung, Validierung und ggf. Quellenreferenz. Offen: ID und Klärungsbedarf. Keine ausführlichen Begründungen für gute Texte, keine vollständigen Diffs duplizieren.
- technical-review.jsonl: pro technisch geprüfter ID aktueller Fingerabdruck, Entscheidung und kurzer Nachweis (bei Bedarf Browser-/Testverweis). Nach Änderung oder fehlendem Beleg bleibt die technische Prüfung offen.
- STATUS.md: Gesamtzahlen, geprüft/unverändert/geändert/offen/nicht prüfbar, letzte und nächste ID, Branch/Commit, offene Fragen. Log nach kleinen abgeschlossenen Paketen gemeinsam sichern, STATUS regelmäßig und am Sitzungsende konsistent aktualisieren. Bestehende Prüfprotokolle nicht neu schreiben oder löschen.
- OPEN_FINDINGS.md: fachliche Unsicherheiten und technische Probleme außerhalb des Auftrags.
