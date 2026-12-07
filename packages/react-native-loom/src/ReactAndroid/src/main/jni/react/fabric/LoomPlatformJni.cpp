/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The JNI entry points of com.facebook.react.fabric.LoomPlatform: the window's safe area and keyboard, the device
// conditions `when` reads, scroll offsets and pans for native sources, and the release springs' frame step.

#include <jni.h>

#if LOOM_RENDERER
#include <react/renderer/loom/core/LoomInteraction.h>
#include <react/renderer/loom/core/LoomSources.h>
#include <react/renderer/loom/core/LoomStyleMath.h>
#include <react/renderer/loom/core/LoomViewTransitions.h>
#include <react/renderer/runtimescheduler/JankReporter.h>
#include <react/renderer/runtimescheduler/LoomFrameMonitor.h>
#include <memory>

using namespace facebook::react;

namespace {
JavaVM* gVm = nullptr;
jclass gPlatform = nullptr;
jmethodID gAttachPan = nullptr;
jmethodID gKeyboardWanted = nullptr;
jmethodID gStartSprings = nullptr;
jmethodID gDisplayLink = nullptr;
jmethodID gVtCapture = nullptr;
jmethodID gVtAnimate = nullptr;

/** The entries as parallel Java arrays: tags, names, class names, and six timing values each (seconds, easing). */
struct JavaEntries {
  jintArray tags;
  jobjectArray names;
  jobjectArray classes;
  jdoubleArray timings;
};

JavaEntries toJava(JNIEnv* env, const std::vector<LoomViewTransitions::Entry>& entries) {
  const auto count = static_cast<jsize>(entries.size());
  JavaEntries out{env->NewIntArray(count), nullptr, nullptr, env->NewDoubleArray(count * 6)};
  std::vector<jdouble> timings;
  timings.reserve(entries.size() * 6);
  jclass string = env->FindClass("java/lang/String");
  out.names = env->NewObjectArray(count, string, nullptr);
  out.classes = env->NewObjectArray(count, string, nullptr);
  std::vector<jint> tags(entries.size());
  for (jsize i = 0; i < count; i++) {
    tags[i] = static_cast<jint>(entries[i].tag);
    timings.insert(timings.end(), {entries[i].duration, entries[i].delay, entries[i].easing[0], entries[i].easing[1],
                                   entries[i].easing[2], entries[i].easing[3]});
    jstring name = env->NewStringUTF(entries[i].name.c_str());
    jstring className = env->NewStringUTF(entries[i].className.c_str());
    env->SetObjectArrayElement(out.names, i, name);
    env->SetObjectArrayElement(out.classes, i, className);
    env->DeleteLocalRef(name);
    env->DeleteLocalRef(className);
  }
  env->SetIntArrayRegion(out.tags, 0, count, tags.data());
  env->SetDoubleArrayRegion(out.timings, 0, count * 6, timings.data());
  env->DeleteLocalRef(string);
  return out;
}

void release(JNIEnv* env, const JavaEntries& entries) {
  env->DeleteLocalRef(entries.tags);
  env->DeleteLocalRef(entries.names);
  env->DeleteLocalRef(entries.classes);
  env->DeleteLocalRef(entries.timings);
}

/** The calling thread's JNIEnv; hooks run on the JavaScript, worker or UI thread, all Java threads. */
JNIEnv* currentEnv() {
  JNIEnv* env = nullptr;
  if (gVm->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6) != JNI_OK) {
    gVm->AttachCurrentThread(&env, nullptr);
  }
  return env;
}
} // namespace

extern "C" {

JNIEXPORT void JNICALL Java_com_facebook_react_fabric_LoomPlatform_nativeInstall(JNIEnv* env, jclass cls) {
  if (gPlatform != nullptr) {
    return;
  }
  env->GetJavaVM(&gVm);
  gPlatform = static_cast<jclass>(env->NewGlobalRef(cls));
  gAttachPan = env->GetStaticMethodID(gPlatform, "onAttachPan", "(IIZ)V");
  gStartSprings = env->GetStaticMethodID(gPlatform, "onStartSprings", "()V");
  gKeyboardWanted = env->GetStaticMethodID(gPlatform, "onKeyboardWanted", "()V");
  gDisplayLink = env->GetStaticMethodID(gPlatform, "onDisplayLink", "(Z)V");
  gVtCapture = env->GetStaticMethodID(
      gPlatform, "onViewTransitionCapture", "([I[Ljava/lang/String;[Ljava/lang/String;[D)Ljava/lang/Object;");
  gVtAnimate = env->GetStaticMethodID(
      gPlatform, "onViewTransitionAnimate", "(Ljava/lang/Object;[I[Ljava/lang/String;[Ljava/lang/String;[D)V");
  LoomViewTransitions::Platform transitions;
  transitions.capture = [](const LoomViewTransitions::Pending& pending) -> std::shared_ptr<void> {
    JNIEnv* env = currentEnv();
    const auto entries = toJava(env, pending.old);
    jobject captured = env->CallStaticObjectMethod(gPlatform, gVtCapture, entries.tags, entries.names, entries.classes, entries.timings);
    release(env, entries);
    if (captured == nullptr) {
      return nullptr;
    }
    jobject global = env->NewGlobalRef(captured);
    env->DeleteLocalRef(captured);
    return std::shared_ptr<void>(global, [](void* ref) { currentEnv()->DeleteGlobalRef(static_cast<jobject>(ref)); });
  };
  transitions.animate = [](std::shared_ptr<LoomViewTransitions::Pending> pending) {
    if (pending->captured == nullptr) {
      return;
    }
    JNIEnv* env = currentEnv();
    const auto entries = toJava(env, pending->next);
    env->CallStaticVoidMethod(
        gPlatform,
        gVtAnimate,
        static_cast<jobject>(pending->captured.get()),
        entries.tags,
        entries.names,
        entries.classes,
        entries.timings);
    release(env, entries);
  };
  LoomViewTransitions::setPlatform(std::move(transitions));
  LoomFramePhase::markUIThread();
  LoomDisplayLink::setDriver(
      [](bool run) { currentEnv()->CallStaticVoidMethod(gPlatform, gDisplayLink, run ? JNI_TRUE : JNI_FALSE); });
  for (const auto kind : {LoomSources::Pan, LoomSources::Gesture, LoomSources::Pointer}) {
    LoomSources::KindHooks hooks;
    hooks.attach = [kind](Tag tag, uint32_t) {
      currentEnv()->CallStaticVoidMethod(gPlatform, gAttachPan, static_cast<jint>(tag), static_cast<jint>(kind), JNI_TRUE);
    };
    hooks.detach = [kind](Tag tag, uint32_t) {
      currentEnv()->CallStaticVoidMethod(gPlatform, gAttachPan, static_cast<jint>(tag), static_cast<jint>(kind), JNI_FALSE);
    };
    LoomSources::shared().addKindHooks(kind, std::move(hooks));
  }
  LoomSources::setSpringDriver([] { currentEnv()->CallStaticVoidMethod(gPlatform, gStartSprings); });
  LoomSources::shared().addDemandHook(LoomSources::kKeyboardSource, [](bool wanted) {
    if (wanted) {
      currentEnv()->CallStaticVoidMethod(gPlatform, gKeyboardWanted);
    }
  });
}

JNIEXPORT void JNICALL Java_com_facebook_react_fabric_LoomPlatform_nativeSafeArea(
    JNIEnv*,
    jclass,
    jdouble top,
    jdouble right,
    jdouble bottom,
    jdouble left) {
  loom_interaction::setSafeArea(top, right, bottom, left);
}

JNIEXPORT jboolean JNICALL Java_com_facebook_react_fabric_LoomPlatform_nativeKeyboardWanted(JNIEnv*, jclass) {
  return LoomSources::shared().keyboardUsed() ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT void JNICALL
Java_com_facebook_react_fabric_LoomPlatform_nativeKeyboard(JNIEnv*, jclass, jdouble height, jdouble progress) {
  loom_sources::keyboard(height, progress);
}

JNIEXPORT void JNICALL
Java_com_facebook_react_fabric_LoomPlatform_nativeMedia(JNIEnv*, jclass, jint colorScheme, jboolean reduceMotion) {
  LoomMediaState state;
  state.colorScheme = static_cast<uint8_t>(colorScheme);
  state.reduceMotion = reduceMotion != JNI_FALSE;
  loom_interaction::setMedia(state);
}

JNIEXPORT void JNICALL
Java_com_facebook_react_fabric_LoomPlatform_nativeState(JNIEnv*, jclass, jint tag, jint kind, jboolean on) {
  loom_interaction::setState(static_cast<Tag>(tag), static_cast<LoomStateKind>(kind), on != JNI_FALSE);
}

JNIEXPORT jboolean JNICALL Java_com_facebook_react_fabric_LoomPlatform_nativeReportViewProblem(
    JNIEnv* env,
    jclass,
    jint tag,
    jstring message,
    jboolean isError) {
  const char* chars = env->GetStringUTFChars(message, nullptr);
  std::string text(chars != nullptr ? chars : "");
  if (chars != nullptr) {
    env->ReleaseStringUTFChars(message, chars);
  }
  return loom_diagnostics::reportViewProblem(static_cast<Tag>(tag), text, isError != JNI_FALSE) ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT jboolean JNICALL Java_com_facebook_react_fabric_LoomPlatform_nativeSourcesUsed(JNIEnv*, jclass) {
  return LoomSources::used() || loom_style_math::Env::used() ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT void JNICALL
Java_com_facebook_react_fabric_LoomPlatform_nativeScrolled(JNIEnv*, jclass, jint tag, jdouble x, jdouble y) {
  loom_sources::scrolled(static_cast<Tag>(tag), x, y);
}

JNIEXPORT void JNICALL Java_com_facebook_react_fabric_LoomPlatform_nativeGestured(
    JNIEnv*,
    jclass,
    jint tag,
    jdouble scale,
    jdouble rotation,
    jdouble focalX,
    jdouble focalY,
    jboolean pressed,
    jint fingers) {
  loom_sources::gestured(static_cast<Tag>(tag), scale, rotation, focalX, focalY, pressed != JNI_FALSE, fingers);
}

JNIEXPORT void JNICALL Java_com_facebook_react_fabric_LoomPlatform_nativePointed(
    JNIEnv*,
    jclass,
    jint tag,
    jdouble x,
    jdouble y,
    jboolean inside) {
  loom_sources::pointed(static_cast<Tag>(tag), x, y, inside != JNI_FALSE);
}

JNIEXPORT void JNICALL Java_com_facebook_react_fabric_LoomPlatform_nativePanned(
    JNIEnv*,
    jclass,
    jint tag,
    jdouble x,
    jdouble y,
    jboolean active,
    jdouble vx,
    jdouble vy,
    jint fingers) {
  loom_sources::panned(static_cast<Tag>(tag), x, y, active != JNI_FALSE, vx, vy, fingers);
}

JNIEXPORT jboolean JNICALL Java_com_facebook_react_fabric_LoomPlatform_nativeStepSprings(JNIEnv*, jclass, jdouble dt) {
  return LoomSources::shared().stepSprings(dt) ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT void JNICALL Java_com_facebook_react_fabric_LoomPlatform_nativeDisplayLinkTick(JNIEnv*, jclass, jdouble seconds) {
  LoomDisplayLink::tick(seconds);
}

JNIEXPORT void JNICALL Java_com_facebook_react_fabric_LoomPlatform_nativeFramesResumed(JNIEnv*, jclass) {
  LoomFrameMonitor::shared().resetFrameClock();
}

// The view apply (LoomViewApplier.applyBatchNow, debug builds): the same mount phase and jank timing as iOS's
// RCTSurfacePresenter apply. Begin and end pair on the UI thread; an apply never nests in another.
thread_local std::unique_ptr<LoomFramePhase> gApplyPhase;

JNIEXPORT void JNICALL Java_com_facebook_react_fabric_LoomPlatform_nativeJankApplyBegin(JNIEnv*, jclass) {
  gApplyPhase = std::make_unique<LoomFramePhase>(LoomPhase::Mount);
#if RN_JANK_REPORTER
  jank::Reporter::beginApply();
#endif
}

JNIEXPORT void JNICALL Java_com_facebook_react_fabric_LoomPlatform_nativeJankApplyEnd(JNIEnv*, jclass) {
  gApplyPhase.reset();
#if RN_JANK_REPORTER
  jank::Reporter::instance().endApply();
#endif
}

} // extern "C"
#endif // LOOM_RENDERER
