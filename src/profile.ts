import { parseProfilePublicIdentifier } from "./utils.js";

export interface ProfileIdentity {
  publicIdentifier: string;
  name?: string;
}

export function resolveProfile(profileUrl: string): ProfileIdentity {
  return {
    publicIdentifier: parseProfilePublicIdentifier(profileUrl),
  };
}
