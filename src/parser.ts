import { extractEngagement } from "./engagement.js";
import { logger } from "./logger.js";
import { firstWords, JsonObject, saveDebugJson, toNumber } from "./utils.js";

export interface RawPost {
  id: string;
  raw: JsonObject;
}

export interface NormalizedPost {
  postUrl: string;
  datePosted: string;
  first10Words: string;
  likes: number;
  comments: number;
  reposts: number;
}

export async function normalizePosts(posts: RawPost[]): Promise<NormalizedPost[]> {
  const normalized: NormalizedPost[] = [];

  for (const post of posts) {
    try {
      normalized.push(normalizePost(post));
    } catch (error) {
      logger.warn("post normalization failed", {
        event: "parsing_failure",
        postId: post.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  await saveDebugJson("normalized", "posts", normalized);
  return normalized;
}

export function normalizePost(post: RawPost): NormalizedPost {
  const text = extractText(post.raw);
  const engagement = extractEngagement(post.raw);
  const timestamp = extractTimestamp(post.raw);
  const postUrl = extractPostUrl(post.raw, post.id);

  if (!text) {
    logger.warn("post text missing", { event: "missing_fields", postId: post.id, field: "text" });
  }
  if (!timestamp) {
    logger.warn("post timestamp missing", { event: "missing_fields", postId: post.id, field: "timestamp" });
  }
  if (!postUrl) {
    logger.warn("post url missing", { event: "missing_fields", postId: post.id, field: "postUrl" });
  }

  return {
    postUrl: postUrl || `https://www.linkedin.com/feed/update/${encodeURIComponent(post.id)}/`,
    datePosted: timestamp ? new Date(timestamp).toISOString() : "",
    first10Words: firstWords(text, 10),
    likes: engagement.likes,
    comments: engagement.comments,
    reposts: engagement.reposts,
  };
}

export function extractText(value: unknown): string {
  const preferred = findStringByKey(value, ["commentary", "text", "shareCommentary", "description"]);
  return preferred.replace(/\s+/g, " ").trim();
}

export function extractTimestamp(value: unknown): number | undefined {
  const timestamp = findNumberByKey(value, ["createdTime", "createdAt", "postedAt", "timestamp", "time"]);
  if (timestamp && timestamp > 10_000_000_000_000) {
    return Math.floor(timestamp / 1000);
  }
  if (timestamp) {
    return timestamp;
  }

  return timestampFromActivityUrn(findStringByPattern(value, /^urn:li:activity:\d+$/));
}

export function extractPostUrl(value: unknown, fallbackId: string): string {
  const url = findStringByKey(value, ["permalink", "url", "shareUrl", "canonicalUrl"]);
  if (url.startsWith("http")) {
    return url;
  }

  const activityUrn = findStringByPattern(value, /^urn:li:(activity|share):/);
  const urn = activityUrn || fallbackId;
  const id = urn.split(":").at(-1);
  return id ? `https://www.linkedin.com/feed/update/urn:li:activity:${id}/` : "";
}

function findStringByKey(value: unknown, keys: string[], seen = new Set<unknown>()): string {
  if (value === null || typeof value !== "object" || seen.has(value)) {
    return "";
  }
  seen.add(value);

  if (!Array.isArray(value)) {
    const object = value as JsonObject;
    for (const key of keys) {
      const candidate = object[key];
      if (typeof candidate === "string" && candidate.trim()) {
        return candidate;
      }
      if (candidate && typeof candidate === "object") {
        const nested = findStringByKey(candidate, keys, seen);
        if (nested) {
          return nested;
        }
      }
    }
  }

  for (const child of Object.values(value as Record<string, unknown>)) {
    const found = findStringByKey(child, keys, seen);
    if (found) {
      return found;
    }
  }
  return "";
}

function findNumberByKey(value: unknown, keys: string[], seen = new Set<unknown>()): number | undefined {
  if (value === null || typeof value !== "object" || seen.has(value)) {
    return undefined;
  }
  seen.add(value);

  if (!Array.isArray(value)) {
    const object = value as JsonObject;
    for (const key of keys) {
      if (object[key] !== undefined) {
        const number = toNumber(object[key]);
        if (number > 0) {
          return number;
        }
      }
    }
  }

  for (const child of Object.values(value as Record<string, unknown>)) {
    const found = findNumberByKey(child, keys, seen);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

function findStringByPattern(value: unknown, pattern: RegExp, seen = new Set<unknown>()): string {
  if (typeof value === "string") {
    return pattern.test(value) ? value : "";
  }
  if (value === null || typeof value !== "object" || seen.has(value)) {
    return "";
  }
  seen.add(value);

  for (const child of Object.values(value as Record<string, unknown>)) {
    const found = findStringByPattern(child, pattern, seen);
    if (found) {
      return found;
    }
  }
  return "";
}

function timestampFromActivityUrn(activityUrn: string): number | undefined {
  const id = activityUrn.split(":").at(-1);
  if (!id || !/^\d+$/.test(id)) {
    return undefined;
  }

  try {
    return Number(BigInt(id) >> 22n);
  } catch {
    return undefined;
  }
}
