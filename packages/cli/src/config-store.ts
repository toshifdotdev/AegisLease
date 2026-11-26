import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface CliStoredConfig {
  apiUrl: string;
  apiToken: string;
}

export function getDefaultConfigPath(): string {
  return path.join(os.homedir(), ".aegislease", "config.json");
}

export function saveCliConfig(
  config: CliStoredConfig,
  customPath = getDefaultConfigPath()
): void {
  const dir = path.dirname(customPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(customPath, JSON.stringify(config, null, 2), {
    encoding: "utf8",
    mode: 0o600,
  });
}

export function loadCliConfig(
  customPath = getDefaultConfigPath()
): CliStoredConfig {
  const envUrl = process.env.AEGIS_API_URL;
  const envToken = process.env.AEGIS_API_TOKEN;
  if (envUrl && envToken) {
    return { apiUrl: envUrl.replace(/\/+$/, ""), apiToken: envToken.trim() };
  }

  if (!fs.existsSync(customPath)) {
    throw new Error(
      'Not authenticated. Run "aegislease login --token <agl_pat_...>" or set AEGIS_API_URL and AEGIS_API_TOKEN.'
    );
  }

  const parsed = JSON.parse(
    fs.readFileSync(customPath, "utf8")
  ) as Partial<CliStoredConfig>;

  const apiUrl = (envUrl ?? parsed.apiUrl ?? "http://localhost:4000").replace(
    /\/+$/,
    ""
  );
  const apiToken = (envToken ?? parsed.apiToken ?? "").trim();

  if (!apiToken) {
    throw new Error(
      'Missing CLI token. Run "aegislease login --token <agl_pat_...>".'
    );
  }

  return { apiUrl, apiToken };
}
