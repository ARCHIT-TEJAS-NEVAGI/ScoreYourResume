import { describe, expect, it } from 'vitest';
import { extractJson, stripMarkdownFences } from '../src/utils/json';

describe('stripMarkdownFences', () => {
  it('strips a ```json fence', () => {
    expect(stripMarkdownFences('```json\n{"a":1}\n```')).toBe('{"a":1}');
  });

  it('strips a bare ``` fence', () => {
    expect(stripMarkdownFences('```\n{"a":1}\n```')).toBe('{"a":1}');
  });

  it('leaves non-fenced text unchanged', () => {
    expect(stripMarkdownFences('{"a":1}')).toBe('{"a":1}');
  });
});

describe('extractJson', () => {
  it('parses clean JSON objects', () => {
    expect(extractJson('{"a":1,"b":[true,null]}')).toEqual({ a: 1, b: [true, null] });
  });

  it('parses clean JSON arrays', () => {
    expect(extractJson('[1,2,3]')).toEqual([1, 2, 3]);
  });

  it('extracts JSON wrapped in ```json fences', () => {
    expect(extractJson('```json\n{"jobTitle":"Engineer"}\n```')).toEqual({ jobTitle: 'Engineer' });
  });

  it('extracts JSON wrapped in a fence with trailing newline', () => {
    expect(extractJson('```json\n{"a":1}\n```\n')).toEqual({ a: 1 });
  });

  it('extracts JSON from text with leading prose', () => {
    expect(extractJson('Here is the result:\n{"jobTitle":"Engineer"}')).toEqual({ jobTitle: 'Engineer' });
  });

  it('extracts JSON from text with trailing prose', () => {
    expect(extractJson('{"jobTitle":"Engineer"}\nThat is all.')).toEqual({ jobTitle: 'Engineer' });
  });

  it('extracts JSON from text with prose on both sides', () => {
    expect(extractJson('Sure! {"a":{"b":[1,2]}} hope that helps.')).toEqual({ a: { b: [1, 2] } });
  });

  it('respects braces inside string literals', () => {
    expect(extractJson('{"msg":"use {placeholder}","x":1}')).toEqual({ msg: 'use {placeholder}', x: 1 });
  });

  it('throws a 502 ApiError for malformed JSON', () => {
    expect(() => extractJson('{ this is not json')).toThrowError(/JSON/);
  });

  it('throws a 502 ApiError for prose with no JSON', () => {
    expect(() => extractJson('no json here at all')).toThrowError(/JSON/);
  });

  it('throws a 502 ApiError for an empty response', () => {
    expect(() => extractJson('   ')).toThrowError(/empty/);
  });

  it('throws a 502 ApiError when only a malformed object is present', () => {
    expect(() => extractJson('```json\n{"a":\n```')).toThrowError(/JSON/);
  });

  it('extracts the first valid JSON block when prose contains a later valid one', () => {
    expect(extractJson('words {"early":1} more {"later":2}')).toEqual({ early: 1 });
  });
});
