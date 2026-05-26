import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { NormalizedPost } from "./parser.js";

const CSV_HEADERS: Array<keyof NormalizedPost> = [
  "postUrl",
  "datePosted",
  "first10Words",
  "likes",
  "comments",
  "reposts",
];

export interface ExportOptions {
  label: string;
  outputDir?: string;
  date?: Date;
}

export async function exportPosts(posts: NormalizedPost[], options: ExportOptions): Promise<{ csvPath: string; jsonPath: string }> {
  const outputDir = options.outputDir ?? "output";
  const stem = `${sanitizeFilenamePart(options.label)}_${formatTimestamp(options.date ?? new Date())}`;
  const csvPath = join(outputDir, `${stem}.csv`);
  const jsonPath = join(outputDir, `${stem}.json`);

  await mkdir(dirname(csvPath), { recursive: true });
  await writeFile(csvPath, toCsv(posts), "utf8");
  await writeFile(jsonPath, `${JSON.stringify(posts, null, 2)}\n`, "utf8");

  return { csvPath, jsonPath };
}

export function toCsv(posts: NormalizedPost[]): string {
  const lines = [
    CSV_HEADERS.join(","),
    ...posts.map((post) => CSV_HEADERS.map((header) => csvCell(post[header])).join(",")),
  ];
  return `${lines.join("\n")}\n`;
}

function csvCell(value: string | number): string {
  const text = String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function sanitizeFilenamePart(value: string): string {
  const normalized = value.trim().toLowerCase().replace(/&/g, "and");
  const safe = normalized.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return safe || "linkedin_posts";
}

function formatTimestamp(date: Date): string {
  const year = String(date.getFullYear());
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hours = pad(date.getHours());
  const minutes = pad(date.getMinutes());
  const seconds = pad(date.getSeconds());
  return `${year}${month}${day}_${hours}${minutes}${seconds}`;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}
