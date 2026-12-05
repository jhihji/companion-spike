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

## Entwickeln
```
npm install
npm run verify        # Typen, Tests, Build
npm run build:pages   # baut nach docs/
npm run worker:bundle # erzeugt worker/companion-worker.js neu
```

## Model change (when the AI model is retired)
If Mika answers "My language model was retired by the provider", open the Cloudflare dashboard → Workers & Pages → your Worker → Settings → Variables and Secrets → set `LLM_MODEL` to a current model from the Workers AI catalog (for example the successor named in the deprecation notice). Save and deploy. No change in the app is needed. Token prices for the usage display are in `src/core/usage.ts`.
