import { HttpError } from "../../utils/http-error";

const KEY_REGEX = /^[A-Z][A-Z0-9_]*$/;
const INTERPOLATION_REGEX = /\$\{([A-Z][A-Z0-9_]*)\}/g;

/**
 * Parses standard `.env` file content into key-value pairs.
 * Supports `#` comments, optional `export ` prefixes, single quotes,
 * double quotes with `\n` / `\"` escapes, and inline comments.
 */
export function parseDotenvContent(raw: string): Record<string, string> {
  const result: Record<string, string> = {};
  const lines = raw.replace(/\r\n/g, "\n").split("\n");

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line || line.startsWith("#")) continue;

    const cleaned = line.startsWith("export ")
      ? line.slice("export ".length).trim()
      : line;

    const eqIdx = cleaned.indexOf("=");
    if (eqIdx <= 0) {
      throw new HttpError(
        400,
        `Invalid .env syntax on line ${i + 1}: missing '='`,
        "INVALID_DOTENV_SYNTAX"
      );
    }

    const key = cleaned.slice(0, eqIdx).trim();
    if (!KEY_REGEX.test(key)) {
      throw new HttpError(
        400,
        `Invalid secret key "${key}" on line ${i + 1} (must be UPPER_SNAKE_CASE)`,
        "INVALID_SECRET_KEY"
      );
    }

    let valPart = cleaned.slice(eqIdx + 1).trim();

    if (valPart.startsWith('"')) {
      const closingIdx = valPart.lastIndexOf('"');
      if (closingIdx <= 0) {
        throw new HttpError(
          400,
          `Unterminated double-quoted value for "${key}" on line ${i + 1}`,
          "INVALID_DOTENV_SYNTAX"
        );
      }
      valPart = valPart
        .slice(1, closingIdx)
        .replace(/\\n/g, "\n")
        .replace(/\\r/g, "\r")
        .replace(/\\t/g, "\t")
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, "\\");
    } else if (valPart.startsWith("'")) {
      const closingIdx = valPart.lastIndexOf("'");
      if (closingIdx <= 0) {
        throw new HttpError(
          400,
          `Unterminated single-quoted value for "${key}" on line ${i + 1}`,
          "INVALID_DOTENV_SYNTAX"
        );
      }
      valPart = valPart.slice(1, closingIdx);
    } else {
      // Strip trailing unquoted `# comment`
      const commentIdx = valPart.indexOf(" #");
      if (commentIdx !== -1) {
        valPart = valPart.slice(0, commentIdx).trim();
      }
    }

    if (valPart.length === 0) {
      throw new HttpError(
        400,
        `Secret "${key}" on line ${i + 1} cannot have an empty value`,
        "EMPTY_SECRET_VALUE"
      );
    }

    result[key] = valPart;
  }

  if (Object.keys(result).length === 0) {
    throw new HttpError(
      400,
      "No valid KEY=VALUE pairs found in .env payload",
      "EMPTY_DOTENV"
    );
  }

  return result;
}

/**
 * Formats a secret map into a safely quoted `.env` document.
 */
export function formatSecretsAsDotenv(secrets: Record<string, string>): string {
  const keys = Object.keys(secrets).sort();
  return keys
    .map((key) => {
      const val = secrets[key]!;
      if (/[\s#"'\n\r]/.test(val)) {
        const escaped = val
          .replace(/\\/g, "\\\\")
          .replace(/"/g, '\\"')
          .replace(/\n/g, "\\n")
          .replace(/\r/g, "\\r");
        return `${key}="${escaped}"`;
      }
      return `${key}=${val}`;
    })
    .join("\n");
}

/**
 * Resolves `${OTHER_SECRET}` variable references across a decrypted secret bundle
 * strictly in memory, detecting circular reference chains deterministically.
 */
export function resolveSecretInterpolations(
  rawSecrets: Record<string, string>
): Record<string, string> {
  const resolvedCache: Record<string, string> = {};
  const visiting = new Set<string>();

  const resolveKey = (key: string, depth: number): string => {
    if (key in resolvedCache) return resolvedCache[key]!;
    const rawVal = rawSecrets[key];
    if (rawVal === undefined) return `\${${key}}`;

    if (visiting.has(key)) {
      throw new HttpError(
        400,
        `Circular secret interpolation detected involving "${key}"`,
        "CIRCULAR_SECRET_REFERENCE"
      );
    }
    if (depth > 8) {
      throw new HttpError(
        400,
        `Maximum secret reference depth exceeded at "${key}"`,
        "MAX_INTERPOLATION_DEPTH"
      );
    }

    visiting.add(key);
    const expanded = rawVal.replace(
      INTERPOLATION_REGEX,
      (_match, refKey: string) => {
        if (!(refKey in rawSecrets)) {
          return `\${${refKey}}`;
        }
        return resolveKey(refKey, depth + 1);
      }
    );
    visiting.delete(key);

    resolvedCache[key] = expanded;
    return expanded;
  };

  for (const key of Object.keys(rawSecrets)) {
    resolveKey(key, 0);
  }

  return resolvedCache;
}
