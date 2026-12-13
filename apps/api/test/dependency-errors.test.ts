import { Prisma } from "@prisma/client";
import { expect, it } from "vitest";
import { isDependencyUnavailable } from "../src/middlewares/error-handler";
import { HttpError } from "../src/utils/http-error";

const known = (code: string) => new Prisma.PrismaClientKnownRequestError("x", { code, clientVersion: "test" });
const named = (name: string, message: string) => Object.assign(new Error(message), { name });

it("answers 503 when the database or Redis can't be reached", () => {
  for (const code of ["P1001", "P1002", "P1008", "P1017", "P2024", "P2028"]) expect(isDependencyUnavailable(known(code))).toBe(true);
  expect(isDependencyUnavailable(new Prisma.PrismaClientInitializationError("Can't reach database server", "test"))).toBe(true);
  expect(isDependencyUnavailable(named("MaxRetriesPerRequestError", "Reached the max retries per request limit (which is 1)."))).toBe(true);
  expect(isDependencyUnavailable(new Error("Command timed out"))).toBe(true);
  expect(isDependencyUnavailable(new Error("Connection is closed."))).toBe(true);
  expect(isDependencyUnavailable(new Error("Stream isn't writeable and enableOfflineQueue options is false"))).toBe(true);
  expect(isDependencyUnavailable(new Error("OOM command not allowed when used memory > 'maxmemory'."))).toBe(true);
});

it("keeps bugs and refusals as they were", () => {
  expect(isDependencyUnavailable(known("P2002"))).toBe(false);
  expect(isDependencyUnavailable(new HttpError(403, "no", "FORBIDDEN"))).toBe(false);
  expect(isDependencyUnavailable(new TypeError("Cannot read properties of undefined"))).toBe(false);
  expect(isDependencyUnavailable("a string")).toBe(false);
});
