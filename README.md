# Mika (Companion)

Eigenständiger Companion als PWA. Läuft getrennt vom FIRE Cockpit.
Zero-Knowledge: Gespräche, Modell und Einstellungen bleiben auf dem Gerät. Der Worker ist ein zustandsloser Proxy (kein Speichern, keine Logs von Nutzertext).

## Seiten
- `index.html`: die App (Vollbild-Avatar, Sprechen, Tippen, Einstellungen). Ohne Worker-Adresse läuft ein **Demo-Modus** mit festen Antworten.
- `spike.html`: Testseite aus Stufe 0 (Spracherkennung, Stimmen, Bildrate).
- `tts.html`: Hörtest der Kokoro-Stimme (nur Test, nicht mehr in der App).
- `kitten.html`: Benchmark der Kitten-Stimme (die KI-Stimme der App, läuft auf dem Gerät).

## Ordner
- `src/` App (Avatar, Sprache, Gedächtnis, Einstellungen), `src/kitten/` Stimmen-Engine (Apache-2.0, siehe NOTICE.txt)
- `test/` Tests, `worker/` zustandsloser Cloudflare-Proxy, `public/` Symbole
- `docs/` fertig gebaute App für GitHub Pages (wird mit `npm run build:pages` erzeugt)

## Datenschutz im Repository
Keine Schlüssel, keine Konto- oder Adressangaben, keine Gespräche. Die Worker-Adresse und die erlaubte Herkunft werden nur im Browser bzw. im Cloudflare-Dashboard eingetragen. Eigene VRM-Modelle (`*.vrm`) gehören nicht ins Repository.

## Hosting (GitHub Pages)
Den Ordner `docs/` (fertig gebaut) im Repository hochladen. Settings → Pages → Branch `main`, Ordner `/docs`.

## Worker (Cloudflare, ohne Befehlszeile)
Die fertige Datei ist `worker/companion-worker.js` (eine Datei, ca. 8 KB).
1. dash.cloudflare.com → Workers & Pages → Create → **Create Worker** → Name `mika-proxy` → Deploy.
2. **Edit code**: alles löschen, Inhalt von `companion-worker.js` einfügen, **Deploy**.
3. Settings → **Bindings** → Add → **Workers AI** → Variable name `AI` → Save.
4. Settings → **Variables and Secrets** → Add → Text, Name `ALLOWED_ORIGINS`, Wert `https://DEINNAME.github.io` (ohne Pfad, ohne Schrägstrich am Ende) → Deploy.
5. Settings → Observability: Logs **aus** lassen.
6. Die Worker-Adresse (`https://mika-proxy.DEINKONTO.workers.dev`) in der App unter Einstellungen → Worker address eintragen.

## Push-Benachrichtigungen (optional, Stufe 4)
Feste Texte für Feierabend (Mo bis Fr) und Feiertage, auch bei geschlossener App. Auf dem Server (Cloudflare KV, Schlüssel `subs`) liegen nur Abo-Adresse und Schlüssel des Geräts, Zeitzone, Feierabend-Uhrzeit und zwei Schalter. Geburtstag und eigene Daten bleiben auf dem Gerät.
1. Schlüssel erzeugen: Seite `vapid.html` der App öffnen (im Browser, nichts wird gesendet), "Create keys".
2. Cloudflare: KV-Namespace anlegen und im Worker als Bindung `PUSH_KV` eintragen; Variable `VAPID_PUBLIC_KEY`; Secret `VAPID_PRIVATE_KEY`; optional `VAPID_SUBJECT` (`mailto:…` oder eine https-Adresse, Standard: erste Herkunft aus `ALLOWED_ORIGINS`).
3. Worker → Settings → Trigger Events → Cron `*/5 * * * *`.
4. App: Einstellungen → Notifications → Turn on (nur in der installierten App, iOS ab 16.4).
Fallback ohne Push: Einstellungen → "Add dates to Calendar (.ics)".

## Live-Daten (Stufe 5, optional, Schalter in den Einstellungen, standardmäßig aus)
Mika erkennt lokal Wetter- und Wechselkursfragen. Nur Ortsname (Open-Meteo) bzw. Währungscodes (Frankfurter, EZB-Referenzkurse) gehen direkt vom Gerät an diese Dienste; Chattext und Gedächtnis nie. Kein Worker-Update nötig. Code: `src/core/live.ts` (Erkennung, Texte), `src/platform/live.ts` (Abrufe). Nachrichten, Kurse und Suche bleiben bewusst nicht verfügbar; Mika sagt das ehrlich.

## Wiki, Timer und Kalendertermine (Stufe 6)
- **Wiki**: eigene Notizen mit Titel, Kategorie und Text, nur auf dem Gerät (IndexedDB, Schlüssel `wiki`), getrennt vom Gedächtnis. Anlegen per Zuruf („note down …“, „add milk to my shopping list“) oder in Einstellungen → Wiki. Passt eine Notiz zur Frage, wird ihr Text wie das Gedächtnis als Kontext an das Sprachmodell geschickt. Export und Import enthalten das Wiki (beim Import werden nur neue Einträge ergänzt).
- **Timer**: „set a timer for 10 minutes for pasta“. Laufende Timer erscheinen oben, bleiben nach Neustart erhalten, der Bildschirm bleibt wach (abschaltbar). iOS kann Web-Apps im Hintergrund anhalten, dann meldet Mika beim Zurückkommen, wie lange der Timer her ist.
- **Termine**: „remind me on Friday at 6pm to call mom“ erzeugt eine gültige `.ics` (lokale Zeit, Erinnerung zur Startzeit). Der Button „Add to Calendar“ öffnet das Teilen-Blatt oder lädt die Datei. Nichts liegt auf einem Server.
- Aktionen laufen über feste Regeln (zuverlässig, ohne Modellaufruf) und zusätzlich über Modell-Tags `[timer: …]`, `[remind: …]`, `[note: …]`.

## Entwickeln
```
npm install
npm run verify        # Typen, Tests, Build
npm run build:pages   # baut nach docs/
npm run worker:bundle # erzeugt worker/companion-worker.js neu
```

## Model change (when the AI model is retired)
If Mika answers "My language model was retired by the provider", open the Cloudflare dashboard → Workers & Pages → your Worker → Settings → Variables and Secrets → set `LLM_MODEL` to a current model from the Workers AI catalog (for example the successor named in the deprecation notice). Save and deploy. No change in the app is needed. Token prices for the usage display are in `src/core/usage.ts`.
