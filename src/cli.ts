#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { resolveCompany } from "./company.js";
import { exportPosts } from "./exporter.js";
import { logger } from "./logger.js";
import { normalizePosts, RawPost } from "./parser.js";
import { fetchCompanyPosts, fetchProfilePosts } from "./posts.js";
import { acquireSessionWithPlaywright } from "./playwright.js";
import { resolveProfile } from "./profile.js";
import { readCookieHeader, VoyagerClient } from "./utils.js";

interface CliOptions {
  company?: string;
  profile?: string;
  maxPosts: number;
  refreshSession: boolean;
  startDateMs?: number;
  startDateInput?: string;
}

interface FetchResult {
  posts: RawPost[];
  exportLabel: string;
}

async function main(): Promise<void> {
  loadDotEnv();
  const options = parseArgs(process.argv.slice(2));

  if (!options.company && !options.profile) {
    throw new Error("Missing required --company https://www.linkedin.com/company/<name>/posts/ or --profile https://www.linkedin.com/in/<public-id>/");
  }
  if (options.company && options.profile) {
    throw new Error("Use either --company or --profile, not both");
  }

  const cookieHeader = await getCookieHeader(options.refreshSession);
  if (!cookieHeader) {
    throw new Error(
      "No authenticated LinkedIn session found. Set LINKEDIN_COOKIE, run with CHROME_PROFILE_PATH and --refreshSession, or create .linkedin-session/cookies.json with Playwright.",
    );
  }

  const client = new VoyagerClient({ cookieHeader });
  const result = options.company
    ? await fetchCompanyPath(client, options)
    : await fetchProfilePath(client, options);

  logger.info("fetched posts", {
    event: "posts_fetched",
    count: result.posts.length,
    startDate: options.startDateInput,
  });

  const posts = await normalizePosts(result.posts);
  const paths = await exportPosts(posts, { label: result.exportLabel });

  logger.info("exports written", {
    event: "exports_written",
    csvPath: paths.csvPath,
    jsonPath: paths.jsonPath,
    count: posts.length,
  });
}

function parseArgs(args: string[]): CliOptions {
  const options: CliOptions = {
    maxPosts: numberFromEnv("MAX_POSTS", 20),
    refreshSession: false,
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const next = args[index + 1];
    if (arg === "--company") {
      options.company = next;
      index += 1;
    } else if (arg === "--profile") {
      options.profile = next;
      index += 1;
    } else if (arg === "--maxPosts") {
      options.maxPosts = Math.max(1, Number(next ?? options.maxPosts));
      index += 1;
    } else if (arg === "--startDate") {
      if (!next) {
        throw new Error("--startDate requires a YYYY-MM-DD value");
      }
      options.startDateInput = next;
      options.startDateMs = parseStartDate(next);
      index += 1;
    } else if (arg === "--refreshSession") {
      options.refreshSession = true;
    }
  }

  return options;
}

async function fetchCompanyPath(client: VoyagerClient, options: CliOptions): Promise<FetchResult> {
  if (!options.company) {
    throw new Error("Missing --company");
  }

  const company = await resolveCompany(client, options.company);
  logger.info("resolved company", { event: "company_resolved", ...company });

  const posts = await fetchCompanyPosts(client, {
    universalName: company.universalName,
    maxPosts: options.maxPosts,
    startDateMs: options.startDateMs,
  });

  return {
    posts,
    exportLabel: company.name ?? company.universalName,
  };
}

async function fetchProfilePath(client: VoyagerClient, options: CliOptions): Promise<FetchResult> {
  if (!options.profile) {
    throw new Error("Missing --profile");
  }

  const profile = resolveProfile(options.profile);
  logger.info("resolved profile", { event: "profile_resolved", ...profile });

  const posts = await fetchProfilePosts(client, {
    publicIdentifier: profile.publicIdentifier,
    maxPosts: options.maxPosts,
    startDateMs: options.startDateMs,
  });

  return {
    posts,
    exportLabel: profile.name ?? profile.publicIdentifier,
  };
}

function parseStartDate(value: string): number {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    throw new Error("--startDate must use YYYY-MM-DD format");
  }

  const [, year, month, day] = match;
  const parsed = new Date(Number(year), Number(month) - 1, Number(day), 23, 59, 59, 999);
  if (
    parsed.getFullYear() !== Number(year) ||
    parsed.getMonth() !== Number(month) - 1 ||
    parsed.getDate() !== Number(day)
  ) {
    throw new Error(`Invalid --startDate value: ${value}`);
  }
  return parsed.getTime();
}

async function getCookieHeader(refreshSession: boolean): Promise<string | undefined> {
  if (process.env.LINKEDIN_COOKIE) {
    return process.env.LINKEDIN_COOKIE;
  }

  if (refreshSession) {
    const chromeProfilePath = process.env.CHROME_PROFILE_PATH;
    if (!chromeProfilePath) {
      throw new Error("CHROME_PROFILE_PATH is required when using --refreshSession");
    }
    return acquireSessionWithPlaywright({ chromeProfilePath });
  }

  return readCookieHeader();
}

function numberFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function loadDotEnv(): void {
  const envPath = resolve(".env");
  if (!existsSync(envPath)) {
    return;
  }

  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    const separator = trimmed.indexOf("=");
    if (separator === -1) {
      continue;
    }
    const key = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim().replace(/^['"]|['"]$/g, "");
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

main().catch((error) => {
  logger.error("analysis failed", {
    event: "fatal",
    error: error instanceof Error ? error.message : String(error),
  });
  process.exitCode = 1;
});
