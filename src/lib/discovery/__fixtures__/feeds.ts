import { readFileSync } from "node:fs";
import type { Board } from "../boards";
import type { FetchLike } from "../types";

const fixture = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), "utf8");

const ROUTES: Record<string, string> = {
  "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true": "greenhouse-acme.json",
  "https://api.lever.co/v0/postings/tala?mode=json": "lever-tala.json",
  "https://api.ashbyhq.com/posting-api/job-board/ramp?includeCompensation=true": "ashby-ramp.json",
  "https://open.canada.ca/jobbank.csv": "jobbank.csv",
};

export const BOARDS: Board[] = [
  { ats: "greenhouse", token: "acme", company: "Acme" },
  { ats: "lever", token: "tala", company: "Tala" },
  { ats: "ashby", token: "ramp", company: "Ramp" },
  { ats: "greenhouse", token: "retired-board", company: "Gone" },
];

export const JOB_BANK_URL = "https://open.canada.ca/jobbank.csv";

/** Serves fixtures; any other URL is a 404 (the tests never touch the network). */
export const fakeFetch: FetchLike = async (url) => {
  const file = ROUTES[url];
  return file ? new Response(fixture(file), { status: 200 }) : new Response("not found", { status: 404 });
};
