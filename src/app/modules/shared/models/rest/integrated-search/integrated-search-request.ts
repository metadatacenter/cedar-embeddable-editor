import { IntegratedSearchRequestValueConstraints } from './integrated-search-request-value-constraints';

export class IntegratedSearchRequest {
  valueConstraints: IntegratedSearchRequestValueConstraints = new IntegratedSearchRequestValueConstraints();
  inputText: string | null = null;
  offset = 0;
  limit = 50;
}
