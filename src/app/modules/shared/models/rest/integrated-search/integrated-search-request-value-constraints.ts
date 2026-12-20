export class IntegratedSearchRequestValueConstraints {
  ontologies: Array<object> = [];
  valueSets: Array<object> = [];
  classes: Array<object> = [];
  branches: Array<object> = [];
  /**
   * The arrangements the author applied to the offered values. The endpoint
   * rejects a body carrying a key it does not declare, so this name matches the
   * one `_valueConstraints` uses, as the four above do.
   */
  actions: Array<object> = [];
  /**
   * The three keys below are optional and have no initializer, so a request for a field that
   * declares none of them carries exactly the five keys above. `includeInactive` is sent only when
   * true, and `values` and `exclude` only when a composed field states them.
   */
  includeInactive?: boolean;
  values?: Array<object>;
  exclude?: Array<object>;
}
