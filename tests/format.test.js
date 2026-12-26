import { describe, it, expect } from 'vitest';
import { escapeHtml, slugify, formatDate, statusLabel, initials } from '../src/lib/format.js';

describe('escapeHtml', () => {
  it('escapes HTML special characters', () => {
    expect(escapeHtml(`<a href="x">Tom & 'Jerry'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;&lt;/a&gt;'
    );
  });
  it('treats null/undefined as empty string', () => {
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
  });
});

describe('slugify', () => {
  it('lowercases and hyphenates', () => {
    expect(slugify('Hello World, Again!')).toBe('hello-world-again');
  });
  it('strips accents and trims hyphens', () => {
    expect(slugify('  Café — Résumé  ')).toBe('cafe-resume');
  });
  it('limits length to 80 chars', () => {
    expect(slugify('a'.repeat(200)).length).toBe(80);
  });
  it('falls back to "article" for empty input', () => {
    expect(slugify('!!!')).toBe('article');
  });
});

describe('formatDate', () => {
  it('formats ISO strings as "D Mon YYYY"', () => {
    expect(formatDate('2026-03-05T10:00:00Z')).toBe('5 Mar 2026');
  });
  it('returns empty string for falsy input', () => {
    expect(formatDate(null)).toBe('');
  });
});

describe('statusLabel', () => {
  it('maps known statuses', () => {
    expect(statusLabel('pending')).toBe('Pending review');
    expect(statusLabel('published')).toBe('Published');
  });
  it('passes unknown statuses through', () => {
    expect(statusLabel('weird')).toBe('weird');
  });
});

describe('initials', () => {
  it('takes first letters of up to two words', () => {
    expect(initials('Ayesha Khan Malik')).toBe('AK');
  });
  it('falls back to email first letter', () => {
    expect(initials('', 'zara@example.com')).toBe('Z');
  });
});
