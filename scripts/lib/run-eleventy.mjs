import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

export function spawnEleventy(args, { repoRoot = process.cwd(), env = process.env, stdio = "inherit", encoding } = {}) {
  const localCli = path.join(repoRoot, "node_modules", "@11ty", "eleventy", "cmd.cjs");
  const options = { cwd: repoRoot, env, stdio };
  if (encoding) {
    options.encoding = encoding;
  }
  if (existsSync(localCli)) {
    return spawnSync(process.execPath, [localCli, ...args], options);
  }
  const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";
  return spawnSync(npxCmd, ["eleventy", ...args], options);
}
