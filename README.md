# Celex QR Studio

[![Tests](https://github.com/Lxx464/celex-qr/actions/workflows/test.yml/badge.svg)](https://github.com/Lxx464/celex-qr/actions/workflows/test.yml)

![Three steps: create a code for the summer menu, print it once on a table card, later change it to the winter menu](docs/images/hero.png)

A normal QR code is fixed once it is printed. With Celex QR Studio, the code contains a short address of your own service, and that service forwards to a destination you can change at any time. The printed code stays the same.

**[Open Celex QR Studio](https://qr.celexstrategy.com)** and create a code without an account, or [host it yourself](#host-it-yourself).

On your own server or NAS it runs as a single Docker container with Node.js and SQLite. There are no npm runtime dependencies and no external database.

> [!NOTE]
> Early release. The code has not been independently security-audited. See the [changelog](CHANGELOG.md) for the current version.

## What it does

<table>
<tr>
<th width="33%">Change it later</th>
<th width="33%">Choose a look</th>
<th width="33%">See where it leads</th>
</tr>
<tr>
<td><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/edit-dark.png"><img alt="Edit page with the destination in a text field and a button to add other destinations by time" src="docs/images/edit-light.png"></picture></td>
<td><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/look-dark.png"><img alt="A violet QR code made of dots, with controls for shape and color" src="docs/images/look-light.png"></picture></td>
<td><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/notice-dark.png"><img alt="Page shown after a scan with the destination, a Continue button and a button to report the code" src="docs/images/notice-light.png"></picture></td>
</tr>
<tr>
<td valign="top">A private edit link changes, pauses or deletes the code and shows how often it was scanned.</td>
<td valign="top">Three shapes and any color dark enough to scan. Download as SVG for print or PNG for screens.</td>
<td valign="top">People who scan a visitor's code see the destination first. Codes made by the administrator forward directly.</td>
</tr>
<tr>
<th>Switch by time</th>
<th>Show a page instead</th>
<th>Print it right away</th>
</tr>
<tr>
<td><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/schedule-dark.png"><img alt="Two other destinations: photos from a date on, and a lunch menu from Monday to Friday between 11:00 and 14:30" src="docs/images/schedule-light.png"></picture></td>
<td><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/page-dark.png"><img alt="Mini page of a café with links, Wi-Fi name and password, and a contact" src="docs/images/page-light.png"></picture></td>
<td><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/print-dark.png"><img alt="Dialog for a table stand with headline, second line and preview" src="docs/images/print-light.png"></picture></td>
</tr>
<tr>
<td valign="top">Lunch menu at noon, dinner menu in the evening, or the photos once the party is over.</td>
<td valign="top">A small page with several links, Wi-Fi details or a contact that people can save.</td>
<td valign="top">Table stand, stickers or business cards as an A4 PDF, with your own text.</td>
</tr>
</table>

The edit page also warns when a destination no longer exists or does not answer.

Scans are counted without storing IP addresses, cookies or device data. The interface is available in English and German and follows the browser setting.

## Good to know before you print

- **The address is permanent.** It is part of every printed code. If you host the service yourself, choose a domain you will keep.
- **The service has to stay online.** If it is down, its codes lead nowhere.
- **Keep the edit link.** Without an account there is no other way to change a visitor's code. The administrator can block or delete it, but not recover the link.

## Host it yourself

You need Docker with Compose.

```sh
git clone https://github.com/Lxx464/celex-qr.git
cd celex-qr
mkdir -p data && chmod 700 data
cp .env.example .env && chmod 600 .env
id
```

Open `.env`, set `ADMIN_PASSWORD` to a random password of at least 16 characters, and set `PUID` and `PGID` to the numbers printed by `id`. Then start the service:

```sh
docker compose up -d --build
```

Celex QR Studio now runs at <http://127.0.0.1:8788>, reachable only from the server itself. Sign in at `/admin` to create codes. Codes that others can scan need a public address: [set up HTTPS and your domain](docs/operations.md#go-public) before you print anything.

## Documentation

- [Operations](docs/operations.md): public access, protection against abuse, destination check, legal pages, updates, backups
- [Security](SECURITY.md): what is protected, what is not, and reporting
- [Contributing](CONTRIBUTING.md): development and tests

## License

[MIT](LICENSE). Bundled parts keep their own licenses: Inter and Martian Mono ([SIL OFL](public/fonts/)) and [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) ([MIT](public/vendor/qrcode-LICENSE.txt)). The Celex mark identifies the Celex project.

QR Code is a registered trademark of DENSO WAVE INCORPORATED.
