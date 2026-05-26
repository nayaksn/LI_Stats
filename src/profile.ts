import { parseProfilePublicIdentifier } from "./utils.js";

export interface ProfileIdentity {
  publicIdentifier: string;
}

export function resolveProfile(profileUrl: string): ProfileIdentity {
  return {
    publicIdentifier: parseProfilePublicIdentifier(profileUrl),
  };
}
