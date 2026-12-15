import { streamDeck } from "@elgato/streamdeck";
import { DialAction } from "./actions/dial.js";
import {
  LikeAction,
  MuteAction,
  NextAction,
  NowPlayingAction,
  PlayPauseAction,
  PreviousAction,
  RepeatAction,
  ShuffleAction,
  VolumeDownAction,
  VolumeUpAction
} from "./actions/keys.js";
import { hub } from "./hub.js";
import type { GlobalSettings } from "./types.js";

streamDeck.logger.setLevel("info");

for (const instance of [
  new PlayPauseAction(),
  new NextAction(),
  new PreviousAction(),
  new LikeAction(),
  new ShuffleAction(),
  new RepeatAction(),
  new VolumeUpAction(),
  new VolumeDownAction(),
  new MuteAction(),
  new NowPlayingAction(),
  new DialAction()
]) {
  streamDeck.actions.registerAction(instance);
}

/** Messages the property inspector sends (ui/spotlight.html). */
type InspectorMessage =
  { type: "status" } | { type: "pair" } | { type: "forget" } | { type: "retry" } | { type: "connection"; host: string; port: number | string };

/** What the property inspector shows. Never includes the token. */
function inspectorStatus(message?: string) {
  const { client } = hub;
  const snapshot = client.snapshot;
  return {
    type: "status",
    status: client.status,
    host: client.connection.host,
    port: client.connection.port,
    paired: client.connection.paired,
    pairingCode: client.pairingCode,
    message: message ?? client.lastError,
    provider: snapshot?.provider ?? null,
    device: snapshot?.device?.name ?? null,
    track: snapshot?.track ? `${snapshot.track.title} - ${snapshot.track.artists.join(", ")}` : null
  };
}

function sendStatus(message?: string) {
  void streamDeck.ui.sendToPropertyInspector(inspectorStatus(message)).catch((): void => undefined);
}

hub.onStatusChange(() => sendStatus());

streamDeck.ui.onSendToPlugin<InspectorMessage>(async ev => {
  const message = ev.payload;
  if (!message || typeof message !== "object" || !("type" in message)) return;
  try {
    switch (message.type) {
      case "status":
        sendStatus();
        break;
      case "retry":
        hub.client.retryNow();
        sendStatus();
        break;
      case "connection":
        await hub.client.setConnection(message.host, message.port);
        sendStatus("Saved.");
        break;
      case "forget":
        await hub.client.forget();
        sendStatus("This Stream Deck forgot its token. Revoke it in Spotlight's settings too if you no longer use it.");
        break;
      case "pair":
        sendStatus();
        await hub.client.pair();
        sendStatus("Paired with Spotlight.");
        break;
    }
  } catch (error) {
    streamDeck.logger.warn(`Property inspector request ${message.type} failed: ${error instanceof Error ? error.message : String(error)}`);
    sendStatus(error instanceof Error ? error.message : String(error));
  }
});

// Settings changed elsewhere (another property inspector instance) are applied straight away.
streamDeck.settings.onDidReceiveGlobalSettings<GlobalSettings>(ev => hub.client.configure(ev.settings));

void streamDeck
  .connect()
  .then(() => streamDeck.settings.getGlobalSettings<GlobalSettings>())
  .then(settings => hub.start(settings))
  .catch(error => streamDeck.logger.error(`Spotlight plugin failed to start: ${error instanceof Error ? error.message : String(error)}`));
