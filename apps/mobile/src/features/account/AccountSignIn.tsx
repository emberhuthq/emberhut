import { useSignIn, useSignUp } from "@clerk/expo";
import { useState } from "react";
import { View } from "react-native";
import { accountConfig } from "@/config/account";
import { inBackground } from "@/log";
import { useTheme } from "@/theme";
import { Button, Section, Segmented, Text, TextField } from "@/ui";
import {
  codeSentMessage,
  isPlausibleEmail,
  resendEmailCode,
  signInWithPasskey,
  startEmailCode,
  verifyEmailCode,
  type AuthMode,
  type CodeSentReason,
} from "./emailCodeFlow";

const modeOptions: readonly { value: AuthMode; label: string }[] = [
  { value: "signIn", label: "Sign in" },
  { value: "signUp", label: "Create account" },
];

/**
 * Signing in to or creating an emberhut.com account: a code Clerk emails (automatically switching between sign-in and
 * sign-up when needed), or a passkey when the build has them. Clerk's own screens aren't used; these are the app's.
 * Your account lists your huts, and nothing more.
 */
export function AccountSignIn() {
  const { spacing } = useTheme();
  const { signIn, fetchStatus: signInFetchStatus } = useSignIn();
  const { signUp, fetchStatus: signUpFetchStatus } = useSignUp();
  const [mode, setMode] = useState<AuthMode>("signIn");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState<{ flow: AuthMode; reason: CodeSentReason; email: string } | null>(null);
  const [resent, setResent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = submitting || signInFetchStatus === "fetching" || signUpFetchStatus === "fetching";
  const emailReady = isPlausibleEmail(email);

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
  };

  const sendCode = async () => {
    if (submitting || !emailReady) return;
    setSubmitting(true);
    setError(null);
    setResent(false);
    try {
      const outcome = await startEmailCode({ signIn, signUp }, mode, email);
      if (outcome.kind === "codeSent") {
        setSent({ flow: outcome.flow, reason: outcome.reason, email: outcome.email });
      } else if (outcome.kind === "error") {
        setError(outcome.message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const verify = async () => {
    if (submitting || !sent || code.trim() === "") return;
    setSubmitting(true);
    setError(null);
    try {
      const outcome = await verifyEmailCode({ signIn, signUp }, sent.flow, code);
      if (!outcome.ok) setError(outcome.message);
    } finally {
      setSubmitting(false);
    }
  };

  const resend = async () => {
    if (submitting || !sent) return;
    setSubmitting(true);
    setError(null);
    setResent(false);
    try {
      const outcome = await resendEmailCode({ signIn, signUp }, sent.flow, sent.email);
      if (outcome.ok) setResent(true);
      else setError(outcome.message);
    } finally {
      setSubmitting(false);
    }
  };

  const passkey = async () => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const outcome = await signInWithPasskey(signIn);
      if (!outcome.ok) setError(outcome.message);
    } finally {
      setSubmitting(false);
    }
  };

  const startOver = () => {
    inBackground(signIn.reset(), "AccountSignIn: reset signIn");
    inBackground(signUp.reset(), "AccountSignIn: reset signUp");
    setSent(null);
    setCode("");
    setResent(false);
    setError(null);
  };

  const sectionTitle = sent
    ? sent.flow === "signUp"
      ? "Verify your email"
      : "Enter your sign-in code"
    : mode === "signIn"
      ? "Sign in to your account"
      : "Create your account";

  return (
    <Section
      title={sectionTitle}
      footer="Your account lists your huts on each device you sign in on. It never lets anyone into one: pairing still takes a code from the hut."
    >
      <View key="form" style={{ padding: spacing.lg, gap: spacing.md }}>
        {sent ? (
          <>
            <Text variant="callout">{codeSentMessage(sent.reason, sent.email)}</Text>
            {resent ? (
              <Text variant="footnote" tone="secondary">
                A new code was sent.
              </Text>
            ) : null}
            <TextField
              value={code}
              onChangeText={setCode}
              placeholder="123456"
              keyboardType="number-pad"
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
              returnKeyType="go"
              onSubmitEditing={() => {
                if (code.trim() !== "" && !busy) inBackground(verify(), "AccountSignIn: verify");
              }}
              accessibilityLabel="The code from the email"
            />
            <Button
              label={sent.flow === "signUp" ? "Create account" : "Sign in"}
              onPress={() => inBackground(verify(), "AccountSignIn: verify")}
              disabled={code.trim() === "" || busy}
              loading={busy}
              block
            />
            <Button
              label="Send a new code"
              variant="plain"
              disabled={busy}
              onPress={() => inBackground(resend(), "AccountSignIn: resend")}
            />
            <Button label="Use another email" variant="plain" disabled={busy} onPress={startOver} />
          </>
        ) : (
          <>
            <Segmented
              options={modeOptions}
              value={mode}
              onChange={switchMode}
              accessibilityLabel="Sign in or create account"
              disabled={busy}
            />
            <TextField
              value={email}
              onChangeText={setEmail}
              placeholder="you@example.com"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              textContentType="emailAddress"
              returnKeyType="send"
              onSubmitEditing={() => {
                if (emailReady && !busy) inBackground(sendCode(), "AccountSignIn: send code");
              }}
              accessibilityLabel="Your account's email"
            />
            <Button
              label={mode === "signIn" ? "Email me a code" : "Send verification code"}
              onPress={() => inBackground(sendCode(), "AccountSignIn: send code")}
              disabled={!emailReady || busy}
              loading={busy}
              block
            />
            {accountConfig?.passkeys && mode === "signIn" ? (
              <Button
                label="Sign in with a passkey"
                icon="finger-print-outline"
                variant="secondary"
                onPress={() => inBackground(passkey(), "AccountSignIn: passkey")}
                disabled={busy}
                block
              />
            ) : null}
          </>
        )}
        {error ? (
          <Text variant="callout" tone="danger" accessibilityLiveRegion="polite">
            {error}
          </Text>
        ) : null}
      </View>
    </Section>
  );
}
