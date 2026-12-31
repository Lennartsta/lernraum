# Betrieb und Datenschutz

Nutze eine eigene isolierte Testdatenbank. Konfiguration und Schlüssel bleiben serverseitig. Keine persönlichen Daten, echten Kontostände, Einladungslinks oder Zugangsdaten in Tests, Logs und Prompts. Jede Auslieferung eines Kurses macht dessen Inhalte für die berechtigten Browser einsehbar.

Prüfe Anmeldung, aktive Mitgliedschaft und Rolle auf dem Server. Binde Abfragen an die ID aus der geprüften Sitzung. Verlange für Schreibzugriffe einen vertrauenswürdigen Ursprung und begrenzte Eingabegrößen. Berücksichtige Anmeldedrosselung, Sitzungsablauf, Abmeldung und Kontowechsel. Personalisierte Antworten nicht in gemeinsamen Caches speichern.

Eine KI-Hilfe zeigt die zu übermittelnden Angaben vorab. Übertrage nur die aktuelle Aufgabe und den für die Rückmeldung nötigen Ausschnitt. Texte aus fremden Dateien oder KI-Antworten dürfen keine Weiterleitung, ungeprüfte HTML-Ausgabe oder Lernstandsbuchung auslösen.

Vor öffentlichem Betrieb Verantwortlichkeit, Speicherorte, Datenflüsse, Löschung, Sicherungen und Zugangsregeln dokumentieren. Einen Wiederherstellungstest getrennt vom produktiven Dienst durchführen. [Technische Einbindung](../../server/README.md).
