import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { logger } from "./logger.js";

export const VOYAGER_BASE_URL = "https://www.linkedin.com/voyager/api";
export const LINKEDIN_BASE_URL = "https://www.linkedin.com";
export const DEFAULT_COOKIE_PATH = ".linkedin-session/cookies.json";

export type JsonObject = Record<string, unknown>;

export interface RequestFailure extends Error {
  status?: number;
  body?: string;
}

export interface VoyagerClientOptions {
  cookieHeader: string;
  csrfToken?: string;
  retries?: number;
  minDelayMs?: number;
}

export interface VoyagerRequestOptions {
  params?: Record<string, string | number | boolean | undefined>;
  headers?: Record<string, string>;
}

export class VoyagerClient {
  private readonly retries: number;
  private readonly minDelayMs: number;

  constructor(private readonly options: VoyagerClientOptions) {
    this.retries = options.retries ?? 3;
    this.minDelayMs = options.minDelayMs ?? 1200;
  }

  async getJson<T = unknown>(uri: string, requestOptions: VoyagerRequestOptions = {}): Promise<T> {
    const url = buildVoyagerUrl(uri, requestOptions.params);
    return retry(
      async (attempt) => {
        await sleep(this.minDelayMs + Math.floor(Math.random() * 900));
        logger.debug("voyager request", { event: "voyager_request", url, attempt });

        const response = await fetch(url, {
          method: "GET",
          headers: {
            ...voyagerHeaders(this.options.cookieHeader, this.options.csrfToken),
            ...requestOptions.headers,
          },
        });

        const text = await response.text();
        if (!response.ok) {
          logger.warn("voyager request failed", {
            event: response.status === 401 || response.status === 403 ? "auth_expiration" : response.status === 429 ? "rate_limited" : "request_failure",
            url,
            status: response.status,
            attempt,
          });
          const error = new Error(`Voyager request failed with ${response.status}`) as RequestFailure;
          error.status = response.status;
          error.body = text.slice(0, 1000);
          throw error;
        }

        try {
          return JSON.parse(text) as T;
        } catch (error) {
          logger.error("voyager json parse failed", {
            event: "voyager_parse_failure",
            url,
            error: error instanceof Error ? error.message : String(error),
          });
          throw error;
        }
      },
      {
        retries: this.retries,
        onRetry: (error, attempt, delayMs) => {
          const status = (error as RequestFailure).status;
          logger.warn("voyager request retry", {
            event: status === 429 ? "rate_limited" : "request_failure",
            url,
            status,
            attempt,
            delayMs,
            error: error instanceof Error ? error.message : String(error),
          });
        },
      },
    );
  }
}

export function voyagerHeaders(cookieHeader: string, csrfToken?: string): Record<string, string> {
  const token = csrfToken ?? extractCsrfToken(cookieHeader);
  return {
    "accept": "application/vnd.linkedin.normalized+json+2.1",
    "accept-language": "en-AU,en-GB;q=0.9,en-US;q=0.8,en;q=0.7",
    "cookie": cookieHeader,
    "csrf-token": token,
    "user-agent": [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_13_5)",
      "AppleWebKit/537.36 (KHTML, like Gecko)",
      "Chrome/66.0.3359.181 Safari/537.36",
    ].join(" "),
    "x-li-lang": "en_US",
    "x-restli-protocol-version": "2.0.0",
  };
}

export function buildVoyagerUrl(uri: string, params: VoyagerRequestOptions["params"] = {}): string {
  const url = new URL(uri.startsWith("http") ? uri : `${VOYAGER_BASE_URL}${uri}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

export async function retry<T>(
  operation: (attempt: number) => Promise<T>,
  options: { retries: number; onRetry?: (error: unknown, attempt: number, delayMs: number) => void },
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= options.retries + 1; attempt += 1) {
    try {
      return await operation(attempt);
    } catch (error) {
      lastError = error;
      if (attempt > options.retries || !isRetryable(error)) {
        throw error;
      }
      const delayMs = exponentialBackoffMs(attempt);
      options.onRetry?.(error, attempt, delayMs);
      await sleep(delayMs);
    }
  }
  throw lastError;
}

export function isRetryable(error: unknown): boolean {
  const status = (error as RequestFailure | undefined)?.status;
  return status === undefined || status === 408 || status === 409 || status === 425 || status === 429 || status >= 500;
}

export function exponentialBackoffMs(attempt: number): number {
  const jitter = Math.floor(Math.random() * 500);
  return Math.min(30_000, 1000 * 2 ** (attempt - 1) + jitter);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseCompanyUniversalName(companyUrl: string): string {
  const url = new URL(companyUrl);
  const parts = url.pathname.split("/").filter(Boolean);
  const companyIndex = parts.indexOf("company");
  const universalName = companyIndex >= 0 ? parts[companyIndex + 1] : undefined;
  if (!universalName) {
    throw new Error(`Could not resolve company universal name from URL: ${companyUrl}`);
  }
  return decodeURIComponent(universalName);
}

export function parseProfilePublicIdentifier(profileUrl: string): string {
  const url = new URL(profileUrl);
  const parts = url.pathname.split("/").filter(Boolean);
  const profileIndex = parts.indexOf("in");
  const publicIdentifier = profileIndex >= 0 ? parts[profileIndex + 1] : undefined;
  if (!publicIdentifier) {
    throw new Error(`Could not resolve profile public identifier from URL: ${profileUrl}`);
  }
  return decodeURIComponent(publicIdentifier);
}

export function extractCsrfToken(cookieHeader: string): string {
  const jsession = cookieHeader
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("JSESSIONID="));
  if (!jsession) {
    return "";
  }
  return decodeURIComponent(jsession.slice("JSESSIONID=".length)).replace(/^"|"$/g, "");
}

export async function readCookieHeader(cookiePath = DEFAULT_COOKIE_PATH): Promise<string | undefined> {
  try {
    const content = await readFile(cookiePath, "utf8");
    const parsed = JSON.parse(content) as unknown;
    if (!Array.isArray(parsed)) {
      return undefined;
    }
    return cookiesToHeader(parsed.filter(isCookieLike));
  } catch {
    return undefined;
  }
}

export interface CookieLike {
  name: string;
  value: string;
}

export function isCookieLike(value: unknown): value is CookieLike {
  return typeof value === "object" && value !== null && typeof (value as CookieLike).name === "string" && typeof (value as CookieLike).value === "string";
}

export function cookiesToHeader(cookies: CookieLike[]): string {
  return cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
}

export async function writeJsonFile(path: string, data: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

export async function saveDebugJson(kind: "raw" | "normalized", name: string, data: unknown): Promise<void> {
  const safeName = name.replace(/[^a-zA-Z0-9._-]/g, "_");
  await writeJsonFile(join("debug", kind, `${safeName}.json`), data);
}

export function firstWords(text: string, count: number): string {
  return text.trim().split(/\s+/).filter(Boolean).slice(0, count).join(" ");
}

export function toNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Number(value.replace(/,/g, ""));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function repoPath(...parts: string[]): string {
  const thisFile = fileURLToPath(import.meta.url);
  return join(dirname(thisFile), "..", ...parts);
}
