# Security

Celex QR Studio is an early release and has not been independently audited. Only the latest version is supported.

## Report a vulnerability

Use GitHub's private vulnerability reporting if it is enabled for this repository. Otherwise open an issue that asks for a private contact, without details. Never post credentials, edit links or exploit details in public. There is no guaranteed response time.

To report a harmful QR code, use "Report code" on the page shown after scanning it, or contact the operator of that service.

## How access is protected

- An edit link contains a random 256-bit token after the `#`, so browsers do not send it when they open the page. The server stores only its SHA-256 hash.
- Anyone who has an edit link can change that code. There is no way to replace a leaked link other than deleting the code.
- The administrator password is hashed with scrypt in memory. Sign-in attempts are limited. The session cookie is `HttpOnly` and `SameSite=Strict`, and changes need an additional CSRF token.
- Pages load scripts, styles and fonts only from the service itself, enforced by a Content Security Policy.
- Everything typed for a mini page is shown as plain text.
- The destination check resolves each host itself and connects only to public IPv4 addresses, so it cannot be used to reach the operator's network. See [operations](docs/operations.md#destination-check).
- The container runs without root, with a read-only file system and without Linux capabilities.

## What it does not protect against

- A destination that turns harmful but is not yet known to the domain check
- False claims in the text of a mini page. Only its links are checked
- Secrets on a mini page: anyone with the code's address can read them, including a Wi-Fi password
- Someone who sticks a different QR code over a printed one
- A compromised server: whoever controls it controls every destination
- Counting is not proof. Anyone can open a code's address and raise the number of scans

## Your part as operator

- Use HTTPS, and set rate and connection limits at the proxy.
- Public creation is off by default. If you enable it, look at `/admin` regularly: you are responsible for reports and takedowns.
- Protect `.env` and `data/`, including backups.

The [operations guide](docs/operations.md) covers the setup and the measures against abuse.
