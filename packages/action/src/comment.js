import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const MARKER = '<!-- soroban-meter -->';

function isPermissionStatus(status) {
  return status === 401 || status === 403 || status === 404;
}

export async function upsertPrComment({
  token,
  repo,
  prNumber,
  body,
  apiBase = 'https://api.github.com',
  fetchImpl = fetch,
  log = console.log,
}) {
  if (!token || !repo || !prNumber) {
    log('Skipping PR comment: missing token, repository, or pull request number.');
    return { action: 'skipped', reason: 'missing_context' };
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'soroban-meter-action',
    'Content-Type': 'application/json',
  };

  const commentBody = body.includes(MARKER) ? body : `${MARKER}\n${body}`;
  const listUrl = `${apiBase}/repos/${repo}/issues/${prNumber}/comments?per_page=100`;

  const listRes = await fetchImpl(listUrl, { method: 'GET', headers });
  if (isPermissionStatus(listRes.status)) {
    log(`Skipping PR comment: no write access (${listRes.status}).`);
    return { action: 'skipped', status: listRes.status };
  }
  if (!listRes.ok) {
    throw new Error(`Failed to list PR comments: ${listRes.status}`);
  }

  const comments = await listRes.json();
  const existing = Array.isArray(comments)
    ? comments.find((c) => typeof c?.body === 'string' && c.body.includes(MARKER))
    : undefined;

  if (existing) {
    const patchUrl = `${apiBase}/repos/${repo}/issues/comments/${existing.id}`;
    const patchRes = await fetchImpl(patchUrl, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ body: commentBody }),
    });
    if (isPermissionStatus(patchRes.status)) {
      log(`Skipping PR comment update: no write access (${patchRes.status}).`);
      return { action: 'skipped', status: patchRes.status };
    }
    if (!patchRes.ok) {
      throw new Error(`Failed to update PR comment: ${patchRes.status}`);
    }
    log(`Updated PR comment #${existing.id}.`);
    return { action: 'updated', id: existing.id };
  }

  const createUrl = `${apiBase}/repos/${repo}/issues/${prNumber}/comments`;
  const createRes = await fetchImpl(createUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ body: commentBody }),
  });
  if (isPermissionStatus(createRes.status)) {
    log(`Skipping PR comment creation: no write access (${createRes.status}).`);
    return { action: 'skipped', status: createRes.status };
  }
  if (!createRes.ok) {
    throw new Error(`Failed to create PR comment: ${createRes.status}`);
  }
  const created = await createRes.json();
  log(`Created PR comment #${created.id}.`);
  return { action: 'created', id: created.id };
}

function resolvePrNumber() {
  if (process.env.PR_NUMBER) return process.env.PR_NUMBER;
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (eventPath) {
    try {
      const event = JSON.parse(readFileSync(eventPath, 'utf8'));
      if (event?.pull_request?.number) return String(event.pull_request.number);
    } catch {
      // Ignore unreadable event payload and fall back to GITHUB_REF.
    }
  }
  const refMatch = (process.env.GITHUB_REF || '').match(/^refs\/pull\/(\d+)\//);
  return refMatch ? refMatch[1] : '';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const bodyFile = process.argv[2];
  if (!bodyFile) {
    console.log('Skipping PR comment: no diff file provided.');
    process.exit(0);
  }
  const body = readFileSync(bodyFile, 'utf8');
  upsertPrComment({
    token: process.env.GITHUB_TOKEN || '',
    repo: process.env.GITHUB_REPOSITORY || '',
    prNumber: resolvePrNumber(),
    body,
  }).catch((err) => {
    console.log(`Skipping PR comment: ${err.message}`);
  });
}
