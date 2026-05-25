import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { logger } from "./logger.js";
import { cookiesToHeader, DEFAULT_COOKIE_PATH } from "./utils.js";

interface BrowserCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: "Strict" | "Lax" | "None";
}

export interface PlaywrightSessionOptions {
  chromeProfilePath: string;
  cookiePath?: string;
}

export async function acquireSessionWithPlaywright(options: PlaywrightSessionOptions): Promise<string> {
  const { chromium } = await import("playwright");
  const cookiePath = options.cookiePath ?? DEFAULT_COOKIE_PATH;

  logger.info("opening persistent chrome profile for session reuse", {
    event: "playwright_session",
    chromeProfilePath: options.chromeProfilePath,
  });

  const context = await chromium.launchPersistentContext(options.chromeProfilePath, {
    channel: "chrome",
    chromiumSandbox: true,
    headless: false,
    ignoreDefaultArgs: ["--no-sandbox"],
  });

  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto("https://www.linkedin.com/feed/", { waitUntil: "domcontentloaded" });

  logger.info("complete LinkedIn sign-in in the browser if needed, then return to this terminal", {
    event: "playwright_session_waiting",
  });

  await page.waitForURL(/linkedin\.com\/(feed|in|company|mynetwork|notifications)/, { timeout: 0 });
  const cookies = (await context.cookies("https://www.linkedin.com")) as BrowserCookie[];
  await mkdir(dirname(cookiePath), { recursive: true });
  await writeFile(cookiePath, `${JSON.stringify(cookies, null, 2)}\n`, "utf8");
  await context.close();

  logger.info("saved linkedin session cookies", {
    event: "playwright_session_saved",
    cookiePath,
    cookieCount: cookies.length,
  });

  return cookiesToHeader(cookies);
}
