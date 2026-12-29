import type { DurationRules } from 'cedar-model-typescript-library';
import { AuthorityTerm } from '../authority/authority-search-response.model';

/**
 * A field's `_valueConstraints`, as far as CEE reads them.
 *
 * Every optional constraint is normalized to `null` by the template parser when
 * the template omits it, so widgets and validators share one absent representation.
 */
export class ValueInfo {
  requiredValue = false;
  /** Whether the template encourages an answer. An empty field is still accepted without a warning. */
  recommendedValue = false;
  /**
   * A field's declared default: text or number for literal/numeric fields, an
   * `AuthorityTerm` for controlled fields, a string IRI for link/authority fields,
   * or a boolean for boolean fields.
   *
   * The instance builder narrows it once when seeding a new instance; widgets
   * only display the instance and never apply this declaration themselves.
   */
  defaultValue: string | number | boolean | AuthorityTerm | null = null;
  minLength: number | null = null;
  maxLength: number | null = null;
  duration: (DurationRules & { durationType: string }) | null = null;
  temporalType: string | null = null;
  /**
   * `_valueConstraints.regex`. Present in templates — 150 occurrences across the
   * HuBMAP corpus — but historically never read, so no consumer could apply it.
   */
  regex: string | null = null;
}
