# Changelog

## Unreleased

- Follow the reader's device settings, per Apple's Human Interface Guidelines and Celex Design 1.3.0: text grows with the size set in the browser, increased contrast strengthens text and lines, and fields no longer make iPhones zoom in.
- Follow Celex Design 1.4.0: large surfaces get the smoother corner Apple uses in browsers that can draw it (Chrome and Edge for now), and pressed buttons react even when the device reduces motion.
- Show one prominent button at a time while editing a code.
- The destination check tries a dropped connection again before it warns.

## 0.2.0

- Send people to other destinations by time: on chosen weekdays between two times, or from and until a date.
- Show a mini page with links, Wi-Fi details and a contact instead of forwarding.
- Download table stands, stickers and business cards as an A4 PDF.
- Warn on the edit page when a destination is gone, does not answer or has an invalid certificate. `LINK_CHECK=0` turns this off.

## 0.1.0

First public release.

- Create QR codes whose destination can be changed, paused or deleted later with a private edit link.
- Three shapes, free choice of color with a contrast check, download as SVG and PNG.
- Count scans without storing data about the people who scan.
- Show the destination before forwarding, refuse domains known for phishing or malware, and let people report codes.
- Administration for own codes, reports and blocked domains.
- Optional imprint and privacy pages.
- Interface in English and German, light and dark.
