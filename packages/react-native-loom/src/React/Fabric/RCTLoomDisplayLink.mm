/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The iOS display link of `LoomDisplayLink` (the frame monitor, `transition` styles): runs only while one of them
// has work.

#import <QuartzCore/QuartzCore.h>
#import <UIKit/UIKit.h>

#import <react/renderer/runtimescheduler/JankReporter.h>
#import <react/renderer/runtimescheduler/LoomFrameMonitor.h>

#if RN_JANK_REPORTER
#import <cxxabi.h>
#import <dlfcn.h>
#import <mach/mach.h>
#import <string>
#endif

using namespace facebook::react;

#if RN_JANK_REPORTER
// The iOS stack sampler of the jank reporter (JankReporter.cpp, shared with Android, where
// JankReporterSupport.mainThreadStack samples the Java stack): the watchdog thread suspends the main
// thread, walks its frame pointers, resumes it, and only then symbolizes, so nothing that can take a
// lock the main thread holds (malloc, dladdr) runs while it is stopped.
static thread_act_t RCTLoomMainThread = MACH_PORT_NULL;

static bool RCTLoomReadWord(uintptr_t address, uintptr_t *out)
{
  vm_size_t read = 0;
  return vm_read_overwrite(
             mach_task_self(), address, sizeof(uintptr_t), reinterpret_cast<vm_address_t>(out), &read) ==
      KERN_SUCCESS &&
      read == sizeof(uintptr_t);
}

static uintptr_t RCTLoomStripPointer(uintptr_t pointer)
{
#if defined(__arm64__)
  return pointer & 0x0000000FFFFFFFFFULL;
#else
  return pointer;
#endif
}

static int RCTLoomSampleMainThread(uintptr_t *pcs, int capacity)
{
  if (RCTLoomMainThread == MACH_PORT_NULL || thread_suspend(RCTLoomMainThread) != KERN_SUCCESS) {
    return 0;
  }
  int count = 0;
  uintptr_t fp = 0;
#if defined(__arm64__)
  arm_thread_state64_t state;
  mach_msg_type_number_t stateCount = ARM_THREAD_STATE64_COUNT;
  if (thread_get_state(RCTLoomMainThread, ARM_THREAD_STATE64, (thread_state_t)&state, &stateCount) ==
      KERN_SUCCESS) {
    pcs[count++] = RCTLoomStripPointer(arm_thread_state64_get_pc(state));
    pcs[count++] = RCTLoomStripPointer(arm_thread_state64_get_lr(state));
    fp = arm_thread_state64_get_fp(state);
  }
#elif defined(__x86_64__)
  x86_thread_state64_t state;
  mach_msg_type_number_t stateCount = x86_THREAD_STATE64_COUNT;
  if (thread_get_state(RCTLoomMainThread, x86_THREAD_STATE64, (thread_state_t)&state, &stateCount) ==
      KERN_SUCCESS) {
    pcs[count++] = state.__rip;
    fp = state.__rbp;
  }
#endif
  // Each frame record is {previous fp, return address}.
  while (fp != 0 && count < capacity) {
    uintptr_t next = 0;
    uintptr_t ret = 0;
    if (!RCTLoomReadWord(fp, &next) || !RCTLoomReadWord(fp + sizeof(uintptr_t), &ret) || ret == 0) {
      break;
    }
    pcs[count++] = RCTLoomStripPointer(ret);
    if (next <= fp) {
      break;
    }
    fp = next;
  }
  thread_resume(RCTLoomMainThread);
  return count;
}

static std::string RCTLoomMainThreadStack()
{
  uintptr_t pcs[48];
  const int count = RCTLoomSampleMainThread(pcs, 48);
  // The run loop, event and dispatch plumbing, and the JS engine (a JS task shows up in the JS samples).
  static const char *boilerplate[] = {
      "CoreFoundation", "UIKitCore", "GraphicsServices", "libdispatch", "libsystem_", "dyld",
      "libdyld", "hermes", "libc++", "libobjc", "FrontBoardServices", "BaseBoard"};
  std::string out;
  int frames = 0;
  for (int i = 0; i < count && frames < 5; i++) {
    Dl_info info;
    if (dladdr(reinterpret_cast<void *>(pcs[i]), &info) == 0 || info.dli_fname == nullptr) {
      continue;
    }
    const char *slash = strrchr(info.dli_fname, '/');
    const char *image = slash != nullptr ? slash + 1 : info.dli_fname;
    bool skip = false;
    for (const char *prefix : boilerplate) {
      if (strncmp(image, prefix, strlen(prefix)) == 0) {
        skip = true;
        break;
      }
    }
    if (skip || info.dli_sname == nullptr || strcmp(info.dli_sname, "main") == 0) {
      continue;
    }
    int status = 0;
    char *demangled = abi::__cxa_demangle(info.dli_sname, nullptr, nullptr, &status);
    std::string name = status == 0 && demangled != nullptr ? demangled : info.dli_sname;
    free(demangled);
    // The C++ runtime (JSI, timers, the scheduler) under a JS task: the JS samples cover it, as on Android, where
    // the Java stack never shows it.
    const std::string raw = info.dli_sname;
    if (raw.rfind("_ZZ", 0) == 0 || raw.rfind("_ZNSt", 0) == 0 || raw.rfind("_ZN8facebook", 0) == 0 ||
        raw.rfind("_ZNK8facebook", 0) == 0 || name.rfind("facebook::", 0) == 0 || name.rfind("std::", 0) == 0 || name.rfind("invocation function", 0) == 0 ||
        name.rfind("void std::", 0) == 0 || name.rfind("decltype(", 0) == 0 || name.rfind("__", 0) == 0) {
      continue;
    }
    if (name.size() > 160) {
      name = name.substr(0, 157) + "...";
    }
    out += (frames == 0 ? "    " : "\n    ") + name + " (" + image + ")";
    frames++;
  }
  return out;
}
#endif

@interface RCTLoomDisplayLink : NSObject
@end

@implementation RCTLoomDisplayLink {
  CADisplayLink *_link;
}

static RCTLoomDisplayLink *sharedLink;

static void RCTLoomDisplayLinkRun(bool run)
{
  dispatch_block_t apply = ^{
    if (sharedLink == nil) {
      sharedLink = [RCTLoomDisplayLink new];
    }
    [sharedLink setRunning:run];
  };
  if ([NSThread isMainThread]) {
    apply();
  } else {
    dispatch_async(dispatch_get_main_queue(), apply);
  }
}

+ (void)load
{
  LoomDisplayLink::setDriver(&RCTLoomDisplayLinkRun);
  // Frames resume after time away: the first one must not span it (as LoomPlatform.onHostResume on Android).
  [[NSNotificationCenter defaultCenter] addObserverForName:UIApplicationDidBecomeActiveNotification
                                                    object:nil
                                                     queue:nil
                                                usingBlock:^(NSNotification *) {
                                                  LoomFrameMonitor::shared().resetFrameClock();
                                                }];
  dispatch_async(dispatch_get_main_queue(), ^{
    LoomFramePhase::markUIThread();
#if RN_JANK_REPORTER
    RCTLoomMainThread = mach_thread_self();
    jank::Reporter::instance().setNativeStackSampler(&RCTLoomMainThreadStack);
#endif
  });
}

- (void)setRunning:(bool)run
{
  if (run && _link == nil) {
    LoomFramePhase::markUIThread();
    _link = [CADisplayLink displayLinkWithTarget:self selector:@selector(tick:)];
    [_link addToRunLoop:[NSRunLoop mainRunLoop] forMode:NSRunLoopCommonModes];
  } else if (!run && _link != nil) {
    [_link invalidate];
    _link = nil;
  }
}

- (void)tick:(CADisplayLink *)link
{
  LoomDisplayLink::tick(link.timestamp);
}

@end
