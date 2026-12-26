# Changelog

## 0.3.2

- Now available in Traditional Chinese and English. Names, charts, filters, sign-in, membership names and messages follow your display language.

## 0.3.1

- When playlists and other lists can’t be read completely, you’re asked to try again later. The account is checked when sign-in is renewed.
- Updated the instructions for admin settings and the testing status of signing in with the QQ Music app.

## 0.3.0

- You can sign in by scanning with the QQ Music app on your phone. This needs plugin interface 1.5; older FYMS versions don’t show it and otherwise work as before.
- One more website is contacted, `mu.y.qq.com`. A connection to it is kept open during sign-in to wait for the scan, and closed afterwards.
- Expired QR codes are replaced automatically (needs plugin interface 1.5).
- Fixed IDs that could be inaccurate when renewing WeChat accounts.

## 0.2.0

- You can watch music videos, from songs, artists and search. This needs a FYMS version with music videos (plugin interface 1.4), with “Max video resolution” chosen in “Music sources”. Older versions play songs as before.
- Song details are also looked up with the account after signing in, so membership labels are more accurate when the server is outside mainland China.

## 0.1.5

- An incomplete response now counts as temporarily unavailable. It used to be taken as the end of the playlist, so playlists that follow the original could lose songs.
- Songs are no longer marked as removed when a response is incomplete.
- If it’s unclear whether something is a favorite, you’re told so, instead of it being treated as removed.
- Large numbers of favorites are saved in batches over time. If QQ Music says there are too many requests, the plugin stops instead of continuing.
- A new playlist is no longer mistaken for an older one with the same name.
- Requests that carry sign-in details no longer follow redirects.

## 0.1.4

- Added an icon. Nothing else changed.

## 0.1.3

- Playlists in the QQ Music account are now called “Account playlists”, so they aren’t confused with FYMS playlists.

## 0.1.2

- Instructions no longer appear as red errors when pasting a credential.
- Ads no longer appear in trending searches.
- Quality names are now consistent, such as “Lossless” and “MP3 320k”.

## 0.1.1

When the server is outside mainland China, members-only songs are no longer marked as free, and the reasons a song can’t be played are more accurate.

## 0.1.0

First version: search, browsing, lyrics, playback, sign-in and account content.
