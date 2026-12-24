# Contributing to Celex QR Studio

Issues and pull requests are welcome. Use English for documentation, comments, issue descriptions, commit messages and pull requests. The interface is available in English and German, and every text in `public/i18n.mjs` needs both.

## Design goals

- Codes that are already printed must keep working. Never change the format of the short addresses or what happens when they are opened without a very good reason.
- Keep the service lightweight: Node.js standard library, SQLite and plain HTML, CSS and JavaScript, no runtime dependencies.
- Store nothing about the people who scan.
- Every code has to be readable. The three corner marks stay square in every shape, and so does the alignment mark between dots, because decoders often missed codes without them.
- Maintain keyboard access and the layout from 320 px upwards, in light and dark.

`public/celex.css` and `public/celex-mark.svg` are unchanged copies of the Celex design system, version 1.2.0. Do not edit them here. `public/style.css` holds only what this app adds.

`public/glyphs.mjs` holds the letter shapes for the print templates. It is generated from the Inter fonts in `public/fonts/`: `pip install fonttools brotli`, then `python3 scripts/glyphs.py`.

## Changes

1. Open an issue for significant design or behavior changes.
2. Run the tests below. For UI changes, also run the browser test.
3. Add regression tests for changed behavior. Keep the change focused, and update the documentation and changelog where needed.
4. Open a pull request describing what changed, testing performed and any limitations.

Use example addresses such as `example.com`. Never commit `.env`, real credentials, private addresses or edit links. Report security issues as described in [SECURITY.md](SECURITY.md), not in public issues.

## Run it locally

You need Node.js 24.15 or newer (24.x). There is nothing to install.

```sh
ADMIN_PASSWORD=local-development-only PUBLIC_CREATE=1 npm start
```

Open <http://127.0.0.1:8788>. Data goes to `data/`.

## Tests

```sh
npm test
```

The browser test clicks through the pages in Chromium and reads the downloaded codes with a decoder:

```sh
npm install --no-save --package-lock=false playwright@1.58.2 jsqr@1.4.0 pngjs@7.0.0
npx playwright install chromium
node test/browser.mjs
```

CI runs both and builds the Docker image on every pull request.
