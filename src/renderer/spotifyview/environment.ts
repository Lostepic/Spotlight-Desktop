// Detects whether protected playback can work in the view and what kind of account is signed in.

import type { ViewStatus } from "./protocol";
import { find, labels, textMatches } from "./selectors";

let widevine: ViewStatus["widevine"] = "unknown";
let widevineCheck: Promise<void> | null = null;

/** Asks the CDM for Widevine audio, as the web player does before it starts playback. */
export function checkWidevine(): Promise<void> {
  if (widevineCheck) return widevineCheck;
  widevineCheck = (async () => {
    if (typeof navigator.requestMediaKeySystemAccess !== "function") {
      widevine = "unavailable";
      return;
    }
    try {
      await navigator.requestMediaKeySystemAccess("com.widevine.alpha", [
        {
          initDataTypes: ["cenc"],
          audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"' }, { contentType: 'audio/webm; codecs="opus"' }]
        }
      ]);
      widevine = "available";
    } catch {
      widevine = "unavailable";
    }
  })();
  return widevineCheck;
}

function unsupportedMessageShown(): boolean {
  for (const element of document.querySelectorAll('[role="alert"], [role="dialog"], [role="alertdialog"], [data-testid="error-page"]')) {
    if (textMatches(element.textContent?.slice(0, 2000), labels.unsupported)) return true;
  }
  // The unsupported-browser page has no player bar; only then scan the (short) page text.
  if (!find("nowPlayingBar", document, false) && document.body) {
    return textMatches(document.body.innerText.slice(0, 5000), labels.unsupported);
  }
  return false;
}

export function readStatus(): ViewStatus {
  const upgrade = find("upgradeButton", document, false);
  const user = find("userWidget", document, false);
  const signedOut = !!find("loginButton", document, false);
  return {
    widevine,
    unsupported: unsupportedMessageShown(),
    signedOut,
    free: signedOut ? null : upgrade ? true : user ? false : null
  };
}
