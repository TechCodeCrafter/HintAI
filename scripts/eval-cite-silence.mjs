#!/usr/bin/env node
/**
 * Score cite-or-silence on the Northstar pack.
 * Local only: retrieval plus the offline answer route, no model call.
 */
import { formatCiteSilenceReport, runCiteSilenceEval } from "../src/lib/search/eval/cite-silence-runner.ts";

const report = await runCiteSilenceEval();
console.log(formatCiteSilenceReport(report));
process.exitCode = report.pass ? 0 : 1;
