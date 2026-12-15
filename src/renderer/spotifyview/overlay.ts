// A friendly notice shown over the web player when protected playback cannot work here:
// Widevine is missing/unavailable, or the web player reports an unsupported browser.
// Built with DOM APIs from static strings inside a closed shadow root, so page styles and
// scripts cannot restyle or read it easily, and no page data is ever rendered as HTML.

export type NoticeKind = "widevine" | "unsupported";

const copy: Record<NoticeKind, { title: string; body: string[] }> = {
  widevine: {
    title: "Protected playback is not available yet",
    body: [
      "Spotify's web player needs the Widevine content decryption module, which Spotlight Desktop downloads on first start.",
      "Check your internet connection and reload the player. If this keeps happening, switch Playback mode to Connect in Settings to control the official Spotify app instead."
    ]
  },
  unsupported: {
    title: "The web player is not supported in this build",
    body: [
      "Spotify reported that this browser cannot play its content. Development builds without a Widevine VMP signature may be refused or limited.",
      "Reload the player, update Spotlight Desktop, or switch Playback mode to Connect in Settings to control the official Spotify app instead."
    ]
  }
};

let host: HTMLElement | null = null;
let shown: NoticeKind | null = null;
let dismissed = new Set<NoticeKind>();

const style = `
:host { all: initial; }
.backdrop { position: fixed; inset: 0; z-index: 2147483647; display: flex; align-items: center; justify-content: center;
  background: rgba(11, 11, 16, 0.86); font: 14px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #f2f2f5; }
.card { max-width: 480px; margin: 24px; padding: 24px 28px; border-radius: 14px; background: #17171f; box-shadow: 0 18px 48px rgba(0,0,0,.5); }
h1 { margin: 0 0 12px; font-size: 18px; font-weight: 650; }
p { margin: 0 0 10px; color: #c9c9d3; }
.actions { display: flex; gap: 10px; margin-top: 18px; justify-content: flex-end; }
button { font: inherit; border: 0; border-radius: 999px; padding: 8px 18px; cursor: pointer; }
.primary { background: #f2f2f5; color: #101014; font-weight: 600; }
.secondary { background: transparent; color: #c9c9d3; outline: 1px solid #3a3a46; }
button:focus-visible { outline: 2px solid #8ab4ff; outline-offset: 2px; }
`;

export function showNotice(kind: NoticeKind): void {
  if (shown === kind || dismissed.has(kind) || !document.documentElement) return;
  hideNotice();
  shown = kind;
  host = document.createElement("spotlight-notice");
  const root = host.attachShadow({ mode: "closed" });
  const styleElement = document.createElement("style");
  styleElement.textContent = style;
  const backdrop = document.createElement("div");
  backdrop.className = "backdrop";
  backdrop.setAttribute("role", "alertdialog");
  backdrop.setAttribute("aria-modal", "true");
  const card = document.createElement("div");
  card.className = "card";
  const title = document.createElement("h1");
  title.textContent = copy[kind].title;
  backdrop.setAttribute("aria-label", copy[kind].title);
  card.append(title);
  for (const line of copy[kind].body) {
    const paragraph = document.createElement("p");
    paragraph.textContent = line;
    card.append(paragraph);
  }
  const actions = document.createElement("div");
  actions.className = "actions";
  const dismiss = document.createElement("button");
  dismiss.className = "secondary";
  dismiss.textContent = "Dismiss";
  dismiss.addEventListener("click", () => {
    dismissed.add(kind);
    hideNotice();
  });
  const reload = document.createElement("button");
  reload.className = "primary";
  reload.textContent = "Reload player";
  reload.addEventListener("click", () => location.reload());
  actions.append(dismiss, reload);
  card.append(actions);
  backdrop.append(card);
  root.append(styleElement, backdrop);
  document.documentElement.append(host);
  reload.focus();
}

export function hideNotice(): void {
  host?.remove();
  host = null;
  shown = null;
}

export function resetDismissed(): void {
  dismissed = new Set();
}
