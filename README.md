# voxnote

Voice notes for Pebble Time 2 and Pebble Round 2.

![voxnote on Pebble Time 2](screenshots/emery_list.png)

Open the app to see your notes. Pick **NEW NOTE** (or tap the screen) to speak;
the transcript is saved with its time and grouped by day. Select a note to read
it; hold Select to delete it.

An optional setting, **CAPTURE ON LAUNCH** (default off), opens straight into
dictation instead of the list.

## Controls

| Where | Button | Action |
| --- | --- | --- |
| Launch | — | shows the list (starts dictation when CAPTURE ON LAUNCH is on) |
| List | Up / Down | move between NEW NOTE, notes and SETTINGS |
| List | Select | open the selected note, or start capture on NEW NOTE |
| List | Hold Select | delete the selected note |
| List | Back | leave the app |
| Read | Up / Down | scroll one line |
| Read | Hold Select | delete this note and return to the list |
| Read / Settings | Back | return to the list |
| Settings | Select | toggle CAPTURE ON LAUNCH |
| Capture (system UI) | Select | stop listening; confirm the transcript in the system UI |

Touch: tap a note row to open it, tap SETTINGS, tap NEW NOTE or empty space to
speak. In Read, tap the top strip to go back and the upper/lower half to scroll.
In Settings, tap to toggle.

## Storage and dictation

Notes are stored on the watch in `localStorage` under `notes` as a JSON array of
`{id, at, text}`, newest first, capped at 50. The setting is stored under
`prefs` as `{startInCapture: bool}`. Both survive restarts, reboots and app
updates, and are removed on uninstall.

Dictation uses the system dictation flow with a 512-byte transcript buffer and
confirmation on: a transcript is capped at about 450–500 characters, and
anything longer is cut off. Speech Recognition must be enabled in the Pebble phone app and
a connected phone is required; the phone setting picks the engine (System,
Local or Cloud — System and Local work offline). No watch permissions are
needed: the Dictation API does not use `WatchMicrophone` (that permission is only
for raw microphone streaming), and the app declares none.

## Compatibility

| Platform | Watch | Display | Support |
| --- | --- | --- | --- |
| `emery` | Pebble Time 2 | 200×228, 64 colours, touch | supported — verified on hardware and emulator |
| `gabbro` | Pebble Round 2 | 260×260 round, 64 colours, touch | supported — round layout, verified in the emulator |
| `flint`, `basalt`, `chalk`, `diorite`, `aplite` | Pebble 2 Duo, Time/Time Steel, Time Round, Pebble 2, Classic/Steel | 144–180 px, mostly no touch | not supported — these platforms have no Alloy runtime and would need a C implementation |

Round layout (`gabbro`): no header wordmark — one centred mono status/counter
instead; 34 px side gutter for rows; 12 px top pad and 42 px bottom safe zone in
the list; read view with a 36 px gutter, centred date, and scrollbar inside the
circle; centred settings rows. Interaction is identical.

## Build

Requires `pebble-tool` 5.x and SDK 4.44 with `pebble` on `PATH`.

```sh
pebble build
pebble install --emulator emery --vnc      # or --emulator gabbro
pebble screenshot --no-open --emulator emery out.png

# inject a transcript into a live dictation session (emulator)
pebble transcribe "buy stamps on the way home" --emulator emery
# short click; pass --duration so it is not read as a hold
pebble emu-button click select --duration 40 --emulator emery
# hold = delete
pebble emu-button click select --duration 900 --emulator emery
```

`pebble transcribe --error no-speech-detected` exercises the error path
(`onError` leaves the list showing `UNSAVED`).

Fonts: Oswald Medium 18 and Light 30, IBM Plex Mono Regular 14, plus system
Gothic 18 for note text. Oswald and IBM Plex Mono are SIL OFL; licence files are
in `src/embeddedjs/assets/`. Custom fonts are declared in
`src/embeddedjs/manifest.json` and loaded with `parseBMF` + `parseRLE`. The XS
pool is set in `src/c/mdbl.c`.

## Assets

- `store/listing.md` — description, release notes, asset map
- `store/icon_80.png`, `store/icon_144.png`, `store/banner_720x320.png`
- `resources/img/icon.png` — 25×25 in-app menu icon
- `screenshots/emery_*.png` (200×228) and `screenshots/gabbro_*.png` (260×260)

## License

MIT — see `LICENSE`. Bundled fonts are under the SIL Open Font License (see
`src/embeddedjs/assets/OFL-*.txt`).
