# Mobile Shopping (Foundry VTT, dnd5e)

Einkaufen wie in einem Webshop, am PC und am Handy: Spieler sehen ihr Geld, legen Waren aus einem Laden in den Warenkorb, bezahlen an der Kasse und verkaufen eigene Gegenstände zum halben Wert. Die Läden kommen aus **Monk's Enhanced Journal**. Jeden Kauf führt der Client der Spielleitung aus, deshalb muss eine Spielleitung eingeloggt sein.

Foundry v13, dnd5e 5.x.

## Installation

Manifest-URL:

```
https://github.com/Manufanki/foundry-mobile-shopping/releases/latest/download/module.json
```

In der Welt **Mobile Shopping** aktivieren. Empfohlen: Monk's Enhanced Journal.

## Für die Spielleitung

- Läden legst du wie gewohnt in Monk's Enhanced Journal an (Journal mit einer Seite vom Typ „Laden“): Waren, Preise, Vorrat, versteckt/gesperrt, Kaufart (bestätigen/frei/gesperrt).
- **Freischalten:** Rechtsklick auf den Laden im Journal-Verzeichnis → „Mobile Shopping: freischalten“. Das setzt die Standard-Berechtigung mindestens auf „Eingeschränkt“.
- **Laden für alle öffnen:** Rechtsklick → „Laden für alle öffnen“ oder im Reiter **Verwaltung** des Ladens (wahlweise nur für ausgewählte Spieler). Der Laden geht bei den Spielern auf, am Handy ganzseitig, auch über dem Mobile Character Sheet. „Laden für alle schließen“ schließt ihn wieder.
- **Ort und Preisstufe:** Reiter Verwaltung → Ort (Begrenzter Vorrat, Ländlich, Städtisch, Gehoben), Preisstufe (Günstig, Normal, Teuer), fehlende Waren verstecken oder sperren, Vorrat würfeln. Nutzt die Katalogwerte der Läden aus „Händler (Mittelerde)“ (Modul abenteuer-in-mittelerde), sonst Faktor 0,75 / 1,5.
- **Bestand zurücksetzen:** würfelt für jede verfügbare Ware eine neue Anzahl (Standard 1W4, wahlweise nach Seltenheit) und entfernt auf Wunsch Waren aus zweiter Hand.
- **Bestätigen:** Bei Kaufart „bestätigen“ erscheint jede Anfrage als Dialog (Annehmen/Ablehnen). Verkäufe über dem Tageslimit des Ladens brauchen immer eine Bestätigung.
- **Unverkäuflich:** Im Reiter Verkaufen (als SL mit gewähltem Charakter) per Schloss-Symbol.
- **Protokoll** aller Käufe und Verkäufe im Reiter Verwaltung, Quittungen als Flüsternachricht im Chat.

## Für Spieler

- **Am PC:** Knopf **Läden** im Journal-Verzeichnis (abschaltbar), oder wenn die SL den Laden öffnet.
- **Am Handy mit Mobile Character Sheet:** Nur wenn die SL den Laden öffnet. Solange er offen ist, holt ein Balken „Laden geöffnet: …“ oben im Bogen ihn zurück.
- Kaufen: Waren suchen, filtern, antippen für Details, in den Warenkorb legen.
- Verkaufen: eigene Gegenstände zum halben Wert (einstellbar) in den Warenkorb legen. Ausgerüstete Gegenstände erst ablegen.
- Kasse: Summe, „Geld danach“, Bezahlen. Verkaufte Gegenstände tauchen danach im Laden als „aus zweiter Hand“ auf.

## API

```js
const api = game.modules.get("mobile-shopping").api;
api.open(shopId?);                       // Fenster öffnen
api.openForAll(shopId, { users });       // SL: Laden bei Spielern öffnen
api.closeForAll(shopId);
api.configure(shopId, { ort, stufe, fehlend, vorrat });
api.restock(shopId, { formula, byRarity, removeUsed });
api.getShops(user);
api.purchase({ pageUuid, actorUuid, lines });  // lines: { shopItemId: Anzahl }
api.sell({ pageUuid, actorUuid, lines });      // lines: { actorItemId: Anzahl }
```

`shopId`: Journal-ID, Journal-UUID oder Seiten-UUID.

## Entwicklung

`npm test` prüft die reine Logik (Preise, Münzen mit Wechselgeld, Sichtbarkeit, Warenkorb, Ankauf, Konfiguration, Bestand). Die Datenzugriffe auf Monk's stehen nur in `scripts/source-mej.mjs`.

Release: Tag `vX.Y.Z` pushen, der Workflow baut `module.zip` und `module.json`.

## Grenzen

- Eine Spielleitung muss eingeloggt sein.
- Die Shop-Ansicht von Monk's bleibt daneben nutzbar. Mobile Shopping schreibt in dieselben Felder.
