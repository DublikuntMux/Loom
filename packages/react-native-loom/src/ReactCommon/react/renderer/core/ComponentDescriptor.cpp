/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include "ComponentDescriptor.h"
#include <react/utils/ContextContainer.h>

#include <shared_mutex>
#include <unordered_map>

namespace facebook::react {

ComponentDescriptor::ComponentDescriptor(
    const ComponentDescriptorParameters& parameters,
    RawPropsParser&& rawPropsParser)
    : eventDispatcher_(parameters.eventDispatcher),
      contextContainer_(parameters.contextContainer),
      flavor_(parameters.flavor),
      rawPropsParser_(std::move(rawPropsParser)) {}

const std::shared_ptr<const ContextContainer>&
ComponentDescriptor::getContextContainer() const {
  return contextContainer_;
}

namespace {

std::shared_mutex& loomClonePropsMutex() {
  static std::shared_mutex mutex;
  return mutex;
}

std::unordered_map<ComponentHandle, ComponentDescriptor::LoomClonePropsFn>&
loomClonePropsTable() {
  static std::unordered_map<ComponentHandle, ComponentDescriptor::LoomClonePropsFn> table;
  return table;
}

} // namespace

void ComponentDescriptor::loomRegisterCloneProps(
    ComponentHandle handle,
    LoomClonePropsFn cloneProps) {
  std::unique_lock lock(loomClonePropsMutex());
  loomClonePropsTable().emplace(handle, cloneProps);
}

Props::Shared ComponentDescriptor::loomCloneProps(
    const PropsParserContext& context,
    const Props::Shared& props,
    const std::function<void(const LoomPropFn&)>& forEach) const {
  LoomClonePropsFn cloneProps = nullptr;
  {
    std::shared_lock lock(loomClonePropsMutex());
    auto& table = loomClonePropsTable();
    auto it = table.find(getComponentHandle());
    if (it != table.end()) {
      cloneProps = it->second;
    }
  }
  return cloneProps != nullptr ? cloneProps(context, props, forEach) : nullptr;
}

} // namespace facebook::react
