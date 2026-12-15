import { ipcMain } from "electron";
import type { AppContext } from "../app-context";
import { parseEngineEvent } from "../../shared/engine";

// OWNER: engine agent. Channels of the engine window (contract in src/shared/engine.ts).
//
//   engine:getToken   invoke  engine -> main  () => string | null   (rejects on a transient failure: the page retries, see EngineHost.getToken)
//   engine:getConfig  invoke  engine -> main  () => EngineConfig | null
//   engine:event      send    engine -> main  (event: EngineEvent)
//   engine:command    push    main -> engine  (EngineHost.command)
//
// Every handler checks context.senderIs(event, "engine") (the engine page's main frame) and re-validates input.

export function registerEngineIpc(context: AppContext): void {
  const engine = context.engine;

  ipcMain.handle("engine:getToken", async event => (context.senderIs(event, "engine") ? engine.getToken() : null));

  ipcMain.handle("engine:getConfig", event => (context.senderIs(event, "engine") ? engine.getConfig() : null));

  ipcMain.on("engine:event", (event, input: unknown) => {
    if (!context.senderIs(event, "engine")) return;
    const parsed = parseEngineEvent(input);
    if (parsed) engine.handleEvent(parsed);
  });
}
