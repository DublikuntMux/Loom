# Loom: assets/loom/view-managers.txt records view manager names by ReactPackage class name (read before R8),
# and the app looks packages up by their runtime class name, so those names must survive minification.
-keepnames class * implements com.facebook.react.ReactPackage
-keepnames class * extends com.facebook.react.BaseReactPackage
-keepnames class * extends com.facebook.react.TurboReactPackage
