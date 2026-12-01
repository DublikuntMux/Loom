/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#include "LoomListC.h"
#include "LoomListController.h"

#if LOOM_RENDERER
using facebook::react::loom_list::ListInbox;

extern "C" {

void LoomListPublish(int tag, double offset, double velocity, int touching) {
  ListInbox::get().publish(static_cast<facebook::react::Tag>(tag), offset, velocity, touching != 0);
}

void LoomListPublishDrag(int tag, int phase, int rowTag, double center) {
  ListInbox::get().publishDrag(static_cast<facebook::react::Tag>(tag), phase, static_cast<uint64_t>(rowTag), center);
}

void LoomListPublishPress(int tag, float x, float y, int longPress) {
  ListInbox::get().publishPress(static_cast<facebook::react::Tag>(tag), x, y, longPress != 0);
}

void LoomListPublishRefresh(int tag) {
  ListInbox::get().publishRefresh(static_cast<facebook::react::Tag>(tag));
}

} // extern "C"
#else
extern "C" {
void LoomListPublish(int, double, double, int) {}
void LoomListPublishDrag(int, int, int, double) {}
void LoomListPublishPress(int, float, float, int) {}
void LoomListPublishRefresh(int) {}
}
#endif
