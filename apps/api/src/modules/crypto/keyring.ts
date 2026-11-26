import { env } from "../../config/env";
import { HttpError } from "../../utils/http-error";
import { generateMasterKekHex } from "./envelope";

const HEX_KEY_REGEX = /^[0-9a-fA-F]{64}$/;

class KekKeyring {
  private readonly keys = new Map<number, string>();
  private activeVersion: number;

  constructor() {
    this.activeVersion = env.AEGIS_KEK_VERSION;
    this.keys.set(env.AEGIS_KEK_VERSION, env.AEGIS_MASTER_KEK);

    // Optional JSON keyring preload: AEGIS_KEK_ARCHIVE='{"1":"0123..."}'
    const archiveRaw = process.env.AEGIS_KEK_ARCHIVE;
    if (archiveRaw) {
      try {
        const parsed = JSON.parse(archiveRaw) as Record<string, string>;
        for (const [verStr, hex] of Object.entries(parsed)) {
          const ver = Number(verStr);
          if (Number.isInteger(ver) && ver > 0 && HEX_KEY_REGEX.test(hex)) {
            this.keys.set(ver, hex);
            if (ver > this.activeVersion) {
              this.activeVersion = ver;
            }
          }
        }
      } catch {
        // Ignore malformed archive env
      }
    }
  }

  public getActiveKek(): { version: number; hex: string } {
    const hex = this.keys.get(this.activeVersion);
    if (!hex) {
      throw new HttpError(
        500,
        `Active Master KEK version ${this.activeVersion} is missing from keyring`,
        "KEYRING_ERROR"
      );
    }
    return { version: this.activeVersion, hex };
  }

  public getKekForVersion(version: number): string {
    const hex = this.keys.get(version);
    if (!hex) {
      throw new HttpError(
        500,
        `Master KEK version ${version} is not loaded in keyring`,
        "KEYRING_VERSION_MISSING"
      );
    }
    return hex;
  }

  public registerNextKekVersion(customKekHex?: string): {
    previousVersion: number;
    newVersion: number;
    newKekHex: string;
  } {
    const newKekHex = customKekHex ?? generateMasterKekHex();
    if (!HEX_KEY_REGEX.test(newKekHex)) {
      throw new HttpError(
        400,
        "Invalid Master KEK: expected 64 hexadecimal characters",
        "INVALID_KEK"
      );
    }
    const previousVersion = this.activeVersion;
    const newVersion = previousVersion + 1;
    this.keys.set(newVersion, newKekHex);
    this.activeVersion = newVersion;

    return { previousVersion, newVersion, newKekHex };
  }
}

export const keyring = new KekKeyring();
