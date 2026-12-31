import { execFile } from 'node:child_process';
import { UsageError } from './errors.js';

const TIMEOUT_MS = 60000;
const ATTEMPTS = 3;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * Run a build command with `{size}` replaced, and return the base64 transaction it prints.
 * The command is started directly, not through a shell, so nothing in it is expanded.
 * It is tried up to 3 times, because it usually talks to the network.
 *
 * @param {string[]} command program followed by its arguments
 * @param {number} size
 * @param {{ cwd: string, retryDelayMs?: number }} options
 * @returns {Promise<string>}
 */
export async function buildTransaction([program, ...args], size, { cwd, retryDelayMs = 1000 }) {
  const filled = args.map((arg) => arg.replaceAll('{size}', String(size)));
  return runBuild([program, ...filled], { cwd, retryDelayMs, label: `at size ${size}` });
}

/**
 * Run a build command as it is and return the base64 transaction it prints, with the same
 * rules as `buildTransaction`: no shell, a timeout and up to 3 attempts.
 *
 * @param {string[]} command program followed by its arguments
 * @param {{ cwd: string, retryDelayMs?: number, label: string }} options `label` ends error messages, for example "at size 5"
 * @returns {Promise<string>}
 */
export async function runBuild(command, { cwd, retryDelayMs = 1000, label }) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await buildOnce(command, cwd, label);
    } catch (error) {
      if (attempt === ATTEMPTS || error.cannotStart) throw error;
      await sleep(retryDelayMs * attempt);
    }
  }
}

/** Explain why the program itself could not start, or return null when it did start. */
function startError(program, error) {
  // Node sets `syscall` to "spawn ..." only when the process could not be created.
  if (!error?.syscall?.startsWith('spawn')) return null;
  let message;
  if (error.code === 'ENOENT') {
    message = `build command "${program}" was not found: install it (for stellar-cli see https://developers.stellar.org/docs/tools/cli) or check the path`;
  } else if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(program)) {
    message = `build command "${program}" cannot be started: .cmd and .bat files need a shell, and soroban-meter does not use one. Use "node" with a script instead (see docs/capacity.md)`;
  } else {
    message = `build command "${program}" cannot be started: ${error.code}. Check that it is a program you may run`;
  }
  // Retrying cannot help when the program does not start.
  return Object.assign(new UsageError(message), { cannotStart: true });
}

function buildOnce([program, ...args], cwd, label) {
  return new Promise((resolve, reject) => {
    const finish = (error, stdout, stderr) => {
      const notStarted = startError(program, error);
      if (notStarted) {
        reject(notStarted);
        return;
      }
      if (error) {
        const detail = stderr.trim().split(/\r?\n/).pop() || (error.killed ? 'timed out' : error.code);
        reject(new UsageError(`build command "${program}" failed ${label}: ${detail}`));
        return;
      }
      const transaction = stdout.trim();
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(transaction)) {
        reject(new UsageError(`build command "${program}" did not print only a base64 transaction ${label}`));
        return;
      }
      resolve(transaction);
    };
    try {
      execFile(program, args, { cwd, timeout: TIMEOUT_MS, windowsHide: true }, finish);
    } catch (error) {
      // Some start errors are thrown and never reach the callback, such as EINVAL for a .cmd file on Windows.
      reject(startError(program, error) ?? error);
    }
  });
}
