import { statSync } from "node:fs";

function directoryExists(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

// Sandboxed Discord builds put their socket in a subdirectory of the runtime directory.
const SANDBOX_SUBDIRECTORIES = [
  "app/com.discordapp.Discord",
  "app/com.discordapp.DiscordCanary",
  "app/com.discordapp.DiscordPTB",
  "app/dev.vencord.Vesktop",
  "snap.discord",
  "snap.discord-canary",
  ".flatpak/dev.vencord.Vesktop/xdg-run"
];

/**
 * Every local IPC endpoint a Discord client may listen on, most likely first: discord-ipc-0 in each
 * candidate directory, then discord-ipc-1, and so on up to 9.
 */
export function discordIpcPaths(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  isDirectory: (path: string) => boolean = directoryExists
): string[] {
  const ids = Array.from({ length: 10 }, (_, id) => id);
  if (platform === "win32") return ids.map(id => `\\\\?\\pipe\\discord-ipc-${id}`);

  const bases = [env.XDG_RUNTIME_DIR, env.TMPDIR, env.TMP, env.TEMP, "/tmp"]
    .filter((value): value is string => typeof value === "string" && value.length > 0)
    .map(value => (value.length > 1 ? value.replace(/\/+$/, "") : value));
  const directories: string[] = [];
  for (const base of new Set(bases)) {
    directories.push(base);
    for (const sub of SANDBOX_SUBDIRECTORIES) {
      const directory = `${base}/${sub}`;
      if (isDirectory(directory)) directories.push(directory);
    }
  }
  return ids.flatMap(id => directories.map(directory => `${directory}/discord-ipc-${id}`));
}
