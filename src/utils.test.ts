import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { slugify, timeAgo } from './utils'

describe('timeAgo', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-15T12:00:00.000Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const ago = (ms: number) => new Date(Date.now() - ms).toISOString()

  it('returns "just now" for very recent timestamps', () => {
    expect(timeAgo(ago(20_000))).toBe('just now')
    expect(timeAgo(ago(29_000))).toBe('just now')
  })

  it('formats minutes, hours, and days', () => {
    expect(timeAgo(ago(5 * 60_000))).toBe('5 minutes ago')
    expect(timeAgo(ago(2 * 3_600_000))).toBe('2 hours ago')
    expect(timeAgo(ago(3 * 86_400_000))).toBe('3 days ago')
  })

  it('falls back to a calendar date for older timestamps', () => {
    const iso = ago(40 * 86_400_000)
    const expected = new Date(iso).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    })
    expect(timeAgo(iso)).toBe(expected)
    expect(timeAgo(iso)).not.toMatch(/ago/)
  })

  it('returns an empty string for invalid dates', () => {
    expect(timeAgo('not-a-date')).toBe('')
  })
})

describe('slugify', () => {
  it('creates lowercase hyphenated slugs', () => {
    expect(slugify('My Resume 2026')).toBe('my-resume-2026')
    expect(slugify('  Hello,   World!  ')).toBe('hello-world')
  })

  it('strips diacritics and unsupported characters', () => {
    expect(slugify('Résumé — Final')).toBe('r-sum-final')
  })

  it('falls back to "resume" for empty results', () => {
    expect(slugify('')).toBe('resume')
    expect(slugify('---')).toBe('resume')
  })

  it('caps slugs at 60 characters', () => {
    expect(slugify('a'.repeat(100))).toHaveLength(60)
  })
})
