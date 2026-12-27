import { ApiClientError } from "./client";

const GENERIC_MESSAGE = "Something went wrong. Please try again.";

/** The sentence to show a person after a failed request; the client already words server errors kindly. */
export function friendlyMessage(error: unknown, fallback: string = GENERIC_MESSAGE): string {
  return error instanceof ApiClientError && error.message ? error.message : fallback;
}
