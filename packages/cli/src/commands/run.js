import { parseArgs } from 'node:util';
import { existsSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createReport, parseSimulation } from '@soroban-meter/core';
import { redactUrl, resolveRpcUrl, simulateTransaction } from '@soroban-meter/rpc';
import { renderReportTable } from '@soroban-meter/report';
import { UsageError } from '../errors.js';
import { loadScenarios } from '../config.js';
import { NETWORK_OPTIONS, parseNetworkOptions } from '../network-options.js';

function parseLeeway(text) {
  const value = Number(text);
  if (!Number.isInteger(value) || value < 0) throw new UsageError(`--leeway must be a non-negative integer, got "${text}"`);
  return value;
}

function parseConcurrency(text) {
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 1 || value > 8) {
    throw new UsageError(`--concurrency must be an integer from 1 to 8, got "${text}"`);
  }
  return value;
}

async function simulateScenario(scenario, options) {
  try {
    const simulation = await simulateTransaction({ ...options, transaction: scenario.transaction });
    return { name: scenario.name, ...parseSimulation(simulation) };
  } catch (error) {
    return { name: scenario.name, ...parseSimulation({ error: error.message }) };
  }
}

export async function runCommand(args, io) {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: {
        out: { type: 'string' },
        'rpc-url': { type: 'string' },
        network: { type: 'string' },
        leeway: { type: 'string' },
        concurrency: { type: 'string' },
        json: { type: 'boolean' },
        ...NETWORK_OPTIONS,
      },
    });
  } catch (error) {
    throw new UsageError(error.message);
  }
  const { values, positionals } = parsed;
  if (positionals.length !== 1) throw new UsageError('usage: meter run <scenarios.json> [options]');
  const concurrency = values.concurrency === undefined ? 1 : parseConcurrency(values.concurrency);
  const networkOptions = parseNetworkOptions(values);
  const outPath = resolve(io.cwd, values.out ?? 'meter-report.json');
  if (!existsSync(dirname(outPath))) {
    throw new UsageError(`--out directory does not exist: ${dirname(outPath)}`);
  }
  if (existsSync(outPath) && statSync(outPath).isDirectory()) {
    throw new UsageError(`--out path is a directory: ${outPath}`);
  }

  const config = loadScenarios(resolve(io.cwd, positionals[0]));
  const network = values.network ?? config.network ?? 'testnet';
  let rpcUrl;
  try {
    rpcUrl = resolveRpcUrl({ network, rpcUrl: values['rpc-url'] ?? config.rpcUrl });
  } catch (error) {
    throw new UsageError(error.message);
  }
  const instructionLeeway = values.leeway === undefined ? config.instructionLeeway : parseLeeway(values.leeway);

  const results = new Array(config.scenarios.length);
  const options = { rpcUrl, instructionLeeway, fetchImpl: io.fetchImpl, retryDelayMs: io.retryDelayMs, ...networkOptions };
  let nextIndex = 0;
  async function worker() {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= config.scenarios.length) return;
      results[index] = await simulateScenario(config.scenarios[index], options);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, config.scenarios.length) }, worker));

  const report = createReport({ network, rpcUrl: redactUrl(rpcUrl), scenarios: results });
  writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);

  io.stdout.write(values.json ? `${JSON.stringify(report, null, 2)}\n` : `${renderReportTable(report)}\n`);
  io.stderr.write(`report written to ${outPath}\n`);
  return results.every((result) => result.ok) ? 0 : 1;
}
