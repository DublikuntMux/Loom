# Expo plugin options

The `react-native-loom` config plugin applies Loom's Android, iOS and Metro edits on every
`npx expo prebuild` and writes the startup settings. Read this page for the meaning and default of
each option.

```json
{
  "expo": {
    "plugins": [
      [
        "react-native-loom",
        {
          "jsRenderer": "loom",
          "snapshot": true,
          "snapshots": {"bundledDir": "loom-snapshots"}
        }
      ]
    ]
  }
}
```

Every option is optional. A wrong type fails the prebuild with a message naming the option. Run
`prebuild` again after changing one.

## Build switches

| Option              | Values                   | Default        | Effect                                                                                |
| ------------------- | ------------------------ | -------------- | ------------------------------------------------------------------------------------- |
| `renderer`          | boolean                  | `true`         | Loom's renderer, or plain React Native. See [Configuration](/reference/configuration) |
| `js`                | `"main"`, `"background"` | `"background"` | Where JavaScript runs. See [Choosing a mode](/guide/modes)                            |
| `compileFromSource` | boolean                  | `false`        | Build Loom from source instead of using the prebuilt                                  |
| `releaseProfiling`  | boolean                  | `false`        | Release builds that keep DevTools and tracing                                         |

## Startup settings

Written to the manifest (`loom.<name>`) and the `Loom` dictionary of `Info.plist`.

| Option                       | Values               | Default    | Effect                                                                              |
| ---------------------------- | -------------------- | ---------- | ----------------------------------------------------------------------------------- |
| `jsRenderer`                 | `"fabric"`, `"loom"` | `"fabric"` | [The JS renderer](/guide/js-renderer/)                                              |
| `jsFold`                     | boolean              | `true`     | [Folding](/guide/js-renderer/folding); has an effect only with `jsRenderer: "loom"` |
| `snapshot`                   | boolean              | `false`    | [First-screen snapshots](/guide/snapshots/setup)                                    |
| `snapshotTrace`              | boolean              | `false`    | [Snapshot trace](/guide/snapshots/debugging)                                        |
| `snapshotIgnoreSystemScheme` | boolean              | `false`    | One snapshot for light and dark                                                     |

## Bundled snapshots

| Option      | Values                        | Effect                                                                                                                                                                                                                                                        |
| ----------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `snapshots` | `{bundledDir: "<directory>"}` | Copies the directory (the output of `loom snapshot pull`) into `android/app/src/main/assets/loom-snapshots` and into the iOS app bundle as the folder reference `loom-snapshots`. The directory must exist. See [Bundled snapshots](/guide/snapshots/bundled) |

## Expo SDK

Loom 0.89 needs React Native 0.89, and the latest Expo SDK (58) pins React Native 0.88.1, so Expo
support is blocked on the SDK, not on Loom. See [Getting started](/guide/installation#expo).
