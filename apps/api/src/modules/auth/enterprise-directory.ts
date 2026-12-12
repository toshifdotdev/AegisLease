import { HttpError } from "../../utils/http-error";

/** The legacy global-account flow may run only in the isolated test suite. */
export function requireIsolatedDirectoryTest() {
  if (process.env.NODE_ENV !== "test") {
    throw new HttpError(503, "Workspace SAML sign-in and directory provisioning are temporarily unavailable.", "DIRECTORY_UNAVAILABLE");
  }
}
