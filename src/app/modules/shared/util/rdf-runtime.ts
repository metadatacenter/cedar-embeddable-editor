/**
 * Initialize the JSON-LD and N3 codecs on the first RDF download. The standalone
 * packager folds this import into the same script, so no extra request is needed.
 */
export const loadRdfRuntime = () => import('./rdf-codecs');
