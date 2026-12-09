import { ValidationProblem } from '../validation/validation-problem.model';

/**
 * What CEE thinks of the instance in the form.
 *
 * Carries only host-facing validation facts and counts (no internal component tree
 * or working views), so the downloaded report and the published `CeeDataQualityReport`
 * interface carry the same members.
 */
export class DataQualityReport extends Object {
  /** How many required fields the template declares. */
  requiredFieldValueCount = 0;
  /** How many of those the instance fills. */
  nonNullRequiredFieldValueCount = 0;
  /**
   * Validation problems, including one `required` problem for each unfilled
   * required field declaration and constraint violations on present values.
   */
  problems: ValidationProblem[] = [];
  valid = false;
  isValid = false;
  /** Whether the instance representation has any structural defect. */
  structurallyValid = false;
  /** Instance save policy: value-quality and completeness findings are advisory. */
  canSave = false;
  /** Every applicable semantic check, including checks that could not run. */
  semanticChecks: SemanticVerification[] = [];
  /** Present while worker checks are unresolved; no provisional answer is advertised as valid. */
  declare pendingValidation?: boolean;

  constructor() {
    super();
  }

  /** True when nothing required is missing and no present value is invalid. */
  computeValidity() {
    if (this.problems.some((problem) => problem.code === 'regexPending')) {
      this.pendingValidation = true;
      this.problems = this.problems.filter((problem) => problem.code !== 'regexPending');
    }
    const nothingMissing = this.requiredFieldValueCount <= this.nonNullRequiredFieldValueCount;
    this.structurallyValid = !this.problems.some((problem) => problem.blocksSave);
    this.canSave = this.structurallyValid && !this.pendingValidation;
    this.isValid =
      !this.pendingValidation &&
      nothingMissing &&
      this.problems.length === 0 &&
      this.semanticChecks.every((check) => check.status === 'passed');
    this.valid = this.isValid;
  }
}

export interface SemanticVerification {
  path: string[];
  occurrences: number[];
  iri: string;
  status: 'passed' | 'failed' | 'notChecked' | 'unavailable';
  code: string;
  message: string;
}
