import { UsageError } from './errors.js';

export const NETWORK_OPTIONS = {
  timeout: { type: 'string' },
  retries: { type: 'string' },
};

function parseInteger(name, text, minimum) {
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < minimum) {
    const kind = minimum === 0 ? 'a non-negative integer' : 'a positive integer';
    throw new UsageError(`--${name} must be ${kind}, got "${text}"`);
  }
  return value;
}

/**
 * Parse the shared network options and convert the CLI timeout from seconds to milliseconds.
 * Unset options are omitted so the RPC package's defaults remain in effect.
 */
export function parseNetworkOptions(values) {
  const options = {};
  if (values.timeout !== undefined) {
    const seconds = parseInteger('timeout', values.timeout, 1);
    if (seconds > Math.floor(Number.MAX_SAFE_INTEGER / 1000)) {
      throw new UsageError(`--timeout is too large, got "${values.timeout}"`);
    }
    options.timeoutMs = seconds * 1000;
  }
  if (values.retries !== undefined) options.retries = parseInteger('retries', values.retries, 0);
  return options;
}
