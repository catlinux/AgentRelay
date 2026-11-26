import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
if (args[0] === 'login' && args[1] === 'status') {
  if (process.env.CODEX_HOME && existsSync(path.join(process.env.CODEX_HOME, 'auth.json'))) {
    process.stdout.write('Logged in using an API key\n');
    process.exit(0);
  }
  if (process.env.FAKE_CODEX_LOGGED_IN === '1' || (process.env.FAKE_CODEX_SESSION_FILE && existsSync(process.env.FAKE_CODEX_SESSION_FILE))) {
    process.stdout.write('Logged in using ChatGPT\n');
    process.exit(0);
  }
  process.stderr.write('Not logged in\n');
  process.exit(1);
}
if (args[0] === 'login' && args[1] === '--with-api-key') {
  for await (const _chunk of process.stdin) { /* consume the API key without storing or logging it */ }
  if (process.env.FAKE_CODEX_LOG) appendFileSync(process.env.FAKE_CODEX_LOG, `${JSON.stringify(args)}\n`);
  mkdirSync(process.env.CODEX_HOME, { recursive: true });
  writeFileSync(path.join(process.env.CODEX_HOME, 'auth.json'), JSON.stringify({ fake: true }));
  process.stdout.write('Logged in using an API key\n');
  process.exit(0);
}
if (args[0] === 'login') {
  appendFileSync(process.env.FAKE_CODEX_LOG, `${JSON.stringify(args)}\n`);
  if (process.env.FAKE_CODEX_SESSION_FILE) writeFileSync(process.env.FAKE_CODEX_SESSION_FILE, 'session');
  process.exit(Number(process.env.FAKE_CODEX_LOGIN_EXIT || 0));
}
if (args[0] === '--version') {
  process.stdout.write('fake-codex 1.0\n');
  process.exit(0);
}
// app-server mínimo: los límites de cada cuenta salen de fake-rate-limits.json dentro de su CODEX_HOME;
// sin ese archivo responde como una cuenta sin sesión. No se registra en FAKE_CODEX_LOG (no es una tarea).
if (args[0] === 'app-server') {
  const file = path.join(process.env.CODEX_HOME || '', 'fake-rate-limits.json');
  const limits = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  const reply = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
  let buffer = '';
  for await (const chunk of process.stdin) {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      if (message.id === 0) reply({ id: 0, result: {} });
      else if (message.id === 2) reply({ id: 2, result: { account: { email: limits?.email ?? null } } });
      else if (message.id === 1) reply(limits ? { id: 1, result: { rateLimits: limits.rateLimits } } : { id: 1, error: { message: 'authentication required' } });
    }
  }
  process.exit(0);
}
if (process.env.FAKE_CODEX_QUOTA_UNLESS_HOME) {
  appendFileSync(process.env.FAKE_CODEX_LOG, `${JSON.stringify({ CODEX_HOME: process.env.CODEX_HOME || null })}\n`);
  if (path.resolve(process.env.CODEX_HOME || '') !== path.resolve(process.env.FAKE_CODEX_QUOTA_UNLESS_HOME)) {
    const message = process.env.FAKE_CODEX_QUOTA_MESSAGE || "You've hit your usage limit. Try again in 3 hours.";
    process.stdout.write(`${JSON.stringify({ type: 'turn.failed', error: { message } })}\n`);
    process.exit(1);
  }
  process.stdout.write(`${JSON.stringify({ type: 'thread.started', thread_id: 'fake-thread' })}\n`);
  process.stdout.write(`${JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '{}' } })}\n`);
  process.stdout.write(`${JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5, cached_input_tokens: 0 } })}\n`);
} else {
  process.stdout.write(`${JSON.stringify({ type: 'thread.started', thread_id: 'fake-thread' })}\n`);
  process.stdout.write(`${JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '{}' } })}\n`);
  process.stdout.write(`${JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5, cached_input_tokens: 0 } })}\n`);
}
process.exit(0);
