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

export async function exportPosts(posts: NormalizedPost[], outputDir = "output"): Promise<{ csvPath: string; jsonPath: string }> {
  const csvPath = join(outputDir, "posts.csv");
  const jsonPath = join(outputDir, "posts.json");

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
