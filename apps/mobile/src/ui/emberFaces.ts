import type { ImageSourcePropType } from "react-native";

// The ember's picture in each tint (512 px): the presence orb recoloured to the tint (assets/brand/README.md). Metro bundles
// only what a literal require names, so each tint is listed here; one the server lists that this build has no picture
// of draws as the default.

/** The tint the face is drawn in when none was chosen, or the server is older: the brand's own colours. */
const DEFAULT_TINT = "ember";

/** The face in each tint this build has, by the tint's id. */
export const emberFaceImages: Readonly<Record<string, ImageSourcePropType>> = {
  ember: require("../../assets/opensecond-face.png"),
  amber: require("../../assets/opensecond-face-amber.png"),
  coral: require("../../assets/opensecond-face-coral.png"),
  blue: require("../../assets/opensecond-face-blue.png"),
};

/** The face off duty, the same for every tint: grey at half opacity (128 px). */
export const emberFaceOff: ImageSourcePropType = require("../../assets/opensecond-face-off.png");

/** The face in `tint`, or the default's. */
export function emberFace(tint: string | undefined): ImageSourcePropType {
  return emberFaceImages[tint ?? DEFAULT_TINT] ?? emberFaceImages[DEFAULT_TINT]!;
}
