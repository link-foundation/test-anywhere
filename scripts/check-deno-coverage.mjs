#!/usr/bin/env node
import { checkCoverage } from './coverage.mjs';

await checkCoverage('deno');
