import js from '@eslint/js'
import ts from 'typescript-eslint'
export default [
  { files: ['**/*.{ts,tsx}'], rules: js.configs.recommended.rules },
  ...ts.configs.recommended,
]
