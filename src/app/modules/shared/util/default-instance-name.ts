/**
 * What metadata is called until someone names it: its template's name followed by "metadata", the
 * convention in every corpus instance. `schema:name` is declared with a `minLength` of 1, so an
 * instance with no name does not validate against the template it came from.
 */
export const defaultInstanceName = (templateName: string | null | undefined): string =>
  templateName ? `${templateName} metadata` : 'metadata';
