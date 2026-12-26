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

Nobody is notified automatically. Review the report queue daily. The local operator can use the aggregate-only command below without opening any customer code, edit link, destination or mini-page:

```sh
python3 scripts/qr-ops.py --source ./data reports
```

It opens SQLite in read-only mode and returns only counts of reported, unblocked codes and reported, blocked codes (not number of individual reports). Any nonzero count should prompt the administrator to review `/admin`; never automatically block, dismiss, delete or contact a reporter. Errors are not zero counts. Run locally using the data-directory owner or an authorized operator with existing access; do not make a public endpoint, change permissions, or grant database access to a monitoring service. For monitoring, expose only this command's result, not the database or administrator login.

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
- **Third parties:** the domain check and the destination check described above; where operator contact mail is hosted by Resend Inbox, also describe email processing. Pages load nothing from other servers.
- For a Resend Inbox deployment, include the processor (Plus Five Five, Inc., USA), DPA and SCCs, additional EU–U.S. DPF mechanism, US storage independent of sending region, automatic Anthropic classification of incoming Inbox messages (including with AI features unused), and the distinction between 30-day Free-plan email/log retention and Inbox thread deletion plus 30 days in trash. See [Resend GDPR](https://resend.com/security/gdpr), [DPA](https://resend.com/legal/dpa), and [subprocessors](https://resend.com/legal/subprocessors). Operator-specific retention must follow the actual policy, not be inferred from vendor limits. Legal fragments are deployment data; manually verify both languages after updating and restarting.

## Update

On a clean checkout of `main`:

```sh
sh scripts/deploy.sh
```

## Data and backups

Version 0.2.0 adds columns to the database at its first start. Version 0.1.0 can still read them, but shows an error for codes with a mini page.

Losing the database breaks printed codes. Run a single instance only. The live database is SQLite in WAL mode: never copy just `qr.sqlite` while it is running. Use the online backup API instead, which includes committed WAL data, with no service stop:

```sh
python3 scripts/qr-ops.py --source ./data backup --destination /existing/private/independent-backup
```

The destination must already exist, be owned by the operator, mode 0700, and on another filesystem. Prefer encrypted storage on independent hardware; a separate filesystem within the same NAS is not independent hardware and does not protect against NAS loss. The command publishes a private snapshot directory atomically only after the database integrity, foreign keys, essential tables, legal file consistency and a copy-to-isolated-directory restore smoke test pass. It includes the current database and active `legal/imprint.html` and `legal/privacy.html`, not obsolete migration copies. The database and legal files must remain private. Back up the deployment configuration and secrets separately through the operator's secure process; do not print or commit them.

For a separate-device transfer, use `stage` instead of `backup` with an operator-owned private staging directory. Its output explicitly says staged snapshot, not an independent backup. Copy it through an authenticated encrypted channel to a private directory on the independent device, verify integrity and matching file hashes there without printing contents, and remove only that temporary staging copy once the independent copy is verified. Don't leave staging indefinitely. A staging or same-NAS copy alone is not disaster recovery.

Record a successful backup, destination/device, and restore test date; choose and enforce a bounded retention policy consistent with deletion obligations. Review failure/staleness daily. Do not copy live files into Git, cloud-shared folders, or logs. For a full recovery exercise, restore into an isolated test instance with no production hostname or port routing, check health and synthetic data; never expose or overwrite the live service. The copy smoke test is not a full service recovery exercise.

Run the fixture-only operations tests with:
```sh
python3 -m unittest discover -s test -p 'qr_ops_test.py'
```
