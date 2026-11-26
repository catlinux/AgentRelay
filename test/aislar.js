// Los tests no deben leer las cuentas ni la cuota reales de ~/.agentrelay: cambian el resultado.

import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = mkdtempSync(path.join(os.tmpdir(), 'agentrelay-home-'));
process.env.AGENTRELAY_HOME = home;
process.on('exit', () => rmSync(home, { recursive: true, force: true }));
