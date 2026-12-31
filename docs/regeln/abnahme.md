# Abnahme

- Vergleiche die Änderungen mit dem Auftrag und kontrolliere `git status --short` sowie den vollständigen Diff. Keine Daten aus der Arbeitskopie, ungeklärten Medien, geheimen Werte oder privaten Verweise veröffentlichen.
- Führe `npm run check`, `npm run audit:content` und `npm run offline` aus. Vergleiche Terminalausgabe mit der erwarteten Zahl der Inhalte. Hinweise beurteilen und begründet schließen oder offenhalten.
- Teste den unveränderten leeren Einstieg, die getrennte Probe und die geänderte Installation. Nutze [die Browserliste](../../UI-REGRESSIONEN.md). Kennzeichne Emulation, nicht getestete Geräte und fehlende Dienste.
- Berichte je Befund ID, Priorität, Eingabe, Schritte, Soll, Ist, Wirkung, Ursache, Änderung und Nachtest. Trenne reproduzierte Fehler von Vermutungen. Lernstandsverlust und unbeabsichtigte Freigabe haben Vorrang.
- Fasse nur belegte Ergebnisse zusammen. Benenne verbleibende Lücken, Freigabestatus und nächsten Arbeitsschritt.
