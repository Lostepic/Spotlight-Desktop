// Settings window state: every setting as a ref, plus the actions behind the controls (sign-in, devices, scrobbling,
// companions, history, updates). Created once by Settings.vue and shared with the pages through provide/inject.
//
// Saving: toggles, sliders and selects call settingsChanged(), which sends the whole editable snapshot with
// store.setMany (the main process validates every field and ignores anything it would not accept). Single keys that
// are not part of that snapshot (default device, plugin grants, custom CSS path) use store.set.

import { computed, inject, reactive, ref, watch, type InjectionKey } from "vue";
import { ThemePreset, type HelpLinkId, type MemoryStoreSchema } from "~shared/store/schema";
import { describeEngineStatus, ENGINE_DEFAULT_DEVICE_NAME, normalizeDeviceName } from "~shared/engine";
import { describePlaybackDevice, sortPlaybackDevices } from "~shared/small-display";
import type { CompanionSummary } from "~shared/integrations/companion-server/types";
import type { PlaybackDevice } from "~shared/playback";
import { DISCORD_PRESENCE_STATUS_TEXT, type DiscordPresenceStatus } from "~shared/integrations/discord";
import type { HistorySummary } from "~shared/history";
import type { PageId } from "./catalog";

export async function createSettingsState(memory: Partial<MemoryStoreSchema>) {
  const api = window.spotlight;
  const store = api.store;
  const platform = { isDarwin: api.isDarwin, isLinux: api.isLinux, isWindows: api.isWindows };

  const [
    appVersion,
    general,
    appearance,
    playback,
    engine,
    connect,
    integrations,
    shortcuts,
    lyricsSettings,
    historySettings,
    sleepTimerSettings,
    ambientSettings
  ] = await Promise.all([
    api.getAppVersion(),
    store.get("general"),
    store.get("appearance"),
    store.get("playback"),
    store.get("engine"),
    store.get("connect"),
    store.get("integrations"),
    store.get("shortcuts"),
    store.get("lyrics"),
    store.get("history"),
    store.get("sleepTimer"),
    store.get("ambient")
  ]);

  const page = ref<PageId>("playback");
  const requiresRestart = ref(false);
  /** Bumped on every save; the window shows a short "Saved" confirmation. */
  const savedTick = ref(0);

  // General
  const disableHardwareAcceleration = ref<boolean>(general.disableHardwareAcceleration);
  const hideToTrayOnClose = ref<boolean>(general.hideToTrayOnClose);
  const showNotificationOnSongChange = ref<boolean>(general.showNotificationOnSongChange);
  const startOnBoot = ref<boolean>(general.startOnBoot);
  const startMinimized = ref<boolean>(general.startMinimized);

  // Appearance
  const customCSSEnabled = ref<boolean>(appearance.customCSSEnabled);
  const customCSSPath = ref<string | null>(appearance.customCSSPath);
  const zoom = ref<number>(appearance.zoom);
  const trayIconStyle = ref<number>(appearance.trayIconStyle);
  const themePreset = ref<number>(appearance.themePreset ?? ThemePreset.Midnight);
  const artworkTint = ref<boolean>(appearance.artworkTint ?? true);
  const compactMode = ref<boolean>(appearance.compactMode ?? false);
  const smallDisplayMode = ref<boolean>(appearance.smallDisplayMode ?? false);

  // Playback and the built-in player
  const continueWhereYouLeftOff = ref<boolean>(playback.continueWhereYouLeftOff);
  const continueWhereYouLeftOffPaused = ref<boolean>(playback.continueWhereYouLeftOffPaused);
  const enableSpeakerFill = ref<boolean>(playback.enableSpeakerFill);
  const progressInTaskbar = ref<boolean>(playback.progressInTaskbar);
  const engineEnabled = ref<boolean>(engine?.enabled ?? true);
  const engineDeviceName = ref<string>(engine?.deviceName ?? ENGINE_DEFAULT_DEVICE_NAME);
  const engineAutoActivate = ref<boolean>(engine?.autoActivate ?? true);

  // Spotify account and devices
  const connectClientId = ref<string>(connect.clientId ?? "");
  const connectAutoTransfer = ref<boolean>(connect.autoTransfer ?? true);
  const connectLaunchOfficialApp = ref<boolean>(connect.launchOfficialApp ?? false);
  const preferredDeviceId = ref<string | null>(connect.preferredDeviceId ?? null);
  const hasRefreshToken = ref<boolean>(!!connect.hasRefreshToken);
  const connectBusy = ref(false);
  const connectError = ref("");
  const redirectUri = ref("");
  const redirectCopied = ref(false);
  const devices = ref<PlaybackDevice[]>([]);
  const devicesLoaded = ref(false);
  const devicesLoading = ref(false);
  const devicesError = ref("");
  const transferringTo = ref<string | null>(null);

  // Integrations
  const companionServerEnabled = ref<boolean>(integrations.companionServerEnabled);
  const companionServerCORSWildcardEnabled = ref<boolean>(integrations.companionServerCORSWildcardEnabled);
  const companions = ref<CompanionSummary[]>([]);
  const companionError = ref("");
  const discordPresenceEnabled = ref<boolean>(integrations.discordPresenceEnabled);
  const discordShowPlaybackButton = ref<boolean>(integrations.discordShowPlaybackButton ?? true);
  const discordActivityDisplay = ref<number>(integrations.discordActivityDisplay ?? 1);
  const discordClientId = ref<string>(integrations.discordClientId ?? "");
  const discordShowPaused = ref<boolean>(integrations.discordShowPaused ?? false);
  const discordStatus = ref<DiscordPresenceStatus>(discordPresenceEnabled.value ? "connecting" : "disabled");
  const discordTestBusy = ref(false);
  const discordTestMessage = ref("");
  const connectMediaKeysEnabled = ref<boolean>(integrations.connectMediaKeysEnabled ?? false);
  const nowPlayingExportEnabled = ref<boolean>(integrations.nowPlayingExportEnabled ?? false);
  const listenBrainzEnabled = ref<boolean>(integrations.listenBrainzEnabled ?? false);
  const listenBrainzToken = ref("");
  const hasListenBrainzToken = ref(!!integrations.hasListenBrainzToken);
  const savingToken = ref(false);
  const tokenSaveFailed = ref(false);
  const lastFmEnabled = ref<boolean>(integrations.lastFmEnabled ?? false);
  const lastFmUsername = ref<string>(integrations.lastFmUsername ?? "");
  const hasLastFmSession = ref<boolean>(!!integrations.hasLastFmSession);
  const lastFmApiKey = ref<string>(integrations.lastFmApiKey ?? "");
  const hasLastFmApiSecret = ref<boolean>(!!integrations.hasLastFmApiSecret);
  const lastFmApiKeyInput = ref<string>(integrations.lastFmApiKey ?? "");
  const lastFmApiSecretInput = ref("");
  const lastFmBusy = ref(false);
  const lastFmMessage = ref("");
  const pluginManagerEnabled = ref<boolean>(integrations.pluginManagerEnabled ?? false);
  const localTelemetryEnabled = ref<boolean>(integrations.localTelemetryEnabled ?? false);
  const plugins = ref<Array<{ id: string; name: string; permissions: string[] }>>([]);
  const pluginPermissionGrants = ref<Record<string, string[]>>(integrations.pluginPermissionGrants ?? {});

  // Lyrics, history, sleep timer, ambient clock
  const lyricsEnabled = ref<boolean>(lyricsSettings?.enabled === true);
  const historyEnabled = ref<boolean>(historySettings?.enabled !== false);
  const sleepTimerFadeSeconds = ref<number>(sleepTimerSettings?.fadeSeconds ?? 30);
  const ambientIdleMinutes = ref<number>(ambientSettings?.idleMinutes ?? 10);
  const historySummary = ref<HistorySummary | null>(null);
  const historyMessage = ref("");

  // Shortcuts
  const shortcutValues = reactive({
    playPause: shortcuts.playPause ?? "",
    next: shortcuts.next ?? "",
    previous: shortcuts.previous ?? "",
    toggleLike: shortcuts.toggleLike ?? "",
    shuffle: shortcuts.shuffle ?? "",
    repeat: shortcuts.repeat ?? "",
    volumeUp: shortcuts.volumeUp ?? "",
    volumeDown: shortcuts.volumeDown ?? "",
    navigateBack: shortcuts.navigateBack ?? "",
    navigateForward: shortcuts.navigateForward ?? ""
  });
  const shortcutsVolumeDelta = ref<number>(shortcuts.volumeDelta ?? 10);

  store.onDidAnyChange(next => {
    disableHardwareAcceleration.value = next.general.disableHardwareAcceleration;
    hideToTrayOnClose.value = next.general.hideToTrayOnClose;
    showNotificationOnSongChange.value = next.general.showNotificationOnSongChange;
    startOnBoot.value = next.general.startOnBoot;
    startMinimized.value = next.general.startMinimized;

    customCSSEnabled.value = next.appearance.customCSSEnabled;
    customCSSPath.value = next.appearance.customCSSPath;
    zoom.value = next.appearance.zoom;
    trayIconStyle.value = next.appearance.trayIconStyle;
    themePreset.value = next.appearance.themePreset ?? ThemePreset.Midnight;
    artworkTint.value = next.appearance.artworkTint ?? true;
    compactMode.value = next.appearance.compactMode ?? false;
    smallDisplayMode.value = next.appearance.smallDisplayMode ?? false;

    continueWhereYouLeftOff.value = next.playback.continueWhereYouLeftOff;
    continueWhereYouLeftOffPaused.value = next.playback.continueWhereYouLeftOffPaused;
    enableSpeakerFill.value = next.playback.enableSpeakerFill;
    progressInTaskbar.value = next.playback.progressInTaskbar;
    engineEnabled.value = next.engine?.enabled ?? true;
    // Do not overwrite a name the user is still typing (an invalid draft is never saved).
    if (normalizeDeviceName(engineDeviceName.value)) engineDeviceName.value = next.engine?.deviceName ?? ENGINE_DEFAULT_DEVICE_NAME;
    engineAutoActivate.value = next.engine?.autoActivate ?? true;

    if (connectClientIdValid.value) connectClientId.value = next.connect.clientId ?? "";
    connectAutoTransfer.value = next.connect.autoTransfer ?? true;
    connectLaunchOfficialApp.value = next.connect.launchOfficialApp ?? false;
    preferredDeviceId.value = next.connect.preferredDeviceId ?? null;
    hasRefreshToken.value = !!next.connect.hasRefreshToken;

    companionServerEnabled.value = next.integrations.companionServerEnabled;
    hasListenBrainzToken.value = next.integrations.hasListenBrainzToken;
    companionServerCORSWildcardEnabled.value = next.integrations.companionServerCORSWildcardEnabled;
    discordPresenceEnabled.value = next.integrations.discordPresenceEnabled;
    discordShowPlaybackButton.value = next.integrations.discordShowPlaybackButton ?? true;
    discordActivityDisplay.value = next.integrations.discordActivityDisplay ?? 1;
    if (discordClientIdValid.value) discordClientId.value = next.integrations.discordClientId ?? "";
    discordShowPaused.value = next.integrations.discordShowPaused ?? false;
    connectMediaKeysEnabled.value = next.integrations.connectMediaKeysEnabled ?? false;
    nowPlayingExportEnabled.value = next.integrations.nowPlayingExportEnabled ?? false;
    listenBrainzEnabled.value = next.integrations.listenBrainzEnabled ?? false;
    lastFmEnabled.value = next.integrations.lastFmEnabled ?? false;
    lastFmUsername.value = next.integrations.lastFmUsername ?? "";
    hasLastFmSession.value = !!next.integrations.hasLastFmSession;
    hasLastFmApiSecret.value = !!next.integrations.hasLastFmApiSecret;
    if (lastFmApiKey.value !== (next.integrations.lastFmApiKey ?? "")) {
      lastFmApiKey.value = next.integrations.lastFmApiKey ?? "";
      lastFmApiKeyInput.value = lastFmApiKey.value;
    }
    pluginManagerEnabled.value = next.integrations.pluginManagerEnabled ?? false;
    localTelemetryEnabled.value = next.integrations.localTelemetryEnabled ?? false;
    pluginPermissionGrants.value = next.integrations.pluginPermissionGrants ?? {};

    lyricsEnabled.value = next.lyrics?.enabled === true;
    historyEnabled.value = next.history?.enabled !== false;
    sleepTimerFadeSeconds.value = next.sleepTimer?.fadeSeconds ?? 30;
    ambientIdleMinutes.value = next.ambient?.idleMinutes ?? 10;

    for (const key of Object.keys(shortcutValues) as Array<keyof typeof shortcutValues>) shortcutValues[key] = next.shortcuts[key] ?? "";
    shortcutsVolumeDelta.value = next.shortcuts.volumeDelta ?? 10;
  });

  const safeStorageAvailable = computed(() => memory.safeStorageAvailable ?? false);
  const connectStatus = computed(() => memory.connectStatus ?? { state: hasRefreshToken.value ? ("signedIn" as const) : ("signedOut" as const) });
  const engineStatus = computed(() => memory.engineStatus);
  const widevineStatus = computed(() => memory.widevineStatus);
  const updateState = computed(() => memory.updateState);
  const companionServerAuthWindowEnabled = computed({
    get: () => memory.companionServerAuthWindowEnabled ?? false,
    set: value => {
      api.memoryStore.set("companionServerAuthWindowEnabled", value);
      savedTick.value++;
    }
  });

  // Validation (the main process applies the same rules and ignores anything else).
  const connectClientIdValid = computed(() => /^[A-Za-z0-9]{0,64}$/.test(connectClientId.value.trim()));
  const discordClientIdValid = computed(() => /^(?:\d{17,20})?$/.test(discordClientId.value.trim()));
  const engineDeviceNameValid = computed(() => normalizeDeviceName(engineDeviceName.value) !== null);

  function settingsChanged() {
    store.setMany({
      general: {
        hideToTrayOnClose: hideToTrayOnClose.value,
        showNotificationOnSongChange: showNotificationOnSongChange.value,
        startOnBoot: startOnBoot.value,
        startMinimized: startMinimized.value,
        disableHardwareAcceleration: disableHardwareAcceleration.value
      },
      appearance: {
        customCSSEnabled: customCSSEnabled.value,
        zoom: zoom.value,
        trayIconStyle: trayIconStyle.value,
        themePreset: themePreset.value,
        artworkTint: artworkTint.value,
        compactMode: compactMode.value,
        smallDisplayMode: smallDisplayMode.value
      },
      playback: {
        continueWhereYouLeftOff: continueWhereYouLeftOff.value,
        continueWhereYouLeftOffPaused: continueWhereYouLeftOffPaused.value,
        progressInTaskbar: progressInTaskbar.value,
        enableSpeakerFill: enableSpeakerFill.value
      },
      engine: {
        enabled: engineEnabled.value,
        ...(engineDeviceNameValid.value ? { deviceName: engineDeviceName.value.trim() } : {}),
        autoActivate: engineAutoActivate.value
      },
      connect: {
        ...(connectClientIdValid.value ? { clientId: connectClientId.value.trim() } : {}),
        autoTransfer: connectAutoTransfer.value,
        launchOfficialApp: connectLaunchOfficialApp.value
      },
      integrations: {
        companionServerEnabled: companionServerEnabled.value,
        companionServerCORSWildcardEnabled: companionServerCORSWildcardEnabled.value,
        discordPresenceEnabled: discordPresenceEnabled.value,
        discordShowPlaybackButton: discordShowPlaybackButton.value,
        discordActivityDisplay: discordActivityDisplay.value,
        discordShowPaused: discordShowPaused.value,
        ...(discordClientIdValid.value ? { discordClientId: discordClientId.value.trim() } : {}),
        connectMediaKeysEnabled: connectMediaKeysEnabled.value,
        nowPlayingExportEnabled: nowPlayingExportEnabled.value,
        listenBrainzEnabled: listenBrainzEnabled.value,
        lastFmEnabled: lastFmEnabled.value,
        pluginManagerEnabled: pluginManagerEnabled.value,
        localTelemetryEnabled: localTelemetryEnabled.value
      },
      lyrics: { enabled: lyricsEnabled.value },
      history: { enabled: historyEnabled.value },
      sleepTimer: { fadeSeconds: Math.round(sleepTimerFadeSeconds.value) },
      ambient: { idleMinutes: Math.round(ambientIdleMinutes.value) },
      shortcuts: { ...shortcutValues, volumeDelta: shortcutsVolumeDelta.value }
    });
    savedTick.value++;
  }

  function settingChangedRequiresRestart() {
    requiresRestart.value = true;
    settingsChanged();
  }

  function setSmallDisplayMode(value: boolean) {
    smallDisplayMode.value = value;
    if (value) compactMode.value = false;
    settingsChanged();
  }
  function setCompactMode(value: boolean) {
    compactMode.value = value;
    if (value) smallDisplayMode.value = false;
    settingsChanged();
  }
  function setTheme(id: number) {
    if (themePreset.value === id) return;
    themePreset.value = id;
    settingsChanged();
  }

  function setCustomCSSFile(file: File | null) {
    store.set("appearance.customCSSPath", file ? api.getTrueFilePath(file) : null);
    savedTick.value++;
  }

  const openHelp = (id: HelpLinkId) => api.openHelpLink(id);

  //#region Spotify account
  const connectStatusText = computed(() => {
    const status = connectStatus.value;
    switch (status.state) {
      case "signedIn":
        return status.displayName ? `Connected as ${status.displayName}${status.product ? ` (${status.product})` : ""}` : "Connected";
      case "signingIn":
        return "Waiting for you to approve access in your browser…";
      case "error":
        return status.message || "Spotify sign-in failed.";
      default:
        return "Not connected";
    }
  });
  const isPremium = computed(() => connectStatus.value.state === "signedIn" && (connectStatus.value.product ?? "").toLowerCase() === "premium");

  async function connectSignIn() {
    if (connectBusy.value || !connectClientId.value.trim() || !connectClientIdValid.value) return;
    connectBusy.value = true;
    connectError.value = "";
    try {
      if (!(await api.connect.signIn())) connectError.value = "Sign-in did not complete. Check the Client ID and redirect URI, then try again.";
      else void refreshDevices();
    } catch {
      connectError.value = "Sign-in did not complete. Try again.";
    } finally {
      connectBusy.value = false;
    }
  }
  const connectCancelSignIn = (): void => void api.connect.cancelSignIn();
  async function connectSignOut() {
    if (connectBusy.value) return;
    connectBusy.value = true;
    connectError.value = "";
    try {
      if (!(await api.connect.signOut())) connectError.value = "Could not disconnect. Try again.";
      devices.value = [];
    } catch {
      connectError.value = "Could not disconnect. Try again.";
    } finally {
      connectBusy.value = false;
    }
  }
  async function loadRedirectUri() {
    if (redirectUri.value) return;
    try {
      const uri = await api.getRedirectUri();
      if (typeof uri === "string") redirectUri.value = uri;
    } catch {
      // Shown as unavailable.
    }
  }
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  async function copyRedirectUri() {
    try {
      redirectCopied.value = !!(await api.copyRedirectUri());
    } catch {
      redirectCopied.value = false;
    }
    clearTimeout(copiedTimer);
    if (redirectCopied.value) copiedTimer = setTimeout(() => (redirectCopied.value = false), 2000);
  }
  //#endregion

  //#region Devices
  let deviceRequest = 0;
  async function refreshDevices() {
    const request = ++deviceRequest;
    devicesLoading.value = true;
    try {
      const list = await api.listDevices();
      if (request !== deviceRequest) return;
      devices.value = Array.isArray(list) ? list : [];
      devicesError.value = "";
    } catch {
      if (request === deviceRequest) devicesError.value = "Could not load devices. Check that you are connected.";
    } finally {
      if (request === deviceRequest) {
        devicesLoading.value = false;
        devicesLoaded.value = true;
      }
    }
  }
  async function transferTo(device: PlaybackDevice) {
    if (transferringTo.value || device.restricted) return;
    transferringTo.value = device.id;
    devicesError.value = "";
    try {
      if (!(await api.transferPlayback(device.id, true))) devicesError.value = `Could not move playback to ${device.name}.`;
      await new Promise(resolve => setTimeout(resolve, 600));
      await refreshDevices();
    } catch {
      devicesError.value = `Could not move playback to ${device.name}.`;
    } finally {
      transferringTo.value = null;
    }
  }
  function setPreferredDevice(device: PlaybackDevice | null) {
    preferredDeviceId.value = device?.id ?? null;
    store.set("connect.preferredDeviceId", preferredDeviceId.value);
    savedTick.value++;
  }
  const deviceRows = computed(() => sortPlaybackDevices(devices.value).map(device => ({ device, row: describePlaybackDevice(device) })));
  const activeDevice = computed(() => devices.value.find(device => device.active) ?? null);
  async function openSpotifyApp() {
    try {
      if (!(await api.openSpotifyApp())) devicesError.value = "Could not open the Spotify app. Is it installed?";
    } catch {
      devicesError.value = "Could not open the Spotify app. Is it installed?";
    }
  }
  //#endregion

  //#region Scrobbling
  async function saveListenBrainzToken(value: string | null) {
    if (savingToken.value || !safeStorageAvailable.value || value === "") return;
    savingToken.value = true;
    try {
      const saved = await api.setListenBrainzToken(value);
      tokenSaveFailed.value = !saved;
      if (saved) {
        listenBrainzToken.value = "";
        hasListenBrainzToken.value = value !== null;
        savedTick.value++;
      }
    } catch {
      tokenSaveFailed.value = true;
    } finally {
      savingToken.value = false;
    }
  }

  const lastFmCredentialPattern = /^[0-9a-f]{32}$/i;
  const lastFmCredentialsReady = computed(() => lastFmCredentialPattern.test(lastFmApiKey.value) && hasLastFmApiSecret.value);
  const lastFmErrors: Record<string, string> = {
    unavailable: "Secure storage is unavailable on this system.",
    noCredentials: "Save your Last.fm API key and shared secret first.",
    busy: "A Last.fm sign-in is already running.",
    cancelled: "Last.fm sign-in was cancelled.",
    timeout: "Last.fm approval was not given in time. Try again.",
    failed: "Last.fm rejected the request. Check your API key and secret."
  };
  async function saveLastFmCredentials() {
    const apiKey = lastFmApiKeyInput.value.trim();
    const apiSecret = lastFmApiSecretInput.value.trim();
    if (lastFmBusy.value) return;
    if (!lastFmCredentialPattern.test(apiKey) || !lastFmCredentialPattern.test(apiSecret)) {
      lastFmMessage.value = "Enter both the API key and the shared secret (32 hexadecimal characters each).";
      return;
    }
    lastFmBusy.value = true;
    try {
      const saved = await api.lastFm.setCredentials(apiKey, apiSecret);
      lastFmMessage.value = saved ? "" : "Could not save the Last.fm credentials.";
      if (saved) {
        lastFmApiSecretInput.value = "";
        savedTick.value++;
      }
    } catch {
      lastFmMessage.value = "Could not save the Last.fm credentials.";
    } finally {
      lastFmBusy.value = false;
    }
  }
  async function lastFmSignIn() {
    if (lastFmBusy.value) return;
    lastFmBusy.value = true;
    lastFmMessage.value = "Approve Spotlight Desktop in the Last.fm page that opened in your browser…";
    try {
      const result = await api.lastFm.signIn();
      lastFmMessage.value = result?.ok === true ? "" : (lastFmErrors[result && "error" in result ? result.error : "failed"] ?? lastFmErrors.failed);
    } catch {
      lastFmMessage.value = lastFmErrors.failed;
    } finally {
      lastFmBusy.value = false;
    }
  }
  const lastFmCancelSignIn = () => api.lastFm.cancelSignIn();
  async function forgetLastFmCredentials() {
    if (lastFmBusy.value) return;
    lastFmBusy.value = true;
    try {
      if (await api.lastFm.setCredentials(null)) {
        lastFmApiKeyInput.value = "";
        lastFmApiSecretInput.value = "";
        lastFmMessage.value = "";
      } else lastFmMessage.value = "Could not remove the Last.fm API account.";
    } catch {
      lastFmMessage.value = "Could not remove the Last.fm API account.";
    } finally {
      lastFmBusy.value = false;
    }
  }
  async function lastFmSignOut() {
    if (lastFmBusy.value) return;
    lastFmBusy.value = true;
    try {
      if (!(await api.lastFm.signOut())) lastFmMessage.value = "Could not disconnect Last.fm.";
    } catch {
      lastFmMessage.value = "Could not disconnect Last.fm.";
    } finally {
      lastFmBusy.value = false;
    }
  }
  //#endregion

  //#region Discord
  const discord = api.discord;
  const removeDiscordStatus = discord.onStatusChanged(status => (discordStatus.value = status));
  void discord
    .getStatus()
    .then(status => status && (discordStatus.value = status))
    .catch((): void => undefined);
  const discordStatusText = computed(() => DISCORD_PRESENCE_STATUS_TEXT[discordStatus.value] ?? "");
  const discordNeedsId = computed(() => discordStatus.value === "no-client-id" || discordStatus.value === "invalid-client-id");
  let discordTestTimer: ReturnType<typeof setTimeout> | undefined;
  const retryDiscordPresence = () => discord.retry();
  async function testDiscordPresence() {
    if (discordTestBusy.value) return;
    discordTestBusy.value = true;
    discordTestMessage.value = "Sending a sample to Discord…";
    // Discord allows only a few updates per 20 s, so keep the button disabled while the sample shows.
    discordTestTimer = setTimeout(() => {
      discordTestBusy.value = false;
      discordTestMessage.value = "";
    }, 10_000);
    try {
      const result = await discord.testPresence();
      discordTestMessage.value = "status" in result ? DISCORD_PRESENCE_STATUS_TEXT[result.status] : "Sample shown on your Discord profile for 10 seconds.";
    } catch {
      discordTestMessage.value = "The test could not be sent.";
    }
  }
  //#endregion

  //#region Listening history
  const history = api.history;
  async function refreshHistorySummary() {
    try {
      historySummary.value = await history.getSummary();
    } catch {
      historySummary.value = null;
    }
  }
  const removeHistoryChanged = history.onChanged(() => {
    if (page.value === "lyrics") void refreshHistorySummary();
  });
  const historySummaryText = computed(() => {
    const summary = historySummary.value;
    if (!summary || !summary.plays) return "No plays recorded yet. A song counts after 30 seconds of listening.";
    const since = summary.firstPlayedAt ? new Date(summary.firstPlayedAt).toLocaleDateString() : "";
    const size = summary.bytes >= 1024 * 1024 ? `${(summary.bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(summary.bytes / 1024))} KB`;
    return `${summary.plays.toLocaleString()} plays${since ? ` since ${since}` : ""}, ${size} on this computer.`;
  });
  async function exportHistory(format: "csv" | "json") {
    historyMessage.value = "";
    try {
      if (await history.exportHistory(format)) historyMessage.value = `Exported as ${format.toUpperCase()}.`;
    } catch {
      historyMessage.value = "Export failed.";
    }
  }
  async function clearHistory() {
    historyMessage.value = "";
    try {
      if (await history.clear()) {
        historyMessage.value = "Listening history cleared.";
        await refreshHistorySummary();
      }
    } catch {
      historyMessage.value = "Could not clear the history.";
    }
  }
  //#endregion

  //#region Companions and plugins
  async function revokeCompanion(id: string) {
    try {
      // A newer pairing could have replaced this entry while Settings was open.
      if (!(await api.revokeCompanion(id))) await refreshCompanions();
    } catch {
      companionError.value = "Could not remove this pairing. Try again.";
    }
  }
  let companionRequest = 0;
  async function refreshCompanions() {
    const request = ++companionRequest;
    try {
      const list = safeStorageAvailable.value && companionServerEnabled.value ? await api.listCompanions() : [];
      if (request !== companionRequest) return;
      companions.value = list;
      companionError.value = "";
    } catch {
      if (request === companionRequest) companionError.value = "Could not read saved pairings. Reopen this page to retry.";
    }
  }
  const removeCompanionsChanged = api.onCompanionsChanged(() => {
    if (page.value === "streamDeck") void refreshCompanions();
  });
  watch([companionServerEnabled, safeStorageAvailable], () => {
    if (page.value === "streamDeck") void refreshCompanions();
  });
  async function refreshPlugins(): Promise<void> {
    try {
      const list = await api.listPlugins();
      plugins.value = Array.isArray(list) ? list : [];
    } catch {
      plugins.value = [];
    }
  }
  const pluginPermissionGranted = (pluginId: string, permission: string) => pluginPermissionGrants.value[pluginId]?.includes(permission) ?? false;
  function setPluginPermission(pluginId: string, permission: string, enabled: boolean) {
    const grants = { ...pluginPermissionGrants.value };
    const current = new Set(grants[pluginId] ?? []);
    if (enabled) current.add(permission);
    else current.delete(permission);
    grants[pluginId] = [...current];
    pluginPermissionGrants.value = grants;
    store.set("integrations.pluginPermissionGrants", grants);
    savedTick.value++;
  }
  //#endregion

  watch(
    () => connectStatus.value.state,
    state => {
      if (state === "signedIn" && page.value === "playback") void refreshDevices();
    }
  );

  /** Loads what a page shows that is not a setting ("all" while searching). */
  async function refreshPageData(target: PageId | "all") {
    const tasks: Promise<unknown>[] = [];
    if (target === "account" || target === "all") tasks.push(loadRedirectUri());
    if (target === "playback" || target === "all") tasks.push(refreshDevices());
    if (target === "lyrics" || target === "all") tasks.push(refreshHistorySummary());
    if (target === "streamDeck" || target === "all") tasks.push(refreshCompanions(), refreshPlugins());
    await Promise.all(tasks);
  }

  function dispose() {
    removeDiscordStatus();
    removeHistoryChanged();
    removeCompanionsChanged?.();
    clearTimeout(discordTestTimer);
    clearTimeout(copiedTimer);
    clearTimeout(maintenanceTimer);
  }

  const restartApplication = () => api.restartApplication();
  //#region Support tools (About)
  const maintenanceNote = ref("");
  let maintenanceTimer: ReturnType<typeof setTimeout> | undefined;
  const say = (text: string) => {
    maintenanceNote.value = text;
    clearTimeout(maintenanceTimer);
    maintenanceTimer = setTimeout(() => (maintenanceNote.value = ""), 6000);
  };
  const succeeded = (result: unknown) => (typeof result === "object" && result !== null ? (result as { ok?: boolean }).ok === true : result === true);
  async function openLogsFolder() {
    try {
      if (!succeeded(await api.maintenance.openLogsFolder())) say("The logs folder could not be opened.");
    } catch {
      say("The logs folder could not be opened.");
    }
  }
  async function exportDiagnostics() {
    try {
      say(succeeded(await api.maintenance.exportDiagnostics()) ? "Diagnostics saved. Tokens and your Client ID are not included." : "Nothing was saved.");
    } catch {
      say("Diagnostics could not be exported.");
    }
  }
  async function resetAllData() {
    try {
      // The main process asks for confirmation and restarts the app when the reset goes ahead.
      if (!succeeded(await api.maintenance.resetAllData())) say("Nothing was reset.");
    } catch {
      say("Spotlight could not reset its data.");
    }
  }
  //#endregion
  const { restartApplicationForUpdate, checkForUpdates, openRepository, openReleases } = api;

  return reactive({
    platform,
    appVersion,
    page,
    requiresRestart,
    savedTick,
    // General
    disableHardwareAcceleration,
    hideToTrayOnClose,
    showNotificationOnSongChange,
    startOnBoot,
    startMinimized,
    localTelemetryEnabled,
    // Appearance
    customCSSEnabled,
    customCSSPath,
    zoom,
    trayIconStyle,
    themePreset,
    artworkTint,
    compactMode,
    smallDisplayMode,
    setSmallDisplayMode,
    setCompactMode,
    setTheme,
    setCustomCSSFile,
    // Playback
    continueWhereYouLeftOff,
    continueWhereYouLeftOffPaused,
    enableSpeakerFill,
    progressInTaskbar,
    engineEnabled,
    engineDeviceName,
    engineDeviceNameValid,
    engineAutoActivate,
    engineStatus,
    engineStatusText: computed(() => describeEngineStatus(engineStatus.value)),
    widevineStatus,
    connectAutoTransfer,
    connectLaunchOfficialApp,
    connectMediaKeysEnabled,
    preferredDeviceId,
    devices,
    devicesLoaded,
    devicesLoading,
    devicesError,
    deviceRows,
    activeDevice,
    transferringTo,
    refreshDevices,
    transferTo,
    setPreferredDevice,
    openSpotifyApp,
    // Account
    connectClientId,
    connectClientIdValid,
    connectStatus,
    connectStatusText,
    isPremium,
    connectBusy,
    connectError,
    redirectUri,
    redirectCopied,
    connectSignIn,
    connectCancelSignIn,
    connectSignOut,
    copyRedirectUri,
    // Integrations
    safeStorageAvailable,
    companionServerEnabled,
    companionServerCORSWildcardEnabled,
    companionServerAuthWindowEnabled,
    companions,
    companionError,
    revokeCompanion,
    nowPlayingExportEnabled,
    pluginManagerEnabled,
    plugins,
    pluginPermissionGranted,
    setPluginPermission,
    discordPresenceEnabled,
    discordShowPlaybackButton,
    discordActivityDisplay,
    discordClientId,
    discordClientIdValid,
    discordShowPaused,
    discordStatus,
    discordStatusText,
    discordNeedsId,
    discordTestBusy,
    discordTestMessage,
    retryDiscordPresence,
    testDiscordPresence,
    listenBrainzEnabled,
    listenBrainzToken,
    hasListenBrainzToken,
    savingToken,
    tokenSaveFailed,
    saveListenBrainzToken,
    lastFmEnabled,
    lastFmUsername,
    hasLastFmSession,
    lastFmApiKey,
    hasLastFmApiSecret,
    lastFmApiKeyInput,
    lastFmApiSecretInput,
    lastFmBusy,
    lastFmMessage,
    lastFmCredentialsReady,
    saveLastFmCredentials,
    lastFmSignIn,
    lastFmCancelSignIn,
    forgetLastFmCredentials,
    lastFmSignOut,
    // Lyrics & stats
    lyricsEnabled,
    historyEnabled,
    historySummary,
    historySummaryText,
    historyMessage,
    exportHistory,
    clearHistory,
    sleepTimerFadeSeconds,
    ambientIdleMinutes,
    // Shortcuts
    shortcutValues,
    shortcutsVolumeDelta,
    shortcutFailed: (key: string) => !!(memory as Record<string, unknown>)[`shortcuts${key.charAt(0).toUpperCase()}${key.slice(1)}RegisterFailed`],
    // Updates
    updateState,
    restartApplication,
    restartApplicationForUpdate,
    checkForUpdates,
    openRepository,
    openReleases,
    maintenanceNote,
    openLogsFolder,
    exportDiagnostics,
    resetAllData,
    // Shared
    openHelp,
    settingsChanged,
    settingChangedRequiresRestart,
    refreshPageData,
    dispose
  });
}

export type SettingsState = Awaited<ReturnType<typeof createSettingsState>>;
export const SETTINGS_KEY: InjectionKey<SettingsState> = Symbol("settings");

export function useSettings(): SettingsState {
  const state = inject(SETTINGS_KEY);
  if (!state) throw new Error("Settings state is not provided");
  return state;
}
