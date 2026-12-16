#!/usr/bin/env node
// Runs the TypeScript entry point through tsx (a pinned dev dependency of the repo).
import { register } from "tsx/esm/api";

register();
await import("../src/main.ts");
