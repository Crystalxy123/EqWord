import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { loadEnv } from 'vite'
import { formulaRecognitionApiPlugin } from './server/formula/vite-plugin.ts'

export default defineConfig(({ mode }) => {
  const serverEnv: NodeJS.ProcessEnv = { ...process.env, ...loadEnv(mode, process.cwd(), '') }
  return {
    plugins: [react(), formulaRecognitionApiPlugin({ env: serverEnv })],
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'server/**/*.test.ts'],
    },
  }
})
