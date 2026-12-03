import { spawnSync } from 'node:child_process'
import { copyFileSync } from 'node:fs'
import { build } from 'esbuild'

const compile = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json'], { stdio: 'inherit' })
if (compile.status !== 0) process.exit(compile.status ?? 1)
// Bundle TS browser modules, then let DSH's lazy CJS factory resolve its own React.
await build({ entryPoints: ['src/client/index.ts'], outfile: 'lib/client/index.js', bundle: true,
  platform: 'browser', format: 'iife', target: 'es2023', legalComments: 'none' })
await build({ entryPoints: ['src/mobile/app.ts', 'src/mobile/worker.ts'], outdir: 'lib/mobile', bundle: true,
  platform: 'browser', format: 'iife', target: 'es2023', legalComments: 'none' })
for (const size of [192, 512]) copyFileSync(`docs/mobile-${size}.png`, `lib/mobile/icon-${size}.png`)
