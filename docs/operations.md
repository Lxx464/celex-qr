# Operations

## Go public

1. Decide on the final address first. It is part of every printed code, so changing `ORIGIN` later breaks all codes that already exist.
2. Set up DNS and an HTTPS reverse proxy that forwards to `127.0.0.1:8788` and keeps the original `Host` header.
3. Set `ORIGIN=https://qr.example.com` in `.env`. Set `PUBLIC_CREATE=1` if visitors may create codes.
4. Apply it with `docker compose up -d --force-recreate`.

The proxy must not cache any page: a changed destination has to take effect at the next scan. The service sends `Cache-Control: no-store` for this.

| `PUBLIC_CREATE` | Result |
|---|---|
| `0` | Only the administrator creates codes, after signing in at `/admin` (default) |
| `1` | Anyone who can open the page creates codes, without an account |

Switching back to `0` stops new public codes. Existing ones keep working and stay editable.

## Protection against abuse

Anyone who can create codes can also try to point them at a fraudulent site. These measures reduce the risk but cannot remove it:

- Codes made by visitors first show the destination and wait for a tap (`PUBLIC_NOTICE=1`). Codes made by the administrator forward directly.
- Domains known for phishing or malware are refused, when a code is made and at every scan. For this the domain name, and nothing else, is sent to Cloudflare's resolver 1.1.1.2 (`THREAT_DNS`). Answers are kept for an hour. If the resolver cannot be reached, codes keep working.
- Only public web addresses are accepted: no other schemes, IP addresses, local names or addresses with sign-in details.
- The same rules apply to every destination of a schedule and every link on a mini page. One bad address blocks the whole code.
- Mini pages show only text, never HTML or pictures, and name the domain next to every link. Pages made by visitors say that nobody has checked them.
- Visitors can report a code. `/admin` lists reported codes first, and there you block single codes or whole domains. Blocking takes effect at once. The owner cannot change or delete a blocked code.
- Limits for all visitors together: 15 new codes and 20 reports per minute, `MAX_CODES` codes in total.

Nobody is notified about reports, so look at `/admin` regularly.

## Destination check

When someone opens the edit page, the server requests each destination of that code once and shows a warning if the page is gone, the server does not answer or its certificate is invalid. It reads only the status, not the content, and remembers the answer for up to ten minutes. Scans never trigger this check.

- **The destination sees your server.** The request comes from your public IP address and names `Celex-QR-Studio-link-check`. Set `LINK_CHECK=0` in `.env` if you do not want that.
- **Your own network is off limits.** The check connects only to public IPv4 addresses on the usual ports, also after a redirect.

## Imprint and privacy

Put HTML fragments into `data/legal/imprint.html` and `data/legal/privacy.html` and restart the container. They appear at `/imprint` and `/privacy` with links in the footer. A missing file adds no link.

Facts for the privacy notice:

- **Stored per code:** destination, schedule with time zone, contents of the mini page (title, text, links, Wi-Fi name and password, contact), optional name, shape, color, creation and change time, number of scans per day for 31 days, total and time of the last scan, number of reports, and a hash of the edit link.
- **Public:** everything on a mini page, including a Wi-Fi password and contact details, for anyone who has the code's address. It is stored unencrypted.
- **Not stored:** IP addresses, browser or device data.
- **Cookies:** only the administrator gets one, for up to 12 hours.
- **Browser storage:** the browser that creates a code or opens its edit link keeps that link in `localStorage`, so the codes appear in a list there. It is never sent as a list to the server.
- **Deletion:** visitors' codes are deleted after 730 days without a scan or an edit.
- **Third parties:** the domain check and the destination check described above. Pages load nothing from other servers.

## Update

On a clean checkout of `main`:

```sh
sh scripts/deploy.sh
```

## Data and backups

Version 0.2.0 adds columns to the database at its first start. Version 0.1.0 can still read them, but shows an error for codes with a mini page.

Everything is in `data/`. Losing it breaks every printed code, so back it up: stop the container and copy the whole directory. Run a single instance only.
