import { readFileSync } from "node:fs";

const config = JSON.parse(readFileSync(new URL("../config/refresh-controller.json", import.meta.url), "utf8"));

export const CONTROL_URL = config.url;
export const CONTROL_REPOSITORY = config.repository;
