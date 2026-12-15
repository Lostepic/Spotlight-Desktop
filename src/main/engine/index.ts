// Spotlight's built-in engine (main side). See docs/ARCHITECTURE.md "Built-in engine".
export { EngineHost, type EngineHostDeps, type EnginePage } from "./host";
export type { EngineAccount, EngineHandle, EngineHostEvents } from "./types";
export { registerEngineIpc } from "./ipc";
export { configureEngineCommandLine, configureEngineSession, ENGINE_CSP, enginePartition, engineUserAgent } from "./session";
export { waitForWidevine } from "./widevine";
