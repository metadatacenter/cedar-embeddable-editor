export class IntegratedSearchRequestValueConstraints {
  ontologies: Array<object> = [];
  classes: Array<object> = [];
  branches: Array<object> = [];
  /**
   * The three keys below are optional and have no initializer, so a request for a field that
   * declares none of them carries only the three source arrays above. `includeInactive` is sent only when
   * true, and `values` and `exclude` only when a composed field states them.
   */
  includeInactive?: boolean;
  values?: Array<object>;
  exclude?: Array<object>;
}
