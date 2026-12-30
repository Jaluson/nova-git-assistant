import { expect, test } from 'vitest'
import { defaultLangPrefs, localize, tx } from '../src/shared/i18n'

const zhEn = { primaryLang: 'zh', secondaryLang: 'en' } as const
const enZh = { primaryLang: 'en', secondaryLang: 'zh' } as const

test('the default shows only Chinese, including plain text labels', () => {
  expect(localize('取消', defaultLangPrefs)).toEqual({ primary: '取消', secondary: '' })
  expect(tx('取消', defaultLangPrefs)).toBe('取消')
})

test('enabling English as the secondary language shows both translations', () => {
  expect(localize('取消', zhEn)).toEqual({ primary: '取消', secondary: 'Cancel' })
  expect(tx('取消', zhEn)).toBe('取消 · Cancel')
})

test('switching the primary language swaps the two lines', () => {
  expect(localize('取消', enZh)).toEqual({ primary: 'Cancel', secondary: '取消' })
})

test('names that are also object properties are not mistaken for dictionary entries', () => {
  expect(localize('constructor', enZh)).toEqual({ primary: 'constructor', secondary: '' })
  expect(localize('toString', enZh).primary).toBe('toString')
})

test('the secondary line is empty when it would repeat the primary', () => {
  expect(localize('未知的文字', zhEn)).toEqual({ primary: '未知的文字', secondary: '' })
})

test('placeholders are filled, and a string value that is a known text is translated', () => {
  expect(localize('{count} 个改动', zhEn, { count: 3 }).secondary).toBe('3 changes')
  expect(localize('{op} 失败', zhEn, { op: '合并' }).secondary).toBe('Merge failed')
})

test('each line of a multi-line text translates on its own, keeping the line breaks', () => {
  const text = '文件末尾没有换行\n未知的第二行'
  expect(localize(text, zhEn).secondary).toBe('No newline at end of file\n未知的第二行')
})

test('a run-time message that carries a name matches its dictionary pattern', () => {
  const text = '本地已有同名分支，但它没有跟踪 feature/login。可以换一个名称检出它，或先切换到本地分支。'
  expect(localize(text, zhEn).secondary).toBe(
    'A local branch with this name already exists but does not track feature/login. Check it out under another name, or switch to the local branch first.',
  )
})

test('a short placeholder key does not match an unrelated sentence', () => {
  expect(localize('正在同步中', zhEn).secondary).toBe('')
})

test('an untranslated line with 、 is left as it is, not rewritten with commas', () => {
  expect(localize('统一接口、命名与测试', zhEn)).toEqual({ primary: '统一接口、命名与测试', secondary: '' })
})

test('a count of one takes the singular in English, and no other count does', () => {
  const en = { primaryLang: 'en', secondaryLang: 'off' } as const
  const say = (count: number) => localize('{count} 次提交', en, { count }).primary
  expect([say(1), say(2), say(11), say(0)]).toEqual(['1 commit', '2 commits', '11 commits', '0 commits'])
  expect(localize('{from}–{to} 次提交', en, { from: 0, to: 1 }).primary).toBe('0–1 commits')
})
