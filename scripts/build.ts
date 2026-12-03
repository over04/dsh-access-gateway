import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const compile = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json'], { stdio: 'inherit' })
if (compile.status !== 0) process.exit(compile.status ?? 1)
// DSH loads the client handoff as a script, not as an ESM entry.
const path = 'lib/client/index.js'
const client = readFileSync(path, 'utf8')
const script = client.replace(/\nexport \{\};\s*$/, '\n')
if (script === client) throw new Error('Expected an empty client module export')
writeFileSync(path, '(() => {\n' + script + '})();\n')
