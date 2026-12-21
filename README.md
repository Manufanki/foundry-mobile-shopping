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

Alles stellst du direkt im Laden von Monk's Enhanced Journal ein (Journal mit einer Seite vom Typ „Laden“).

- **Knopf unter den Reitern:** „Laden für alle öffnen“ öffnet den Shop bei allen Spielern als Fenster (am Handy ganzseitig). Danach heißt der Knopf „Laden für alle schließen“. Daneben öffnest du den Laden mit „Für Spieler öffnen“ nur bei einem Spieler, den du im Auswahlfeld wählst. „Shop ansehen“ zeigt dir die Spieleransicht.
- **Reiter „Shop Details“, Abschnitt „Mobile Shopping“:**
  - *Mobile Shopping für diesen Laden*: Spieler öffnen den Shop durch Klick auf die Notiz des Ladens in der Szene. Setzt die Standard-Berechtigung mindestens auf „Eingeschränkt“.
  - *Ort*, *Preisstufe*, *Waren, die es hier nicht gibt*: gelten sofort, der Vorrat bleibt erhalten. Nutzt die Katalogwerte der Läden aus „Händler (Mittelerde)“, sonst Faktor 0,75 / 1,5.
  - *Vorrat (Würfelformel)*, *Nach Seltenheit staffeln*, *Waren aus zweiter Hand entfernen* und der Knopf **Bestand zurücksetzen**: würfelt für jede verfügbare Ware eine neue Anzahl. Leere Formel macht alle Waren unbegrenzt.
  - *Kasse des Händlers*: So viel Geld hat der Händler für Ankäufe. Verkäufe der Spieler senken sie, Einkäufe erhöhen sie. Standard je Ladentyp (GM): Begrenzter Vorrat 100, Ländlich 400, Städtisch 4.000, Alle Waren 10.000, Gehoben 100.000, mal 0,5 bei Günstig und 2 bei Teuer. Ort oder Preisstufe ändern und Bestand zurücksetzen setzen die Kasse auf den Standard. So kauft nur ein gehobener Laden legendäre Gegenstände (halber Wert 100.000 GM).
  - *Protokoll* aller Käufe und Verkäufe.
- Waren, Preise, Öffnungszeiten und Kaufart (Kauf anfordern / frei / gesperrt) bleiben wie gewohnt bei Monk's. Bei „Kauf anfordern“ bestätigst du jede Anfrage in einem Dialog. Verkäufe über dem Tageslimit brauchen immer eine Bestätigung.
- **Unverkäuflich:** In „Shop ansehen“ → Verkaufen per Schloss-Symbol.

## Für Spieler

- Notiz des Ladens in der Szene anklicken, oder die Spielleitung öffnet den Laden für alle.
- Kaufen: Waren suchen, filtern, antippen für Details, in den Warenkorb legen.
- Verkaufen: eigene Gegenstände zum halben Wert (einstellbar) in den Warenkorb legen. Ausgerüstete Gegenstände erst ablegen.
- Kasse: Summe, „Geld danach“, Bezahlen. Verkaufte Gegenstände tauchen danach im Laden als „aus zweiter Hand“ auf.

## API

```js
const api = game.modules.get("mobile-shopping").api;
api.open(shopId);                        // Shop-Fenster öffnen
api.openForAll(shopId, { users });       // SL: Laden bei Spielern öffnen
api.closeForAll(shopId);
api.configure(shopId, { ort, stufe, fehlend, vorrat });
api.restock(shopId, { formula, byRarity, removeUsed });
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
