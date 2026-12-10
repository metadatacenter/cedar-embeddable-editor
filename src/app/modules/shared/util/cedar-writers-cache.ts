import { CedarJsonWriters, CedarWriters, CedarYamlWriters } from 'cedar-model-typescript-library';

let strictJsonWriters: CedarJsonWriters | null = null;
let feb2024JsonWriters: CedarJsonWriters | null = null;
let strictYamlWriters: CedarYamlWriters | null = null;

/** Reuse stateless strict JSON writers instead of reallocating ~35 writer objects on every call. */
export function getStrictJsonWriters(): CedarJsonWriters {
  return (strictJsonWriters ??= CedarWriters.json().getStrict());
}

/** Reuse stateless February 2024 JSON writers for instance serialization. */
export function getFebruary2024JsonWriters(): CedarJsonWriters {
  return (feb2024JsonWriters ??= CedarWriters.json().getFebruary2024());
}

/** Reuse stateless strict YAML writers instead of reallocating writer objects on every call. */
export function getStrictYamlWriters(): CedarYamlWriters {
  return (strictYamlWriters ??= CedarWriters.yaml().getStrict());
}
