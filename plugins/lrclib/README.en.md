# LRCLIB lyrics

Adds lyrics to songs that have none. [LRCLIB](https://lrclib.net) is a free and open lyrics library that anyone can contribute to, with songs in Chinese, Japanese, Korean, English and more. Some lyrics are timed word by word.

FYMS needs plugin API 1.3 or later. If it won’t install, update FYMS first. It works as soon as it’s installed, with no sign-in.

- **Local songs**: used when there is no lyrics file and no lyrics in the tags. “Get missing covers and lyrics” must be on in the music library settings, which is the default.
- **Online songs**: used when their own source has no lyrics.
- Lyrics are only looked up when you open them. They are then stored in FYMS and shown right away next time. Your music files aren’t changed.
- Songs are matched by title, artist and length, within 3 seconds. Word-by-word lyrics come first, then line-by-line, then untimed.
- There are no translations or romanization. Lyrics are uploaded by users and are sometimes wrong.
- It doesn’t appear in search or as a music source. If several sources can add lyrics, change their order under Libraries → Music → Music sources.

The song title and first artist are sent to `lrclib.net`, never file paths or FYMS user information. If you run your own LRCLIB, change the address under Advanced.

LRCLIB is an independent open source project. This plugin isn’t made by it.
