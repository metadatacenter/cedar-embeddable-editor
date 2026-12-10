import { describe, expect, it } from 'vitest';
import { getFebruary2024JsonWriters, getStrictJsonWriters, getStrictYamlWriters } from './cedar-writers-cache';

describe('cedar-writers-cache', () => {
  it('reuses stateless JSON and YAML writer factories across repeated lookups', () => {
    expect(getStrictJsonWriters()).toBe(getStrictJsonWriters());
    expect(getFebruary2024JsonWriters()).toBe(getFebruary2024JsonWriters());
    expect(getStrictYamlWriters()).toBe(getStrictYamlWriters());
    expect(getStrictJsonWriters()).not.toBe(getFebruary2024JsonWriters());
  });
});
