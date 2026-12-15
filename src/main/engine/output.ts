import type { WebContents, WebFrameMain } from "electron";
import { ENGINE_SDK_ORIGINS } from "./session";
import { isEngineSinkId } from "../../shared/engine";

// OWNER: engine agent. Audio output selection for the built-in engine.
//
// The Web Playback SDK plays inside its own iframe (https://sdk.scdn.co/embedded/index.html), whose media elements
// the engine page cannot reach (cross-origin). Chromium also salts media device ids per origin, so an id enumerated
// by the engine page would not be valid in the SDK's frame. Main therefore runs two small, fixed scripts in that
// frame: one lists the audio outputs (navigator.mediaDevices.enumerateDevices), the other calls
// HTMLMediaElement.setSinkId on the frame's media elements (and on elements added later). Nothing else: no access
// to the audio data, no request changes, no player control.

/** The SDK's frames in the engine window (normally one). */
export function sdkFrames(contents: WebContents): WebFrameMain[] {
  const main = contents.mainFrame;
  return main.framesInSubtree.filter(frame => frame !== main && !frame.isDestroyed() && !frame.detached && ENGINE_SDK_ORIGINS.includes(frameOrigin(frame)));
}

function frameOrigin(frame: WebFrameMain): string {
  try {
    return frame.origin || new URL(frame.url).origin;
  } catch {
    return "";
  }
}

/** Lists audio outputs as { deviceId, label }[] (unvalidated: sanitise with audio-output.ts). */
export const LIST_OUTPUTS_SCRIPT = `navigator.mediaDevices.enumerateDevices().then(devices => devices
  .filter(device => device.kind === "audiooutput")
  .map(device => ({ deviceId: device.deviceId, label: device.label })))`;

/**
 * Routes the frame's media elements to sinkId ("" = system default), now and for elements added later.
 * Resolves with { elements, failed } for logging.
 */
export function applySinkScript(sinkId: string): string {
  if (!isEngineSinkId(sinkId)) throw new Error("invalid sink id");
  return `(() => {
  const key = Symbol.for("spotlight.engine.sink");
  const state = (globalThis[key] ||= { sink: "", observer: null });
  state.sink = ${JSON.stringify(sinkId)};
  const route = element => (typeof element.setSinkId === "function" && element.sinkId !== state.sink
    ? element.setSinkId(state.sink).then(() => true, () => false)
    : Promise.resolve(true));
  if (!state.observer) {
    state.observer = new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node instanceof HTMLMediaElement) route(node);
        else if (node.querySelectorAll) node.querySelectorAll("audio,video").forEach(route);
      }
    });
    state.observer.observe(document, { childList: true, subtree: true });
  }
  return Promise.all(Array.from(document.querySelectorAll("audio,video"), route))
    .then(results => ({ elements: results.length, failed: results.filter(ok => !ok).length }));
})()`;
}

export type SinkResult = { frames: number; elements: number; failed: number };

/** Applies sinkId to every SDK frame of the engine window. */
export async function applySink(contents: WebContents, sinkId: string): Promise<SinkResult> {
  const script = applySinkScript(sinkId);
  const result: SinkResult = { frames: 0, elements: 0, failed: 0 };
  for (const frame of sdkFrames(contents)) {
    const outcome = (await frame.executeJavaScript(script).catch((): null => null)) as { elements?: unknown; failed?: unknown } | null;
    result.frames++;
    if (typeof outcome?.elements === "number") result.elements += outcome.elements;
    if (typeof outcome?.failed === "number") result.failed += outcome.failed;
  }
  return result;
}

/** Audio outputs as seen by the SDK's frame, or null when there is no SDK frame yet. */
export async function listOutputs(contents: WebContents): Promise<unknown | null> {
  const [frame] = sdkFrames(contents);
  if (!frame) return null;
  return frame.executeJavaScript(LIST_OUTPUTS_SCRIPT).catch((): null => null);
}
