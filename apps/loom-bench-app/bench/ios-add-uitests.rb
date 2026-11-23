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
# Undo the earlier project-level definition (it lost to the Pods xcconfigs anyway).
proj.build_configurations.each do |c|
  if c.build_settings['REACT_NATIVE_PATH'] == '${PODS_ROOT}/../../node_modules/.loom/react-native'
    c.build_settings.delete('REACT_NATIVE_PATH')
  end
end
existing = proj.targets.find { |t| t.name == 'LoomBenchUITests' }
if existing
  # The UITest target has no Pods xcconfig, so PODS_ROOT expands to nothing. Point it at the app's
  # node_modules directly; the ccache wrappers are identical in react-native and .loom/react-native.
  existing.build_configurations.each do |c|
    c.build_settings['REACT_NATIVE_PATH'] = '$(SRCROOT)/../node_modules/react-native'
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
