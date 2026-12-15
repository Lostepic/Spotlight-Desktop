// Runs in the web player's main world (webFrame.executeJavaScript from the preload).
//
// The preload's isolated world shares the DOM but not JavaScript objects, so the few things that
// need the page's own objects live here:
//  - MediaSession.prototype.setPositionState is wrapped to observe the reported position/duration
//    (the Media Session API has no getter for it).
//  - Media elements the player creates (often detached from the document) are remembered when
//    play() is called, so the preload can read their state and apply seek/volume/setSinkId.
//
// Messages are exchanged as CustomEvents on document whose detail is a JSON string (primitives
// cross worlds reliably; objects do not). The page can see and forge these events: the preload and
// the main process treat everything coming from here as untrusted.
//
// Nothing here touches the audio data. Widevine-protected output cannot be processed and is never
// routed through Web Audio; ads are never blocked, skipped or muted.
(function (token) {
  if (typeof token !== "string" || !/^[a-z0-9]{16,64}$/.test(token) || window.__spotlightHooked) return;
  Object.defineProperty(window, "__spotlightHooked", { value: true });

  const send = (type, payload) => {
    try {
      document.dispatchEvent(new CustomEvent(`${token}:${type}`, { detail: JSON.stringify(payload) }));
    } catch {
      // Never break the page.
    }
  };

  const finite = value => typeof value === "number" && Number.isFinite(value);
  const elements = new Set();
  let active = null;
  let sinkId = null;

  function applySink(element) {
    if (sinkId === null || typeof element.setSinkId !== "function" || element.sinkId === sinkId) return Promise.resolve(true);
    return element.setSinkId(sinkId).then(
      () => true,
      () => false
    );
  }

  function mediaState(element = active) {
    if (!element) return null;
    return {
      paused: element.paused,
      ended: element.ended,
      waiting: element.readyState < 3 && !element.paused,
      currentTime: finite(element.currentTime) ? element.currentTime : 0,
      duration: finite(element.duration) ? element.duration : 0,
      volume: finite(element.volume) ? element.volume : 1,
      muted: element.muted === true,
      sinkId: typeof element.sinkId === "string" ? element.sinkId : ""
    };
  }

  let mediaTimer = null;
  function reportMedia() {
    if (mediaTimer) return;
    // At most 4 reports per second.
    mediaTimer = setTimeout(() => {
      mediaTimer = null;
      send("media", mediaState());
    }, 250);
  }

  function track(element, makeActive = false) {
    if (!(element instanceof HTMLMediaElement)) return;
    if (makeActive) active = element;
    if (elements.has(element)) return;
    elements.add(element);
    const onEvent = event => {
      if (event.type === "playing" || event.type === "play") active = element;
      if (element === active) reportMedia();
    };
    for (const type of ["play", "playing", "pause", "waiting", "seeked", "volumechange", "ended", "durationchange", "emptied"]) {
      element.addEventListener(type, onEvent, { passive: true });
    }
    void applySink(element);
    // Keep the set small; Spotify creates a few elements over a session.
    if (elements.size > 8) {
      for (const old of elements) {
        if (old !== active && old !== element) {
          elements.delete(old);
          break;
        }
      }
    }
  }

  try {
    const originalPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...args) {
      try {
        track(this, true);
      } catch {
        // ignore
      }
      return originalPlay.apply(this, args);
    };
  } catch {
    // ignore
  }

  try {
    if (typeof MediaSession !== "undefined" && MediaSession.prototype.setPositionState) {
      const originalSetPositionState = MediaSession.prototype.setPositionState;
      MediaSession.prototype.setPositionState = function (state) {
        try {
          if (state && typeof state === "object") {
            send("position", {
              duration: finite(state.duration) ? state.duration : null,
              position: finite(state.position) ? state.position : null,
              playbackRate: finite(state.playbackRate) ? state.playbackRate : 1
            });
          } else {
            send("position", { duration: null, position: null, playbackRate: 1 });
          }
        } catch {
          // ignore
        }
        return originalSetPositionState.call(this, state);
      };
    }
  } catch {
    // ignore
  }

  // Elements already in the document (rare) are tracked too.
  try {
    for (const element of document.querySelectorAll("audio, video")) track(element);
  } catch {
    // ignore
  }

  document.addEventListener(`${token}:command`, event => {
    let command;
    try {
      command = JSON.parse(typeof event.detail === "string" ? event.detail : "null");
    } catch {
      return;
    }
    if (!command || typeof command !== "object" || typeof command.id !== "number") return;
    const reply = (ok, result) => send("result", { id: command.id, ok, result: result ?? null });
    const element = active;
    try {
      switch (command.op) {
        case "media":
          reply(!!element, mediaState(element));
          return;
        case "seek":
          if (!element || !finite(command.seconds) || command.seconds < 0) return reply(false);
          element.currentTime = Math.min(command.seconds, finite(element.duration) ? element.duration : command.seconds);
          return reply(true);
        case "volume":
          if (!element || !finite(command.volume) || command.volume < 0 || command.volume > 1) return reply(false);
          element.volume = command.volume;
          return reply(true);
        case "muted":
          if (!element || typeof command.muted !== "boolean") return reply(false);
          element.muted = command.muted;
          return reply(true);
        case "sink": {
          if (command.sinkId !== null && (typeof command.sinkId !== "string" || command.sinkId.length > 512)) return reply(false);
          // "" is the user agent default; null means "leave unchanged / default".
          sinkId = command.sinkId === null ? "" : command.sinkId;
          const pending = Array.from(elements, item => applySink(item));
          Promise.all(pending).then(results => reply(results.every(Boolean), mediaState(element)));
          return;
        }
        default:
          reply(false);
      }
    } catch {
      reply(false);
    }
  });

  send("ready", { ok: true });
});
