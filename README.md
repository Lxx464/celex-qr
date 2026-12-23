# Celex QR Studio

QR codes whose destination can be changed after printing. The code contains a short address of this service, and the service forwards to the current destination.

- **Create:** enter a web address, choose shape and color, download as SVG or PNG. No account needed.
- **Change:** a private edit link changes the destination, pauses or deletes the code. The printed code stays the same.
- **Count:** total scans, last 30 and last 7 days. No IP addresses, cookies or device data are stored.
- **German and English**, chosen from the browser setting.

It runs as a single Docker container with Node.js and SQLite, without npm runtime dependencies.

## Run it

```sh
mkdir -p data && chmod 700 data
cp .env.example .env && chmod 600 .env
id
```

In `.env`, set `ADMIN_PASSWORD` to a random password of at least 16 characters and `PUID`/`PGID` to the numbers printed by `id`. Then:

```sh
docker compose up -d --build
```

The service runs at <http://127.0.0.1:8788>. Going public, abuse protection, updates and backups are described in [docs/operations.md](docs/operations.md).

## Development

Node.js 24, no installation needed:

```sh
npm test                                   # server, address checks, texts
ADMIN_PASSWORD=local-development-only PUBLIC_CREATE=1 npm start
```

`test/browser.mjs` clicks through the pages in Chromium and reads the downloaded codes with a decoder. The packages it needs are listed in [test.yml](.github/workflows/test.yml).

The three corner marks stay square in every shape. In tests with OpenCV, codes with rounded corner marks were often not recognised.

The interface uses the Celex design system. `public/celex.css` and `public/celex-mark.svg` are unchanged copies of version 1.2.0; replace them as a whole when a new version comes out. `public/style.css` holds only what this app adds.

## License

[MIT](LICENSE). Bundled parts keep their own licenses: Inter and Martian Mono ([SIL OFL](public/fonts/)) and [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) ([MIT](public/vendor/qrcode-LICENSE.txt)).
