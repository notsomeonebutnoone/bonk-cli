import {defineConfig} from 'tsup'

export default defineConfig({
  entry: ['src/cli.tsx', 'src/premiere-worker.ts', 'src/premiere-assets.ts'],
  format: 'esm',
  target: 'node18',
  clean: true,
  banner: {js: '#!/usr/bin/env node'},
})
