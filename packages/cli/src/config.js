import { UsageError } from './errors.js';
import { readJson } from './io.js';

// How examples/scenarios.example.json marks what has to be filled in. `_` is not a base64 character,
// so a real transaction never starts like this.
const PLACEHOLDER = 'PASTE_';

/**
 * Load and validate a scenarios file:
 * { "network"?, "rpcUrl"?, "instructionLeeway"?, "scenarios": [{ "name", "transaction" }] }
 */
export function loadScenarios(path) {
  const config = readJson(path);
  if (config === null || typeof config !== 'object' || !Array.isArray(config.scenarios) || config.scenarios.length === 0) {
    throw new UsageError(`${path}: "scenarios" must be a non-empty array`);
  }
  const seen = new Set();
  config.scenarios.forEach((scenario, index) => {
    if (typeof scenario?.name !== 'string' || scenario.name === '') {
      throw new UsageError(`${path}: scenarios[${index}] needs a "name"`);
    }
    if (typeof scenario.transaction !== 'string' || scenario.transaction === '') {
      throw new UsageError(`${path}: scenario "${scenario.name}" needs a base64 "transaction"`);
    }
    if (scenario.transaction.startsWith(PLACEHOLDER)) {
      throw new UsageError(`${path}: scenario "${scenario.name}" still has the placeholder transaction; docs/configuration.md shows how to get a real one`);
    }
    if (seen.has(scenario.name)) {
      throw new UsageError(`${path}: duplicate scenario name "${scenario.name}"`);
    }
    seen.add(scenario.name);
  });
  return config;
}
