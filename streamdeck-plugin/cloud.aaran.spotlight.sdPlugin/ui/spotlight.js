// Property inspector for every Spotlight action. Talks only to the Stream Deck app (which relays
// messages to the plugin). The plugin owns the companion connection and the token; this page never
// sees the token.
"use strict";

(() => {
  const $ = id => document.getElementById(id);
  const STATUS_TEXT = {
    connected: "Connected",
    connecting: "Connecting...",
    disconnected: "Not reachable, retrying",
    unpaired: "Not paired",
    unauthorized: "Token refused, pair again",
    pairing: "Waiting for approval in Spotlight..."
  };
  const VOLUME_ACTIONS = ["cloud.aaran.spotlight.volumeup", "cloud.aaran.spotlight.volumedown"];
  const DIAL_ACTION = "cloud.aaran.spotlight.dial";

  let socket = null;
  let context = null;
  let actionUuid = null;
  let settings = {};
  let editingConnection = false;

  function send(event, extra) {
    if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ event, context, ...extra }));
  }

  function toPlugin(payload) {
    send("sendToPlugin", { action: actionUuid, payload });
  }

  function saveSettings() {
    send("setSettings", { payload: settings });
  }

  function showMessage(text) {
    $("message").hidden = !text;
    $("message").textContent = text || "";
  }

  function render(status) {
    $("dot").className = `dot ${status.status}`;
    $("status").textContent = STATUS_TEXT[status.status] || status.status;
    const pairing = status.status === "pairing";
    $("pair").disabled = pairing;
    $("pair").textContent = status.paired ? "Pair again" : "Pair";
    $("forget").disabled = !status.paired || pairing;
    $("retry").disabled = pairing || status.status === "connected" || !status.paired;
    $("code-box").hidden = !status.pairingCode;
    $("code").textContent = status.pairingCode || "";
    const now = [status.track, status.device ? `on ${status.device}` : null, status.provider ? `(${status.provider} mode)` : null].filter(Boolean).join(" ");
    $("now-row").hidden = !(status.status === "connected" && now);
    $("now").textContent = now;
    if (!editingConnection) {
      $("host").value = status.host;
      $("port").value = String(status.port);
    }
    showMessage(status.message);
  }

  function bindNumber(id, key, min, max) {
    const input = $(id);
    if (settings[key] !== undefined) input.value = String(settings[key]);
    input.addEventListener("change", () => {
      const value = Number(input.value);
      if (input.value === "" || !Number.isFinite(value)) delete settings[key];
      else settings[key] = Math.min(max, Math.max(min, Math.round(value)));
      if (settings[key] !== undefined) input.value = String(settings[key]);
      saveSettings();
    });
  }

  $("pair").addEventListener("click", () => {
    showMessage("");
    toPlugin({ type: "pair" });
  });
  $("retry").addEventListener("click", () => toPlugin({ type: "retry" }));
  $("forget").addEventListener("click", () => toPlugin({ type: "forget" }));
  for (const id of ["host", "port"]) {
    $(id).addEventListener("focus", () => (editingConnection = true));
  }
  $("save").addEventListener("click", () => {
    editingConnection = false;
    toPlugin({ type: "connection", host: $("host").value, port: $("port").value });
  });

  window.connectElgatoStreamDeckSocket = (port, uuid, registerEvent, _info, actionInfo) => {
    context = uuid;
    try {
      const info = JSON.parse(actionInfo);
      actionUuid = info.action;
      settings = (info.payload && info.payload.settings) || {};
    } catch {
      settings = {};
    }
    $("volume-settings").hidden = !VOLUME_ACTIONS.includes(actionUuid);
    $("dial-settings").hidden = actionUuid !== DIAL_ACTION;
    if (VOLUME_ACTIONS.includes(actionUuid)) bindNumber("step", "step", 1, 25);
    if (actionUuid === DIAL_ACTION) {
      bindNumber("volumeStep", "volumeStep", 1, 10);
      bindNumber("seekStep", "seekStep", 1, 30);
    }

    socket = new WebSocket(`ws://127.0.0.1:${port}`);
    socket.addEventListener("open", () => {
      socket.send(JSON.stringify({ event: registerEvent, uuid }));
      toPlugin({ type: "status" });
    });
    socket.addEventListener("message", event => {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (message.event === "sendToPropertyInspector" && message.payload && message.payload.type === "status") render(message.payload);
      if (message.event === "didReceiveSettings" && message.payload && message.payload.settings) settings = message.payload.settings;
    });
  };
})();
