import { JsonObject, toNumber } from "./utils.js";

export interface EngagementMetrics {
  likes: number;
  comments: number;
  reposts: number;
}

export function extractEngagement(update: JsonObject): EngagementMetrics {
  const candidates = collectObjects(update);

  const likes = firstNumeric(candidates, [
    "numLikes",
    "numReactions",
    "reactionCount",
    "likeCount",
  ]);
  const comments = firstNumeric(candidates, ["numComments", "commentCount", "commentsCount", "totalFirstLevelComments"]);
  const reposts = firstNumeric(candidates, ["numShares", "shareCount", "sharesCount", "repostCount", "numReposts"]);

  return { likes, comments, reposts };
}

function firstNumeric(objects: JsonObject[], keys: string[]): number {
  for (const object of objects) {
    for (const key of keys) {
      if (object[key] !== undefined) {
        return toNumber(object[key]);
      }
    }
  }
  return 0;
}

function collectObjects(value: unknown, objects: JsonObject[] = [], seen = new Set<unknown>()): JsonObject[] {
  if (value === null || typeof value !== "object" || seen.has(value)) {
    return objects;
  }
  seen.add(value);

  if (!Array.isArray(value)) {
    objects.push(value as JsonObject);
  }

  for (const child of Object.values(value as Record<string, unknown>)) {
    if (typeof child === "object" && child !== null) {
      collectObjects(child, objects, seen);
    }
  }
  return objects;
}
