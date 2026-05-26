import { logger } from "./logger.js";
import { extractTimestamp, RawPost } from "./parser.js";
import { JsonObject, saveDebugJson, VoyagerClient } from "./utils.js";

export interface FetchCompanyPostsOptions {
  universalName: string;
  maxPosts: number;
  startDateMs?: number;
}

export interface FetchProfilePostsOptions {
  publicIdentifier: string;
  maxPosts: number;
  startDateMs?: number;
}

interface FetchFeedPostsOptions {
  ownerType: "company" | "profile";
  ownerId: string;
  maxPosts: number;
  startDateMs?: number;
}

interface FeedResponse {
  elements?: unknown[];
  data?: {
    "*elements"?: unknown[];
    paging?: {
      total?: number;
      count?: number;
      start?: number;
    };
  };
  included?: unknown[];
  metadata?: unknown;
}

export async function fetchCompanyPosts(client: VoyagerClient, options: FetchCompanyPostsOptions): Promise<RawPost[]> {
  return fetchFeedPosts(client, {
    ownerType: "company",
    ownerId: options.universalName,
    maxPosts: options.maxPosts,
    startDateMs: options.startDateMs,
  });
}

export async function fetchProfilePosts(client: VoyagerClient, options: FetchProfilePostsOptions): Promise<RawPost[]> {
  return fetchFeedPosts(client, {
    ownerType: "profile",
    ownerId: options.publicIdentifier,
    maxPosts: options.maxPosts,
    startDateMs: options.startDateMs,
  });
}

async function fetchFeedPosts(client: VoyagerClient, options: FetchFeedPostsOptions): Promise<RawPost[]> {
  const posts: RawPost[] = [];
  const seen = new Set<string>();
  let start = 0;
  let page = 0;
  const count = Math.min(100, Math.max(10, options.maxPosts));

  while (posts.length < options.maxPosts && page < 50) {
    logger.info("fetching feed page", {
      event: "feed_posts_fetch",
      ownerType: options.ownerType,
      ownerId: options.ownerId,
      start,
      count,
    });

    const data = await client.getJson<FeedResponse>("/feed/updates", {
      params: feedParams(options.ownerType, options.ownerId, count, start),
    });

    await saveDebugJson("raw", `feed-${options.ownerType}-${options.ownerId}-${start}`, data);

    const rawElements = resolveFeedElements(data);
    if (rawElements.length === 0) {
      logger.warn("feed page returned no elements", {
        event: "missing_fields",
        ownerType: options.ownerType,
        ownerId: options.ownerId,
        start,
      });
      break;
    }

    for (const element of rawElements) {
      if (!isObject(element)) {
        continue;
      }
      const id = postIdentity(element);
      if (!id || seen.has(id)) {
        continue;
      }
      if (options.startDateMs !== undefined && !isOnOrBeforeStartDate(element, options.startDateMs, id)) {
        continue;
      }
      seen.add(id);
      posts.push({ id, raw: element });
      if (posts.length >= options.maxPosts) {
        break;
      }
    }

    start += rawElements.length;
    page += 1;
  }

  if (posts.length < options.maxPosts && page >= 50) {
    logger.warn("stopped feed pagination at page cap", {
      event: "pagination_limit",
      ownerType: options.ownerType,
      ownerId: options.ownerId,
      collected: posts.length,
      maxPosts: options.maxPosts,
    });
  }

  return posts;
}

function feedParams(ownerType: "company" | "profile", ownerId: string, count: number, start: number): Record<string, string | number> {
  const common = {
    moduleKey: "member-share",
    count,
    start,
  };

  if (ownerType === "company") {
    return {
      ...common,
      companyUniversalName: ownerId,
      q: "companyFeedByUniversalName",
    };
  }

  return {
    ...common,
    profileId: ownerId,
    q: "memberShareFeed",
  };
}

function isOnOrBeforeStartDate(post: JsonObject, startDateMs: number, id: string): boolean {
  const timestamp = extractTimestamp(post);
  if (!timestamp) {
    logger.warn("skipping post without timestamp for start date filter", {
      event: "missing_fields",
      postId: id,
      field: "timestamp",
    });
    return false;
  }
  return timestamp <= startDateMs;
}

function resolveFeedElements(data: FeedResponse): JsonObject[] {
  if (Array.isArray(data.elements)) {
    return data.elements.filter(isObject).map((element) => hydrateFeedUpdate(element, data.included));
  }

  const refs = Array.isArray(data.data?.["*elements"]) ? data.data["*elements"].filter((value): value is string => typeof value === "string") : [];
  if (!refs.length || !Array.isArray(data.included)) {
    return [];
  }

  const includedByUrn = new Map<string, JsonObject>();
  for (const item of data.included) {
    if (isObject(item) && typeof item.entityUrn === "string") {
      includedByUrn.set(item.entityUrn, item);
    }
  }

  return refs
    .map((ref) => includedByUrn.get(ref))
    .filter(isObject)
    .map((element) => hydrateFeedUpdate(element, data.included));
}

function hydrateFeedUpdate(update: JsonObject, included: unknown[] | undefined): JsonObject {
  if (!Array.isArray(included)) {
    return update;
  }

  const activityUrn = activityUrnFromUpdate(update);
  const valueRef = typeof update["*value"] === "string" ? update["*value"] : undefined;
  const value = valueRef ? included.find((item) => isObject(item) && item.entityUrn === valueRef) : undefined;
  const socialDetail = activityUrn
    ? included.find((item) => isObject(item) && item.entityUrn === `urn:li:fs_socialDetail:${activityUrn}`)
    : undefined;
  const socialActivityCounts = activityUrn
    ? included.find((item) => isObject(item) && item.entityUrn === `urn:li:fs_socialActivityCounts:${activityUrn}`)
    : undefined;

  return {
    ...update,
    value: isObject(value) ? value : undefined,
    socialDetail: isObject(socialDetail) ? socialDetail : update.socialDetail,
    socialActivityCounts: isObject(socialActivityCounts) ? socialActivityCounts : undefined,
  };
}

function activityUrnFromUpdate(update: JsonObject): string {
  if (typeof update.urn === "string" && update.urn.startsWith("urn:li:activity:")) {
    return update.urn;
  }
  const entityUrn = typeof update.entityUrn === "string" ? update.entityUrn : "";
  const match = entityUrn.match(/urn:li:activity:\d+/);
  return match?.[0] ?? "";
}

function postIdentity(post: JsonObject): string {
  const direct = stringField(post, ["entityUrn", "urn", "id", "updateUrn"]);
  if (direct) {
    return direct;
  }
  const nested = findUrn(post);
  return nested || JSON.stringify(post).slice(0, 120);
}

function stringField(object: JsonObject, fields: string[]): string {
  for (const field of fields) {
    const value = object[field];
    if (typeof value === "string" && value) {
      return value;
    }
  }
  return "";
}

function findUrn(value: unknown, seen = new Set<unknown>()): string {
  if (typeof value === "string" && /^urn:li:(activity|share|fs_updateV2):/.test(value)) {
    return value;
  }
  if (!isObject(value) || seen.has(value)) {
    return "";
  }
  seen.add(value);
  for (const child of Object.values(value)) {
    const found = findUrn(child, seen);
    if (found) {
      return found;
    }
  }
  return "";
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
