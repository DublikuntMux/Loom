#!/usr/bin/env ruby
# Adds the LoomBenchUITests UI-test target and its shared scheme to ios/LoomBenchApp.xcodeproj.
# Idempotent. Run once: ruby bench/ios-add-uitests.rb   (the result is committed with the project).
require 'xcodeproj'
dir = File.expand_path('../ios', __dir__)
proj = Xcodeproj::Project.open(File.join(dir, 'LoomBenchApp.xcodeproj'))
exit 0 if proj.targets.any? { |t| t.name == 'LoomBenchUITests' }
app = proj.targets.find { |t| t.name == 'LoomBenchApp' }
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
