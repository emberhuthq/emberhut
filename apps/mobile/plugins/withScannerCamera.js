// @ts-check
// The camera is optional on Android: the app installs on a device without one, where pairing is by pasting or typing
// and the attach menu says there's no camera. expo-camera's document scanner (ML Kit) stays in, for Scan document.
const { withAndroidManifest } = require("expo/config-plugins");

const cameraFeature = "android.hardware.camera";

/**
 * Declares the camera optional, once: `<uses-feature android:name="android.hardware.camera" android:required="false"/>`.
 * Without it, Android takes the CAMERA permission to mean the app needs a camera.
 * @param {import("expo/config-plugins").AndroidConfig.Manifest.AndroidManifest} manifest
 */
function applyManifest(manifest) {
  const features = (manifest.manifest["uses-feature"] ??= []);
  const declared = features.find((feature) => feature.$["android:name"] === cameraFeature);
  if (declared) declared.$["android:required"] = "false";
  else features.push({ $: { "android:name": cameraFeature, "android:required": "false" } });
  return manifest;
}

/** @type {import("expo/config-plugins").ConfigPlugin} */
const withScannerCamera = (config) =>
  withAndroidManifest(config, (mod) => {
    mod.modResults = applyManifest(mod.modResults);
    return mod;
  });

module.exports = withScannerCamera;
module.exports.applyManifest = applyManifest;
