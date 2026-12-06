export { PluginErrorBoundary, type PluginErrorBoundaryProps } from "./PluginErrorBoundary.tsx";
export { PluginSlot, type PluginSlotProps } from "./PluginSlot.tsx";
export {
  clearPluginSlotRegistry,
  getPluginRegistryVersion,
  getPluginSlotComponent,
  hasPluginSlotComponent,
  registerBuiltInPluginSlots,
  registerPluginSlotComponent,
  subscribePluginRegistry,
  unregisterPluginSlotComponent,
  type PluginSlotComponentProps,
  type PluginSlotLoader,
} from "./registry.ts";
