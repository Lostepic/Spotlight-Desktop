// Runs in the web player's main world (webFrame.executeJavaScript from the preload).
//
// The preload's isolated world shares the DOM but not JavaScript objects, so the few things that
// need the page's own objects live here:
//  - MediaSession.prototype.setPositionState is wrapped to observe the reported position/duration
//    (the Media Session API has no getter for it).
//  - Media elements the player creates (often detached from the document) are remembered when
//    play() is called, so the preload can read their state and apply setSinkId (output device).
//    Nothing here writes playback position, volume or mute: those go through the player's own
//    controls, which the player disables during ads.
//  - The now-playing track URI, read (never written) from the React props of the player bar's
//    now-playing widget, because the widget's links only point at the album.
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

  // Now-playing track URI -----------------------------------------------------------------------
  // The player bar's title link points at the album, so the track URI is not in the DOM. React keeps
  // each element's current props on the DOM node (a "__reactProps$<random>" expando, visible only in
  // this world); the now-playing widget's props carry the track URI for its children. Read-only: the
  // props object is never modified and nothing is called.
  //
  // React refreshes that expando only when the element's own attributes change, so descendants can
  // hold props from an earlier track. The widget root's aria-label ("Now playing: <title> by ...")
  // changes with every track, so its props are only trusted when their aria-label equals the DOM's.
  const NOW_PLAYING_URI = /^spotify:(?:track|episode):[A-Za-z0-9]{22}$/;
  const WIDGET_SELECTOR = '[data-testid="now-playing-widget-v2"], [data-testid="now-playing-widget"]';

  function nowPlayingKey(widget) {
    const link = widget.querySelector('[data-testid="context-item-link"]');
    return `${widget.getAttribute("aria-label") || ""}\n${(link && link.getAttribute("href")) || ""}`;
  }

  function reactProps(element) {
    for (const key of Object.keys(element)) {
      if (key.startsWith("__reactProps$")) return element[key];
    }
    return null;
  }

  function readNowPlaying() {
    const widget = document.querySelector(WIDGET_SELECTOR);
    if (!widget) return null;
    const key = nowPlayingKey(widget);
    const props = reactProps(widget);
    if (!props || typeof props !== "object" || props["aria-label"] !== widget.getAttribute("aria-label")) return { key, uris: [] };
    // Bounded breadth-first walk over props.children (React elements and arrays of them).
    const uris = [];
    const queue = [[props, 0]];
    let budget = 300;
    while (queue.length && budget-- > 0) {
      const [value, depth] = queue.shift();
      if (!value || typeof value !== "object" || value instanceof Node) continue;
      if (Array.isArray(value)) {
        for (const item of value.slice(0, 20)) queue.push([item, depth + 1]);
        continue;
      }
      const uri = value.uri;
      if (typeof uri === "string" && NOW_PLAYING_URI.test(uri)) uris.push(uri);
      if (depth >= 6) continue;
      // React elements keep their props under .props; props objects keep children under .children.
      if (value.props && typeof value.props === "object") queue.push([value.props, depth + 1]);
      if (value.children && typeof value.children === "object") queue.push([value.children, depth + 1]);
    }
    return { key, uris: uris.slice(0, 20) };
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
        case "nowPlaying": {
          const result = readNowPlaying();
          reply(!!result, result);
          return;
        }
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
