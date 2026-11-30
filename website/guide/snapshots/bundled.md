---
aside: false
---

# Bundled snapshots

A runtime snapshot exists only after the first launch. A bundled snapshot ships inside the app build
and covers the first launch after an install and the first after every update. Read this page when
that first launch matters.

## Ship one

1. Run a debug (or debuggable) build, open each launch screen, and let `capture` save it.
2. Pull the files:

   ```sh
   npx loom snapshot pull --platform android --out loom-snapshots
   ```

   Use `--platform ios` for the booted simulator. Pull at more than one window size with
   `--sizes WxH,WxH` (Android). See [CLI](/reference/cli).

   The directory then holds one file per screen and environment, and a manifest:

   ```text
   loom-snapshots/
     manifest.json
     46a075b0.json
   ```

   ```json
   {
     "version": 1,
     "files": [
       {"file": "46a075b0.json", "route": "notes", "launchKey": "myapp://screen/notes",
        "scheme": "dark", "locale": "en-US", "fontScale": 1, "width": 360, "height": 950,
        "variant": "", "shell": false, "appVersion": "1.0", "buildNumber": "1", "bytes": 297793}
     ]
   }
   ```

3. Ship the directory.

   With Expo, point the plugin at it. Prebuild copies it into
   `android/app/src/main/assets/loom-snapshots` and into the iOS app bundle:

   ```json
   {"expo": {"plugins": [["react-native-loom", {"snapshot": true, "snapshots": {"bundledDir": "loom-snapshots"}}]]}}
   ```

   In a bare app:
   - **Android:** copy it to `android/app/src/main/assets/loom-snapshots/`.
   - **iOS:** add it to the app target as a folder reference named `loom-snapshots`.

`pull` writes `osVersion` into each manifest entry. Libraries render differently per OS version
(react-native-screens wraps each screen in a safe-area view on iOS 26 and later), so bundle one
capture per OS major version you support, for example iOS 18 and iOS 26.

`pull` warns about every plain snapshot it finds, because a plain snapshot shows the content of the
account it was captured on. For screens with user data, bundle only
[LoomShell](/guide/snapshots/loomshell) regions.

## How a file is chosen

The device's own runtime snapshot always comes first. A bundled file is used only when there is no
runtime snapshot for the launch, and it matches loosely, because it was captured on another device.

|                                                                        | Must match                                                      |
| ---------------------------------------------------------------------- | --------------------------------------------------------------- |
| Launch key, color scheme, [variant](/guide/snapshots/privacy#variants) | Exactly |
| OS version | The same major version (iOS major, Android API level). An entry without `osVersion` matches any                                                         |
| Locale                                                                 | The language (`en` of `en-US`); the region is ignored           |
| Font scale                                                             | Within 0.15                                                     |
| Width                                                                  | Anything                                                        |
| Height                                                                 | The captured height times two (with the default prune margin) covers the launch window's height |

When several bundled files match, the one closest in size wins. A bundled file has no age limit and
never needs the app version to match, since it ships with the build.

A runtime snapshot, by contrast, needs the whole environment to match, including the OS version and
the window size within 1 dp.

Because a bundled snapshot matches any width, a bundled [LoomShell](/guide/snapshots/loomshell)'s
placeholders sit at the captured frames, not stretched to the launch window.

## After a bundled launch

A replayed launch does not capture, so the bundled file keeps serving until something else replaces
it. If React's first render does not match it, that file is switched off for this build after the
one mismatch, and the next launch is a normal one. That launch's `capture` saves a runtime snapshot,
which wins from then on.

## Related

- [Misses and mismatches](/guide/snapshots/misses)
- [Expo plugin options](/reference/expo-plugin)
