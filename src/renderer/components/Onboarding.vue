<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { ConnectStatus } from "~shared/store/schema";
import logo from "~assets/icons/spotlight.png";

// First-run setup inside the main window: what Spotlight is, creating the user's own Spotify developer
// app (exact redirect URI with a copy button, a button that opens the dashboard), then pasting the
// Client ID and signing in. Nothing here needs the Settings window. Channels: window.spotlight.account.

const props = defineProps<{ status: ConnectStatus | undefined }>();

/** Shown until the main process answers connect:getSetup (same value as DEFAULT_REDIRECT_URI in spotify-api/pkce.ts). */
const FALLBACK_REDIRECT_URI = "http://127.0.0.1:4381/callback";
const CLIENT_ID = /^[A-Za-z0-9]{16,64}$/;

const account = window.spotlight.account;
const step = ref(1);
const savedClientId = ref("");
const clientId = ref("");
const redirectUri = ref(FALLBACK_REDIRECT_URI);
const copied = ref(false);
const busy = ref(false);
const error = ref("");
const needsSettings = ref(false);
const clientField = ref<HTMLInputElement>(null);
const heading = ref<HTMLElement>(null);
let copiedTimer: ReturnType<typeof setTimeout> | undefined;
let cancelled = false;

const trimmed = computed(() => clientId.value.replace(/\s+/g, ""));
const clientIdValid = computed(() => CLIENT_ID.test(trimmed.value));
const clientIdHint = computed(() => {
  if (!trimmed.value) return "";
  if (/[^A-Za-z0-9]/.test(trimmed.value)) return "A Client ID contains only letters and numbers.";
  if (!clientIdValid.value) return "That looks too short. Copy the whole Client ID (usually 32 characters).";
  return "";
});
const signingIn = computed(() => props.status?.state === "signingIn");
const statusError = computed(() => (props.status?.state === "error" ? props.status.message || "Spotify sign-in failed. Try again." : ""));

const steps = [
  { label: "Welcome", icon: "waving_hand" },
  { label: "Developer app", icon: "key" },
  { label: "Sign in", icon: "login" }
];

function go(next: number) {
  step.value = Math.max(1, Math.min(3, next));
  error.value = "";
  void nextTick(() => {
    heading.value?.focus();
    if (step.value === 3 && !clientId.value) clientField.value?.focus();
  });
}

async function copyRedirect() {
  let ok = await account.copyRedirectUri().then(
    value => !!value,
    () => false
  );
  // Fallback when the main process does not offer the channel to this window.
  if (!ok)
    ok = await navigator.clipboard.writeText(redirectUri.value).then(
      () => true,
      () => false
    );
  copied.value = ok;
  if (!ok) error.value = "Could not copy. Select the address and copy it by hand.";
  if (copiedTimer) clearTimeout(copiedTimer);
  if (ok) copiedTimer = setTimeout(() => (copied.value = false), 2200);
}

function openDashboard() {
  account.openDeveloperDashboard();
}

function openSettings() {
  window.spotlight.openSettingsWindow();
}

async function signIn() {
  if (busy.value || signingIn.value) return;
  if (!clientIdValid.value) {
    error.value = clientIdHint.value || "Paste the Client ID from your Spotify developer app first.";
    clientField.value?.focus();
    return;
  }
  busy.value = true;
  error.value = "";
  needsSettings.value = false;
  try {
    if (trimmed.value !== savedClientId.value) {
      let saved = false;
      try {
        saved = await account.setClientId(trimmed.value);
      } catch {
        needsSettings.value = true;
      }
      if (!saved) {
        error.value = needsSettings.value
          ? "This build cannot save the Client ID from here. Open Settings, Spotify account, to finish."
          : "That Client ID was not accepted. Copy it again from your developer app.";
        return;
      }
      savedClientId.value = trimmed.value;
    }
    cancelled = false;
    let ok = false;
    try {
      ok = await account.signIn();
    } catch {
      needsSettings.value = true;
    }
    if (!ok && !cancelled && !needsSettings.value && props.status?.state !== "signedIn") {
      error.value = "Sign-in did not finish. Check that the redirect URI in your developer app matches exactly, then try again.";
    } else if (needsSettings.value) {
      error.value = "Sign in from Settings, Spotify account, to finish.";
    }
  } finally {
    busy.value = false;
  }
}

function cancel() {
  cancelled = true;
  void account.cancelSignIn().catch((): void => undefined);
}

watch(signingIn, value => {
  if (value && step.value !== 3) go(3);
});

onMounted(async () => {
  if (signingIn.value) step.value = 3;
  try {
    const setup = await account.getSetup();
    if (setup?.redirectUri) redirectUri.value = setup.redirectUri;
    if (setup?.clientId) {
      savedClientId.value = setup.clientId;
      if (!clientId.value) clientId.value = setup.clientId;
      // Already configured (signed out later): skip straight to signing in.
      if (step.value === 1) step.value = 3;
    }
  } catch {
    // Older main process: the fallback redirect URI is the default anyway.
  }
});
onBeforeUnmount(() => {
  if (copiedTimer) clearTimeout(copiedTimer);
});
</script>

<template>
  <section class="onboarding" aria-labelledby="onboarding-title">
    <div class="glow" aria-hidden="true"></div>
    <div class="card">
      <ol class="progress" aria-label="Setup steps">
        <li v-for="(item, index) in steps" :key="item.label" :class="{ done: step > index + 1, current: step === index + 1 }">
          <button type="button" :aria-current="step === index + 1 ? 'step' : undefined" :disabled="index + 1 > step" @click="go(index + 1)">
            <span class="dot" aria-hidden="true">
              <span class="material-symbols-outlined">{{ step > index + 1 ? "check" : item.icon }}</span>
            </span>
            <span class="label">{{ item.label }}</span>
          </button>
        </li>
      </ol>

      <!-- Step 1: what Spotlight is -->
      <div v-if="step === 1" class="step" data-step="1">
        <img class="mark" :src="logo" alt="" draggable="false" />
        <h1 id="onboarding-title" ref="heading" tabindex="-1">Welcome to Spotlight</h1>
        <p class="lead">A fast, native desktop player for your Spotify account. Every screen is Spotlight's own, and it plays music itself.</p>
        <ul class="features">
          <li>
            <span class="material-symbols-outlined" aria-hidden="true">speaker</span>
            <span
              ><strong>Plays right here.</strong> Spotlight shows up in Spotify Connect as "Spotlight Desktop". Pick any other device whenever you like.</span
            >
          </li>
          <li>
            <span class="material-symbols-outlined" aria-hidden="true">lyrics</span>
            <span><strong>More than a player.</strong> Synced lyrics, listening stats, Small Display, ambient mode, Discord and Stream Deck.</span>
          </li>
          <li>
            <span class="material-symbols-outlined" aria-hidden="true">workspace_premium</span>
            <span><strong>Spotify Premium required.</strong> Spotify only allows playback and remote control for Premium accounts.</span>
          </li>
        </ul>
        <p class="fineprint">Spotlight Desktop is not affiliated with or endorsed by Spotify. Setup takes about two minutes.</p>
      </div>

      <!-- Step 2: create the developer app -->
      <div v-else-if="step === 2" class="step" data-step="2">
        <h1 id="onboarding-title" ref="heading" tabindex="-1">Create your free developer app</h1>
        <p class="lead">Spotify lets personal apps like Spotlight connect through a Client ID that you own. It is free and you only do this once.</p>
        <ol class="howto">
          <li>
            <span class="num" aria-hidden="true">1</span>
            <div>
              Open the Spotify developer dashboard, sign in and choose <b>Create app</b>.
              <button type="button" class="secondary inline" @click="openDashboard">
                <span class="material-symbols-outlined" aria-hidden="true">open_in_new</span>Open dashboard
              </button>
            </div>
          </li>
          <li>
            <span class="num" aria-hidden="true">2</span>
            <div>Give it any name and description, for example "Spotlight Desktop".</div>
          </li>
          <li>
            <span class="num" aria-hidden="true">3</span>
            <div>
              Add this <b>Redirect URI</b> exactly, then press <b>Add</b>:
              <div class="redirect">
                <code aria-label="Redirect URI">{{ redirectUri }}</code>
                <button type="button" class="secondary" :aria-label="copied ? 'Redirect URI copied' : 'Copy redirect URI'" @click="copyRedirect">
                  <span class="material-symbols-outlined" aria-hidden="true">{{ copied ? "check" : "content_copy" }}</span>{{ copied ? "Copied" : "Copy" }}
                </button>
              </div>
            </div>
          </li>
          <li>
            <span class="num" aria-hidden="true">4</span>
            <div>Under <b>Which API/SDKs are you planning to use?</b> tick <b>Web API</b> and <b>Web Playback SDK</b>, accept the terms and <b>Save</b>.</div>
          </li>
        </ol>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
      </div>

      <!-- Step 3: Client ID and sign-in -->
      <div v-else class="step" data-step="3">
        <template v-if="signingIn">
          <span class="material-symbols-outlined big-icon pulse" aria-hidden="true">open_in_browser</span>
          <h1 id="onboarding-title" ref="heading" tabindex="-1">Approve in your browser</h1>
          <p class="lead">Your browser opened Spotify's sign-in page. Approve access there, then come back to this window.</p>
        </template>
        <template v-else>
          <h1 id="onboarding-title" ref="heading" tabindex="-1">Connect your account</h1>
          <p class="lead">
            In your developer app open <b>Settings</b>, copy the <b>Client ID</b> and paste it here. No client secret is needed: Spotlight signs in with PKCE.
          </p>
          <form id="onboarding-form" class="client-form" @submit.prevent="signIn">
            <label for="onboarding-client-id">Client ID</label>
            <input
              id="onboarding-client-id"
              ref="clientField"
              v-model="clientId"
              type="text"
              autocomplete="off"
              spellcheck="false"
              maxlength="80"
              placeholder="0123456789abcdef0123456789abcdef"
              :aria-invalid="!!clientIdHint"
              aria-describedby="onboarding-client-hint"
            />
            <p id="onboarding-client-hint" :class="clientIdHint ? 'hint warn' : 'hint'">
              {{ clientIdHint || "Your Client ID is not a secret. Spotlight stores your sign-in encrypted on this computer." }}
            </p>
            <p v-if="error || statusError" class="error" role="alert">{{ error || statusError }}</p>
          </form>
          <p class="fineprint">
            New developer apps start in development mode. If Spotify refuses the sign-in, add your Spotify account under <b>User Management</b> in the
            dashboard.
          </p>
        </template>
      </div>

      <!-- The step's actions stay in a footer under the scrolling step, so they are always visible. -->
      <footer class="actions">
        <template v-if="step === 1">
          <button type="button" class="primary" @click="go(2)">
            Get started<span class="material-symbols-outlined" aria-hidden="true">arrow_forward</span>
          </button>
        </template>
        <template v-else-if="step === 2">
          <button type="button" class="ghost" @click="go(1)"><span class="material-symbols-outlined" aria-hidden="true">arrow_back</span>Back</button>
          <button type="button" class="primary" @click="go(3)">
            I have my app<span class="material-symbols-outlined" aria-hidden="true">arrow_forward</span>
          </button>
        </template>
        <template v-else-if="signingIn">
          <button type="button" class="ghost" @click="cancel"><span class="material-symbols-outlined" aria-hidden="true">close</span>Cancel sign-in</button>
        </template>
        <template v-else>
          <button type="button" class="ghost" @click="go(2)"><span class="material-symbols-outlined" aria-hidden="true">arrow_back</span>Back</button>
          <button v-if="needsSettings" type="button" class="secondary" @click="openSettings">
            <span class="material-symbols-outlined" aria-hidden="true">settings</span>Open Settings
          </button>
          <button type="submit" form="onboarding-form" class="primary" :disabled="busy || !trimmed">
            <span class="material-symbols-outlined" aria-hidden="true">login</span>{{ busy ? "Opening browser…" : "Sign in with Spotify" }}
          </button>
        </template>
      </footer>
    </div>
  </section>
</template>

<style scoped>
/* The section never scrolls: the card fits the window (max-height 100%), its progress header and action footer
   are fixed rows and only the step content between them scrolls on short windows. */
.onboarding {
  position: relative;
  height: 100%;
  min-height: 0;
  display: grid;
  place-items: center;
  padding: clamp(12px, 4vh, 40px) clamp(16px, 4vw, 40px);
  overflow: hidden;
  background: var(--bg);
  color: var(--text);
  isolation: isolate;
}
.glow {
  position: absolute;
  inset: 0;
  z-index: -1;
  background:
    radial-gradient(60% 50% at 20% 10%, color-mix(in srgb, var(--accent) 22%, transparent), transparent 70%),
    radial-gradient(50% 45% at 90% 90%, color-mix(in srgb, var(--wash) 90%, transparent), transparent 70%);
  pointer-events: none;
}
.card {
  width: min(640px, 100%);
  max-height: 100%;
  min-height: 0;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  overflow: hidden;
  border-radius: 24px;
  border: 1px solid var(--border-strong);
  background: color-mix(in srgb, var(--bg-elevated) 88%, transparent);
  box-shadow: 0 30px 80px #00000059;
  backdrop-filter: blur(18px);
}
.progress {
  display: flex;
  gap: 6px;
  margin: 0;
  padding: clamp(16px, 3.4vh, 32px) clamp(20px, 4vw, 36px) clamp(10px, 2vh, 18px);
  list-style: none;
}
.progress li {
  flex: 1;
  position: relative;
}
.progress li + li::before {
  content: "";
  position: absolute;
  top: 17px;
  right: calc(50% + 22px);
  left: calc(-50% + 22px);
  height: 2px;
  border-radius: 1px;
  background: var(--border-strong);
}
.progress li.done + li::before,
.progress li.current::before {
  background: var(--accent);
}
.progress button {
  width: 100%;
  display: grid;
  justify-items: center;
  gap: 6px;
  border: 0;
  background: transparent;
  color: var(--text-faint);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.progress button:disabled {
  cursor: default;
}
.dot {
  width: 36px;
  height: 36px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  border: 2px solid var(--border-strong);
  background: var(--bg-elevated);
}
.dot .material-symbols-outlined {
  font-size: 18px;
}
.done .dot,
.current .dot {
  border-color: var(--accent);
  color: var(--accent);
}
.current .dot {
  background: var(--accent);
  color: var(--accent-ink);
  box-shadow: 0 0 0 6px var(--accent-soft);
}
.done button,
.current button {
  color: var(--text);
}
.step {
  min-height: 0;
  display: grid;
  align-content: start;
  gap: 14px;
  justify-items: start;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: var(--space-2) clamp(20px, 4vw, 36px) var(--space-4);
  animation: rise var(--duration-slow) var(--ease-emphasized);
}
@keyframes rise {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
}
@media (prefers-reduced-motion: reduce) {
  .step,
  .pulse {
    animation: none;
  }
}
.mark {
  width: 64px;
  height: 64px;
  border-radius: 16px;
  filter: drop-shadow(0 8px 24px color-mix(in srgb, var(--accent) 40%, transparent));
}
h1 {
  margin: 0;
  font-size: clamp(24px, 3.4vw, 34px);
  line-height: 1.12;
  letter-spacing: -0.03em;
  outline: none;
}
.lead {
  margin: 0;
  color: var(--text-muted);
  font-size: 15px;
  line-height: 1.55;
}
.features,
.howto {
  width: 100%;
  margin: 4px 0 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: 10px;
}
.features li {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  padding: 12px 14px;
  border-radius: 14px;
  background: var(--surface);
  border: 1px solid var(--border);
  color: var(--text-muted);
  font-size: 13.5px;
  line-height: 1.45;
}
.features strong {
  color: var(--text);
}
.features .material-symbols-outlined {
  color: var(--accent);
  font-size: 22px;
}
.howto li {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  color: var(--text-muted);
  font-size: 14px;
  line-height: 1.5;
}
.howto b {
  color: var(--text);
}
.howto li > div {
  flex: 1;
  min-width: 0;
}
.num {
  flex: none;
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--accent-soft);
  border: 1px solid var(--accent-line);
  color: var(--accent);
  font-size: 13px;
  font-weight: 700;
}
.redirect {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
  margin-top: 8px;
}
.redirect code {
  flex: 1;
  min-width: 0;
  padding: 9px 12px;
  border-radius: 10px;
  background: var(--bg-sunken);
  border: 1px solid var(--border-strong);
  color: var(--text);
  font-size: 13.5px;
  overflow-wrap: anywhere;
  user-select: all;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  justify-content: flex-end;
  padding: var(--space-4) clamp(20px, 4vw, 36px) clamp(16px, 3vh, 28px);
  border-top: 1px solid var(--border);
}
button.primary,
button.secondary,
button.ghost {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 42px;
  padding: 0 18px;
  border-radius: 21px;
  font: inherit;
  font-weight: 650;
  font-size: 14px;
  cursor: pointer;
}
button.primary {
  border: 0;
  background: var(--accent);
  color: var(--accent-ink);
}
button.primary:hover:not(:disabled) {
  filter: brightness(1.08);
}
button.primary:disabled {
  opacity: 0.5;
  cursor: default;
}
button.secondary {
  border: 1px solid var(--border-strong);
  background: var(--surface);
  color: var(--text);
}
button.secondary:hover {
  background: var(--surface-hover);
}
button.secondary.inline {
  height: 34px;
  margin-top: 8px;
  display: flex;
}
button.ghost {
  margin-right: auto;
  border: 0;
  background: transparent;
  color: var(--text-muted);
}
button.ghost:hover {
  color: var(--text);
  background: var(--surface-hover);
}
.material-symbols-outlined {
  font-size: 20px;
}
.client-form {
  width: 100%;
  display: grid;
  gap: 8px;
}
label {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--text-faint);
}
input {
  height: 48px;
  padding: 0 14px;
  border-radius: 12px;
  border: 1px solid var(--border-strong);
  background: var(--bg-sunken);
  color: var(--text);
  font: inherit;
  font-size: 15px;
  letter-spacing: 0.02em;
  outline: none;
}
input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}
input[aria-invalid="true"] {
  border-color: var(--danger);
}
.hint {
  margin: 0;
  font-size: 12.5px;
  color: var(--text-faint);
}
.hint.warn {
  color: var(--danger);
}
.error {
  margin: 0;
  padding: 10px 12px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--danger) 14%, transparent);
  color: var(--text);
  font-size: 13px;
  line-height: 1.45;
}
.fineprint {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-faint);
}
.big-icon {
  font-size: 52px;
  color: var(--accent);
}
.pulse {
  animation: pulse 1.6s ease-in-out infinite;
}
@keyframes pulse {
  50% {
    opacity: 0.5;
    transform: scale(0.94);
  }
}
</style>
