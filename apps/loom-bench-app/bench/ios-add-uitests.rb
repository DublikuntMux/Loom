#!/usr/bin/env ruby
# Adds the LoomBenchUITests UI-test target and its shared scheme to ios/LoomBenchApp.xcodeproj.
# Idempotent. Run once: ruby bench/ios-add-uitests.rb   (the result is committed with the project).
require 'xcodeproj'
dir = File.expand_path('../ios', __dir__)
proj = Xcodeproj::Project.open(File.join(dir, 'LoomBenchApp.xcodeproj'))
app = proj.targets.find { |t| t.name == 'LoomBenchApp' }
# RN's ccache wrappers are referenced as $(REACT_NATIVE_PATH)/scripts/xcode/ccache-clang*.sh. Only
# the app target defines REACT_NATIVE_PATH, so the UI-test target would expand it to nothing and fail
# to spawn the wrapper. Copy the app's value onto the test target, in every configuration.
app_react_native_path = {}
app.build_configurations.each do |c|
  v = c.build_settings['REACT_NATIVE_PATH']
  app_react_native_path[c.name] = v if v
end
# RNAndroid sets CC/CXX/LD at the *project* level (pod post_install), and those configs have no
# REACT_NATIVE_PATH, so any non-app target with a C/C++ file expands it to nothing. Define it there.
project_fallback = '${PODS_ROOT}/../../node_modules/.loom/react-native'
proj.build_configurations.each do |c|
  c.build_settings['REACT_NATIVE_PATH'] ||= project_fallback
end
existing = proj.targets.find { |t| t.name == 'LoomBenchUITests' }
if existing
  # The app target inherits the value from the Pods xcconfig, so it may not be a target setting;
  # use the known relative path as the fallback.
  fallback = '${PODS_ROOT}/../../node_modules/.loom/react-native'
  existing.build_configurations.each do |c|
    v = app_react_native_path[c.name] || fallback
    c.build_settings['REACT_NATIVE_PATH'] = v
  end
  proj.save
  puts 'updated LoomBenchUITests REACT_NATIVE_PATH'
  exit 0
end
target = proj.new_target(:ui_test_bundle, 'LoomBenchUITests', :ios, '16.0')
group = proj.main_group.new_group('LoomBenchUITests', 'LoomBenchUITests')
ref = group.new_file('LoomBenchUITests.swift')
target.add_file_references([ref])
target.build_configurations.each do |c|
  c.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] = 'com.loombenchapp.uitests'
  c.build_settings['GENERATE_INFOPLIST_FILE'] = 'YES'
  c.build_settings['SWIFT_VERSION'] = '5.0'
  c.build_settings['CODE_SIGN_STYLE'] = 'Automatic'
  c.build_settings['PRODUCT_NAME'] = '$(TARGET_NAME)'
end
proj.save
scheme = Xcodeproj::XCScheme.new
scheme.add_test_target(target)
scheme.set_launch_target(app) if app
scheme.save_as(File.join(dir, 'LoomBenchApp.xcodeproj'), 'LoomBenchUITests', true)
puts 'added LoomBenchUITests'
