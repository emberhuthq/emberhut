import { useState } from "react";
import { TextInput, type TextInputProps } from "react-native";
import { minTap, useTheme } from "@/theme";

export interface TextFieldProps extends TextInputProps {
  /** Grows with what you type, up to a few lines. */
  multiline?: boolean;
}

/** A text box in the app's look, in light and dark. */
export function TextField({ multiline = false, style, onFocus, onBlur, ...rest }: TextFieldProps) {
  const { colors, radius, spacing, type } = useTheme();
  // Focus is a heavier edge, never a glow.
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      multiline={multiline}
      onFocus={(e) => {
        setFocused(true);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocused(false);
        onBlur?.(e);
      }}
      placeholderTextColor={colors.textTertiary}
      selectionColor={colors.brand}
      style={[
        type.body,
        {
          color: colors.text,
          // Explicit, as iOS reuses a text box's native view: one with spacing (the pairing code's) passes it on otherwise.
          letterSpacing: 0,
          backgroundColor: colors.controlFill,
          borderRadius: radius.md,
          borderWidth: 1,
          borderColor: focused ? colors.borderHeavy : colors.borderDefault,
          paddingHorizontal: spacing.md,
          paddingVertical: spacing.sm + 2,
          minHeight: minTap,
          maxHeight: multiline ? 160 : undefined,
          textAlignVertical: multiline ? "top" : "center",
        },
        style,
      ]}
      {...rest}
    />
  );
}
