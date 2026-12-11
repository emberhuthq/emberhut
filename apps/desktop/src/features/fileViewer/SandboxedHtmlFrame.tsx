import { useEffect, useState } from "react";
import { getDesktopBridge } from "@/platform/bridge.ts";
import type { OpenSecondBridge } from "@/shared/ipc.ts";

export interface SandboxedHtmlFrameProps {
  title: string;
  html: string;
  className?: string;
}

type FrameTargetState =
  | { kind: "preview"; bridge: OpenSecondBridge; html: string; url: string; token: string }
  | { kind: "srcdoc"; bridge: OpenSecondBridge; html: string }
  | null;

/** Renders untrusted HTML inside a script-sandboxed iframe backed by an isolated Electron preview origin when available. */
export function SandboxedHtmlFrame({ title, html, className }: SandboxedHtmlFrameProps) {
  const bridge = getDesktopBridge();
  const registerHtmlPreview = bridge.files.registerHtmlPreview;
  const releaseHtmlPreview = bridge.files.releaseHtmlPreview;
  const [state, setState] = useState<FrameTargetState>(null);

  useEffect(() => {
    if (typeof registerHtmlPreview !== "function") {
      return undefined;
    }

    let cancelled = false;
    let activeToken: string | null = null;

    registerHtmlPreview(html)
      .then((res) => {
        if (cancelled) {
          if (res?.token && releaseHtmlPreview) {
            releaseHtmlPreview(res.token).catch(() => undefined);
          }
          return;
        }
        if (res?.url && res.token) {
          activeToken = res.token;
          setState({ kind: "preview", bridge, html, url: res.url, token: res.token });
        } else {
          setState({ kind: "srcdoc", bridge, html });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setState({ kind: "srcdoc", bridge, html });
        }
      });

    return () => {
      cancelled = true;
      if (activeToken && releaseHtmlPreview) {
        const tokenToRelease = activeToken;
        activeToken = null;
        releaseHtmlPreview(tokenToRelease).catch(() => undefined);
      }
    };
  }, [bridge, html, registerHtmlPreview, releaseHtmlPreview]);

  if (typeof registerHtmlPreview !== "function") {
    return <iframe title={title} sandbox="allow-scripts" srcDoc={html} className={className} />;
  }

  if (!state || state.bridge !== bridge || state.html !== html) {
    return null;
  }

  if (state.kind === "preview") {
    return <iframe key={state.url} title={title} sandbox="allow-scripts" src={state.url} className={className} />;
  }

  return <iframe title={title} sandbox="allow-scripts" srcDoc={html} className={className} />;
}
