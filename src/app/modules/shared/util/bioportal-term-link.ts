import { ControlledInfo } from '../models/info/controlled-info.model';
import { controlledTermAttributionSourcesOf } from './field-spec';

/** Source attribution from stored constraints, independent of landing-page resolution. */
export const termAcronymOf = (controlled: ControlledInfo, iri: string): string | null => {
  const sources = controlledTermAttributionSourcesOf(controlled);
  const listed = sources.find((entry) => ['class', 'value'].includes(entry.kind) && entry.uri === iri)?.acronym;
  if (listed) {
    return listed;
  }
  const acronyms = new Set(sources.map((source) => source.acronym).filter((acronym): acronym is string => !!acronym));
  return acronyms.size === 1 && controlled.valueSets.length === 0 ? [...acronyms][0] : null;
};
