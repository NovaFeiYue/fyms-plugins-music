# Changelog

## 0.2.2

- Now available in Traditional Chinese and English. Names, charts, filters, sign-in and messages follow your display language.

## 0.2.1

- When search results, playlists or recommendations come back without a list, you’re asked to try again later. If a music video can’t be played in your region, other available configurations can still be tried.
- Signing in and playing members-only songs were confirmed with a member account. Updated the instructions for admin settings.

## 0.2.0

- You can watch music videos at up to 1080p, from songs, artists and search. This needs a FYMS version with music videos (plugin interface 1.4), with “Max video resolution” chosen in “Music sources”. Older versions play songs as before.

## 0.1.2

- An incomplete response now counts as temporarily unavailable. It used to be taken as the end of the playlist, so playlists that follow the original could lose songs.
- Songs are no longer marked as removed when a response is incomplete.
- If removing a favorite fails, you’re told so. Accounts with more than 1,000 favorites are checked completely.
- Large numbers of favorites are saved in batches over time. If NetEase says there are too many requests, the plugin stops instead of continuing. Try again in a few minutes.
- If renewal doesn’t return new sign-in details, the original expiry time is kept and renewal is tried again a bit earlier. Previously the expiry time was lost.
- Requests that carry sign-in details no longer follow redirects.

## 0.1.1

- Added an icon. Nothing else changed.

## 0.1.0

First version.

The features of “NetEase playlist import” are now built in, so you can uninstall it once this is installed.
