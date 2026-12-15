import { EventEmitter } from "events";
import { net, powerMonitor, safeStorage, shell } from "electron";
import log from "electron-log";
import type Conf from "conf";
import type MemoryStore from "../memory-store";
import type { ConnectStatus, MemoryStoreSchema, StoreSchema } from "../../shared/store/schema";
import { SpotifyApiClient } from "./client";
import { describeError, isSpotifyApiError, SpotifyApiError } from "./errors";
import { startLoopbackReceiver, type LoopbackReceiver } from "./loopback";
import { buildAuthorizeUrl, createCodeChallenge, createCodeVerifier, createState, isValidClientId, missingScopes } from "./pkce";
import { exchangeCode, FetchLike, needsRefresh, refreshAccessToken, refreshDelay, refreshRetryDelay, TokenSet } from "./tokens";

export type SpotifyAccountDeps = {
  store: Conf<StoreSchema>;
  memoryStore: MemoryStore<MemoryStoreSchema>;
  /** Defaults to Electron net.fetch (follows system proxy settings). */
  fetch?: FetchLike;
  /** Defaults to shell.openExternal. */
  openExternal?: (url: string) => Promise<void>;
};

export type SpotifyProfile = { id: string; displayName: string; product?: string };

export type SpotifyAccountEvents = {
  status: [ConnectStatus];
  /** A usable session exists (after sign-in or a successful start-up refresh). */
  signedIn: [];
  signedOut: [];
};

const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
/** retryNow() calls closer together than this are ignored (resume and "online" often arrive together). */
const RETRY_NOW_THROTTLE_MS = 3_000;
/** A profile that could not be loaded is retried this often (up to PROFILE_RETRIES times) while signed in. */
const PROFILE_RETRY_MS = 15_000;
const PROFILE_RETRIES = 6;

/**
 * The Spotify account: PKCE sign-in, token refresh and storage, the shared API client and the memory-store key
 * "connectStatus". It lives for the whole app session. The built-in engine (src/main/engine) uses its access
 * token only when the session has ENGINE_SCOPES (hasEngineScopes(); otherwise connectStatus.needsConsent is set).
 *
 * Secrets: the refresh token is stored safeStorage-encrypted (hex) in connect.refreshToken; access tokens stay in
 * memory. Neither is ever sent to a renderer.
 */
export class SpotifyAccount extends EventEmitter<SpotifyAccountEvents> {
  public readonly api: SpotifyApiClient;
  private readonly fetchImpl: FetchLike;
  private readonly openExternal: (url: string) => Promise<void>;
  private token: TokenSet | null = null;
  private refreshing: Promise<TokenSet> | null = null;
  private refreshTimer: NodeJS.Timeout | null = null;
  private refreshFailures = 0;
  private pendingSignIn: LoopbackReceiver | null = null;
  /** Generation of a sign-in whose loopback listener is still starting (pendingSignIn is not set yet). */
  private startingSignIn: number | null = null;
  private currentSignIn: Promise<boolean> | null = null;
  private profile: SpotifyProfile | null = null;
  private currentStatus: ConnectStatus = { state: "signedOut" };
  private generation = 0;
  private restoring: Promise<void> | null = null;
  private profileTimer: NodeJS.Timeout | null = null;
  private profileRetries = 0;
  private lastRetryNowAt = 0;
  /** Epoch ms until which Spotify asked this app to slow down (shared with the API client, see rateLimitedUntil). */
  public rateLimitedUntil = 0;

  private readonly onResume = () => this.retryNow();

  constructor(private readonly deps: SpotifyAccountDeps) {
    super();
    this.fetchImpl = deps.fetch ?? ((input, init) => net.fetch(input, init));
    this.openExternal = deps.openExternal ?? (url => shell.openExternal(url));
    this.api = new SpotifyApiClient({
      fetch: this.fetchImpl,
      getAccessToken: force => this.getAccessToken(force),
      onRateLimited: retryAfterMs => {
        this.rateLimitedUntil = Math.max(this.rateLimitedUntil, Date.now() + retryAfterMs);
        log.warn(`Spotify rate limited this app for ${Math.round(retryAfterMs / 1000)} s`);
      }
    });
    // After sleep a failed start-up or refresh should not wait for its (up to 60 s) backoff timer.
    try {
      powerMonitor?.on("resume", this.onResume);
    } catch (error) {
      log.debug("Spotify account: power monitor unavailable", error instanceof Error ? error.message : error);
    }

    deps.store.onDidChange("connect", (current, previous) => {
      // A refresh token only works with the Client ID that issued it.
      if (current?.clientId !== previous?.clientId && (this.token || this.readRefreshToken())) {
        log.info("Spotify Client ID changed, signing out of the previous app");
        this.signOut();
      }
    });
  }

  public get status(): ConnectStatus {
    return this.currentStatus;
  }

  public get userProfile(): SpotifyProfile | null {
    return this.profile;
  }

  public get clientId(): string {
    return (this.deps.store.get("connect.clientId") ?? "").trim();
  }

  /** True when a refresh token is stored (the session may still turn out to be revoked). */
  public hasSession(): boolean {
    return !!this.token || !!this.readRefreshToken();
  }

  public isSignedIn(): boolean {
    return this.currentStatus.state === "signedIn";
  }

  /**
   * Signed in, or signing in again on top of a session that still has a working token (the old token stays valid
   * until the new sign-in completes, and the sign-in may be cancelled): playback control keeps working.
   */
  public hasUsableSession(): boolean {
    return this.currentStatus.state === "signedIn" || (this.currentStatus.state === "signingIn" && !!this.token);
  }

  /**
   * True when the current session was granted the built-in engine's scopes (streaming, user-read-email,
   * user-read-private). False while signed out or for sessions from before the engine: sign in again.
   */
  public hasEngineScopes(): boolean {
    return !!this.token && missingScopes(this.token.scope).length === 0;
  }

  /** Restores a stored session. Safe to call more than once. */
  public restore(): Promise<void> {
    this.restoring ??= this.restoreSession().finally(() => (this.restoring = null));
    return this.restoring;
  }

  private async restoreSession(): Promise<void> {
    if (this.currentStatus.state === "signedIn" || this.currentStatus.state === "signingIn") return;
    if (!this.readRefreshToken()) {
      this.setStatus({ state: "signedOut" });
      return;
    }
    if (!isValidClientId(this.clientId)) {
      this.setStatus({ state: "error", message: "Enter your Spotify app's Client ID in Settings." });
      return;
    }
    try {
      await this.getAccessToken(true);
    } catch (error) {
      if (!this.readRefreshToken()) return; // refresh() already signed out
      log.warn("Could not restore the Spotify session", error instanceof Error ? error.message : error);
      this.setStatus({ state: "error", message: describeError(error) });
      this.scheduleRefresh(refreshRetryDelay(this.refreshFailures++, retryAfterOf(error)));
      return;
    }
    // The profile (name, product) is only decoration: a flaky network must not keep a valid session signed out.
    await this.loadProfile().catch(error => log.warn("Could not load the Spotify profile", error instanceof Error ? error.message : error));
    this.setStatus(this.signedInStatus());
    this.emit("signedIn");
    this.ensureProfile();
  }

  /**
   * Retries a failed or pending start-up/refresh now instead of waiting for its backoff timer: call it when the
   * computer wakes up (done here) or the network comes back (connect:retryNow, sent by the main window).
   * Also reloads a missing profile. Throttled; does nothing while signed out or signing in.
   */
  public retryNow(): void {
    const now = Date.now();
    if (now - this.lastRetryNowAt < RETRY_NOW_THROTTLE_MS) return;
    this.lastRetryNowAt = now;
    if (!this.hasSession() || this.currentStatus.state === "signingIn" || this.currentStatus.state === "signedOut") return;
    if (this.refreshing) return;
    if (this.currentStatus.state === "signedIn" && this.token && !needsRefresh(this.token, now)) {
      this.ensureProfile();
      return;
    }
    log.info("Spotify account: retrying the session now");
    this.scheduleRefresh(0);
  }

  /** Loads a missing profile in the background (a few tries), then updates the status with the name. */
  private ensureProfile(): void {
    if (this.profile || this.profileTimer || this.profileRetries >= PROFILE_RETRIES || !this.token) return;
    this.profileTimer = setTimeout(() => {
      this.profileTimer = null;
      this.profileRetries++;
      this.loadProfile()
        .then(() => {
          if (this.profile && this.currentStatus.state === "signedIn")
            this.setStatus({ ...this.signedInStatus(), ...(this.currentStatus.issue ? { issue: this.currentStatus.issue } : {}) });
          else this.ensureProfile();
        })
        .catch(() => this.ensureProfile());
    }, PROFILE_RETRY_MS);
    this.profileTimer.unref?.();
  }

  /**
   * Starts PKCE sign-in in the user's default browser and waits for the loopback redirect.
   * Resolves true when signed in. Never throws; failures are reported through connectStatus.
   * A call made while the previous sign-in is still starting its listener (a double click) joins that
   * sign-in instead of opening a second browser tab; a later call restarts the sign-in.
   */
  public signIn(): Promise<boolean> {
    if (this.startingSignIn !== null && this.currentSignIn) return this.currentSignIn;
    const run = this.runSignIn();
    this.currentSignIn = run;
    const clear = () => {
      if (this.currentSignIn === run) this.currentSignIn = null;
    };
    run.then(clear, clear);
    return run;
  }

  private async runSignIn(): Promise<boolean> {
    const clientId = this.clientId;
    if (!isValidClientId(clientId)) {
      this.setStatus({ state: "error", message: "Enter your Spotify app's Client ID in Settings first." });
      return false;
    }
    if (!safeStorage.isEncryptionAvailable()) {
      this.setStatus({ state: "error", message: "Secure storage is unavailable on this system, so the sign-in cannot be saved." });
      return false;
    }
    this.cancelSignIn();
    const generation = ++this.generation;
    const verifier = createCodeVerifier();
    const state = createState();
    let receiver: LoopbackReceiver;
    this.startingSignIn = generation;
    try {
      receiver = await startLoopbackReceiver(state, SIGN_IN_TIMEOUT_MS);
    } catch (error) {
      log.warn("Could not start the Spotify sign-in listener", error);
      if (generation === this.generation) this.setStatus({ state: "error", message: "Could not listen for the Spotify sign-in on 127.0.0.1." });
      return false;
    } finally {
      if (this.startingSignIn === generation) this.startingSignIn = null;
    }
    // A newer signIn(), cancelSignIn() or signOut() happened while the listener was starting (e.g. a double
    // click): it owns the sign-in now. Close this listener and do not open a second browser tab.
    if (generation !== this.generation) {
      receiver.close();
      return false;
    }
    this.pendingSignIn = receiver;
    this.setStatus({ state: "signingIn", message: "Finish signing in in your browser." });
    try {
      await this.openExternal(buildAuthorizeUrl({ clientId, redirectUri: receiver.redirectUri, codeChallenge: createCodeChallenge(verifier), state }));
      const callback = await receiver.result;
      if (generation !== this.generation) return false;
      if (!callback.ok || !callback.code) {
        this.setStatus({
          state: "error",
          message: callback.error === "access_denied" ? "Spotify access was not granted." : `Sign-in failed (${callback.error}).`
        });
        return false;
      }
      const token = await exchangeCode(this.fetchImpl, { clientId, code: callback.code, redirectUri: receiver.redirectUri, codeVerifier: verifier });
      if (generation !== this.generation) return false;
      this.acceptToken(token);
      await this.loadProfile().catch(error => log.warn("Could not load the Spotify profile", error instanceof Error ? error.message : error));
      this.setStatus(this.signedInStatus());
      log.info("Signed in to Spotify");
      this.emit("signedIn");
      this.profileRetries = 0;
      this.ensureProfile();
      return true;
    } catch (error) {
      if (generation !== this.generation) return false;
      log.warn("Spotify sign-in failed", error instanceof Error ? error.message : error);
      const message =
        isSpotifyApiError(error, "UNAUTHORIZED") && /redirect/i.test(error.message)
          ? "Spotify rejected the redirect URI. Add http://127.0.0.1:4381/callback to your Spotify app."
          : error instanceof Error && /timed out|cancelled/.test(error.message)
            ? `Sign-in ${error.message.includes("timed out") ? "timed out" : "was cancelled"}.`
            : describeError(error);
      this.setStatus(this.token ? { ...this.signedInStatus(), message } : { state: "error", message });
      return false;
    } finally {
      if (this.pendingSignIn === receiver) this.pendingSignIn = null;
      receiver.close();
    }
  }

  public cancelSignIn(): void {
    if (!this.pendingSignIn) {
      // Cancelling while the listener is still starting: invalidate that attempt so it never opens the browser.
      if (this.startingSignIn === null) return;
      this.startingSignIn = null;
      this.generation++;
      this.setStatus(this.token ? this.signedInStatus() : { state: "signedOut" });
      return;
    }
    this.generation++;
    this.pendingSignIn.close();
    this.pendingSignIn = null;
    this.setStatus(this.token ? this.signedInStatus() : { state: "signedOut" });
  }

  /** Forgets the session locally. Spotify has no token revocation endpoint; users can remove access at spotify.com/account/apps. */
  public signOut(): boolean {
    this.generation++;
    this.pendingSignIn?.close();
    this.pendingSignIn = null;
    this.token = null;
    this.profile = null;
    this.refreshing = null;
    this.refreshFailures = 0;
    this.profileRetries = 0;
    if (this.profileTimer) clearTimeout(this.profileTimer);
    this.profileTimer = null;
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
    try {
      if (this.deps.store.get("connect.refreshToken") !== null) this.deps.store.set("connect.refreshToken", null);
    } catch (error) {
      log.warn("Could not clear the stored Spotify session", error);
    }
    this.setStatus({ state: "signedOut" });
    this.emit("signedOut");
    return true;
  }

  /** A valid access token, refreshing first when needed. force = the API rejected the current one. */
  public async getAccessToken(force = false): Promise<string> {
    if (!force && this.token && !needsRefresh(this.token, Date.now())) return this.token.accessToken;
    return (await this.refresh()).accessToken;
  }

  /** Publishes a Connect playback issue (no device, Premium required ...) without changing sign-in state. */
  public setIssue(issue: ConnectStatus["issue"] | undefined, message?: string): void {
    if (this.currentStatus.state !== "signedIn") return;
    if (this.currentStatus.issue === issue && this.currentStatus.message === message) return;
    this.setStatus({ ...this.signedInStatus(), ...(issue ? { issue } : {}), ...(message ? { message } : {}) });
  }

  public dispose(): void {
    this.cancelSignIn();
    try {
      powerMonitor?.off("resume", this.onResume);
    } catch {
      // Ignore: shutting down.
    }
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
    if (this.profileTimer) clearTimeout(this.profileTimer);
    this.profileTimer = null;
  }

  private refresh(): Promise<TokenSet> {
    if (this.refreshing) return this.refreshing;
    const generation = this.generation;
    const refreshToken = this.token?.refreshToken ?? this.readRefreshToken();
    if (!refreshToken) return Promise.reject(new SpotifyApiError("UNAUTHORIZED", "Not signed in to Spotify"));
    const clientId = this.clientId;
    if (!isValidClientId(clientId)) return Promise.reject(new SpotifyApiError("UNAUTHORIZED", "No Spotify Client ID configured"));
    this.refreshing = refreshAccessToken(this.fetchImpl, { clientId, refreshToken })
      .then(token => {
        if (generation !== this.generation) throw new SpotifyApiError("UNAUTHORIZED", "Signed out");
        this.refreshFailures = 0;
        this.acceptToken(token);
        return token;
      })
      .catch(error => {
        if (generation === this.generation && isSpotifyApiError(error, "UNAUTHORIZED") && error.status >= 400) {
          // invalid_grant / invalid_client: the session is gone for good.
          log.warn("Spotify rejected the stored session; signing out", error.reason ?? error.message);
          this.signOut();
          this.setStatus({ state: "signedOut", message: "Your Spotify session expired. Sign in again." });
        }
        throw error;
      })
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  }

  private acceptToken(token: TokenSet): void {
    const previousRefresh = this.token?.refreshToken ?? this.readRefreshToken();
    this.token = token;
    if (token.refreshToken !== previousRefresh) this.writeRefreshToken(token.refreshToken);
    this.scheduleRefresh(refreshDelay(token.expiresAt, Date.now()));
  }

  private scheduleRefresh(delay: number): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      this.refresh()
        .then(async () => {
          // Recovering from a failed start-up restore (e.g. the PC was offline): announce the session now.
          if (this.currentStatus.state === "signedIn" || this.currentStatus.state === "signingIn") return;
          if (!this.profile) await this.loadProfile().catch((): undefined => undefined);
          this.setStatus(this.signedInStatus());
          this.emit("signedIn");
          this.ensureProfile();
        })
        .catch(error => {
          if (!this.hasSession()) return;
          log.warn("Spotify token refresh failed, retrying", error instanceof Error ? error.message : error);
          this.scheduleRefresh(refreshRetryDelay(this.refreshFailures++, retryAfterOf(error)));
        });
    }, delay);
    this.refreshTimer.unref?.();
  }

  private async loadProfile(): Promise<void> {
    const me = await this.api.getMe();
    if (!me?.id) return;
    this.profile = { id: me.id, displayName: me.display_name || me.id, ...(me.product ? { product: me.product } : {}) };
  }

  private signedInStatus(): ConnectStatus {
    return {
      state: "signedIn",
      ...(this.profile?.displayName ? { displayName: this.profile.displayName } : {}),
      ...(this.profile?.product ? { product: this.profile.product } : {}),
      ...(this.token && !this.hasEngineScopes() ? { needsConsent: true } : {})
    };
  }

  private setStatus(status: ConnectStatus): void {
    this.currentStatus = status;
    this.deps.memoryStore.set("connectStatus", status);
    this.emit("status", status);
  }

  private readRefreshToken(): string | null {
    const encrypted = this.deps.store.get("connect.refreshToken");
    if (typeof encrypted !== "string" || !encrypted || !safeStorage.isEncryptionAvailable()) return null;
    try {
      return safeStorage.decryptString(Buffer.from(encrypted, "hex")) || null;
    } catch {
      log.warn("Could not decrypt the stored Spotify session");
      return null;
    }
  }

  private writeRefreshToken(refreshToken: string): void {
    if (!safeStorage.isEncryptionAvailable()) {
      log.warn("safeStorage unavailable; the Spotify session will not survive a restart");
      return;
    }
    try {
      this.deps.store.set("connect.refreshToken", safeStorage.encryptString(refreshToken).toString("hex"));
    } catch (error) {
      log.warn("Could not store the Spotify session", error);
    }
  }
}

/** Retry-After of a rate limited response, when the error has one. */
function retryAfterOf(error: unknown): number | undefined {
  return isSpotifyApiError(error) ? error.retryAfterMs : undefined;
}

let account: SpotifyAccount | null = null;

/** The app-wide account. The first caller's deps win (store and memoryStore are app singletons). */
export function getSpotifyAccount(deps: SpotifyAccountDeps): SpotifyAccount {
  if (!account) {
    account = new SpotifyAccount(deps);
    void account.restore();
  }
  return account;
}
