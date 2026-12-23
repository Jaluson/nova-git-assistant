import js from '@eslint/js'
import ts from 'typescript-eslint'
export default [
  { files: ['**/*.{ts,tsx}'], rules: js.configs.recommended.rules },
  ...ts.configs.recommended,
  // The interface is built from its own parts (docs/architecture.md); these are the ways around them.
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [{ name: 'lucide-react', message: '图标一律用 @/icons；缺少的在 src/renderer/src/icons 里绘制。' }] },
      ],
      'no-restricted-syntax': [
        'error',
        { selector: "JSXOpeningElement[name.name='select']", message: '用 @/ui/Select，系统下拉框不跟随主题。' },
        {
          selector: "JSXOpeningElement[name.type='JSXIdentifier'][name.name=/^[a-z]/] > JSXAttribute[name.name='title']",
          message: '用 @/ui/Tooltip 的 tip()，系统提示不跟随主题，键盘聚焦时也不出现。',
        },
      ],
    },
  },
]
