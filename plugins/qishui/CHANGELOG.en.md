# Changelog

## 0.3.3

- Now available in Traditional Chinese and English. Names, sections, sign-in steps, membership names and messages follow your display language.

## 0.3.2

- Unrelated content is filtered out when importing sign-in details, and the account is checked when sign-in is renewed. Requests that carry sign-in details no longer follow redirects.
- When paging goes wrong, you’re asked to try again later. If the result of a favorite is unclear, it’s checked first instead of being submitted again.
- Backup addresses and previews are now checked for encryption too.

## 0.3.1

- There are now “Send code” and “Resend” buttons for text messages, with a 60-second countdown for resending, so you no longer need to enter 0. This needs FYMS with plugin interface 1.7 or later; older versions still use 0.
- Signing in by QR code, the text message check after scanning, and members-only songs have all been tested with a real account. You don’t need to sign in again after updating.

## 0.3.0

- If Soda Music asks for a text message check after you scan and confirm, you can send and enter the code right in the sign-in window. Previously it stopped and asked you to paste a cookie.
- New sign-in method “Text message code”: enter your phone number, then the code you receive. **Soda Music doesn’t always send the message**; if it says “too many visits”, scan a QR code instead.
- Messages are only sent when you click, at most once a minute, and never resent automatically. The phone number and code aren’t logged or stored.
- If a face scan or slider is required, you’re told which one. Expired QR codes are replaced automatically (needs FYMS with plugin interface 1.5 or later).

## 0.2.0

- You can now sign in to a Soda Music account, by QR code or by pasting a cookie. Everything still works without signing in.
- After signing in, members-only songs play in full according to the account’s membership, and you can see liked songs, account playlists, saved albums and followed artists. Admin favorites can be synced to the account (off by default).
- Lossless is used when the service offers it in a regular format. Encrypted files aren’t used.
- “Test connection” shows the membership name and expiry date, and tries a members-only song.

## 0.1.2

- An incomplete response now counts as temporarily unavailable. It used to be taken as the end of the playlist, so playlists that follow the original could lose songs.

## 0.1.1

- Added an icon. Nothing else changed.

## 0.1.0

First version: search, charts, playlists, artists, albums, word-by-word lyrics, and free songs at up to 256k.
