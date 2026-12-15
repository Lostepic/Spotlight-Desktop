import Conf from "conf";
import log from "electron-log";
import type { StoreSchema } from "~shared/store/schema";
import type { LastFmSignInResult } from "../../../shared/integrations/lastfm";
import { authorizationUrl, getSession, getToken, LastFmError } from "./client";
import { readLastFmCredentials, writeLastFmSession } from "./credentials";

const POLL_INTERVAL_MS = 3_000;
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;

/**
 * Last.fm desktop authentication: get a token, let the user approve it on last.fm in their own browser,
 * then poll auth.getSession until it is approved. The app never sees the user's Last.fm password.
 */
export class LastFmSignIn {
  private active: AbortController | null = null;

  constructor(
    private readonly store: Conf<StoreSchema>,
    private readonly openExternal: (url: string) => Promise<void> | void,
    private readonly wait = (ms: number, signal: AbortSignal) =>
      new Promise<void>(resolve => {
        const timer = setTimeout(resolve, ms);
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true }
        );
      })
  ) {}

  public get running(): boolean {
    return this.active !== null;
  }

  public cancel(): void {
    this.active?.abort();
    this.active = null;
  }

  public async signIn(now = () => Date.now()): Promise<LastFmSignInResult> {
    if (this.active) return { ok: false, error: "busy" };
    const credentials = readLastFmCredentials(this.store);
    if (!credentials) return { ok: false, error: "noCredentials" };

    const controller = new AbortController();
    this.active = controller;
    try {
      const token = await getToken(credentials);
      if (controller.signal.aborted) return { ok: false, error: "cancelled" };
      await this.openExternal(authorizationUrl(credentials.apiKey, token));

      const deadline = now() + SIGN_IN_TIMEOUT_MS;
      while (now() < deadline) {
        await this.wait(POLL_INTERVAL_MS, controller.signal);
        if (controller.signal.aborted) return { ok: false, error: "cancelled" };
        try {
          const session = await getSession(credentials, token);
          if (controller.signal.aborted) return { ok: false, error: "cancelled" };
          // The user may have replaced the API account while the browser was open.
          const current = readLastFmCredentials(this.store);
          if (current?.apiKey !== credentials.apiKey) return { ok: false, error: "cancelled" };
          writeLastFmSession(this.store, session);
          log.info("Signed in to Last.fm");
          return { ok: true, username: session.username };
        } catch (error) {
          if (error instanceof LastFmError && (error.unauthorizedToken || error.retryable)) continue;
          throw error;
        }
      }
      return { ok: false, error: "timeout" };
    } catch (error) {
      log.warn("Last.fm sign-in failed", error instanceof LastFmError ? `${error.code} ${error.message}` : "unexpected error");
      return { ok: false, error: "failed" };
    } finally {
      if (this.active === controller) this.active = null;
    }
  }
}
