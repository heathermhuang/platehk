import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { releaseNotes } from "../assets/changelog-releases.mjs";

const notesPath = "assets/changelog-releases.mjs";
const publicFiles = /^(?:[^/]+\.html|agent\.md|auth\.md|skill\.md|llms\.txt|robots\.txt|sw\.js)$/;
const publicDirectories = /^(?:(?:\.well-known|api|assets|auction-results|cloudflare-worker|data|mcp|plates|refresh-worker|services)\/|scripts\/(?:build_|update_|parse_|sync_))/;
const isText = (value) => typeof value === "string" && value.trim().length > 0;

const ids = new Set();
let previousDate = "9999-12-31";
for (const { id, date, prs, en, zh } of releaseNotes) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || ids.has(id)) {
    throw new Error(`Invalid or duplicate changelog ID: ${id}`);
  }
  ids.add(id);
  const parsed = new Date(date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.valueOf())
      || parsed.toISOString().slice(0, 10) !== date || date > previousDate) {
    throw new Error(`Invalid or out-of-order changelog date: ${id} (${date})`);
  }
  previousDate = date;
  if (!Array.isArray(prs) || !prs.length || !prs.every((number) => Number.isSafeInteger(number) && number > 0)) {
    throw new Error(`Add the source PR numbers for ${id}`);
  }
  for (const [language, copy] of Object.entries({ en, zh })) {
    if (!isText(copy?.title) || !Array.isArray(copy.points) || !copy.points.length || !copy.points.every(isText)) {
      throw new Error(`Add a ${language} title and summary for ${id}`);
    }
  }
}

const eventPath = process.argv[2];
if (eventPath) {
  const pullRequest = JSON.parse(readFileSync(eventPath, "utf8")).pull_request;
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
  // pull_request CI checks the merge preview, whose first parent is the base tree.
  const changedPaths = git("diff", "--name-only", "--no-renames", "-z", "HEAD^1", "HEAD").split("\0");
  const priorBlob = git("ls-tree", "HEAD^1", "--", notesPath);
  const priorNotes = priorBlob
    ? (await import(`data:text/javascript;base64,${Buffer.from(git("show", `HEAD^1:${notesPath}`)).toString("base64")}`)).releaseNotes
    : [];
  const priorIds = new Set(priorNotes.map(({ id }) => id));
  const addedNote = releaseNotes.some(({ id }) => !priorIds.has(id));
  const rationale = /^Changelog:\s*no public impact\s*-\s*\S[^\r\n]*/im.test(pullRequest.body || "");
  if (priorNotes.some(({ id }) => !ids.has(id))) {
    throw new Error("Keep existing changelog IDs and entries so published links stay valid.");
  }
  if (changedPaths.some((path) => publicFiles.test(path) || publicDirectories.test(path)) && !addedNote && !rationale) {
    throw new Error("Add a bilingual entry to assets/changelog-releases.mjs or include 'Changelog: no public impact - <reason>' in the PR description.");
  }
}

console.log(`Checked ${releaseNotes.length} bilingual changelog entries.`);
