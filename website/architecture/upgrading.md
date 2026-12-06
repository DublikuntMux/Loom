# Upgrading React Native

Each Loom release line matches one React Native minor, and Loom supports React Native 0.87 and
newer. When you move to a new React Native minor, upgrading is a version bump of both packages:

```sh
npm install react-native@<version> react-native-loom@<matching version>
```

Two things to check after an upgrade: run `npx loom validate`, and, if you use the JS renderer,
that `react-reconciler` is the version Loom pins (it is installed as Loom's own dependency, and
`withLoom` fails with a clear message if another copy is resolved). Snapshots from an older app
version are not reused, because the app version is part of what a snapshot must match.

How Loom itself follows React Native releases is described in
[Overrides model](/architecture/overrides).
