import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { alias } from '../../aliases.mts'
// The components on one page, for looking at while they are worked on. Never part of the app.
export default defineConfig({ root: import.meta.dirname, resolve: { alias }, plugins: [react()], server: { port: 5199, fs: { allow: ['../..'] } } })
