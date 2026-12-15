// The engine page (hidden engine window). OWNER: engine agent.
//
// Bootstraps EngineController (controller.ts) with the real environment: the preload bridge, the official SDK script
// (ENGINE_SDK_URL, allowed by the page's CSP) and the browser's "online" event.
// Never process the SDK's audio (no Web Audio), never capture it, never skip or block ads.

import { ENGINE_SDK_URL } from "../../shared/engine";
import { EngineController, type SdkNamespace } from "./controller";

declare global {
  interface Window {
    onSpotifyWebPlaybackSDKReady?: () => void;
    Spotify?: SdkNamespace;
  }
}

const SDK_LOAD_TIMEOUT_MS = 30_000;
const SDK_FRAME_ORIGIN = "https://sdk.scdn.co/";
/** Permissions-policy features the SDK's iframe also gets, so main can list outputs and route its audio there. */
const OUTPUT_FEATURES = ["speaker-selection", "microphone"];

/**
 * The SDK creates its playback iframe with allow="encrypted-media; autoplay". Cross-origin frames only see audio
 * output ids (enumerateDevices) and may only use setSinkId when the embedder delegates "speaker-selection" /
 * "microphone", so add those to the SDK's own iframe (nothing else). This grants nothing by itself: the engine
 * session still denies every getUserMedia request (src/main/engine/session.ts), so the frame can never record.
 */
function delegateOutputSelection(): void {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "allow");
  if (!descriptor?.set || !descriptor.get) return;
  const { get, set } = descriptor;
  Object.defineProperty(HTMLIFrameElement.prototype, "allow", {
    ...descriptor,
    set(this: HTMLIFrameElement, value: string) {
      let next = String(value ?? "");
      if (this.src.startsWith(SDK_FRAME_ORIGIN)) {
        const present = next.split(";").map(item => item.trim().split(/\s+/)[0]);
        const missing = OUTPUT_FEATURES.filter(feature => !present.includes(feature));
        if (missing.length) next = [next, ...missing].filter(Boolean).join("; ");
      }
      set.call(this, next);
    },
    get(this: HTMLIFrameElement) {
      return get.call(this);
    }
  });
}

/** Adds the SDK <script> and resolves once it calls window.onSpotifyWebPlaybackSDKReady. A failed load can be retried. */
function loadSdk(): Promise<SdkNamespace> {
  if (window.Spotify?.Player) return Promise.resolve(window.Spotify);
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const timer = setTimeout(() => fail(new Error("timeout")), SDK_LOAD_TIMEOUT_MS);
    const fail = (error: Error) => {
      clearTimeout(timer);
      window.onSpotifyWebPlaybackSDKReady = undefined;
      script.remove();
      reject(error);
    };
    window.onSpotifyWebPlaybackSDKReady = () => {
      clearTimeout(timer);
      if (window.Spotify?.Player) resolve(window.Spotify);
      else fail(new Error("no Spotify.Player"));
    };
    script.src = ENGINE_SDK_URL;
    script.async = true;
    script.onerror = () => fail(new Error("network"));
    document.head.appendChild(script);
  });
}

const bridge = window.spotlightEngine;
if (bridge) {
  delegateOutputSelection();
  void new EngineController({
    bridge,
    loadSdk,
    onOnline: listener => window.addEventListener("online", listener),
    setTimeout: (callback, ms) => window.setTimeout(callback, ms),
    clearTimeout: handle => window.clearTimeout(handle as number)
  }).start();
}
