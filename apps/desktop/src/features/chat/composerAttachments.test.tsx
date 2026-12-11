import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { clearHeicPreviewCache } from "@/features/fileViewer/heicClient.ts";
import { getDesktopBridge } from "@/platform/bridge.ts";
import type { OpenSecondBridge } from "@/shared/ipc.ts";
import { clearAllOfflineCache } from "@/state/offlineCache.ts";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { Composer } from "./Composer.tsx";

const originalBridge = typeof window !== "undefined" ? window.opensecond : undefined;

function installObjectUrlMocks() {
  let seq = 0;
  const createdBlobs: Blob[] = [];
  const createSpy = vi.fn((obj: Blob | MediaSource) => {
    seq += 1;
    if (obj instanceof Blob) createdBlobs.push(obj);
    return `blob:local-preview-${seq}`;
  });
  const revokeSpy = vi.fn();

  vi.stubGlobal(
    "URL",
    Object.assign(URL, {
      createObjectURL: createSpy,
      revokeObjectURL: revokeSpy,
    }),
  );

  return { createSpy, revokeSpy, createdBlobs };
}

function makeBridgeMock(overrides: Partial<OpenSecondBridge> = {}): OpenSecondBridge {
  const base = getDesktopBridge();
  return {
    ...base,
    ...overrides,
  };
}

function renderComposer(store = createWorkspaceStore({ demoMode: "preview" }), roomId = 1) {
  const rendered = render(
    <ThemeProvider initialReducedMotion={true}>
      <ToastProvider>
        <WorkspaceStoreProvider value={store}>
          <Composer roomId={roomId} roomName="OpenSecond" isWorking={false} voiceSupported={false} />
        </WorkspaceStoreProvider>
      </ToastProvider>
    </ThemeProvider>,
  );
  return { ...rendered, store };
}

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearHeicPreviewCache();
  await clearAllOfflineCache().catch(() => undefined);
  if (typeof window !== "undefined") {
    if (originalBridge) {
      window.opensecond = originalBridge;
    } else {
      delete window.opensecond;
    }
  }
});

describe("Composer image thumbnail previews and attachment lifecycle", () => {
  it("renders instant local thumbnail previews for file input and pasted images", async () => {
    const { createSpy } = installObjectUrlMocks();
    const { container, store } = renderComposer();

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const pngFile = new File([new Uint8Array([137, 80, 78, 71])], "photo.png", { type: "image/png" });
    fireEvent.change(fileInput, { target: { files: [pngFile] } });

    await waitFor(() => {
      expect(screen.getByTestId("composer-attachment-image")).toBeInTheDocument();
    });

    expect(createSpy).toHaveBeenCalledTimes(1);
    const att = store.getState().attachments[1]?.[0];
    expect(att?.previewUrl).toBe("blob:local-preview-1");
    expect(att?.mimeType).toBe("image/png");

    const img = screen.getByRole("img", { name: "photo.png" });
    expect(img).toHaveAttribute("src", "blob:local-preview-1");
    expect(img).toHaveClass("object-cover");

    const removeBtn = screen.getByRole("button", { name: "Remove photo.png" });
    const removeIcon = removeBtn.querySelector('[data-icon-name="x"]');
    expect(removeIcon).toBeInTheDocument();

    const pastedFile = new File([new Uint8Array([1, 2, 3])], "pasted-shot.webp", { type: "image/webp" });
    const pasteTarget = container.firstElementChild as HTMLElement;
    fireEvent.paste(pasteTarget, {
      clipboardData: { files: [pastedFile] },
    });

    await waitFor(() => {
      expect(screen.getAllByTestId("composer-attachment-image")).toHaveLength(2);
    });
    expect(screen.getByRole("img", { name: "pasted-shot.webp" })).toHaveAttribute("src", "blob:local-preview-2");
    store.getState().dispose();
  });

  it("creates an instant local object URL from Electron picker Uint8Array bytes", async () => {
    const { createSpy, createdBlobs } = installObjectUrlMocks();
    const baseFiles = getDesktopBridge().files;
    window.opensecond = makeBridgeMock({
      files: {
        ...baseFiles,
        pick: vi.fn().mockResolvedValue([{ path: "/tmp/picked-screen.png", name: "picked-screen.png", size: 4 }]),
        readPicked: vi.fn().mockResolvedValue({
          name: "picked-screen.png",
          mimeType: "image/png",
          bytes: new Uint8Array([137, 80, 78, 71]),
        }),
      },
    });

    const { store } = renderComposer();
    fireEvent.click(screen.getByRole("button", { name: "Attach files" }));

    await waitFor(() => {
      expect(screen.getByTestId("composer-attachment-image")).toBeInTheDocument();
    });

    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(createdBlobs[0]?.type).toBe("image/png");
    expect(screen.getByRole("img", { name: "picked-screen.png" })).toHaveAttribute("src", "blob:local-preview-1");
    expect(store.getState().attachments[1]?.[0]?.mimeType).toBe("image/png");
    store.getState().dispose();
  });

  it("decodes HEIC images via heicClient, avoids raw HEIC blob previews, and cleans up cancelled decodes", async () => {
    const { createSpy, revokeSpy, createdBlobs } = installObjectUrlMocks();
    const baseFiles = getDesktopBridge().files;

    let resolveLateDecode: ((value: { ok: boolean; mimeType?: string; bytes?: Uint8Array; reason?: string }) => void) | null = null;
    const decodeHeic = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, mimeType: "image/png", bytes: new Uint8Array([10, 20, 30]) })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveLateDecode = resolve;
          }),
      )
      .mockResolvedValueOnce({ ok: false, reason: "Unsupported HEIC codec" });

    window.opensecond = makeBridgeMock({
      files: {
        ...baseFiles,
        decodeHeic,
      },
    });

    const { store } = renderComposer();

    // 1. Successful HEIC decode -> PNG blob URL thumbnail
    const heicFile = new File([new Uint8Array([1, 2, 3])], "vacation.heic", { type: "image/heic" });
    await store.getState().uploadAndAttach(1, heicFile, "vacation.heic", "image", "image/heic");

    await waitFor(() => {
      expect(screen.getByRole("img", { name: "vacation.heic" })).toHaveAttribute("src", "blob:local-preview-1");
    });
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(createdBlobs[0]?.type).toBe("image/png");

    // 2. Removed before decode finishes -> late decoded URL is revoked immediately
    const secondHeic = new File([new Uint8Array([4, 5, 6])], "cancelled.heif", { type: "image/heif" });
    const pendingUpload = store.getState().uploadAndAttach(1, secondHeic, "cancelled.heif", "image", "image/heif");
    await waitFor(() => expect(decodeHeic).toHaveBeenCalledTimes(2));
    const pendingAtt = store.getState().attachments[1]?.find((a) => a.name === "cancelled.heif");
    expect(pendingAtt).toBeDefined();
    store.getState().removeAttachment(1, pendingAtt!.id);

    resolveLateDecode!({ ok: true, mimeType: "image/png", bytes: new Uint8Array([7, 8, 9]) });
    await pendingUpload;
    expect(revokeSpy).toHaveBeenCalledWith("blob:local-preview-2");

    // 3. Decode failure -> falls back cleanly to chip with image-plus icon
    const brokenHeic = new File([new Uint8Array([0, 0])], "broken.heic", { type: "image/heic" });
    await store.getState().uploadAndAttach(1, brokenHeic, "broken.heic", "image", "image/heic");
    await waitFor(() => {
      const fileChip = screen.getByTestId("composer-attachment-file");
      expect(fileChip).toHaveTextContent("broken.heic");
      expect(fileChip.querySelector('[data-icon-name="image-plus"]')).toBeInTheDocument();
    });

    store.getState().dispose();
  });

  it("shows uploading spinner overlay while upload is in-flight and error badge on upload failure", async () => {
    installObjectUrlMocks();

    let resolveUpload: ((res: Response) => void) | null = null;
    let uploadCallCount = 0;

    const store = createWorkspaceStore({
      demoMode: null,
      fetchImpl: (input) => {
        const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
        if (u.pathname === "/api/state") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                on: true,
                busy: false,
                unread: false,
                pending: 0,
                room: 1,
                rooms: [{ id: 1, name: "OpenSecond", unread: 0, needs: 0, busy: false, active: true }],
                chat: [],
                earlier: false,
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            ),
          );
        }
        if (u.pathname === "/api/live") {
          const stream = new ReadableStream({
            start(controller) {
              controller.close();
            },
          });
          return Promise.resolve(new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } }));
        }
        if (u.pathname === "/api/theme") {
          return Promise.resolve(new Response(JSON.stringify({ error: "skip" }), { status: 404 }));
        }
        if (u.pathname === "/api/uploads") {
          uploadCallCount += 1;
          if (uploadCallCount === 1) {
            return new Promise<Response>((resolve) => {
              resolveUpload = resolve;
            });
          }
          return Promise.resolve(new Response(JSON.stringify({ error: "Server rejected upload" }), { status: 500 }));
        }
        return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
      },
    });

    renderComposer(store);
    await store.getState().connect({ primaryUrl: "http://127.0.0.1:18991" });

    const imgFile = new File([new Uint8Array([1, 2, 3])], "uploading.png", { type: "image/png" });
    const uploadTask = store.getState().uploadAndAttach(1, imgFile, "uploading.png", "image", "image/png");

    await waitFor(() => {
      expect(screen.getByTestId("attachment-uploading-overlay")).toBeInTheDocument();
    });
    expect(screen.getByRole("img", { name: "uploading.png" })).toHaveAttribute("src", "blob:local-preview-1");
    expect(screen.getByTestId("send-message-button")).toBeDisabled();

    resolveUpload!(
      new Response(JSON.stringify({ ok: true, file: { name: "uploading.png", kind: "image", url: "/uploads/uploading.png" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await uploadTask;

    await waitFor(() => {
      expect(screen.queryByTestId("attachment-uploading-overlay")).not.toBeInTheDocument();
    });
    expect(screen.getByTestId("send-message-button")).toBeEnabled();

    const failFile = new File([new Uint8Array([4, 5, 6])], "fail.png", { type: "image/png" });
    await store.getState().uploadAndAttach(1, failFile, "fail.png", "image", "image/png");

    await waitFor(() => {
      expect(screen.getByTestId("attachment-error-badge")).toHaveTextContent("Failed");
    });
    const failedImg = screen.getByRole("img", { name: "fail.png" });
    expect(failedImg).toHaveAttribute("src", "blob:local-preview-2");
    expect(failedImg.parentElement?.className).toContain("border-[var(--eh-danger)]");

    store.getState().dispose();
  });

  it("renders non-image files as compact Phosphor icon chips, supports img error fallback, uploaded.url fallback, and hover tooltip", async () => {
    const { createSpy } = installObjectUrlMocks();
    const { store } = renderComposer();

    const pdf = new File(["%PDF"], "spec.pdf", { type: "application/pdf" });
    const mp4 = new File(["MP4"], "demo.mp4", { type: "video/mp4" });
    const tsFile = new File(["const x = 1;"], "index.ts", { type: "text/plain" });

    await store.getState().uploadAndAttach(1, pdf, "spec.pdf", "file", "application/pdf");
    await store.getState().uploadAndAttach(1, mp4, "demo.mp4", "video", "video/mp4");
    await store.getState().uploadAndAttach(1, tsFile, "index.ts", "file", "text/plain");

    expect(createSpy).not.toHaveBeenCalled();

    const chips = screen.getAllByTestId("composer-attachment-file");
    expect(chips).toHaveLength(3);
    expect(chips[0]?.querySelector('[data-icon-name="file-text"]')).toBeInTheDocument();
    expect(chips[1]?.querySelector('[data-icon-name="play"]')).toBeInTheDocument();
    expect(chips[2]?.querySelector('[data-icon-name="file-code"]')).toBeInTheDocument();

    // Image with uploaded.url fallback when previewUrl is absent
    act(() => {
      store.getState().addAttachment(1, {
        id: "remote-1",
        name: "remote.png",
        kind: "image",
        previewUrl: null,
        uploading: false,
        progress: 1,
        uploaded: { name: "remote.png", kind: "image", url: "data:image/png;base64,AA==" },
      });
    });

    const remoteThumb = screen.getByTestId("composer-attachment-image");
    expect(screen.getByRole("img", { name: "remote.png" })).toHaveAttribute("src", "data:image/png;base64,AA==");

    // Hover tooltip displays filename
    vi.useFakeTimers();
    fireEvent.mouseEnter(remoteThumb.parentElement!);
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(screen.getByRole("tooltip")).toHaveTextContent("remote.png");
    vi.useRealTimers();

    // Broken <img> falls back cleanly to chip
    fireEvent.error(screen.getByRole("img", { name: "remote.png" }));
    expect(screen.queryByTestId("composer-attachment-image")).not.toBeInTheDocument();
    expect(screen.getAllByTestId("composer-attachment-file")).toHaveLength(4);

    store.getState().dispose();
  });

  it("revokes object URLs on remove, sendMessage, disconnect/enablePreviewDemo, connect, and dispose", async () => {
    const { revokeSpy } = installObjectUrlMocks();
    const { store } = renderComposer();

    // 1. Remove button revokes previewUrl
    const img1 = new File([new Uint8Array([1])], "first.png", { type: "image/png" });
    await store.getState().uploadAndAttach(1, img1, "first.png", "image", "image/png");
    fireEvent.click(screen.getByRole("button", { name: "Remove first.png" }));
    expect(revokeSpy).toHaveBeenCalledWith("blob:local-preview-1");
    expect(store.getState().attachments[1]).toEqual([]);

    // 2. sendMessage revokes only the sent room's previewUrls
    const img2 = new File([new Uint8Array([2])], "room1.png", { type: "image/png" });
    const imgOtherRoom = new File([new Uint8Array([3])], "room2.png", { type: "image/png" });
    await store.getState().uploadAndAttach(1, img2, "room1.png", "image", "image/png");
    await store.getState().uploadAndAttach(2, imgOtherRoom, "room2.png", "image", "image/png");

    await store.getState().sendMessage(1);
    expect(revokeSpy).toHaveBeenCalledWith("blob:local-preview-2");
    expect(revokeSpy).not.toHaveBeenCalledWith("blob:local-preview-3");
    expect(store.getState().attachments[1]).toEqual([]);
    expect(store.getState().attachments[2]).toHaveLength(1);

    // 3. disconnect revokes remaining attachments across all rooms
    store.getState().disconnect();
    expect(revokeSpy).toHaveBeenCalledWith("blob:local-preview-3");
    expect(store.getState().attachments).toEqual({});

    // 4. connect revokes preview attachments
    const img4 = new File([new Uint8Array([4])], "before-connect.png", { type: "image/png" });
    await store.getState().uploadAndAttach(1, img4, "before-connect.png", "image", "image/png");
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    const liveStore = createWorkspaceStore({ demoMode: "preview", fetchImpl: fetchMock });
    await liveStore.getState().uploadAndAttach(1, img4, "before-connect-live.png", "image", "image/png");
    await liveStore.getState().connect({ primaryUrl: "http://127.0.0.1:18992" });
    expect(revokeSpy).toHaveBeenCalledWith("blob:local-preview-5");

    // 5. dispose revokes remaining attachments and avoids double-revoking on repeated calls
    const img5 = new File([new Uint8Array([5])], "on-dispose.png", { type: "image/png" });
    await liveStore.getState().uploadAndAttach(1, img5, "on-dispose.png", "image", "image/png");
    const callsBeforeDispose = revokeSpy.mock.calls.length;
    liveStore.getState().dispose();
    expect(revokeSpy).toHaveBeenCalledWith("blob:local-preview-6");
    expect(revokeSpy.mock.calls.length).toBe(callsBeforeDispose + 1);
    liveStore.getState().dispose();
    expect(revokeSpy.mock.calls.length).toBe(callsBeforeDispose + 1);

    store.getState().dispose();
  });
});
