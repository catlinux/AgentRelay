// Copia desechable del repositorio con un diff aplicado.
// Se crea como worktree fuera del repositorio y se destruye siempre al terminar.

import { rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runProcess } from './proc.js';

async function git(cwd, args, { allowFail = false } = {}) {
  const res = await runProcess('git', args, { cwd, windowsShell: false, timeoutMs: 120_000 });
  if (res.error) throw new Error(`No se puede ejecutar git: ${res.error.message}`);
  if (res.code !== 0 && !allowFail) {
    throw new Error(`git ${args.join(' ')} ha fallado: ${res.stderr.trim()}`);
  }
  return res;
}

/**
 * Crea un worktree temporal en os.tmpdir() con `patch` aplicado, ejecuta `fn(dir)`
 * y, pase lo que pase, elimina el worktree, la carpeta y el archivo de patch.
 */
export async function conCopiaTemporal(root, { base, patch = '', id }, fn) {
  const copyId = id ?? `${process.pid}-${Date.now()}`;
  const dir = path.join(os.tmpdir(), `agentrelay-copia-${copyId}`);
  const patchFile = path.join(os.tmpdir(), `agentrelay-copia-${copyId}.patch`);
  try {
    await git(root, ['worktree', 'prune'], { allowFail: true });
    const added = await git(root, ['worktree', 'add', '--detach', dir, base || 'HEAD'], { allowFail: true });
    if (added.code !== 0) throw new Error(`No se pudo crear la copia temporal: ${added.stderr.trim()}`);
    if (patch) {
      writeFileSync(patchFile, patch);
      const applied = await git(dir, ['apply', '--binary', '--whitespace=nowarn', patchFile], { allowFail: true });
      if (applied.code !== 0) throw new Error('No se pudo aplicar el diff en la copia temporal: ' + applied.stderr.trim());
    }
    return await fn(dir);
  } finally {
    await git(root, ['worktree', 'remove', '--force', dir], { allowFail: true }).catch(() => {});
    rmSync(dir, { recursive: true, force: true });
    rmSync(patchFile, { force: true });
    await git(root, ['worktree', 'prune'], { allowFail: true }).catch(() => {});
  }
}
