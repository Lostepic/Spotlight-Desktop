import http from "http";
import type { AddressInfo } from "net";
import { CallbackResult, LOOPBACK_HOST, LOOPBACK_PATH, LOOPBACK_PORT, parseCallback } from "./pkce";

// One-shot HTTP listener on 127.0.0.1 that receives the OAuth redirect. It binds to the loopback interface only,
// answers nothing but GET /callback, and closes itself after the first valid (state-matching) callback or a timeout.

export type LoopbackReceiver = {
  /** The redirect_uri to send in the authorize request (includes the port actually bound). */
  redirectUri: string;
  /** Resolves with the callback result; rejects on timeout or close(). */
  result: Promise<CallbackResult>;
  close(): void;
};

const page = (title: string, message: string) =>
  `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>` +
  `<style>body{font-family:system-ui,sans-serif;background:#121212;color:#fff;display:grid;place-items:center;height:100vh;margin:0}` +
  `main{max-width:28rem;text-align:center}p{color:#b3b3b3}</style></head><body><main><h1>${title}</h1><p>${message}</p></main></body></html>`;

const securityHeaders = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
};

function listen(server: http.Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve((server.address() as AddressInfo).port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, LOOPBACK_HOST);
  });
}

/**
 * Starts the receiver. Tries the registered port (4381) first. If it is busy, falls back to an ephemeral port:
 * Spotify accepts any port on a loopback redirect for PKCE requests as long as the path matches a registered
 * loopback URI (https://developer.spotify.com/documentation/web-api/concepts/redirect_uri).
 */
export async function startLoopbackReceiver(expectedState: string, timeoutMs = 5 * 60_000, preferredPort = LOOPBACK_PORT): Promise<LoopbackReceiver> {
  let settle: ((result: CallbackResult) => void) | null = null;
  let fail: ((error: Error) => void) | null = null;
  const result = new Promise<CallbackResult>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  // Callers may ignore the promise after close(); never surface an unhandled rejection.
  result.catch((): undefined => undefined);

  let finished = false;
  const timers: { deadline?: NodeJS.Timeout } = {};
  function finish(force = false) {
    if (finished) return;
    finished = true;
    clearTimeout(timers.deadline);
    server.close();
    if (force) server.closeAllConnections();
    else server.closeIdleConnections();
  }

  const server = http.createServer((request, response) => {
    if (request.method !== "GET" || !request.url) {
      response.writeHead(405, securityHeaders).end(page("Not allowed", "This address only accepts the Spotify sign-in redirect."));
      return;
    }
    const parsed = parseCallback(request.url, expectedState, LOOPBACK_PATH);
    if (!parsed.ok && (parsed.error === "not_found" || parsed.error === "state_mismatch" || parsed.error === "invalid_request")) {
      // Unrelated or forged requests (favicon, stale tabs, other sites) never end the sign-in.
      response
        .writeHead(parsed.error === "not_found" ? 404 : 400, securityHeaders)
        .end(page("Spotlight Desktop", "This link is not part of an active sign-in."));
      return;
    }
    response.once("finish", () => finish());
    if (parsed.ok) {
      response.writeHead(200, securityHeaders).end(page("Signed in", "Spotlight Desktop is connected to your Spotify account. You can close this tab."));
    } else {
      response
        .writeHead(200, securityHeaders)
        .end(page("Sign-in cancelled", "Spotify did not grant access. You can close this tab and try again from Spotlight Desktop."));
    }
    settle?.(parsed);
  });
  server.headersTimeout = 10_000;
  server.requestTimeout = 10_000;

  let port: number;
  try {
    port = await listen(server, preferredPort);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE" || preferredPort === 0) throw error;
    port = await listen(server, 0);
  }

  timers.deadline = setTimeout(() => {
    finish(true);
    fail?.(new Error("Sign-in timed out"));
  }, timeoutMs);

  return {
    redirectUri: `http://${LOOPBACK_HOST}:${port}${LOOPBACK_PATH}`,
    result,
    close() {
      if (finished) return;
      finish(true);
      fail?.(new Error("Sign-in cancelled"));
    }
  };
}
