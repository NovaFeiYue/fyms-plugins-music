# Changelog

## 0.2.2

- Now available in Traditional Chinese and English. Names, charts, filters, sign-in, membership names and messages follow your display language.

## 0.2.1

- Switching from Kugou Concept to a pasted credential now goes back to the regular app correctly. The account is checked when sign-in is renewed.
- When lists can’t be read completely, you’re asked to try again later. Updated the instructions for test playback and favorites sync.

## 0.2.0

- The sign-in window now offers “Kugou Concept”. After you scan, the nickname, membership and expiry date come from the app you chose, and its own playback and playlist services are used. Existing accounts keep using Kugou Music.
- Kugou Concept tries one quality after another and only lists full songs it actually got. Previews are marked separately. Scan again when the sign-in is no longer valid.
- Getting a QR code, waiting and expiry were checked for Kugou Concept. What happens after confirming, member playback and account playlists were only tested with simulated data. Kugou Free, formerly the large-text edition, isn’t supported yet.

## 0.1.4

- Adding and removing favorites now only uses the playlist Kugou itself marks as “Liked songs”. Another playlist with the same name in the account isn’t touched; if it’s unclear which is which, nothing is changed.
- An incomplete response now counts as temporarily unavailable. It used to be taken as the end of the playlist, so playlists that follow the original could lose songs.
- Songs are no longer marked as removed when a response is incomplete.
- If it’s unclear whether something is a favorite, you’re told so, instead of it being treated as removed.
- Large numbers of favorites are saved in batches over time. If Kugou says there are too many requests, the plugin stops instead of continuing.
- A new playlist is no longer mistaken for an older one with the same name.
- Requests that carry sign-in details no longer follow redirects.

## 0.1.3

- Added an icon. Nothing else changed.

## 0.1.2

- When Kugou limits requests, the message now says to try again in a while instead of promising automatic recovery, because the plugin can’t tell a temporary limit from an invalid device ID.
- Added “Register device again” to the advanced settings. If requests keep failing, turn it on to get a new device ID. The plugin never changes it by itself.

## 0.1.1

- Notes after song titles no longer appear in double brackets. The same song is also easier to match with other sources.

## 0.1.0

First version, beta: search, browsing, lyrics, playback, sign-in and account content. Signing in, members-only songs and lossless haven’t been tested with a real member account yet.
