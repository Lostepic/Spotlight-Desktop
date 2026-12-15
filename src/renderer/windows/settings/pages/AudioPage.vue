<script setup lang="ts">
import SettingSection from "../components/SettingSection.vue";
import SettingRow from "../components/SettingRow.vue";
import SettingToggle from "../components/SettingToggle.vue";
import InfoCard from "../components/InfoCard.vue";
import StatusBanner from "../components/StatusBanner.vue";
import { useSettings } from "../state";

const s = useSettings();
</script>

<template>
  <div>
    <StatusBanner
      tone="neutral"
      :dot="false"
      icon="high_quality"
      tile="#10b981"
      title="Up to 256 kbps AAC on the built-in player"
      detail="The same quality as Spotify's web player. For lossless, play on the official Spotify app."
    >
      <template #actions>
        <button type="button" class="btn" @click="s.openHelp('spotifyAudioQuality')">
          <span class="material-symbols-outlined" aria-hidden="true">open_in_new</span>About audio quality
        </button>
      </template>
    </StatusBanner>

    <SettingSection label="Sound quality" plain>
      <div data-setting="audioQuality">
        <InfoCard icon="high_quality" title="Built-in player">
          <p>
            The built-in player uses Spotify's official Web Playback SDK, so it streams at the same quality as Spotify's web player: up to
            <b>256 kbps AAC</b> with Premium.
          </p>
        </InfoCard>
        <InfoCard icon="graphic_eq" title="Lossless with the official app">
          <p>Choose the official Spotify app under <b>Play on</b> (in the player bar or on the Playback page), then in the Spotify app:</p>
          <ol>
            <li>Open <b>Settings</b>, then <b>Audio quality</b>.</li>
            <li>Set <b>Streaming quality</b> to <b>Lossless</b> (needs Premium).</li>
            <li>Keep controlling playback from Spotlight. The official app does the playing at full quality.</li>
          </ol>
        </InfoCard>
      </div>
    </SettingSection>

    <SettingSection label="Output">
      <SettingRow id="audioOutput">
        <template #description>
          <template v-if="s.platform.isWindows">
            To use a different speaker, open Windows Settings → System → Sound → Volume mixer and choose an output device for Spotlight Desktop.
          </template>
          <template v-else>To use a different speaker, choose an output device for Spotlight Desktop in your system's sound settings.</template>
        </template>
      </SettingRow>
      <SettingRow id="enableSpeakerFill" restart>
        <SettingToggle v-model="s.enableSpeakerFill" @change="s.settingChangedRequiresRestart" />
      </SettingRow>
    </SettingSection>

    <SettingSection label="Equalizer" plain>
      <div data-setting="equalizer">
        <InfoCard icon="equalizer" title="No built-in equalizer">
          <p>
            Spotlight has no built-in equalizer. The built-in player's audio is copy-protected and cannot be processed inside the app, and Spotlight never
            decrypts or records streams.
          </p>
          <p v-if="s.platform.isWindows">
            For EQ, use a system-wide equalizer such as <a href="#" @click.prevent="s.openHelp('equalizerApo')">Equalizer APO</a> (with a front end like Peace).
            It applies to the built-in player and to the official Spotify app alike.
          </p>
          <p v-else>
            For EQ, use a system-wide equalizer for your operating system. It applies to every app on that output, including the built-in player and the
            official Spotify app.
          </p>
        </InfoCard>
      </div>
    </SettingSection>
  </div>
</template>
