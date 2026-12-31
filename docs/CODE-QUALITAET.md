# Codequalität

Trenne Kurswissen, Lernmodell, Darstellung und Betrieb. Kalendergrenzen, Zahlenlesen, Speicherformate und Lernstandsregeln haben je einen gemeinsamen Ort. Verwende für Zeitberechnungen übergebbare Zeitpunkte und für Varianten reproduzierbare Eingaben. Vermeide globale Zustände außerhalb der Anwendungssteuerung.

Bei Fehlern zuerst eine reproduzierbare Gegenprobe erstellen. Teste auch die benachbarte Funktion, die dieselbe Ursache teilen kann. Prüfe Datenmigration in beide Richtungen und erhalte historische Ergebnisse. Tests sollen falsche Ergebnisse erkennen, keine bloßen Zeichenketten im Quelltext bestätigen.

Halte die lokale Installation ohne Zugangsdaten lauffähig. Bei jedem neuen Import den Offline-Export und die tatsächlich benötigten Dateien prüfen. Keine automatische Änderung an externen Diensten durch Testbefehle.
