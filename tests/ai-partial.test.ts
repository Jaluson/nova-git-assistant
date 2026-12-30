import { describe, expect, it } from 'vitest'
import { liveJson, liveMerge } from '../src/renderer/src/git/partial'

describe('liveMerge', () => {
  it('shows each part as it arrives, without the tags', () => {
    expect(liveMerge('<rea')).toBe('')
    expect(liveMerge('<reason>两边都')).toBe('两边都')
    expect(liveMerge('<reason>两边都保留</rea')).toBe('两边都保留')
    expect(liveMerge('<reason>保留</reason>\n<result>\nconst a = 1\n</res')).toBe('保留\n\nconst a = 1')
    expect(liveMerge('<reason>保留</reason>\n<result>\nif (a <')).toBe('保留\n\nif (a <')
    expect(liveMerge('<reason>保留</reason>\n<result>\nconst a = 1\n</result>')).toBe('保留\n\nconst a = 1')
  })
})

describe('liveJson', () => {
  it('reads the reason and messages of an unfinished answer', () => {
    expect(liveJson('{"rea')).toBe('')
    expect(liveJson('{"reason": "两件事')).toBe('两件事')
    const answer = '{"reason":"两件事","groups":[{"message":"fix: \\"a\\"","files":["x"]},{"message":"feat: b'
    expect(liveJson(answer)).toBe('两件事\nfix: "a"\nfeat: b')
  })
  it('waits for the rest of an escape', () => {
    expect(liveJson('{"reason":"a\\')).toBe('a')
    expect(liveJson('{"reason":"a\\u4e')).toBe('a')
  })
})
