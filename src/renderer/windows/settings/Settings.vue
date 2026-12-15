<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useMemoryState } from "../../memory-state";
import KeybindInput from "../../components/KeybindInput.vue";
import AppSetting from "../../components/AppSetting.vue";
import { ThemePreset, TrayIconStyle, type AudioOutputDevice, type HelpLinkId } from "~shared/store/schema";
import { describeEngineStatus, ENGINE_DEFAULT_DEVICE_NAME } from "~shared/engine";
import { describePlaybackDevice, sortPlaybackDevices } from "~shared/small-display";
import type { CompanionSummary } from "~shared/integrations/companion-server/types";
import type { PlaybackDevice } from "~shared/playback";
import { DISCORD_PRESENCE_STATUS_TEXT, type DiscordPresenceStatus } from "~shared/integrations/discord";
import type { HistorySummary } from "~shared/history";
import logo from "~assets/icons/spotlight.png";

declare const SPOTLIGHT_GIT_COMMIT_HASH: string;
declare const SPOTLIGHT_GIT_BRANCH: string;

const appCommitHash = SPOTLIGHT_GIT_COMMIT_HASH.substring(0, 7);
const appBranch = SPOTLIGHT_GIT_BRANCH;

const isDarwin = window.spotlight.isDarwin;
const isLinux = window.spotlight.isLinux;
const isWindows = window.spotlight.isWindows;
const store = window.spotlight.store;
const memory = useMemoryState();
const safeStorageAvailable = computed(() => memory.safeStorageAvailable ?? false);
const updateState = computed(() => memory.updateState);
const busyUpdates = {
  checking: "Checking for updates…",
  downloading: "Downloading update…",
  restarting: "Restarting to install…"
};
const updateProgress = computed(() => {
  const state = updateState.value;
  return state === "checking" || state === "downloading" || state === "restarting" ? busyUpdates[state] : "";
});

const [
  appVersion,
  general,
  appearance,
  playback,
  engine,
  audio,
  connect,
  integrations,
  shortcuts,
  lyricsSettings,
  historySettings,
  sleepTimerSettings,
  ambientSettings
] = await Promise.all([
  window.spotlight.getAppVersion(),
  store.get("general"),
  store.get("appearance"),
  store.get("playback"),
  store.get("engine"),
  store.get("audio"),
  store.get("connect"),
  store.get("integrations"),
  store.get("shortcuts"),
  store.get("lyrics"),
  store.get("history"),
  store.get("sleepTimer"),
  store.get("ambient")
]);

enum Tab {
  General = 1,
  Appearance = 2,
  Playback = 3,
  Connect = 4,
  Audio = 5,
  Integrations = 6,
  Shortcuts = 7,
  Features = 8,
  About = 99
}

const tabs: Array<{ id: Tab; label: string; icon: string }> = [
  { id: Tab.General, label: "General", icon: "settings_applications" },
  { id: Tab.Appearance, label: "Appearance", icon: "brush" },
  { id: Tab.Connect, label: "Spotify account", icon: "account_circle" },
  { id: Tab.Playback, label: "Playback", icon: "music_note" },
  { id: Tab.Audio, label: "Audio", icon: "speaker" },
  { id: Tab.Features, label: "Lyrics & stats", icon: "auto_awesome" },
  { id: Tab.Integrations, label: "Integrations", icon: "wifi_tethering" },
  { id: Tab.Shortcuts, label: "Shortcuts", icon: "keyboard" }
];

const currentTab = ref<Tab>(Tab.General);
const settingsSearch = ref("");
const searching = computed(() => settingsSearch.value.trim() !== "");
const showTab = (tab: Tab) => currentTab.value === tab || searching.value;
const tabMeta: Record<Tab, { title: string; description: string }> = {
  [Tab.General]: { title: "General", description: "Startup, tray, resume and desktop behaviour." },
  [Tab.Appearance]: { title: "Appearance", description: "Themes, mini-player and Small Display." },
  [Tab.Playback]: { title: "Playback", description: "The built-in player and where Spotlight plays." },
  [Tab.Connect]: { title: "Spotify account", description: "Your Spotify developer Client ID and sign-in." },
  [Tab.Audio]: { title: "Audio", description: "Output device, sound quality and system-wide EQ." },
  [Tab.Integrations]: { title: "Integrations", description: "Stream Deck, Discord, scrobbling, OBS and notifications." },
  [Tab.Shortcuts]: { title: "Keyboard shortcuts", description: "Keep the music moving from anywhere." },
  [Tab.Features]: { title: "Lyrics & stats", description: "Synced lyrics, listening history, sleep timer and ambient mode." },
  [Tab.About]: { title: "About", description: "Version details and application updates." }
};
const requiresRestart = ref(false);
const disableHardwareAcceleration = ref<boolean>(general.disableHardwareAcceleration);
const hideToTrayOnClose = ref<boolean>(general.hideToTrayOnClose);
const showNotificationOnSongChange = ref<boolean>(general.showNotificationOnSongChange);
const startOnBoot = ref<boolean>(general.startOnBoot);
const startMinimized = ref<boolean>(general.startMinimized);

const customCSSEnabled = ref<boolean>(appearance.customCSSEnabled);
const customCSSPath = ref<string>(appearance.customCSSPath);
const zoom = ref<number>(appearance.zoom);
const trayIconStyle = ref<number>(appearance.trayIconStyle);
const themePreset = ref<number>(appearance.themePreset ?? ThemePreset.Midnight);
const artworkTint = ref<boolean>(appearance.artworkTint ?? true);
const compactMode = ref<boolean>(appearance.compactMode ?? false);
const smallDisplayMode = ref<boolean>(appearance.smallDisplayMode ?? false);
function changeSmallDisplayMode() {
  if (smallDisplayMode.value) compactMode.value = false;
  void settingsChanged();
}
function changeCompactMode() {
  if (compactMode.value) smallDisplayMode.value = false;
  void settingsChanged();
}

const continueWhereYouLeftOff = ref<boolean>(playback.continueWhereYouLeftOff);
const continueWhereYouLeftOffPaused = ref<boolean>(playback.continueWhereYouLeftOffPaused);
const enableSpeakerFill = ref<boolean>(playback.enableSpeakerFill);
const progressInTaskbar = ref<boolean>(playback.progressInTaskbar);
const engineEnabled = ref<boolean>(engine?.enabled ?? true);
const engineDeviceName = ref<string>(engine?.deviceName ?? ENGINE_DEFAULT_DEVICE_NAME);
const engineAutoActivate = ref<boolean>(engine?.autoActivate ?? true);
const engineStatus = computed(() => memory.engineStatus);
const engineStatusText = computed(() => describeEngineStatus(engineStatus.value));
const audioOutputDeviceId = ref<string | null>(audio?.outputDeviceId ?? null);
const widevineStatus = computed(() => memory.widevineStatus);

const connectClientId = ref<string>(connect.clientId ?? "");
const connectClientIdValid = computed(() => /^[A-Za-z0-9]{0,64}$/.test(connectClientId.value.trim()));
const connectAutoTransfer = ref<boolean>(connect.autoTransfer ?? true);
const connectLaunchOfficialApp = ref<boolean>(connect.launchOfficialApp ?? false);
const preferredDeviceId = ref<string | null>(connect.preferredDeviceId ?? null);
const hasRefreshToken = ref<boolean>(!!connect.hasRefreshToken);
const connectStatus = computed(() => memory.connectStatus ?? { state: hasRefreshToken.value ? ("signedIn" as const) : ("signedOut" as const) });
const connectBusy = ref(false);
const connectError = ref("");
const redirectUri = ref("");
const redirectCopied = ref(false);
const devices = ref<PlaybackDevice[]>([]);
const devicesLoading = ref(false);
const devicesError = ref("");
const transferringTo = ref<string | null>(null);

const companionServerEnabled = ref<boolean>(integrations.companionServerEnabled);
const companions = ref<CompanionSummary[]>([]);
const companionError = ref("");
const companionServerCORSWildcardEnabled = ref<boolean>(integrations.companionServerCORSWildcardEnabled);
const discordPresenceEnabled = ref<boolean>(integrations.discordPresenceEnabled);
const discordShowPlaybackButton = ref<boolean>(integrations.discordShowPlaybackButton ?? true);
const discordActivityDisplay = ref<number>(integrations.discordActivityDisplay ?? 1);
const discordClientId = ref<string>(integrations.discordClientId ?? "");
const discordShowPaused = ref<boolean>(integrations.discordShowPaused ?? false);
const discordStatus = ref<DiscordPresenceStatus>(discordPresenceEnabled.value ? "connecting" : "disabled");
const discordStatusText = computed(() => DISCORD_PRESENCE_STATUS_TEXT[discordStatus.value] ?? "");
const discordNeedsId = computed(() => discordStatus.value === "no-client-id" || discordStatus.value === "invalid-client-id");
const discordTestBusy = ref(false);
const discordTestMessage = ref("");
const discordClientIdValid = computed(() => /^(?:\d{17,20})?$/.test(discordClientId.value.trim()));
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

const lyricsEnabled = ref<boolean>(lyricsSettings?.enabled === true);
const historyEnabled = ref<boolean>(historySettings?.enabled !== false);
const sleepTimerFadeSeconds = ref<number>(sleepTimerSettings?.fadeSeconds ?? 30);
const ambientIdleMinutes = ref<number>(ambientSettings?.idleMinutes ?? 10);
const historySummary = ref<HistorySummary | null>(null);
const historyMessage = ref("");
const paletteShortcut = window.spotlight.isDarwin ? "⌘K" : "Ctrl+K";

const shortcutPlayPause = ref<string>(shortcuts.playPause);
const shortcutNext = ref<string>(shortcuts.next);
const shortcutPrevious = ref<string>(shortcuts.previous);
const shortcutToggleLike = ref<string>(shortcuts.toggleLike ?? "");
const shortcutRepeat = ref<string>(shortcuts.repeat ?? "");
const shortcutVolumeUp = ref<string>(shortcuts.volumeUp);
const shortcutVolumeDown = ref<string>(shortcuts.volumeDown);
const shortcutsVolumeDelta = ref<number>(shortcuts.volumeDelta ?? 10);
const shortcutShuffle = ref<string>(shortcuts.shuffle ?? "");
const shortcutNavigateBack = ref<string>(shortcuts.navigateBack ?? "");
const shortcutNavigateForward = ref<string>(shortcuts.navigateForward ?? "");

store.onDidAnyChange(newState => {
  disableHardwareAcceleration.value = newState.general.disableHardwareAcceleration;
  hideToTrayOnClose.value = newState.general.hideToTrayOnClose;
  showNotificationOnSongChange.value = newState.general.showNotificationOnSongChange;
  startOnBoot.value = newState.general.startOnBoot;
  startMinimized.value = newState.general.startMinimized;

  customCSSEnabled.value = newState.appearance.customCSSEnabled;
  customCSSPath.value = newState.appearance.customCSSPath;
  zoom.value = newState.appearance.zoom;
  trayIconStyle.value = newState.appearance.trayIconStyle;
  themePreset.value = newState.appearance.themePreset ?? ThemePreset.Midnight;
  artworkTint.value = newState.appearance.artworkTint ?? true;
  compactMode.value = newState.appearance.compactMode ?? false;
  smallDisplayMode.value = newState.appearance.smallDisplayMode ?? false;

  continueWhereYouLeftOff.value = newState.playback.continueWhereYouLeftOff;
  continueWhereYouLeftOffPaused.value = newState.playback.continueWhereYouLeftOffPaused;
  enableSpeakerFill.value = newState.playback.enableSpeakerFill;
  progressInTaskbar.value = newState.playback.progressInTaskbar;
  audioOutputDeviceId.value = newState.audio?.outputDeviceId ?? null;
  engineEnabled.value = newState.engine?.enabled ?? true;
  engineDeviceName.value = newState.engine?.deviceName ?? ENGINE_DEFAULT_DEVICE_NAME;
  engineAutoActivate.value = newState.engine?.autoActivate ?? true;

  connectClientId.value = newState.connect.clientId ?? "";
  connectAutoTransfer.value = newState.connect.autoTransfer ?? true;
  connectLaunchOfficialApp.value = newState.connect.launchOfficialApp ?? false;
  preferredDeviceId.value = newState.connect.preferredDeviceId ?? null;
  hasRefreshToken.value = !!newState.connect.hasRefreshToken;

  companionServerEnabled.value = newState.integrations.companionServerEnabled;
  hasListenBrainzToken.value = newState.integrations.hasListenBrainzToken;
  companionServerCORSWildcardEnabled.value = newState.integrations.companionServerCORSWildcardEnabled;
  discordPresenceEnabled.value = newState.integrations.discordPresenceEnabled;
  discordShowPlaybackButton.value = newState.integrations.discordShowPlaybackButton ?? true;
  discordActivityDisplay.value = newState.integrations.discordActivityDisplay ?? 1;
  discordClientId.value = newState.integrations.discordClientId ?? "";
  discordShowPaused.value = newState.integrations.discordShowPaused ?? false;
  connectMediaKeysEnabled.value = newState.integrations.connectMediaKeysEnabled ?? false;
  nowPlayingExportEnabled.value = newState.integrations.nowPlayingExportEnabled ?? false;
  listenBrainzEnabled.value = newState.integrations.listenBrainzEnabled ?? false;
  lastFmEnabled.value = newState.integrations.lastFmEnabled ?? false;
  lastFmUsername.value = newState.integrations.lastFmUsername ?? "";
  hasLastFmSession.value = !!newState.integrations.hasLastFmSession;
  hasLastFmApiSecret.value = !!newState.integrations.hasLastFmApiSecret;
  if (lastFmApiKey.value !== (newState.integrations.lastFmApiKey ?? "")) {
    lastFmApiKey.value = newState.integrations.lastFmApiKey ?? "";
    lastFmApiKeyInput.value = lastFmApiKey.value;
  }
  pluginManagerEnabled.value = newState.integrations.pluginManagerEnabled ?? false;
  localTelemetryEnabled.value = newState.integrations.localTelemetryEnabled ?? false;
  pluginPermissionGrants.value = newState.integrations.pluginPermissionGrants ?? {};

  lyricsEnabled.value = newState.lyrics?.enabled === true;
  historyEnabled.value = newState.history?.enabled !== false;
  sleepTimerFadeSeconds.value = newState.sleepTimer?.fadeSeconds ?? 30;
  ambientIdleMinutes.value = newState.ambient?.idleMinutes ?? 10;

  shortcutPlayPause.value = newState.shortcuts.playPause;
  shortcutNext.value = newState.shortcuts.next;
  shortcutPrevious.value = newState.shortcuts.previous;
  shortcutToggleLike.value = newState.shortcuts.toggleLike ?? "";
  shortcutRepeat.value = newState.shortcuts.repeat ?? "";
  shortcutVolumeUp.value = newState.shortcuts.volumeUp;
  shortcutVolumeDown.value = newState.shortcuts.volumeDown;
  shortcutsVolumeDelta.value = newState.shortcuts.volumeDelta ?? 10;
  shortcutShuffle.value = newState.shortcuts.shuffle ?? "";
  shortcutNavigateBack.value = newState.shortcuts.navigateBack ?? "";
  shortcutNavigateForward.value = newState.shortcuts.navigateForward ?? "";
});

const companionServerAuthWindowEnabled = computed({
  get: () => memory.companionServerAuthWindowEnabled ?? false,
  set: value => window.spotlight.memoryStore.set("companionServerAuthWindowEnabled", value)
});

async function settingsChanged() {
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
      // Invalid names are ignored by the main process as well.
      ...(engineDeviceName.value.trim() ? { deviceName: engineDeviceName.value.trim() } : {}),
      autoActivate: engineAutoActivate.value
    },
    connect: {
      // Invalid input is ignored by the main process as well; only send what would be accepted.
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
    shortcuts: {
      playPause: shortcutPlayPause.value,
      next: shortcutNext.value,
      previous: shortcutPrevious.value,
      toggleLike: shortcutToggleLike.value,
      repeat: shortcutRepeat.value,
      volumeUp: shortcutVolumeUp.value,
      volumeDown: shortcutVolumeDown.value,
      volumeDelta: shortcutsVolumeDelta.value,
      shuffle: shortcutShuffle.value,
      navigateBack: shortcutNavigateBack.value,
      navigateForward: shortcutNavigateForward.value
    }
  });
}

function openHelp(id: HelpLinkId) {
  window.spotlight.openHelpLink(id);
}

//#region Spotify Connect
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

async function connectSignIn() {
  if (connectBusy.value || !connectClientId.value.trim() || !connectClientIdValid.value) return;
  connectBusy.value = true;
  connectError.value = "";
  try {
    if (!(await window.spotlight.connect.signIn())) connectError.value = "Sign-in did not complete. Check the Client ID and redirect URI, then try again.";
    else void refreshDevices();
  } catch {
    connectError.value = "Sign-in did not complete. Try again.";
  } finally {
    connectBusy.value = false;
  }
}

function connectCancelSignIn() {
  void window.spotlight.connect.cancelSignIn();
}

async function connectSignOut() {
  if (connectBusy.value) return;
  connectBusy.value = true;
  connectError.value = "";
  try {
    if (!(await window.spotlight.connect.signOut())) connectError.value = "Could not disconnect. Try again.";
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
    const uri = await window.spotlight.getRedirectUri();
    if (typeof uri === "string") redirectUri.value = uri;
  } catch {
    // Shown as unavailable.
  }
}

async function copyRedirectUri() {
  try {
    redirectCopied.value = !!(await window.spotlight.copyRedirectUri());
  } catch {
    redirectCopied.value = false;
  }
  if (redirectCopied.value) setTimeout(() => (redirectCopied.value = false), 2000);
}

let deviceRequest = 0;
async function refreshDevices() {
  const request = ++deviceRequest;
  devicesLoading.value = true;
  try {
    const list = await window.spotlight.listDevices();
    if (request !== deviceRequest) return;
    devices.value = Array.isArray(list) ? list : [];
    devicesError.value = "";
  } catch {
    if (request === deviceRequest) devicesError.value = "Could not load devices. Check that you are connected.";
  } finally {
    if (request === deviceRequest) devicesLoading.value = false;
  }
}

async function transferTo(device: PlaybackDevice) {
  if (transferringTo.value || device.restricted) return;
  transferringTo.value = device.id;
  devicesError.value = "";
  try {
    if (!(await window.spotlight.transferPlayback(device.id, true))) devicesError.value = `Could not move playback to ${device.name}.`;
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
}

const deviceRows = computed(() => sortPlaybackDevices(devices.value).map(device => ({ device, row: describePlaybackDevice(device) })));
const premiumText = "The built-in player needs Spotify Premium. You can still choose another device, but Spotify only allows playback control with Premium.";

async function openSpotifyApp() {
  try {
    if (!(await window.spotlight.openSpotifyApp())) devicesError.value = "Could not open the Spotify app. Is it installed?";
  } catch {
    devicesError.value = "Could not open the Spotify app. Is it installed?";
  }
}
//#endregion

//#region Audio output (built-in engine)
const audioOutputs = ref<AudioOutputDevice[]>([]);
const audioOutputsAvailable = ref(false);
const audioOutputsLoading = ref(false);
const savedOutputMissing = computed(() => !!audioOutputDeviceId.value && !audioOutputs.value.some(device => device.deviceId === audioOutputDeviceId.value));

let audioRequest = 0;
async function refreshAudioOutputs() {
  const request = ++audioRequest;
  audioOutputsLoading.value = true;
  try {
    const result = await window.spotlight.listAudioOutputs();
    if (request !== audioRequest) return;
    audioOutputsAvailable.value = !!result?.available;
    audioOutputs.value = Array.isArray(result?.devices) ? result.devices : [];
  } catch {
    if (request === audioRequest) audioOutputsAvailable.value = false;
  } finally {
    if (request === audioRequest) audioOutputsLoading.value = false;
  }
}

function changeAudioOutput(event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  audioOutputDeviceId.value = value || null;
  store.set("audio.outputDeviceId", audioOutputDeviceId.value);
}
//#endregion

//#region Scrobbling
async function saveListenBrainzToken(value: string | null) {
  if (savingToken.value || !safeStorageAvailable.value || value === "") return;
  savingToken.value = true;
  try {
    const saved = await window.spotlight.setListenBrainzToken(value);
    tokenSaveFailed.value = !saved;
    if (saved) {
      listenBrainzToken.value = "";
      hasListenBrainzToken.value = value !== null;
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
    const saved = await window.spotlight.lastFm.setCredentials(apiKey, apiSecret);
    lastFmMessage.value = saved ? "" : "Could not save the Last.fm credentials.";
    if (saved) lastFmApiSecretInput.value = "";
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
    const result = await window.spotlight.lastFm.signIn();
    lastFmMessage.value = result?.ok === true ? "" : (lastFmErrors[result && "error" in result ? result.error : "failed"] ?? lastFmErrors.failed);
  } catch {
    lastFmMessage.value = lastFmErrors.failed;
  } finally {
    lastFmBusy.value = false;
  }
}

function lastFmCancelSignIn() {
  window.spotlight.lastFm.cancelSignIn();
}

async function forgetLastFmCredentials() {
  if (lastFmBusy.value) return;
  lastFmBusy.value = true;
  try {
    if (await window.spotlight.lastFm.setCredentials(null)) {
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
    if (!(await window.spotlight.lastFm.signOut())) lastFmMessage.value = "Could not disconnect Last.fm.";
  } catch {
    lastFmMessage.value = "Could not disconnect Last.fm.";
  } finally {
    lastFmBusy.value = false;
  }
}
//#endregion

watch(settingsSearch, async query => {
  if (query.trim()) void refreshTabData("all");
  await nextTick();
  const normalized = query.trim().toLowerCase();
  document.querySelectorAll<HTMLElement>(".content .app-setting").forEach(setting => {
    setting.style.display = !normalized || setting.textContent?.toLowerCase().includes(normalized) ? "" : "none";
  });
});

async function settingChangedRequiresRestart() {
  requiresRestart.value = true;
  settingsChanged();
}

async function settingChangedFile(event: Event) {
  const target = event.target as HTMLInputElement;

  const setting = target.dataset.setting;
  if (!setting) {
    throw new Error("No setting specified in File Input");
  }

  store.set(setting, target.files.length > 0 ? window.spotlight.getTrueFilePath(target.files[0]) : null);

  target.value = null;
}

//#region Discord
const discord = window.spotlight.discord;
const removeDiscordStatus = discord.onStatusChanged(status => (discordStatus.value = status));
void discord
  .getStatus()
  .then(status => status && (discordStatus.value = status))
  .catch((): void => undefined);
let discordTestTimer: ReturnType<typeof setTimeout> | undefined;
function retryDiscordPresence() {
  discord.retry();
}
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
const history = window.spotlight.history;
async function refreshHistorySummary() {
  try {
    historySummary.value = await history.getSummary();
  } catch {
    historySummary.value = null;
  }
}
const removeHistoryChanged = history.onChanged(() => {
  if (showTab(Tab.Features)) void refreshHistorySummary();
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

onBeforeUnmount(() => {
  removeDiscordStatus();
  removeHistoryChanged();
  if (discordTestTimer) clearTimeout(discordTestTimer);
});

async function deleteCompanionAuthToken(id: string) {
  try {
    // A newer pairing could have replaced this entry while Settings was open.
    if (!(await window.spotlight.revokeCompanion(id))) await refreshCompanions();
  } catch {
    companionError.value = "Could not remove this pairing. Try again.";
  }
}

function removeCustomCSSPath() {
  store.set("appearance.customCSSPath", null);
}

let companionRequest = 0;
async function refreshCompanions() {
  const request = ++companionRequest;
  try {
    const list = safeStorageAvailable.value && companionServerEnabled.value ? await window.spotlight.listCompanions() : [];
    if (request !== companionRequest) return;
    companions.value = list;
    companionError.value = "";
  } catch {
    if (request === companionRequest) companionError.value = "Could not read saved pairings. Reopen Integrations to retry.";
  }
}

window.spotlight.onCompanionsChanged(() => {
  if (showTab(Tab.Integrations)) void refreshCompanions();
});
watch([companionServerEnabled, safeStorageAvailable], () => {
  if (showTab(Tab.Integrations)) void refreshCompanions();
});
watch(
  () => connectStatus.value.state,
  state => {
    if (state === "signedIn" && showTab(Tab.Playback)) void refreshDevices();
  }
);

async function refreshTabData(tab: Tab | "all") {
  const tasks: Promise<unknown>[] = [];
  if (tab === Tab.Connect || tab === "all") tasks.push(loadRedirectUri());
  if (tab === Tab.Playback || tab === "all") tasks.push(refreshDevices());
  if (tab === Tab.Audio || tab === "all") tasks.push(refreshAudioOutputs());
  if (tab === Tab.Features || tab === "all") tasks.push(refreshHistorySummary());
  if (tab === Tab.Integrations || tab === "all") {
    tasks.push(refreshCompanions());
    tasks.push(refreshPlugins());
  }
  await Promise.all(tasks);
}

async function refreshPlugins(): Promise<void> {
  try {
    const list = await window.spotlight.listPlugins();
    plugins.value = Array.isArray(list) ? list : [];
  } catch {
    plugins.value = [];
  }
}

async function changeTab(newTab: Tab) {
  currentTab.value = newTab;
  await refreshTabData(newTab);
}

function pluginPermissionGranted(pluginId: string, permission: string) {
  return pluginPermissionGrants.value[pluginId]?.includes(permission) ?? false;
}

function setPluginPermission(pluginId: string, permission: string, enabled: boolean) {
  const grants = { ...pluginPermissionGrants.value };
  const current = new Set(grants[pluginId] ?? []);
  if (enabled) current.add(permission);
  else current.delete(permission);
  grants[pluginId] = [...current];
  pluginPermissionGrants.value = grants;
  store.set("integrations.pluginPermissionGrants", grants);
}

function handlePluginPermission(event: Event, pluginId: string, permission: string) {
  setPluginPermission(pluginId, permission, (event.target as HTMLInputElement).checked);
}

function restartApplication() {
  window.spotlight.restartApplication();
}

const { restartApplicationForUpdate, checkForUpdates, openRepository, openReleases } = window.spotlight;
</script>

<template>
  <div class="settings-container">
    <div class="content-container">
      <ul class="sidebar">
        <li class="brand" aria-hidden="true"><img class="brand-mark" :src="logo" alt="" /><span>Spotlight Desktop</span></li>
        <li v-for="tab in tabs" :key="tab.id">
          <button :class="{ active: currentTab === tab.id }" @click="changeTab(tab.id)">
            <span class="material-symbols-outlined">{{ tab.icon }}</span>{{ tab.label }}
          </button>
        </li>
        <li class="push"></li>
        <li>
          <button :class="{ active: currentTab === Tab.About }" @click="changeTab(Tab.About)"><span class="material-symbols-outlined">info</span>About</button>
        </li>
      </ul>
      <div class="content">
        <div class="settings-search">
          <span class="material-symbols-outlined">search</span>
          <input v-model="settingsSearch" type="search" placeholder="Search settings" aria-label="Search settings" />
        </div>
        <header v-if="currentTab !== Tab.About" class="page-heading">
          <h1>{{ tabMeta[currentTab].title }}</h1>
          <p>{{ tabMeta[currentTab].description }}</p>
        </header>
        <div v-if="requiresRestart" class="restart-banner">
          <p class="message"><span class="material-symbols-outlined">autorenew</span> Restart app to apply changes</p>
          <button class="restart-button" @click="restartApplication">Restart</button>
        </div>

        <!-- General -->
        <div v-if="showTab(Tab.General)" class="settings-section general-tab">
          <AppSetting
            v-if="!isDarwin"
            v-model="hideToTrayOnClose"
            type="checkbox"
            name="Keep playing in the tray"
            description="Closing the window keeps your music running in the background."
            @change="settingsChanged"
          />
          <AppSetting v-model="startOnBoot" type="checkbox" name="Start with your computer" @change="settingsChanged" />
          <AppSetting
            v-model="startMinimized"
            type="checkbox"
            name="Start minimized"
            description="Launch quietly without opening the player window."
            @change="settingsChanged"
          />
          <AppSetting
            v-model="continueWhereYouLeftOff"
            name="Resume your session"
            description="Reopen the last track and playlist where you left off."
            type="checkbox"
            @change="settingsChanged"
          />
          <AppSetting
            v-if="continueWhereYouLeftOff"
            v-model="continueWhereYouLeftOffPaused"
            type="checkbox"
            indented
            name="Stay paused on launch"
            description="Restore the track without starting playback."
            @change="settingsChanged"
          />
          <AppSetting
            v-model="disableHardwareAcceleration"
            type="checkbox"
            restart-required
            name="Disable hardware acceleration"
            description="Use software rendering only when graphics problems occur. This may reduce performance."
            @change="settingChangedRequiresRestart"
          />
        </div>

        <!-- Appearance -->
        <div v-if="showTab(Tab.Appearance)" class="settings-section appearance-tab">
          <AppSetting
            v-model="themePreset"
            :options-map="{
              [ThemePreset.Midnight]: 'Midnight',
              [ThemePreset.Graphite]: 'Graphite',
              [ThemePreset.Aurora]: 'Aurora',
              [ThemePreset.Daylight]: 'Daylight'
            }"
            type="select"
            name="Theme"
            description="Colour palette for the player, mini-player and Small Display."
            @change="settingsChanged"
          />
          <AppSetting
            v-model="artworkTint"
            type="checkbox"
            name="Tint with album artwork"
            description="Blend colours from the current artwork into the player background."
            @change="settingsChanged"
          />
          <AppSetting
            v-model="compactMode"
            type="checkbox"
            name="Compact mini-player"
            description="Keep a small always-on-top player focused on the current track and controls."
            @change="changeCompactMode"
          />
          <AppSetting
            v-model="smallDisplayMode"
            type="checkbox"
            name="Small display mode"
            description="A touch-friendly layout for Echo Show, spacedesk and small secondary screens, with Now Playing, Up Next, Browse and Search. Also available from the tablet button in the title bar."
            @change="changeSmallDisplayMode"
          />
          <AppSetting
            v-model="customCSSEnabled"
            type="checkbox"
            name="Custom CSS"
            description="Apply your own stylesheet to Spotlight's main window."
            @change="settingsChanged"
          />
          <AppSetting
            v-if="customCSSEnabled"
            v-model="customCSSPath"
            type="file"
            indented
            bind-setting="appearance.customCSSPath"
            name="Custom CSS file path"
            @file-change="settingChangedFile"
            @clear="removeCustomCSSPath"
          />
          <AppSetting v-model="zoom" type="range" max="200" min="50" step="10" name="Interface scale (%)" @change="settingsChanged" />
          <AppSetting
            v-if="isLinux"
            v-model="trayIconStyle"
            :options-map="{ [TrayIconStyle.Auto]: 'Auto', [TrayIconStyle.White]: 'White', [TrayIconStyle.Black]: 'Black' }"
            type="select"
            name="Tray icon style"
            @change="settingsChanged"
          />
        </div>

        <!-- Playback -->
        <div v-if="showTab(Tab.Playback)" class="settings-section playback-tab">
          <AppSetting
            v-model="engineEnabled"
            type="checkbox"
            name="Built-in player"
            description="Spotlight plays music itself as a Spotify Connect device on this computer (Spotify Premium required). Turn off to only control other devices."
            @change="settingsChanged"
          />
          <AppSetting
            v-if="engineEnabled"
            v-model="engineDeviceName"
            type="text"
            indented
            name="Device name"
            description="How Spotlight appears in Spotify's device list (1-64 characters)."
            @change="settingsChanged"
          />
          <AppSetting
            v-if="engineEnabled"
            v-model="engineAutoActivate"
            type="checkbox"
            indented
            name="Play here when nothing is playing"
            description="Pressing play with no active device starts the built-in player. Pick another device any time to play there instead."
            @change="settingsChanged"
          />
          <div v-if="engineEnabled && engineStatus" :class="['inline-note', engineStatus.state === 'ready' ? 'ok' : 'warning']" role="status">
            <span class="material-symbols-outlined">{{ engineStatus.state === "ready" ? "verified" : "info" }}</span>
            <span>{{ engineStatus.state === "error" && engineStatus.error === "account" ? premiumText : engineStatusText }}</span>
            <a v-if="engineStatus.state === 'needsConsent'" href="#" @click.prevent="connectSignIn">Sign in again</a>
            <a v-else-if="engineStatus.state === 'signedOut'" href="#" @click.prevent="changeTab(Tab.Connect)">Connect your account</a>
          </div>
          <div v-if="engineEnabled && widevineStatus && widevineStatus.state !== 'ready'" class="inline-note warning" role="status">
            <span class="material-symbols-outlined">shield</span>
            <span v-if="widevineStatus.state === 'pending'">Preparing protected playback (Widevine)…</span>
            <span v-else>Protected playback is unavailable{{ widevineStatus.message ? ": " + widevineStatus.message : "." }}</span>
          </div>
          <AppSetting
            type="custom"
            flex-column
            name="Default device"
            description="Where Play starts when nothing is playing. Star a device to make it the default; without one, Spotlight uses the built-in player."
          >
            <div class="field-row">
              <button type="button" :disabled="devicesLoading" @click="refreshDevices">
                <span class="material-symbols-outlined">refresh</span>{{ devicesLoading ? "Refreshing…" : "Refresh" }}
              </button>
              <button v-if="preferredDeviceId" type="button" @click="setPreferredDevice(null)">
                <span class="material-symbols-outlined">star_outline</span>Clear default device
              </button>
              <button type="button" @click="openSpotifyApp"><span class="material-symbols-outlined">open_in_new</span>Open Spotify app</button>
            </div>
            <p v-if="connectStatus.state !== 'signedIn'" class="muted">Connect your Spotify account to see your devices.</p>
            <p v-else-if="!devicesLoading && devices.length === 0" class="muted">
              No devices found. The built-in player appears here once it is running; open Spotify on another device to see it too.
            </p>
            <ul v-if="devices.length" class="device-list">
              <li v-for="{ device, row } in deviceRows" :key="device.id" :class="{ active: device.active, engine: device.isEngine }">
                <span class="material-symbols-outlined device-icon">{{ row.icon }}</span>
                <span class="device-name">
                  <b
                    >{{ row.name }}<span v-if="row.tag" class="device-tag">{{ row.tag }}</span></b
                  >
                  <small>{{ row.detail }}</small>
                </span>
                <button
                  type="button"
                  :aria-label="(preferredDeviceId === device.id ? 'Default device: ' : 'Make default: ') + device.name"
                  :title="preferredDeviceId === device.id ? 'Default device' : 'Make default'"
                  @click="setPreferredDevice(device)"
                >
                  <span class="material-symbols-outlined">{{ preferredDeviceId === device.id ? "star" : "star_outline" }}</span>
                </button>
                <button type="button" :disabled="device.active || device.restricted || !!transferringTo" @click="transferTo(device)">
                  <span class="material-symbols-outlined">play_circle</span>{{ transferringTo === device.id ? "Moving…" : "Play here" }}
                </button>
              </li>
            </ul>
            <p v-if="devicesError" class="field-error" role="alert">{{ devicesError }}</p>
          </AppSetting>
          <AppSetting
            v-model="connectAutoTransfer"
            type="checkbox"
            name="Start playback automatically"
            description="When nothing is playing anywhere, Play sends playback to your default device (or the built-in player)."
            @change="settingsChanged"
          />
          <AppSetting
            v-if="!engineEnabled"
            v-model="connectLaunchOfficialApp"
            type="checkbox"
            name="Open the Spotify app automatically"
            description="With the built-in player off, start the official Spotify app when no device is available."
            @change="settingsChanged"
          />
          <AppSetting
            v-model="connectMediaKeysEnabled"
            type="checkbox"
            name="Media keys for other devices"
            description="Let media keys control a phone or speaker. Not needed for the built-in player, and leave it off while the official app runs on this computer (it answers media keys itself)."
            @change="settingsChanged"
          />
          <AppSetting
            v-model="progressInTaskbar"
            type="checkbox"
            name="Show track progress on taskbar"
            description="See playback progress without bringing the app forward."
            @change="settingsChanged"
          />
          <AppSetting
            v-model="enableSpeakerFill"
            type="checkbox"
            restart-required
            name="Speaker fill"
            description="Use a wider channel mix for multi-speaker setups (built-in player)."
            @change="settingChangedRequiresRestart"
          />
        </div>

        <!-- Spotify account -->
        <div v-if="showTab(Tab.Connect)" class="settings-section connect-tab">
          <div class="info-card">
            <span class="material-symbols-outlined">key</span>
            <div>
              <strong>One-time setup: your own Spotify Client ID</strong>
              <ol class="steps">
                <li>
                  Open the <a href="#" @click.prevent="openHelp('spotifyDeveloperDashboard')">Spotify developer dashboard</a> and sign in with your Spotify
                  account.
                </li>
                <li>Choose <b>Create app</b>. Any name and description will do, for example "Spotlight Desktop".</li>
                <li>
                  Add this <b>Redirect URI</b> exactly:
                  <span class="redirect-uri">
                    <code>{{ redirectUri || "unavailable" }}</code>
                    <button type="button" class="small-button" :disabled="!redirectUri" @click="copyRedirectUri">
                      <span class="material-symbols-outlined">{{ redirectCopied ? "check" : "content_copy" }}</span>{{ redirectCopied ? "Copied" : "Copy" }}
                    </button>
                  </span>
                </li>
                <li>Under <b>Which API/SDKs are you planning to use?</b> tick <b>Web API</b> and <b>Web Playback SDK</b>, accept the terms and save.</li>
                <li>Open the app's <b>Settings</b>, copy the <b>Client ID</b> and paste it below. No client secret is needed (Spotlight uses PKCE).</li>
                <li>Choose <b>Connect Spotify account</b> and approve access in your browser.</li>
              </ol>
              <small>New developer apps are in development mode: add your own Spotify account under User Management if Spotify asks.</small>
            </div>
          </div>
          <AppSetting type="custom" flex-column name="Spotify Client ID" description="From your Spotify developer app. It is not a secret.">
            <div class="field-row">
              <input
                v-model="connectClientId"
                type="text"
                aria-label="Spotify Client ID"
                autocomplete="off"
                spellcheck="false"
                maxlength="64"
                placeholder="32 characters, for example 0123456789abcdef0123456789abcdef"
                @change="settingsChanged"
              />
            </div>
            <p v-if="!connectClientIdValid" class="field-error" role="alert">A Client ID contains only letters and numbers.</p>
          </AppSetting>
          <AppSetting type="custom" flex-column name="Spotify account" :description="connectStatusText">
            <div class="field-row">
              <button
                v-if="connectStatus.state !== 'signedIn'"
                type="button"
                class="primary-button"
                :disabled="connectBusy || !connectClientId.trim() || !connectClientIdValid"
                @click="connectSignIn"
              >
                <span class="material-symbols-outlined">login</span
                >{{ connectStatus.state === "signingIn" ? "Waiting for browser…" : "Connect Spotify account" }}
              </button>
              <button v-if="connectStatus.state === 'signingIn'" type="button" @click="connectCancelSignIn">
                <span class="material-symbols-outlined">close</span>Cancel
              </button>
              <button
                v-if="connectStatus.state === 'signedIn' && connectStatus.needsConsent"
                type="button"
                class="primary-button"
                :disabled="connectBusy"
                @click="connectSignIn"
              >
                <span class="material-symbols-outlined">login</span>Sign in again
              </button>
              <button v-if="connectStatus.state === 'signedIn'" type="button" :disabled="connectBusy" @click="connectSignOut">
                <span class="material-symbols-outlined">logout</span>Disconnect
              </button>
            </div>
            <p v-if="connectStatus.state === 'signedIn' && connectStatus.needsConsent" class="inline-note warning" role="status">
              <span class="material-symbols-outlined">info</span>
              <span>Sign in again to enable the built-in player. Your current sign-in was made before it existed.</span>
            </p>
            <p class="muted">Spotify Premium is required for playback and remote control.</p>
            <p v-if="connectError" class="field-error" role="alert">{{ connectError }}</p>
          </AppSetting>
        </div>

        <!-- Audio -->
        <div v-if="showTab(Tab.Audio)" class="settings-section audio-tab">
          <AppSetting
            type="custom"
            flex-column
            name="Output device"
            description="Where the built-in player plays. Other apps and other Connect devices are not affected."
          >
            <div class="field-row">
              <select aria-label="Output device" :value="audioOutputDeviceId ?? ''" :disabled="audioOutputsLoading" @change="changeAudioOutput">
                <option value="">System default</option>
                <option v-for="device in audioOutputs" :key="device.deviceId" :value="device.deviceId">{{ device.label }}</option>
                <option v-if="savedOutputMissing" :value="audioOutputDeviceId">Saved device (not connected)</option>
              </select>
              <button type="button" :disabled="audioOutputsLoading" @click="refreshAudioOutputs">
                <span class="material-symbols-outlined">refresh</span>Refresh
              </button>
            </div>
            <p v-if="!audioOutputsLoading && !audioOutputsAvailable" class="muted">
              The device list appears once the built-in player is running. Then refresh.
            </p>
          </AppSetting>
          <div class="info-card">
            <span class="material-symbols-outlined">high_quality</span>
            <div>
              <strong>Sound quality</strong>
              <p>
                The built-in player uses Spotify's official Web Playback SDK, so it streams at the same quality as Spotify's web player: up to 256 kbps AAC with
                Premium.
              </p>
              <p>For lossless, play on the official Spotify app instead. Choose it under <b>Play on</b> in the player bar, then in the Spotify app:</p>
              <ol class="steps">
                <li>Open <b>Settings</b>, <b>Audio quality</b>.</li>
                <li>Set <b>Streaming quality</b> (and Download quality, if you like) to <b>Lossless</b>. Lossless needs Premium.</li>
                <li>Keep controlling playback from Spotlight. The official app does the playing at full quality.</li>
              </ol>
              <small><a href="#" @click.prevent="openHelp('spotifyAudioQuality')">About Spotify audio quality</a></small>
            </div>
          </div>
          <div class="info-card">
            <span class="material-symbols-outlined">equalizer</span>
            <div>
              <strong>Equalizer</strong>
              <p>
                Spotlight has no built-in equalizer. The built-in player's audio is copy-protected and cannot be processed inside the app, and Spotlight never
                decrypts or records streams.
              </p>
              <p v-if="isWindows">
                For EQ, use a system-wide equalizer such as
                <a href="#" @click.prevent="openHelp('equalizerApo')">Equalizer APO</a> (with a front end like Peace). It works on the Windows output device, so
                it applies to the built-in player and to the official Spotify app alike, as long as they play on the device you installed it for.
              </p>
              <p v-else>
                For EQ, use a system-wide equalizer for your operating system. It applies to every app on that output, including the built-in player and the
                official Spotify app. The official app also has its own equalizer in its settings.
              </p>
            </div>
          </div>
        </div>

        <!-- Integrations -->
        <div v-if="showTab(Tab.Integrations)" class="settings-section integrations-tab">
          <div class="integration-intro">
            <span class="material-symbols-outlined">developer_board</span>
            <div>
              <strong>Stream Deck & companion API</strong>
              <p>Local API available at <code>127.0.0.1:9873</code> while the companion server is enabled.</p>
            </div>
          </div>
          <AppSetting
            v-model="companionServerEnabled"
            type="checkbox"
            name="Companion and plugin server"
            :disabled="!safeStorageAvailable"
            disabled-message="This integration cannot be enabled due to safeStorage being unavailable"
            @change="settingsChanged"
          />
          <AppSetting
            v-if="companionServerEnabled && safeStorageAvailable"
            v-model="companionServerCORSWildcardEnabled"
            type="checkbox"
            indented
            name="Allow browser communication"
            description="This setting could be dangerous as it allows any website you visit to communicate with the companion server"
            @change="settingsChanged"
          />
          <AppSetting
            v-if="companionServerEnabled && safeStorageAvailable"
            v-model="companionServerAuthWindowEnabled"
            type="checkbox"
            indented
            name="Pair a Stream Deck or companion"
            description="Open pairing for five minutes, then start authorization from your Stream Deck plugin or companion app."
          />
          <AppSetting
            v-if="companionServerEnabled && safeStorageAvailable"
            type="custom"
            flex-column
            indented
            name="Authorized companions"
            description="This is a list of companions that currently have access to the companion server"
          >
            <table class="authorized-companions-table">
              <thead>
                <tr>
                  <th class="companion">Companion</th>
                  <th class="version">Version</th>
                  <th class="controls"></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="device in companions" :key="device.id">
                  <td class="companion">
                    <span class="name">{{ device.appName }}</span><br />
                    <span class="id">{{ device.appId }}</span>
                  </td>
                  <td class="version">{{ device.appVersion }}</td>
                  <td class="controls">
                    <button :aria-label="'Remove ' + device.appName" @click="deleteCompanionAuthToken(device.id)">
                      <span class="material-symbols-outlined">delete</span>
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
            <p v-if="companionError" role="alert">{{ companionError }}</p>
            <p v-else-if="companions.length === 0" class="no-authorized-companions">No authorized companions</p>
          </AppSetting>
          <AppSetting
            v-model="showNotificationOnSongChange"
            type="checkbox"
            name="Now playing notifications"
            description="Show a desktop notification with the track and artist when the song changes."
            @change="settingsChanged"
          />
          <AppSetting
            v-model="nowPlayingExportEnabled"
            type="checkbox"
            name="Now-playing export for OBS"
            description="Write now-playing.json and now-playing.txt locally for OBS text sources, Stream Deck and automation tools."
            @change="settingsChanged"
          />
          <AppSetting v-model="discordPresenceEnabled" type="checkbox" name="Discord rich presence" @change="settingsChanged" />
          <AppSetting
            v-if="discordPresenceEnabled"
            v-model="discordShowPlaybackButton"
            type="checkbox"
            indented
            name="Show Discord playback button"
            description="Include an Open in Spotify button in your Discord activity."
            @change="settingsChanged"
          />
          <AppSetting
            v-if="discordPresenceEnabled"
            v-model="discordActivityDisplay"
            type="select"
            indented
            name="Discord activity headline"
            :options-map="{ 0: 'App name', 1: 'Artist', 2: 'Song title' }"
            @change="settingsChanged"
          />
          <AppSetting
            v-if="discordPresenceEnabled"
            type="custom"
            flex-column
            indented
            name="Discord application ID (optional)"
            description="Use your own Discord application for the activity name and artwork. Leave empty for the built-in one."
          >
            <div class="field-row">
              <input
                v-model="discordClientId"
                type="text"
                inputmode="numeric"
                aria-label="Discord application ID"
                autocomplete="off"
                maxlength="20"
                @change="settingsChanged"
              />
              <button type="button" @click="openHelp('discordDeveloperPortal')"><span class="material-symbols-outlined">open_in_new</span>Portal</button>
            </div>
            <p v-if="!discordClientIdValid" class="field-error" role="alert">A Discord application ID is 17 to 20 digits.</p>
          </AppSetting>
          <AppSetting
            v-if="discordPresenceEnabled"
            v-model="discordShowPaused"
            type="checkbox"
            indented
            name="Keep presence while paused"
            description="Show the song as Paused instead of clearing your Discord activity when you pause."
            @change="settingsChanged"
          />
          <div v-if="discordPresenceEnabled" class="setting indented discord-status" role="status">
            <p class="discord-failure">
              <span class="status-dot" :class="discordStatus"></span>{{ discordStatusText }}
              <template v-if="discordNeedsId">
                · <a href="#" @click.prevent="openHelp('discordDeveloperPortal')">Create one in the Discord Developer Portal</a></template
              >
            </p>
            <button v-if="discordStatus === 'not-running' || discordStatus === 'invalid-client-id'" @click="retryDiscordPresence">Retry</button>
          </div>
          <div class="setting indented discord-status">
            <p class="discord-failure">
              {{ discordTestMessage || "Show a sample activity on your Discord profile for 10 seconds (works while the integration is off)." }}
            </p>
            <button :disabled="discordTestBusy" @click="testDiscordPresence">Test presence</button>
          </div>
          <AppSetting
            v-model="listenBrainzEnabled"
            type="checkbox"
            name="ListenBrainz scrobbling"
            description="Send playing-now and completed listens using your securely stored token."
            @change="settingsChanged"
          />
          <AppSetting
            v-if="listenBrainzEnabled"
            type="custom"
            flex-column
            indented
            name="ListenBrainz user token"
            :description="hasListenBrainzToken ? 'Token saved. Enter a new token to replace it.' : 'Your operating system encrypts the token on this device.'"
            :disabled="!safeStorageAvailable"
            disabled-message="Secure storage is unavailable on this system."
          >
            <form v-if="safeStorageAvailable" class="token-controls" @submit.prevent="saveListenBrainzToken(listenBrainzToken.trim())">
              <input
                v-model="listenBrainzToken"
                type="password"
                aria-label="ListenBrainz user token"
                autocomplete="off"
                maxlength="512"
                :disabled="savingToken"
              />
              <button type="submit" :disabled="savingToken || !listenBrainzToken.trim()">Save</button>
              <button v-if="hasListenBrainzToken" type="button" :disabled="savingToken" @click="saveListenBrainzToken(null)">Remove</button>
            </form>
            <p v-if="tokenSaveFailed" role="alert">Unable to update the token. Check your secure storage and try again.</p>
            <p class="muted"><a href="#" @click.prevent="openHelp('listenBrainzToken')">Find your ListenBrainz user token</a></p>
          </AppSetting>
          <AppSetting
            v-model="lastFmEnabled"
            type="checkbox"
            name="Last.fm scrobbling"
            description="Scrobble tracks to Last.fm using your own Last.fm API account."
            @change="settingsChanged"
          />
          <AppSetting
            v-if="lastFmEnabled"
            type="custom"
            flex-column
            indented
            name="Last.fm account"
            :description="hasLastFmSession ? `Connected as ${lastFmUsername || 'your Last.fm account'}.` : 'Not connected.'"
            :disabled="!safeStorageAvailable"
            disabled-message="Secure storage is unavailable on this system."
          >
            <template v-if="safeStorageAvailable">
              <p class="muted">
                <a href="#" @click.prevent="openHelp('lastFmApiAccount')">Create a Last.fm API account</a> (any application name; leave the callback URL empty),
                then paste its API key and shared secret. The secret is encrypted on this device. Saving a new key signs you out.
              </p>
              <form class="token-controls lastfm-credentials" @submit.prevent="saveLastFmCredentials">
                <input
                  v-model="lastFmApiKeyInput"
                  type="text"
                  aria-label="Last.fm API key"
                  placeholder="API key"
                  autocomplete="off"
                  spellcheck="false"
                  maxlength="32"
                  :disabled="lastFmBusy"
                />
                <input
                  v-model="lastFmApiSecretInput"
                  type="password"
                  aria-label="Last.fm shared secret"
                  :placeholder="hasLastFmApiSecret ? 'Shared secret saved' : 'Shared secret'"
                  autocomplete="off"
                  maxlength="32"
                  :disabled="lastFmBusy"
                />
                <button type="submit" :disabled="lastFmBusy || !lastFmApiKeyInput.trim() || !lastFmApiSecretInput.trim()">Save</button>
                <button v-if="lastFmApiKey || hasLastFmApiSecret" type="button" :disabled="lastFmBusy" @click="forgetLastFmCredentials">Remove</button>
              </form>
              <div class="field-row">
                <button v-if="!hasLastFmSession" type="button" class="primary-button" :disabled="lastFmBusy || !lastFmCredentialsReady" @click="lastFmSignIn">
                  <span class="material-symbols-outlined">login</span>Connect Last.fm
                </button>
                <button v-if="lastFmBusy && !hasLastFmSession" type="button" @click="lastFmCancelSignIn">Cancel</button>
                <button v-if="hasLastFmSession" type="button" :disabled="lastFmBusy" @click="lastFmSignOut">
                  <span class="material-symbols-outlined">logout</span>Disconnect
                </button>
              </div>
              <p v-if="lastFmMessage" class="muted" role="status">{{ lastFmMessage }}</p>
              <p class="muted">When the official Spotify app plays, it may already scrobble to Last.fm. Turn one of them off to avoid duplicate scrobbles.</p>
            </template>
          </AppSetting>
          <AppSetting
            v-model="pluginManagerEnabled"
            type="checkbox"
            name="Permission-gated plugin manager"
            description="Allow declarative plugins only after their requested capabilities are explicitly approved. Unrestricted Node code is never loaded."
            @change="settingsChanged"
          />
          <div v-if="pluginManagerEnabled" class="plugin-list">
            <p v-if="plugins.length === 0" class="empty-plugins">No valid plugin manifests found. Add declarative manifests to the app-data plugins folder.</p>
            <article v-for="plugin in plugins" :key="plugin.id" class="plugin-card">
              <strong>{{ plugin.name }}</strong>
              <span>{{ plugin.id }}</span>
              <label v-for="permission in plugin.permissions" :key="permission">
                <input
                  type="checkbox"
                  :checked="pluginPermissionGranted(plugin.id, permission)"
                  @change="handlePluginPermission($event, plugin.id, permission)"
                />
                <span
                  ><b>{{ permission }}</b> — approve this capability</span
                >
              </label>
            </article>
          </div>
          <AppSetting
            v-model="localTelemetryEnabled"
            type="checkbox"
            name="Local performance telemetry"
            description="Optionally store aggregate startup, buffering, and playback counters on this device. Nothing is transmitted."
            @change="settingsChanged"
          />
        </div>

        <!-- Lyrics & stats -->
        <div v-if="showTab(Tab.Features)" class="settings-section features-tab">
          <AppSetting
            v-model="lyricsEnabled"
            type="checkbox"
            name="Show synced lyrics (from LRCLIB)"
            description="Sends the song title, artist, album and length to lrclib.net to find lyrics. Lyrics are cached on this computer."
            @change="settingsChanged"
          />
          <AppSetting
            v-model="historyEnabled"
            type="checkbox"
            name="Record plays on this computer for listening stats"
            description="Powers Your Stats and the recap card. Nothing leaves this computer."
            @change="settingsChanged"
          />
          <AppSetting type="custom" flex-column indented name="Listening history" :description="historySummaryText">
            <div class="field-row">
              <button type="button" @click="exportHistory('csv')"><span class="material-symbols-outlined">download</span>Export CSV</button>
              <button type="button" @click="exportHistory('json')"><span class="material-symbols-outlined">data_object</span>Export JSON</button>
              <button type="button" @click="clearHistory"><span class="material-symbols-outlined">delete</span>Clear history…</button>
            </div>
            <p v-if="historyMessage" class="muted" role="status">{{ historyMessage }}</p>
          </AppSetting>
          <AppSetting
            v-model="sleepTimerFadeSeconds"
            type="range"
            min="0"
            max="120"
            step="5"
            name="Sleep timer fade-out (seconds)"
            description="The volume fades out over this time before the sleep timer pauses. 0 pauses straight away."
            @change="settingsChanged"
          />
          <AppSetting
            v-model="ambientIdleMinutes"
            type="range"
            min="0"
            max="120"
            step="5"
            name="Small Display clock after (minutes)"
            description="Show a clock with the last artwork when nothing has played for this long. 0 turns it off."
            @change="settingsChanged"
          />
          <p class="muted">
            Press <kbd>{{ paletteShortcut }}</kbd> in the main window for the command palette: playback commands, search, sleep timer, themes and "Add to
            playlist".
          </p>
        </div>

        <!-- Shortcuts -->
        <div v-if="showTab(Tab.Shortcuts)" class="settings-section shortcuts-tab">
          <div class="setting">
            <p class="shortcut-title">
              Play/Pause<span
                v-if="memory.shortcutsPlayPauseRegisterFailed"
                class="material-symbols-outlined register-error"
                title="Failed to register keybind. Does another application have this keybind?"
                >error</span
              >
            </p>
            <KeybindInput v-model="shortcutPlayPause" @change="settingsChanged" />
          </div>
          <div class="setting">
            <p class="shortcut-title">
              Next<span
                v-if="memory.shortcutsNextRegisterFailed"
                class="material-symbols-outlined register-error"
                title="Failed to register keybind. Does another application have this keybind?"
                >error</span
              >
            </p>
            <KeybindInput v-model="shortcutNext" @change="settingsChanged" />
          </div>
          <div class="setting">
            <p class="shortcut-title">
              Previous<span
                v-if="memory.shortcutsPreviousRegisterFailed"
                class="material-symbols-outlined register-error"
                title="Failed to register keybind. Does another application have this keybind?"
                >error</span
              >
            </p>
            <KeybindInput v-model="shortcutPrevious" @change="settingsChanged" />
          </div>
          <div class="setting">
            <p class="shortcut-title">
              Like / unlike<span
                v-if="memory.shortcutsToggleLikeRegisterFailed"
                class="material-symbols-outlined register-error"
                title="Failed to register keybind. Does another application have this keybind?"
                >error</span
              >
            </p>
            <KeybindInput v-model="shortcutToggleLike" @change="settingsChanged" />
          </div>
          <div class="setting">
            <p class="shortcut-title">
              Shuffle<span v-if="memory.shortcutsShuffleRegisterFailed" class="material-symbols-outlined register-error">error</span>
            </p>
            <KeybindInput v-model="shortcutShuffle" @change="settingsChanged" />
          </div>
          <div class="setting">
            <p class="shortcut-title">Repeat<span v-if="memory.shortcutsRepeatRegisterFailed" class="material-symbols-outlined register-error">error</span></p>
            <KeybindInput v-model="shortcutRepeat" @change="settingsChanged" />
          </div>
          <div class="setting">
            <p class="shortcut-title">
              Increase volume<span
                v-if="memory.shortcutsVolumeUpRegisterFailed"
                class="material-symbols-outlined register-error"
                title="Failed to register keybind. Does another application have this keybind?"
                >error</span
              >
            </p>
            <KeybindInput v-model="shortcutVolumeUp" @change="settingsChanged" />
          </div>
          <div class="setting">
            <p class="shortcut-title">
              Decrease volume<span
                v-if="memory.shortcutsVolumeDownRegisterFailed"
                class="material-symbols-outlined register-error"
                title="Failed to register keybind. Does another application have this keybind?"
                >error</span
              >
            </p>
            <KeybindInput v-model="shortcutVolumeDown" @change="settingsChanged" />
          </div>
          <div class="setting">
            <p class="shortcut-title">
              Navigate back<span v-if="memory.shortcutsNavigateBackRegisterFailed" class="material-symbols-outlined register-error">error</span>
            </p>
            <KeybindInput v-model="shortcutNavigateBack" @change="settingsChanged" />
          </div>
          <div class="setting">
            <p class="shortcut-title">
              Navigate forward<span v-if="memory.shortcutsNavigateForwardRegisterFailed" class="material-symbols-outlined register-error">error</span>
            </p>
            <KeybindInput v-model="shortcutNavigateForward" @change="settingsChanged" />
          </div>
          <AppSetting
            v-model="shortcutsVolumeDelta"
            type="range"
            max="20"
            min="1"
            step="1"
            name="Volume step (%)"
            description="Amount changed by volume shortcuts and companion controls."
            @change="settingsChanged"
          />
        </div>

        <!-- About -->
        <div v-if="currentTab === Tab.About" class="about-tab">
          <img class="icon" :src="logo" alt="" />
          <h2 class="app-name">Spotlight Desktop</h2>
          <p class="made-by">An independent desktop client for Spotify. Not affiliated with or endorsed by Spotify.</p>
          <p class="made-by">Created and maintained by AaranCloud</p>
          <button class="repository-button" @click="openRepository"><span class="material-symbols-outlined">code</span>View source</button>
          <button v-if="updateState === 'ready'" class="update-button" @click="restartApplicationForUpdate">
            <span class="material-symbols-outlined">upgrade</span>Restart to update
          </button>
          <button v-else-if="updateState && updateState !== 'disabled'" :disabled="!!updateProgress" class="update-check-button" @click="checkForUpdates">
            <span class="material-symbols-outlined">update</span>{{ updateState === "error" ? "Try again" : "Check for updates" }}
          </button>
          <div role="status">
            <p v-if="updateProgress" class="updating"><span class="material-symbols-outlined">progress_activity</span>{{ updateProgress }}</p>
            <p v-else-if="updateState === 'current'" class="no-update">You're up to date.</p>
            <p v-else-if="updateState === 'error'" class="update-error">Update failed. Try again or download the latest release.</p>
            <p v-else-if="updateState === 'disabled'" class="no-update">This copy uses manual updates.</p>
          </div>
          <button v-if="updateState === 'disabled' || updateState === 'error'" class="repository-button" @click="openReleases">
            <span class="material-symbols-outlined">download</span>View latest release
          </button>
          <span class="version-info">
            <p class="version">Version: {{ appVersion }}</p>
            <p v-if="appBranch" class="branch">Branch: {{ appBranch }}</p>
            <p v-if="appCommitHash" class="commit">Commit: {{ appCommitHash }}</p>
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.settings-container {
  user-select: none;
  height: 100%;
}

.content-container {
  display: flex;
  height: 100%;
}

.content {
  overflow: auto;
  flex-grow: 1;
  min-width: 0;
  padding: 30px clamp(24px, 5vw, 64px) 44px;
  background: radial-gradient(circle at 100% 0%, rgba(184, 43, 67, 0.1), transparent 28%);
}

.content::-webkit-scrollbar {
  width: 12px;
}

.content::-webkit-scrollbar-track {
  background: transparent;
}

.content::-webkit-scrollbar-thumb {
  background-color: #3a3740;
  border: 3px solid #0d0d13;
  border-radius: 99px;
}

.sidebar {
  width: 242px;
  min-width: 242px;
  list-style-type: none;
  margin: unset;
  padding: unset;
  height: 100%;
  border-right: 1px solid rgba(255, 255, 255, 0.08);
  background: #111117;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
}

.sidebar li:not(.brand) {
  margin: 2px 10px;
}

.sidebar li button {
  display: flex;
  align-items: center;
  width: 100%;
  padding: 11px 18px;
  margin: 0;
  border-radius: 9px;
  border: 0;
  background: transparent;
  cursor: pointer;
  color: #a9a7af;
  font-size: 14px;
  font-weight: 500;
  transition:
    background-color 140ms ease,
    color 140ms ease,
    transform 140ms ease;
}

.sidebar .brand {
  margin: 10px 10px 18px;
  padding: 12px 8px;
  color: #f5f1f3;
  cursor: default;
  font-size: 15px;
  font-weight: 650;
}

.brand-mark {
  width: 24px;
  height: 24px;
  margin-right: 10px;
}

.sidebar li button .material-symbols-outlined {
  font-size: 21px;
  font-variation-settings:
    "FILL" 0,
    "wght" 100,
    "GRAD" 0,
    "opsz" 28;
}

.sidebar li button:hover {
  background-color: rgba(255, 255, 255, 0.06);
  color: #f5f2f4;
}

.sidebar li button.active {
  background: linear-gradient(90deg, rgba(235, 52, 72, 0.22), rgba(235, 52, 72, 0.07));
  color: #fff7f8;
}

.sidebar li button .material-symbols-outlined {
  margin-right: 8px;
}

.sidebar .push {
  flex-grow: 1;
}

@media (max-height: 500px) {
  .content {
    padding-block-start: 14px;
  }
  .sidebar .brand {
    margin-block: 4px;
    padding-block: 8px;
  }
  .sidebar li button {
    padding-block: 8px;
  }
}

@media (max-width: 640px) {
  .content-container {
    flex-direction: column;
  }
  .sidebar {
    width: 100%;
    min-width: 0;
    height: auto;
    flex: none;
    flex-direction: row;
    overflow-x: auto;
    border-right: 0;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  }
  .sidebar .brand,
  .sidebar .push {
    display: none;
  }
  .sidebar li:not(.brand) {
    margin: 3px;
  }
  .sidebar li button {
    min-height: 44px;
    padding-inline: 10px;
    white-space: nowrap;
  }
  .content {
    min-height: 0;
    padding-inline: 16px;
  }
}

.page-heading {
  margin: 0 0 20px;
}
.page-heading h1 {
  margin: 0 0 6px;
  font-size: 26px;
  letter-spacing: -0.035em;
}
.page-heading p {
  margin: 0;
  color: #aaa6af;
  font-size: 14px;
}

.settings-search {
  position: sticky;
  top: 0;
  z-index: 4;
  display: flex;
  align-items: center;
  gap: 9px;
  max-width: 760px;
  margin: 0 0 18px;
  padding: 10px 14px;
  border: 1px solid rgba(255, 255, 255, 0.09);
  border-radius: 12px;
  background: rgba(19, 18, 24, 0.94);
  backdrop-filter: blur(18px);
}

.settings-search .material-symbols-outlined {
  color: #8e8994;
}

.settings-search input {
  width: 100%;
  border: 0;
  outline: 0;
  color: #fff;
  background: transparent;
  font: inherit;
}

.setting {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.settings-section {
  max-width: 760px;
  padding: 4px 20px;
  background: rgba(255, 255, 255, 0.025);
  border: 1px solid rgba(255, 255, 255, 0.075);
  border-radius: 14px;
}

.integration-intro {
  display: flex;
  gap: 14px;
  align-items: center;
  margin: 16px 0 6px;
  padding: 14px;
  border: 1px solid rgba(255, 82, 97, 0.22);
  border-radius: 11px;
  background: rgba(255, 82, 97, 0.07);
}

.integration-intro > .material-symbols-outlined {
  color: #ff5261;
  font-size: 28px;
}
.integration-intro p {
  margin: 4px 0 0;
  color: #aaa6af;
  font-size: 12px;
}
.integration-intro code {
  color: #ddd9df;
  user-select: text;
}

.settings-section + .settings-section {
  margin-top: 18px;
}

.info-card {
  display: flex;
  gap: 15px;
  margin: 16px 0 6px;
  padding: 17px 18px;
  border: 1px solid rgba(255, 49, 95, 0.24);
  border-radius: 12px;
  background: linear-gradient(135deg, rgba(255, 0, 64, 0.1), rgba(106, 80, 255, 0.07));
  user-select: text;
}
.info-card > .material-symbols-outlined {
  color: #ff315f;
  font-size: 26px;
}
.info-card strong {
  display: block;
  margin-bottom: 5px;
  color: #fff;
  font-size: 14px;
}
.info-card p,
.info-card small,
.info-card li {
  color: #aaa6af;
  line-height: 1.5;
  font-size: 13px;
}
.info-card p {
  margin: 0 0 6px;
}
.info-card small {
  display: block;
  margin-top: 7px;
  color: #8e8994;
  font-size: 12px;
}
.steps {
  margin: 6px 0 0;
  padding-left: 20px;
}
.steps li {
  margin: 4px 0;
}
.steps b,
.info-card b {
  color: #e6e2ea;
}
.content a {
  color: #ff7a86;
}
.redirect-uri {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
}
.redirect-uri code {
  padding: 4px 8px;
  border-radius: 6px;
  background: #17151b;
  color: #f1edf4;
  user-select: all;
}

.inline-note {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 10px 0;
  padding: 10px 12px;
  border-radius: 10px;
  font-size: 13px;
  color: #d8d3dc;
  background: rgba(255, 255, 255, 0.04);
}
.inline-note.warning .material-symbols-outlined {
  color: #ffb347;
}
.inline-note.ok .material-symbols-outlined {
  color: #4fd18b;
}

.field-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  width: 100%;
}
.field-row input,
.field-row select {
  flex: 1 1 220px;
  min-width: 0;
  padding: 8px;
  color: inherit;
  background: #17151b;
  border: 1px solid #45404d;
  border-radius: 6px;
  font: inherit;
}
.field-row button .material-symbols-outlined,
.small-button .material-symbols-outlined {
  margin-right: 4px;
  font-size: 18px;
}
.small-button {
  padding: 4px 8px;
  margin: 0;
}
.primary-button {
  background: #d83345;
  color: #fff;
}
.primary-button:hover {
  background: #ea4456;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
.field-error {
  margin: 6px 0 0;
  color: #ff7a86;
  font-size: 12px;
}
.muted {
  margin: 6px 0 0;
  color: #8e8994;
  font-size: 12px;
  line-height: 1.45;
}

.device-list {
  list-style: none;
  width: 100%;
  margin: 8px 0 0;
  padding: 0;
}
.device-list li {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  margin: 4px 0;
  border: 1px solid rgba(255, 255, 255, 0.07);
  border-radius: 10px;
}
.device-list li.active {
  border-color: rgba(79, 209, 139, 0.45);
}
.device-list li.engine {
  background: rgba(255, 255, 255, 0.03);
}
.device-tag {
  margin-left: 8px;
  padding: 1px 6px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 6px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  vertical-align: 1px;
}
.device-icon {
  color: #aaa6af;
}
.device-name {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
}
.device-name b {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.device-name small {
  color: #8e8994;
}
.lastfm-credentials {
  margin: 8px 0;
}

.token-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  width: 100%;
}

.token-controls input {
  flex: 1 1 140px;
  min-width: 0;
  padding: 8px;
  color: inherit;
  background: #17151b;
  border: 1px solid #45404d;
  border-radius: 6px;
}

.token-controls button:disabled {
  opacity: 0.5;
  cursor: default;
}

.plugin-list {
  padding: 10px 0 14px;
}

.empty-plugins {
  color: #817d86;
  font-size: 12px;
}

.plugin-card {
  display: grid;
  gap: 7px;
  margin: 8px 0;
  padding: 14px;
  border: 1px solid rgba(255, 255, 255, 0.09);
  border-radius: 11px;
  background: rgba(255, 255, 255, 0.025);
}

.plugin-card > span {
  color: #817d86;
  font-size: 11px;
}

.plugin-card label {
  display: flex;
  align-items: center;
  gap: 9px;
  color: #aaa6af;
  font-size: 12px;
}

.setting.indented {
  margin-left: 12px;
  padding-left: 12px;
  border-left: 1px solid #212121;
}

.name-with-description .name {
  margin-bottom: unset;
}

.name-with-description .description {
  margin-top: 4px;
  color: #969696;
}

.about-tab {
  display: flex;
  justify-content: center;
  align-items: center;
  flex-direction: column;
  height: 100%;
  max-width: 520px;
  max-height: 620px;
  margin: auto;
  padding: 36px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 18px;
  background: linear-gradient(145deg, rgba(255, 255, 255, 0.045), rgba(255, 255, 255, 0.015));
}

.icon {
  width: 96px;
  height: 96px;
  margin-bottom: 16px;
}

.app-name {
  margin: 0;
  letter-spacing: -0.035em;
}

.version-info .version,
.version-info .branch,
.version-info .commit {
  margin: 4px 0;
  color: #bbbbbb;
}

.made-by {
  margin: 16px 0;
}

.restart-banner {
  max-width: 760px;
  margin: 0 0 16px;
  border-radius: 10px;
  background: linear-gradient(100deg, #d83345, #f04a59);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.restart-banner .message {
  display: flex;
  align-items: center;
}

.restart-banner .message .material-symbols-outlined {
  margin: 0 8px;
}

.restart-banner .restart-button {
  margin: 0 8px;
  background-color: transparent;
  border: 1px solid #ffffff;
  border-radius: 4px;
  padding: 8px 16px;
  cursor: pointer;
}

.update-check-button,
.repository-button {
  display: flex;
  align-items: center;
  background-color: transparent;
  border: 1px solid #ffffff;
  border-radius: 4px;
  padding: 4px 8px;
  margin-bottom: 8px;
  cursor: pointer;
}

.repository-button {
  color: #ffffff;
}

.update-check-button:disabled {
  border: 1px solid #888888;
  cursor: not-allowed;
}

.updating,
.no-update,
.update-error {
  display: flex;
  align-items: center;
  color: #888888;
  margin: 0 0 8px 0;
}

.updating .material-symbols-outlined {
  animation: rotation 1s infinite linear;
}

@keyframes rotation {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(359deg);
  }
}

.update-button {
  display: flex;
  align-items: center;
  background-color: #f44336;
  border: none;
  border-radius: 4px;
  padding: 4px 8px;
  margin-bottom: 8px;
  cursor: pointer;
}

.update-check-button .material-symbols-outlined,
.repository-button .material-symbols-outlined,
.updating .material-symbols-outlined,
.update-button .material-symbols-outlined {
  margin-right: 4px;
}

.version-info {
  user-select: text;
}

.setting.disabled {
  color: #c6c6c6;
}

.authorized-companions-table {
  width: 100%;
  table-layout: fixed;
}

.authorized-companions-table tr .companion {
  width: 70%;
  word-wrap: break-word;
}

.authorized-companions-table tr .companion .id {
  color: #969696;
  font-size: 14px;
}

.authorized-companions-table tbody tr .version {
  word-wrap: break-word;
}

.authorized-companions-table tr th,
.authorized-companions-table tr td {
  padding: 4px;
}

.authorized-companions-table th {
  text-align: left;
}

.authorized-companions-table thead tr th {
  border-bottom: 1px solid #212121;
}
.authorized-companions-table thead tr .controls {
  width: 48px;
}

.authorized-companions-table tbody button {
  border-radius: 4px;
  padding: 4px;
  display: flex;
  align-items: center;
  background-color: #212121;
  cursor: pointer;
  border: none;
}

.no-authorized-companions {
  color: #bbbbbb;
  padding: 4px;
}

.discord-status .status-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  margin-right: 8px;
  border-radius: 50%;
  background: #8e8994;
}
.discord-status .status-dot.connected {
  background: #5fd38d;
}
.discord-status .status-dot.connecting {
  background: #f2c14e;
}
.discord-status .status-dot.not-running,
.discord-status .status-dot.invalid-client-id,
.discord-status .status-dot.no-client-id {
  background: #ff7a86;
}
.discord-failure {
  margin: 0;
  color: #969696;
}

button {
  margin: 3px 3px 3px 4px;
  border-radius: 4px;
  padding: 8px;
  display: flex;
  align-items: center;
  background-color: #29262e;
  cursor: pointer;
  border: none;
}

button:hover {
  background-color: #3a3640;
}

.shortcuts-tab .shortcut-title {
  display: flex;
  justify-content: center;
  align-items: center;
}

.shortcuts-tab .shortcut-title .register-error {
  margin-left: 4px;
  color: #f44336;
}
</style>
