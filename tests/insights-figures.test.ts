import { describe, expect, test } from 'vitest'
import { bounds, figuresOf } from '@/features/insights/activity'

describe('the numbers over the activity chart', () => {
  const today = new Date(2026, 11, 22)

  test('without a commit there is no busiest day', () => {
    expect(figuresOf([], today)).toEqual({ recent: 0, before: 0, active: 0, streak: 0, peak: undefined })
  })

  test('the last 30 days and the 30 before them, today included', () => {
    const days = [
      { date: '2026-12-22', count: 2 },
      { date: '2026-11-23', count: 3 },
      { date: '2026-11-22', count: 5 },
      { date: '2026-10-24', count: 7 },
      { date: '2026-10-23', count: 11 },
    ]
    expect(figuresOf(days, today)).toMatchObject({ recent: 5, before: 12, active: 5 })
  })

  test('days in a row carry across the end of a month, and a gap starts over', () => {
    const days = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-04', '2026-12-05'].map((date) => ({ date, count: 1 }))
    expect(figuresOf(days, today).streak).toBe(3)
  })

  test('the busiest day is the latest of equals; days outside the year of the chart are not counted', () => {
    const days = [
      { date: '2025-01-01', count: 99 },
      { date: '2026-03-01', count: 4 },
      { date: '2026-04-01', count: 4 },
    ]
    expect(figuresOf(days, today)).toMatchObject({ active: 2, peak: { date: '2026-04-01', count: 4 } })
  })

  test('fewer than four days cannot be ranked, so they all take the top colour', () => {
    expect(bounds([1, 2, 3])).toEqual([0, 0, 0])
    expect(bounds([1, 2, 3, 4])).toEqual([1, 2, 3])
  })
})
