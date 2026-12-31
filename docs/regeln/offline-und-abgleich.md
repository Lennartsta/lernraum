# Offline, Karten und Kontoabgleich

Die lokale App speichert im Browser. Eine erzeugte Offline-Datei ist ein eigener Stand des Programms und der Inhalte. Private Sicherungen gehören außerhalb des öffentlichen Repos aufbewahrt. Änderungen an Speicherformaten immer erst mit synthetischen Sicherungen prüfen.

## Regeln für die Weiterentwicklung

1. Bewahre IDs und ihre fachliche Bedeutung. Beim Teilen einer Karte alte Bewertungen nicht ungesehen auf alle neuen Karten kopieren. Aktive Runden behalten die konkret angebotenen IDs.
2. Führe Versuche über stabile Ereignis-IDs zusammen. Summieren erzeugt Doppelzählungen, ein Maximum verliert parallele Versuche. Die begrenzte Ereignishistorie ist kein vollständiges Archiv.
3. Ein FSRS-Zustand ist das Ergebnis einer Reihenfolge. Halte Stabilität, Schwierigkeit, Fälligkeit und Wiederholungszahl konsistent. Prüfe gleiche und abweichende parallele Bewertungen.
4. Vergleiche bei Entwürfen beide Seiten mit dem letzten gemeinsamen Stand. Beschädigte Importe dürfen den aktuellen Stand nicht ersetzen. Nach Wiederherstellung oder bewusstem Zurücksetzen dürfen ältere Geräte den verworfenen Stand nicht ungefragt zurückbringen.
5. Beim optionalen Kontoabgleich zuerst die Revision prüfen. Aktualisierungen mit erwarteter Revision schreiben. Bei Konflikt neu lesen, Belege vereinigen und erneut prüfen. „Gespeichert“ erst nach bestätigter Revision anzeigen.
6. Teste zwei Tabs, zwei Geräte, Verbindungsabbruch vor und nach Bestätigung, vertauschte Antworten, veraltete App, Mitternacht, Sommerzeit, volles Speicherkontingent und Kontowechsel. Prüfe auch alte begonnene Prüfungen und abgebrochene Kartenrunden.
