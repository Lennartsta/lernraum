# Eigene Serverintegration

Der lokale Start benötigt keinen Serverdienst außer der statischen Auslieferung. Dieses Verzeichnis enthält optionale Module. Login-Oberfläche, Sitzungsverwaltung, Hosting und Anbindung an die lokale Oberfläche sind Integrationsaufgaben. Kein Schlüssel und keine bestehende Datenbank sind vorausgesetzt.

## Vertrag

1. Richte eine eigene Testinstanz mit Supabase Auth ein. Lies die SQL-Dateien zuerst. Für eine neue Instanz gilt die Reihenfolge `schema.sql`, `login-guard.sql`, `together.sql`, `league-visibility.sql`. Verwende ausschließlich Testkonten. Eine aktive Mitgliedschaft in `lr_members` ist Voraussetzung.
2. `supabaseClient(process.env)` aus `supabase.mjs` verwendet serverseitig `SUPABASE_URL` und `SUPABASE_SECRET_KEY`. Verwahre sie im Secretspeicher des Hosters. Die Browserdateien dürfen sie nie enthalten.
3. Implementiere die Sitzungsprüfung des eigenen Hosts. Die Funktion `authenticate(request)` muss eine geprüfte, aktive Mitgliedschaft mit `account_id` und optional `display_name` oder bei fehlender Anmeldung `null` liefern. Übernimm niemals eine vom Client behauptete Identität. Die Drosselungsmodule sind für einen eigenen Anmeldeweg vorgesehen.
4. `createApi({origin,db,authenticate})` aus `api.mjs` erhält einen festen HTTPS-Ursprung ohne Pfad. Der Rückgabewert verarbeitet ein Node-IncomingMessage und liefert eine Web-Response. Binde ihn unter `/api/` ein. Der Host muss Status, Header und Body übertragen. Leite nur vertrauenswürdige Hostangaben weiter.
5. Der Kontospeicher verwendet `GET /api/progress` mit optionaler Revision und `PUT /api/progress` mit Konto, Revision und Stand. Binde `createAccountSync` aus `app/core/account-sync.js` erst nach einer gesicherten Kontotrennung ein. Bei 409 erneut laden und abgleichen, bei 426 alten Client aktualisieren. Eine Installation je Datenbestand verwenden.
6. `together.mjs` enthält Raumaktionen, Rollen, Abgaben, Phasen, anonyme Vergleiche und freiwillige Ranglisten. Gemeinsame Module in `app/features/` liefern Rundenlogik. Baue vor Einsatz eine eigene Oberfläche mit explizitem Beitritt und individuellen Nachweisen.

## Vor Inbetriebnahme

Die automatischen Tests verwenden keine echte Datenbank. Prüfe Berechtigungen, Schreibkonflikte, Abmeldung, veraltete Sitzungen, Gruppenwechsel und Wiederherstellung im isolierten System. Siehe [Konten](../docs/regeln/server-und-datenschutz.md), [Datenabgleich](../docs/regeln/offline-und-abgleich.md) und [Gruppen](../docs/regeln/gemeinsam-lernen.md).
