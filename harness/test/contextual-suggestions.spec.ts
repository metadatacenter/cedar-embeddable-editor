import { CEE_CONFIG_KEY, configObject } from '@cee/util/config-reader';
import { describe, expect, it, vi } from 'vitest';
import { componentsAlong } from '@cee/util/component-location';
import { MultiComponent } from '@cee/models/component/multi-component.model';
import { CedarTemplate } from '@cee/models/template/cedar-template.model';
import { FieldComponent } from '@cee/models/component/field-component.model';
import { InputType } from '@cee/models/input-type.model';
import { AuthorityTerm } from '@cee/models/authority/authority-search-response.model';
import {
  checkContextualSuggestionsConfig,
  ContextualSuggestionRule,
  MAX_CONTEXTUAL_SUGGESTIONS,
  MIN_CONTEXTUAL_SUPPORT,
} from '@cee/util/contextual-suggestion.model';
import {
  computeContextualBindingDigest,
  extractFieldId,
  extractTemplateIdentity,
  findLocallyProvableClass,
  isDisallowedBranchRoot,
  isExcludedByAction,
  isTargetFieldEligible,
  matchesTemplateBinding,
  resolveLiveTargetBinding,
  sanitizeLinks,
} from '@cee/util/contextual-suggestion-binding';
import {
  collectExistingSelectionIris,
  extractSiblingContext,
  isAllowedSiblingPath,
} from '@cee/util/contextual-suggestion-context';
import {
  buildContextualReasonDescriptor,
  screenContextFieldLabel,
  screenContextualReason,
} from '@cee/util/contextual-suggestion-reason';
import {
  createInMemoryContextualProvider,
  deriveScopesFromRules,
} from '@cee/util/contextual-suggestion-reference-provider';
import { ContextualSuggestionCoordinator } from '@cee/util/contextual-suggestion-coordinator';
import { CeeDriver } from '../src/driver';

const TEMPLATE_ID = 'https://example.org/templates/synthetic-biosample';
const TEMPLATE_VERSION = '1.0.0';
const CELL_TYPE_FIELD_ID = 'https://example.org/fields/cell-type';
const TISSUE_FIELD_ID = 'https://example.org/fields/tissue';
const ORGANISM_FIELD_ID = 'https://example.org/fields/organism';

const UBERON_LUNG = 'http://purl.obolibrary.org/obo/UBERON_0002048';
const UBERON_LIVER = 'http://purl.obolibrary.org/obo/UBERON_0002107';
const UBERON_KIDNEY = 'http://purl.obolibrary.org/obo/UBERON_0002113';
const NCBITAXON_HUMAN = 'http://purl.obolibrary.org/obo/NCBITaxon_9606';

const CL_ROOT = 'http://purl.obolibrary.org/obo/CL_0000000';
const CL_TYPE_II = 'http://purl.obolibrary.org/obo/CL_0002063';
const CL_TYPE_I = 'http://purl.obolibrary.org/obo/CL_0002062';
const CL_MACROPHAGE = 'http://purl.obolibrary.org/obo/CL_0000583';
const CL_HEPATOCYTE = 'http://purl.obolibrary.org/obo/CL_0000182';
const CL_EXCLUDED = 'http://purl.obolibrary.org/obo/CL_0000999';
const CL_PINNED_CLASS = 'http://purl.obolibrary.org/obo/CL_0000777';
const CL_EXPLICIT_CLASS = 'http://purl.obolibrary.org/obo/CL_0000888';
const FOREIGN_IRI = 'http://example.org/foreign/TERM_1';

function fieldSchema(options: {
  id: string;
  name: string;
  inputType?: string;
  constraints?: Record<string, unknown>;
  hidden?: boolean;
}) {
  return {
    '@id': options.id,
    '@type': 'https://schema.metadatacenter.org/core/TemplateField',
    '@context': {
      xsd: 'http://www.w3.org/2001/XMLSchema#',
      pav: 'http://purl.org/pav/',
      bibo: 'http://purl.org/ontology/bibo/',
      oslc: 'http://open-services.net/ns/core#',
      schema: 'http://schema.org/',
      skos: 'http://www.w3.org/2004/02/skos/core#',
    },
    type: 'object',
    title: `${options.name} title`,
    description: `${options.name} description`,
    _ui: {
      inputType: options.inputType ?? 'textfield',
      ...(options.hidden ? { hidden: true } : {}),
    },
    _valueConstraints: {
      requiredValue: false,
      ...(options.constraints ?? {}),
    },
    properties: {
      '@type': { type: 'string', format: 'uri' },
      '@id': { type: 'string', format: 'uri' },
      'rdfs:label': { type: ['string', 'null'] },
      'skos:notation': { type: ['string', 'null'] },
      '@value': { type: ['string', 'null'] },
    },
    'schema:name': options.name,
    'schema:description': '',
    'pav:version': '0.0.1',
    'bibo:status': 'bibo:draft',
    'schema:schemaVersion': '1.6.0',
    additionalProperties: false,
    $schema: 'http://json-schema.org/draft-04/schema#',
  };
}

function buildSyntheticTemplate(options?: {
  templateId?: string | null;
  templateVersion?: string | null;
  cellTypeConstraints?: Record<string, unknown>;
  cellTypeMulti?: boolean;
  tissueMulti?: boolean;
  repeatingParent?: boolean;
  hiddenCellType?: boolean;
}) {
  const cellTypeConstraints = options?.cellTypeConstraints ?? {
    ontologies: [],
    valueSets: [],
    classes: [
      {
        uri: CL_EXPLICIT_CLASS,
        prefLabel: 'Explicit epithelial cell',
        label: 'Explicit epithelial cell',
        source: 'CL',
        type: 'OntologyClass',
      },
      {
        uri: CL_PINNED_CLASS,
        prefLabel: 'Pinned class term',
        label: 'Pinned class term',
        source: 'CL',
        type: 'OntologyClass',
        version: { id: 'cl-v2026-01' },
      },
    ],
    branches: [
      {
        uri: CL_ROOT,
        name: 'cell',
        acronym: 'CL',
        source: 'Cell Ontology (CL)',
        maxDepth: 4,
      },
    ],
    actions: [
      {
        action: 'delete',
        termUri: CL_EXCLUDED,
        source: 'CL',
        type: 'OntologyClass',
      },
    ],
  };

  const tissueField = fieldSchema({
    id: TISSUE_FIELD_ID,
    name: 'Tissue',
    constraints: {
      ontologies: [{ uri: 'https://data.bioontology.org/ontologies/UBERON', acronym: 'UBERON', name: 'Uberon' }],
      valueSets: [],
      classes: [],
      branches: [],
    },
  });

  const organismField = fieldSchema({
    id: ORGANISM_FIELD_ID,
    name: 'Organism',
    constraints: {
      ontologies: [{ uri: 'https://data.bioontology.org/ontologies/NCBITAXON', acronym: 'NCBITAXON', name: 'NCBI' }],
      valueSets: [],
      classes: [],
      branches: [],
    },
  });

  const cellTypeField = fieldSchema({
    id: CELL_TYPE_FIELD_ID,
    name: 'Cell type',
    constraints: cellTypeConstraints,
    hidden: options?.hiddenCellType,
  });

  const notesField = fieldSchema({
    id: 'https://example.org/fields/notes',
    name: 'Notes',
    inputType: 'textfield',
  });

  const researcherField = fieldSchema({
    id: 'https://example.org/fields/researcher',
    name: 'Researcher',
    inputType: 'ext-orcid',
  });

  const childProperties: Record<string, unknown> = {
    _tissue: options?.tissueMulti ? { type: 'array', minItems: 1, items: tissueField } : tissueField,
    _organism: organismField,
    _cell_type: options?.cellTypeMulti ? { type: 'array', minItems: 1, items: cellTypeField } : cellTypeField,
    _notes: notesField,
    _researcher: researcherField,
  };
  const childOrder = ['_tissue', '_organism', '_cell_type', '_notes', '_researcher'];
  const childLabels = {
    _tissue: 'Tissue',
    _organism: 'Organism',
    _cell_type: 'Cell type',
    _notes: 'Notes',
    _researcher: 'Researcher',
  };

  const contextProps = {
    xsd: { type: 'string', format: 'uri', enum: ['http://www.w3.org/2001/XMLSchema#'] },
    pav: { type: 'string', format: 'uri', enum: ['http://purl.org/pav/'] },
    schema: { type: 'string', format: 'uri', enum: ['http://schema.org/'] },
    oslc: { type: 'string', format: 'uri', enum: ['http://open-services.net/ns/core#'] },
    rdfs: { type: 'string', format: 'uri', enum: ['http://www.w3.org/2000/01/rdf-schema#'] },
    skos: { type: 'string', format: 'uri', enum: ['http://www.w3.org/2004/02/skos/core#'] },
  };

  const childContextIris = {
    _tissue: { enum: ['https://example.org/props/tissue'] },
    _organism: { enum: ['https://example.org/props/organism'] },
    _cell_type: { enum: ['https://example.org/props/cell-type'] },
    _notes: { enum: ['https://example.org/props/notes'] },
    _researcher: { enum: ['https://example.org/props/researcher'] },
  };

  let topProperties: Record<string, unknown>;
  let topOrder: string[];
  let topLabels: Record<string, string>;
  let topContextProps: Record<string, unknown>;

  if (options?.repeatingParent) {
    const sampleElement = {
      '@id': 'https://example.org/elements/sample',
      '@type': 'https://schema.metadatacenter.org/core/TemplateElement',
      '@context': {
        xsd: 'http://www.w3.org/2001/XMLSchema#',
        pav: 'http://purl.org/pav/',
        bibo: 'http://purl.org/ontology/bibo/',
        oslc: 'http://open-services.net/ns/core#',
        schema: 'http://schema.org/',
      },
      type: 'object',
      title: 'Sample',
      description: '',
      _ui: {
        order: childOrder,
        propertyLabels: childLabels,
        propertyDescriptions: {},
      },
      properties: {
        '@context': { type: 'object', properties: { ...contextProps, ...childContextIris } },
        '@id': { type: ['string', 'null'], format: 'uri' },
        ...childProperties,
      },
      'schema:name': 'Sample',
      'schema:description': '',
      'pav:version': '0.0.1',
      'bibo:status': 'bibo:draft',
      'schema:schemaVersion': '1.6.0',
      $schema: 'http://json-schema.org/draft-04/schema#',
    };
    topProperties = {
      '@context': {
        type: 'object',
        properties: { ...contextProps, _samples: { enum: ['https://example.org/props/samples'] } },
      },
      '@id': { type: ['string', 'null'], format: 'uri' },
      'schema:isBasedOn': { type: 'string', format: 'uri' },
      'schema:name': { type: 'string' },
      'schema:description': { type: 'string' },
      _samples: { type: 'array', minItems: 1, items: sampleElement },
    };
    topOrder = ['_samples'];
    topLabels = { _samples: 'Samples' };
    topContextProps = { ...contextProps, _samples: { enum: ['https://example.org/props/samples'] } };
  } else {
    topProperties = {
      '@context': { type: 'object', properties: { ...contextProps, ...childContextIris } },
      '@id': { type: ['string', 'null'], format: 'uri' },
      'schema:isBasedOn': { type: 'string', format: 'uri' },
      'schema:name': { type: 'string' },
      'schema:description': { type: 'string' },
      ...childProperties,
    };
    topOrder = childOrder;
    topLabels = childLabels;
    topContextProps = { ...contextProps, ...childContextIris };
  }

  return {
    ...(options?.templateId === null ? {} : { '@id': options?.templateId ?? TEMPLATE_ID }),
    '@type': 'https://schema.metadatacenter.org/core/Template',
    '@context': {
      xsd: 'http://www.w3.org/2001/XMLSchema#',
      pav: 'http://purl.org/pav/',
      bibo: 'http://purl.org/ontology/bibo/',
      oslc: 'http://open-services.net/ns/core#',
      schema: 'http://schema.org/',
    },
    type: 'object',
    title: 'Synthetic Biosample',
    description: '',
    _ui: {
      order: topOrder,
      propertyLabels: topLabels,
      propertyDescriptions: {},
    },
    properties: {
      ...topProperties,
      '@context': { type: 'object', properties: topContextProps },
    },
    'schema:name': 'Synthetic Biosample',
    'schema:description': '',
    ...(options?.templateVersion === null ? {} : { 'pav:version': options?.templateVersion ?? TEMPLATE_VERSION }),
    'bibo:status': 'bibo:published',
    'schema:schemaVersion': '1.6.0',
    $schema: 'http://json-schema.org/draft-04/schema#',
  };
}

function makeRule(overrides: Partial<ContextualSuggestionRule> = {}): ContextualSuggestionRule {
  return {
    id: 'lung-cells',
    binding: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION },
    model: { modelId: 'cooccur', modelVersion: '1.0.0', status: 'approved', minSupport: 5 },
    targetPath: ['_cell_type'],
    targetFieldId: CELL_TYPE_FIELD_ID,
    allowedContextPaths: [['_tissue']],
    when: [{ path: ['_tissue'], iri: UBERON_LUNG }],
    support: 25,
    candidates: [
      { iri: CL_TYPE_II, score: 0.9, support: 15 },
      { iri: CL_TYPE_I, score: 0.7, support: 10 },
    ],
    ...overrides,
  };
}

describe('contextual suggestion configuration validation', () => {
  it('accepts valid rules and clamps operational bounds safely', () => {
    const checked = checkContextualSuggestionsConfig({
      rules: [makeRule()],
      maxSuggestions: 10,
      minSupport: 2,
      timeoutMs: 25_000,
      maxConcurrentVerifications: 9,
    });
    expect(checked.problems).toEqual([]);
    expect(checked.normalized).not.toBeNull();
    expect(checked.normalized!.mode).toBe('rules');
    expect(checked.normalized!.maxSuggestions).toBe(MAX_CONTEXTUAL_SUGGESTIONS);
    expect(checked.normalized!.minSupport).toBe(MIN_CONTEXTUAL_SUPPORT);
    expect(checked.normalized!.timeoutMs).toBe(5000);
    expect(checked.normalized!.maxConcurrentVerifications).toBe(3);
  });

  it('accepts valid local provider with declared scopes', () => {
    const provider = vi.fn(() => null);
    const checked = checkContextualSuggestionsConfig({
      provider,
      scopes: [
        {
          binding: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION },
          targetPath: ['_cell_type'],
          allowedContextPaths: [['_tissue']],
        },
      ],
    });
    expect(checked.problems).toEqual([]);
    expect(checked.normalized?.mode).toBe('provider');
    expect(checked.normalized?.provider).toBe(provider);
  });

  it.each([
    ['non-object', 'rules'],
    ['null', null],
    ['array', []],
    ['neither rules nor provider', {}],
    ['both rules and provider', { rules: [makeRule()], provider: (): null => null, scopes: [] }],
    ['unknown key', { rules: [makeRule()], trackingUrl: 'https://evil.example/' }],
    ['rules with scopes', { rules: [makeRule()], scopes: [] }],
    ['provider without scopes', { provider: (): null => null }],
    ['provider with empty scopes', { provider: (): null => null, scopes: [] }],
    ['non-function provider', { provider: 'nope', scopes: [{ binding: { templateId: TEMPLATE_ID, templateVersion: '1' }, targetPath: ['_cell_type'], allowedContextPaths: [['_tissue']] }] }],
    ['invalid bound maxSuggestions=0', { rules: [makeRule()], maxSuggestions: 0 }],
    ['invalid bound timeoutMs=1.5', { rules: [makeRule()], timeoutMs: 1.5 }],
    ['rule missing version and digest', { rules: [makeRule({ binding: { templateId: TEMPLATE_ID } })] }],
    ['rule with invalid model status', { rules: [makeRule({ model: { modelId: 'm', modelVersion: '1', status: 'unknown' as never } })] }],
    ['rule with empty candidates', { rules: [makeRule({ candidates: [] })] }],
    ['rule with non-integer support', { rules: [makeRule({ support: 4.5 })] }],
    ['rule with empty when', { rules: [makeRule({ when: [] })] }],
  ])('fails closed on %s', (_label, input) => {
    const checked = checkContextualSuggestionsConfig(input);
    expect(checked.normalized).toBeNull();
    expect(checked.problems.length).toBeGreaterThan(0);
  });
});

describe('binding identity, digest, eligibility, and constraint guards', () => {
  it('extracts template identity, field ID, and deterministic binding digest sensitive to constraints', () => {
    const driverA = new CeeDriver(buildSyntheticTemplate());
    const fieldA = driverA.findOrThrow(['_cell_type']);
    expect(extractTemplateIdentity(driverA.dataContext)).toEqual({
      templateId: TEMPLATE_ID,
      templateVersion: TEMPLATE_VERSION,
    });
    expect(extractFieldId(driverA.dataContext, ['_cell_type'])).toBe(CELL_TYPE_FIELD_ID);

    const liveA = resolveLiveTargetBinding(driverA.dataContext, fieldA)!;
    expect(liveA.bindingDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(matchesTemplateBinding({ templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION }, liveA)).toBe(true);
    expect(matchesTemplateBinding({ templateId: TEMPLATE_ID, bindingDigest: liveA.bindingDigest }, liveA)).toBe(true);
    expect(matchesTemplateBinding({ templateId: TEMPLATE_ID, templateVersion: '2.0.0' }, liveA)).toBe(false);
    expect(matchesTemplateBinding({ templateId: TEMPLATE_ID }, liveA)).toBe(false);

    // Changing branch maxDepth or pin changes the binding digest.
    const driverB = new CeeDriver(
      buildSyntheticTemplate({
        cellTypeConstraints: {
          ontologies: [],
          valueSets: [],
          classes: [],
          branches: [{ uri: CL_ROOT, name: 'cell', acronym: 'CL', source: 'Cell Ontology (CL)', maxDepth: 2 }],
        },
      }),
    );
    const liveB = resolveLiveTargetBinding(driverB.dataContext, driverB.findOrThrow(['_cell_type']))!;
    expect(liveB.bindingDigest).not.toBe(liveA.bindingDigest);
    expect(matchesTemplateBinding({ templateId: TEMPLATE_ID, bindingDigest: liveA.bindingDigest }, liveB)).toBe(false);
  });

  it('fails closed on templates with no @id, hidden fields, invalid constraints, or unknown semantics', () => {
    const unsaved = new CeeDriver(buildSyntheticTemplate({ templateId: null }));
    expect(resolveLiveTargetBinding(unsaved.dataContext, unsaved.findOrThrow(['_cell_type']))).toBeNull();

    const hidden = new CeeDriver(buildSyntheticTemplate({ hiddenCellType: true }));
    expect(isTargetFieldEligible(hidden.dataContext, hidden.findOrThrow(['_cell_type']))).toBe(false);

    const textDriver = new CeeDriver(buildSyntheticTemplate());
    expect(isTargetFieldEligible(textDriver.dataContext, textDriver.findOrThrow(['_notes']))).toBe(false);

    const unknownKey = new CeeDriver(
      buildSyntheticTemplate({
        cellTypeConstraints: {
          ontologies: [{ uri: 'https://data.bioontology.org/ontologies/CL', acronym: 'CL', name: 'Cell Ontology' }],
          unsupportedSemanticRule: true,
        },
      }),
    );
    expect(isTargetFieldEligible(unknownKey.dataContext, unknownKey.findOrThrow(['_cell_type']))).toBe(false);

    const badActionDriver = new CeeDriver(buildSyntheticTemplate());
    const badActionField = badActionDriver.findOrThrow(['_cell_type']);
    badActionField.controlledInfo.actions.push({
      action: 'replace',
      termUri: CL_TYPE_I,
      source: 'CL',
      type: 'OntologyClass',
    });
    expect(isTargetFieldEligible(badActionDriver.dataContext, badActionField)).toBe(false);

    const badDepth = new CeeDriver(buildSyntheticTemplate());
    const badField = badDepth.findOrThrow(['_cell_type']);
    badField.controlledInfo.branches[0].maxDepth = -1;
    expect(isTargetFieldEligible(badDepth.dataContext, badField)).toBe(false);

    const badVersion = new CeeDriver(buildSyntheticTemplate());
    const badVersionField = badVersion.findOrThrow(['_cell_type']);
    badVersionField.controlledInfo.branches[0].version = { id: '' };
    expect(isTargetFieldEligible(badVersion.dataContext, badVersionField)).toBe(false);
  });

  it('distinguishes branch roots, delete exclusions, pinned vs unpinned explicit classes, and safe links', () => {
    const branchOnly = new CeeDriver(
      buildSyntheticTemplate({
        cellTypeConstraints: {
          ontologies: [],
          valueSets: [],
          classes: [],
          branches: [{ uri: CL_ROOT, name: 'cell', acronym: 'CL', source: 'Cell Ontology (CL)', maxDepth: 3 }],
          actions: [{ action: 'delete', termUri: CL_EXCLUDED, source: 'CL', type: 'OntologyClass' }],
        },
      }),
    );
    const branchInfo = branchOnly.findOrThrow(['_cell_type']).controlledInfo;
    expect(isDisallowedBranchRoot(branchInfo, CL_ROOT)).toBe(true);
    expect(isDisallowedBranchRoot(branchInfo, CL_TYPE_II)).toBe(false);
    expect(isExcludedByAction(branchInfo, CL_EXCLUDED)).toBe(true);
    expect(isExcludedByAction(branchInfo, CL_TYPE_II)).toBe(false);

    // Explicitly listing the branch root as a class permits it.
    const rootAsClass = new CeeDriver(
      buildSyntheticTemplate({
        cellTypeConstraints: {
          ontologies: [],
          valueSets: [],
          classes: [{ uri: CL_ROOT, prefLabel: 'cell', label: 'cell', source: 'CL', type: 'OntologyClass' }],
          branches: [{ uri: CL_ROOT, name: 'cell', acronym: 'CL', source: 'Cell Ontology (CL)', maxDepth: 3 }],
        },
      }),
    );
    expect(isDisallowedBranchRoot(rootAsClass.findOrThrow(['_cell_type']).controlledInfo, CL_ROOT)).toBe(false);
    expect(findLocallyProvableClass(rootAsClass.findOrThrow(['_cell_type']).controlledInfo, CL_ROOT)).toEqual({
      iri: CL_ROOT,
      label: 'cell',
    });

    // Unpinned explicit class is locally provable; pinned explicit class requires remote verification.
    const mixed = new CeeDriver(buildSyntheticTemplate()).findOrThrow(['_cell_type']).controlledInfo;
    expect(findLocallyProvableClass(mixed, CL_EXPLICIT_CLASS)).toEqual({
      iri: CL_EXPLICIT_CLASS,
      label: 'Explicit epithelial cell',
    });
    expect(findLocallyProvableClass(mixed, CL_PINNED_CLASS)).toBeNull();

    // Link sanitization strips unsafe URLs.
    expect(sanitizeLinks({ landingPage: 'javascript:alert(1)', icon: 'data:image/png;base64,abc' })).toBeUndefined();
    expect(sanitizeLinks({ landingPage: 'https://user:pass@evil.example/x' })).toBeUndefined();
    expect(sanitizeLinks({ landingPage: 'https://bioportal.bioontology.org/ontologies/CL' })).toEqual({
      landingPage: 'https://bioportal.bioontology.org/ontologies/CL',
    });
  });
});

describe('sibling context extraction and privacy boundaries', () => {
  it('reads only coded sibling IRIs in the same repeated parent occurrence and never reads self or free text', () => {
    expect(isAllowedSiblingPath(['_samples', '_cell_type'], ['_samples', '_tissue'])).toBe(true);
    expect(isAllowedSiblingPath(['_samples', '_cell_type'], ['_samples', '_cell_type'])).toBe(false);
    expect(isAllowedSiblingPath(['_samples', '_cell_type'], ['_tissue'])).toBe(false);

    const driver = new CeeDriver(buildSyntheticTemplate({ repeatingParent: true }));
    const samples = componentsAlong(driver.dataContext.templateRepresentation, ['_samples'])!.at(-1) as MultiComponent;
    const tissue = driver.findOrThrow(['_samples', '_tissue']);
    const cellType = driver.findOrThrow(['_samples', '_cell_type']);
    const notes = driver.findOrThrow(['_samples', '_notes']);
    const researcher = driver.findOrThrow(['_samples', '_researcher']);

    // Row 0: Lung + private free text + ORCID
    driver.handlerContext.changeControlledValue(tissue, UBERON_LUNG, 'lung');
    driver.handlerContext.changeValue(notes, 'Patient Jane Doe SSN 123-45-6789');
    driver.handlerContext.changeControlledValue(researcher, 'https://orcid.org/0000-0002-1825-0097', 'Jane Doe');
    // Row 1: Liver
    driver.handlerContext.addMultiInstance(samples);
    driver.handlerContext.changeControlledValue(tissue, UBERON_LIVER, 'liver');
    // Row 2: empty
    driver.handlerContext.addMultiInstance(samples);

    // On row 0: only Lung IRI extracted; self, free text, and ORCID ignored.
    driver.handlerContext.setCurrentIndex(samples, 0);
    const row0 = extractSiblingContext(driver.handlerContext, cellType, [
      ['_samples', '_tissue'],
      ['_samples', '_cell_type'],
      ['_samples', '_notes'],
      ['_samples', '_researcher'],
    ]);
    expect(row0.values).toEqual([{ path: ['_samples', '_tissue'], fieldId: TISSUE_FIELD_ID, iri: UBERON_LUNG }]);
    expect(JSON.stringify(row0.values)).not.toContain('Jane');
    expect(JSON.stringify(row0.values)).not.toContain('orcid');
    expect(JSON.stringify(row0.values)).not.toContain('lung');

    // On row 1: Liver IRI extracted, isolated from row 0.
    driver.handlerContext.setCurrentIndex(samples, 1);
    const row1 = extractSiblingContext(driver.handlerContext, cellType, [['_samples', '_tissue']]);
    expect(row1.values).toEqual([{ path: ['_samples', '_tissue'], fieldId: TISSUE_FIELD_ID, iri: UBERON_LIVER }]);

    // On row 2: empty, never leaks row 0 or row 1.
    driver.handlerContext.setCurrentIndex(samples, 2);
    const row2 = extractSiblingContext(driver.handlerContext, cellType, [['_samples', '_tissue']]);
    expect(row2.values).toEqual([]);
  });

  it('ignores multi-valued ambiguous sibling contexts and tracks existing multi-field selections', () => {
    const driver = new CeeDriver(buildSyntheticTemplate({ tissueMulti: true, cellTypeMulti: true }));
    const tissue = driver.findOrThrow(['_tissue']);
    const cellType = driver.findOrThrow(['_cell_type']);

    // Single value in multi sibling -> unambiguous.
    driver.handlerContext.changeControlledValue(tissue, UBERON_LUNG, 'lung');
    expect(extractSiblingContext(driver.handlerContext, cellType, [['_tissue']]).values).toHaveLength(1);

    // Second value in multi sibling -> ambiguous, ignored.
    driver.handlerContext.addMultiInstance(tissue as never);
    driver.handlerContext.changeControlledValue(tissue, UBERON_LIVER, 'liver');
    const ambiguous = extractSiblingContext(driver.handlerContext, cellType, [['_tissue']]);
    expect(ambiguous.values).toEqual([]);
    expect(ambiguous.ambiguousPaths.size).toBe(1);

    // Multi-instance target field records existing selections across sibling entries.
    driver.handlerContext.changeControlledValue(cellType, CL_TYPE_II, 'type II pneumocyte');
    driver.handlerContext.addMultiInstance(cellType as never);
    expect([...collectExistingSelectionIris(driver.handlerContext, cellType)]).toEqual([CL_TYPE_II]);
  });
});

describe('reason privacy screening', () => {
  it('screens private info, small counts, identifiers, URLs, and markup from custom reasons and labels', () => {
    expect(screenContextualReason('Common in lung samples')).toBe('Common in lung samples');
    for (const unsafe of [
      '',
      '   ',
      '<b>Based on tissue</b>',
      'javascript:alert(1)',
      'See https://example.org/term',
      'Contact alice@example.org',
      'ORCID 0000-0002-1825-0097',
      'UUID 550e8400-e29b-41d4-a716-446655440000',
      'BioSample SAMN12345678',
      'Chosen 3 times',
      'n=2 records',
      '85% match',
      'Based on your previous choice',
      'Used by curator Jane',
      'Line one\nLine two',
      'a'.repeat(61),
    ]) {
      expect(screenContextualReason(unsafe), unsafe).toBeNull();
    }

    expect(screenContextFieldLabel('Tissue')).toBe('Tissue');
    expect(screenContextFieldLabel('Patient 42 <script>')).toBeNull();
    expect(screenContextFieldLabel('alice@example.org')).toBeNull();

    const makeField = (name: string, label: string): FieldComponent =>
      ({ name, labelInfo: { label } }) as unknown as FieldComponent;
    const siblings = new Map<string, FieldComponent>([
      [JSON.stringify(['_tissue']), makeField('_tissue', 'Tissue')],
      [JSON.stringify(['_organism']), makeField('_organism', 'Organism')],
      [JSON.stringify(['_unsafe']), makeField('_unsafe', 'user@example.org')],
    ]);

    expect(buildContextualReasonDescriptor([['_tissue']], siblings, '3 records in study')).toEqual({
      kind: 'translation',
      key: 'ContextualSuggestion.BasedOn',
      params: { context: 'Tissue' },
    });
    expect(buildContextualReasonDescriptor([['_tissue'], ['_organism']], siblings)).toEqual({
      kind: 'translation',
      key: 'ContextualSuggestion.BasedOnTwo',
      params: { first: 'Tissue', second: 'Organism' },
    });
    expect(buildContextualReasonDescriptor([['_unsafe']], siblings)).toEqual({
      kind: 'translation',
      key: 'ContextualSuggestion.SuggestedForContext',
    });
  });
});

describe('in-memory reference provider', () => {
  it('enforces approval, exact binding, support floors, specificity, and ambiguity abstention', () => {
    const query = {
      templateId: TEMPLATE_ID,
      templateVersion: TEMPLATE_VERSION,
      targetPath: ['_cell_type'],
      targetFieldId: CELL_TYPE_FIELD_ID,
      targetBindingDigest: 'a'.repeat(64),
      context: [
        { path: ['_tissue'], fieldId: TISSUE_FIELD_ID, iri: UBERON_LUNG },
        { path: ['_organism'], fieldId: ORGANISM_FIELD_ID, iri: NCBITAXON_HUMAN },
      ],
    };

    const controller = new AbortController();

    // Unapproved rules produce no scopes and no results.
    const unapproved = [
      makeRule({ id: 'draft', model: { modelId: 'm', modelVersion: '1', status: 'draft' } }),
      makeRule({ id: 'shadow', model: { modelId: 'm', modelVersion: '1', status: 'shadow' } }),
      makeRule({ id: 'revoked', model: { modelId: 'm', modelVersion: '1', status: 'revoked' } }),
    ];
    expect(deriveScopesFromRules(unapproved)).toEqual([]);
    expect(createInMemoryContextualProvider(unapproved)(query, controller.signal)).toBeNull();

    // Low support fails closed (rule-level and candidate-level).
    const lowSupportRule = makeRule({
      support: 4,
      candidates: [{ iri: CL_TYPE_II, score: 1, support: 4 }],
    });
    expect(createInMemoryContextualProvider([lowSupportRule])(query, controller.signal)).toBeNull();

    const mixedSupportCandidates = makeRule({
      support: 20,
      candidates: [
        { iri: CL_TYPE_I, score: 0.9, support: 3 },
        { iri: CL_TYPE_II, score: 0.8, support: 12 },
      ],
    });
    const res = createInMemoryContextualProvider([mixedSupportCandidates])(query, controller.signal);
    expect(res && 'candidates' in res ? res.candidates.map((c) => c.iri) : []).toEqual([CL_TYPE_II]);

    // More-specific rule (2 siblings) beats less-specific rule (1 sibling).
    const general = makeRule({ id: 'general', candidates: [{ iri: CL_TYPE_I, score: 1, support: 10 }] });
    const specific = makeRule({
      id: 'specific',
      allowedContextPaths: [['_tissue'], ['_organism']],
      when: [
        { path: ['_tissue'], iri: UBERON_LUNG },
        { path: ['_organism'], iri: NCBITAXON_HUMAN },
      ],
      candidates: [{ iri: CL_TYPE_II, score: 1, support: 10 }],
    });
    const specificRes = createInMemoryContextualProvider([general, specific])(query, controller.signal);
    expect(specificRes && 'candidates' in specificRes ? specificRes.candidates.map((c) => c.iri) : []).toEqual([
      CL_TYPE_II,
    ]);

    // Equal-specificity conflicting rules abstain.
    const ruleA = makeRule({ id: 'by-tissue', allowedContextPaths: [['_tissue']], when: [{ path: ['_tissue'], iri: UBERON_LUNG }] });
    const ruleB = makeRule({ id: 'by-organism', allowedContextPaths: [['_organism']], when: [{ path: ['_organism'], iri: NCBITAXON_HUMAN }] });
    expect(createInMemoryContextualProvider([ruleA, ruleB])(query, controller.signal)).toBeNull();
  });
});

describe('ContextualSuggestionCoordinator end-to-end verification and lifecycle', () => {
  it('verifies Tier 1 ordinary options, Tier 2 unpinned explicit classes, and Tier 3 remote lookup while rejecting branch roots, exclusions, duplicates, foreign IRIs, and low support', async () => {
    const driver = new CeeDriver(buildSyntheticTemplate());
    const tissue = driver.findOrThrow(['_tissue']);
    const cellType = driver.findOrThrow(['_cell_type']);
    driver.handlerContext.changeControlledValue(tissue, UBERON_LUNG, 'lung');

    const remoteCalls: string[] = [];
    const verify = vi.fn(async (_base: string, iri: string) => iri === CL_EXPLICIT_CLASS);
    const coordinator = new ContextualSuggestionCoordinator(async (iri) => {
      remoteCalls.push(iri);
      if (iri === CL_MACROPHAGE) {
        return { iri: CL_MACROPHAGE, label: 'alveolar macrophage' };
      }
      if (iri === CL_PINNED_CLASS) {
        // Pinned class absent from its pinned release -> server returns null.
        return null;
      }
      if (iri === FOREIGN_IRI) {
        // Foreign server mismatch should never be trusted.
        return { iri: CL_HEPATOCYTE, label: 'wrong iri' };
      }
      return null;
    }, null, Date.now, verify);
    coordinator.syncContext('https://terminology.example/', 'user-a');
    coordinator.configure(
      checkContextualSuggestionsConfig({
        rules: [
          makeRule({
            candidates: [
              { iri: CL_ROOT, score: 1.0, support: 20 }, // disallowed branch root
              { iri: CL_EXCLUDED, score: 0.99, support: 20 }, // deleted by action
              { iri: CL_TYPE_II, score: 0.95, support: 18 }, // Tier 1 (ordinary options)
              { iri: CL_TYPE_II, score: 0.94, support: 18 }, // duplicate IRI
              { iri: CL_EXPLICIT_CLASS, score: 0.9, support: 14 }, // Tier 2 (unpinned explicit class)
              { iri: CL_PINNED_CLASS, score: 0.85, support: 12 }, // pinned class missing from release -> rejected
              { iri: FOREIGN_IRI, score: 0.8, support: 12 }, // foreign/mismatched IRI -> rejected
              { iri: CL_MACROPHAGE, score: 0.75, support: 10 }, // Tier 3 (remote exact lookup)
              { iri: CL_TYPE_I, score: 0.7, support: 10 }, // 4th verified -> capped at 3!
            ],
          }),
        ],
      }).normalized,
    );

    const ordinaryOptions: AuthorityTerm[] = [
      { iri: CL_TYPE_II, label: 'type II pneumocyte' },
      { iri: CL_TYPE_I, label: 'type I pneumocyte' },
    ];

    const suggestions = await coordinator.evaluate({
      handlerContext: driver.handlerContext,
      target: cellType,
      ordinaryOptions,
      signal: new AbortController().signal,
    });

    expect(suggestions.map((s) => ({ iri: s.term.iri, label: s.term.label, source: s.source }))).toEqual([
      { iri: CL_TYPE_II, label: 'type II pneumocyte', source: 'ordinary-options' },
      { iri: CL_EXPLICIT_CLASS, label: 'Explicit epithelial cell', source: 'explicit-class' },
      { iri: CL_MACROPHAGE, label: 'alveolar macrophage', source: 'exact-retrieval' },
    ]);
    expect(suggestions).toHaveLength(3);
    expect(remoteCalls).toEqual([CL_PINNED_CLASS, FOREIGN_IRI, CL_MACROPHAGE]);
    expect(verify).toHaveBeenCalledOnce();
    verify.mockResolvedValue(false);
    const refused = await coordinator.evaluate({
      handlerContext: driver.handlerContext,
      target: cellType,
      ordinaryOptions: [...ordinaryOptions, { iri: CL_EXPLICIT_CLASS, label: 'stale' },
        { iri: CL_PINNED_CLASS, label: 'saved' }],
      signal: new AbortController().signal,
    });
    expect(refused.map((entry) => entry.term.iri)).toEqual([CL_TYPE_II]);
  });

  it('bounds concurrency, honors timeout, discards stale edits/access-context changes, and isolates concurrent editors', async () => {
    const driverA = new CeeDriver(buildSyntheticTemplate());
    const driverB = new CeeDriver(buildSyntheticTemplate());
    driverA.handlerContext.changeControlledValue(driverA.findOrThrow(['_tissue']), UBERON_LUNG, 'lung');
    driverB.handlerContext.changeControlledValue(driverB.findOrThrow(['_tissue']), UBERON_LIVER, 'liver');

    let inFlight = 0;
    let maxInFlight = 0;
    const resolvers: Array<() => void> = [];

    const coordA = new ContextualSuggestionCoordinator(async (iri, _comp, signal) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        await new Promise<void>((resolve, reject) => {
          if (signal.aborted) return reject(new Error('aborted'));
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
          resolvers.push(resolve);
        });
        return { iri, label: `Label for ${iri}` };
      } finally {
        inFlight--;
      }
    });
    const invalidated = vi.fn();
    const coordB = new ContextualSuggestionCoordinator(
      async (iri) => ({ iri, label: 'hepatocyte' }),
      invalidated,
    );

    coordA.syncContext('https://terms-a.example/', 'ctx-a');
    coordB.syncContext('https://terms-b.example/', 'ctx-b');

    coordA.configure(
      checkContextualSuggestionsConfig({
        maxConcurrentVerifications: 2,
        rules: [
          makeRule({
            candidates: [
              { iri: CL_TYPE_II, score: 3, support: 10 },
              { iri: CL_TYPE_I, score: 2, support: 10 },
              { iri: CL_MACROPHAGE, score: 1, support: 10 },
            ],
          }),
        ],
      }).normalized,
    );
    coordB.configure(
      checkContextualSuggestionsConfig({
        rules: [
          makeRule({
            id: 'liver-cells',
            when: [{ path: ['_tissue'], iri: UBERON_LIVER }],
            candidates: [{ iri: CL_HEPATOCYTE, score: 1, support: 15 }],
          }),
        ],
      }).normalized,
    );

    // Concurrent editor B resolves independently with zero cross-editor leakage.
    const resB = await coordB.evaluate({
      handlerContext: driverB.handlerContext,
      target: driverB.findOrThrow(['_cell_type']),
      ordinaryOptions: [],
      signal: new AbortController().signal,
    });
    expect(resB.map((s) => s.term.iri)).toEqual([CL_HEPATOCYTE]);

    // Editor A launches 3 remote verifications with concurrency capped at 2.
    const pendingA = coordA.evaluate({
      handlerContext: driverA.handlerContext,
      target: driverA.findOrThrow(['_cell_type']),
      ordinaryOptions: [],
      signal: new AbortController().signal,
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(maxInFlight).toBeLessThanOrEqual(2);

    // Mutating sibling in editor A while work is in flight causes stale result discard.
    driverA.handlerContext.changeControlledValue(driverA.findOrThrow(['_tissue']), UBERON_KIDNEY, 'kidney');
    for (let i = 0; i < 4; i++) {
      while (resolvers.length > 0) resolvers.shift()!();
      await Promise.resolve();
    }
    expect(await pendingA).toEqual([]);

    // Changing access context invalidates editor B immediately.
    invalidated.mockClear();
    coordB.syncContext('https://terms-b.example/', 'ctx-other-user');
    expect(invalidated).toHaveBeenCalledTimes(1);

    // Unconfigured / offline terminology endpoint returns empty with zero provider calls.
    const providerSpy = vi.fn(() => null);
    const offlineCoord = new ContextualSuggestionCoordinator(null);
    offlineCoord.configure(
      checkContextualSuggestionsConfig({
        provider: providerSpy,
        scopes: [
          {
            binding: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION },
            targetPath: ['_cell_type'],
            allowedContextPaths: [['_tissue']],
          },
        ],
      }).normalized,
    );
    expect(
      await offlineCoord.evaluate({
        handlerContext: driverB.handlerContext,
        target: driverB.findOrThrow(['_cell_type']),
        ordinaryOptions: [],
        signal: new AbortController().signal,
      }),
    ).toEqual([]);
    expect(providerSpy).not.toHaveBeenCalled();

    // Stale provider result (mismatched binding or unauthorized matchedContextPaths) rejected.
    const badProviderCoord = new ContextualSuggestionCoordinator(async (iri) => ({ iri, label: 'ok' }));
    badProviderCoord.syncContext('https://terms.example/', 'ctx');
    badProviderCoord.configure(
      checkContextualSuggestionsConfig({
        provider: () => ({
          model: { modelId: 'm', modelVersion: '1', status: 'approved' },
          binding: { templateId: TEMPLATE_ID, templateVersion: '9.9.9' }, // stale!
          targetPath: ['_cell_type'],
          matchedContextPaths: [['_tissue']],
          support: 20,
          candidates: [{ iri: CL_HEPATOCYTE }],
        }),
        scopes: [
          {
            binding: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION },
            targetPath: ['_cell_type'],
            allowedContextPaths: [['_tissue']],
          },
        ],
      }).normalized,
    );
    expect(
      await badProviderCoord.evaluate({
        handlerContext: driverB.handlerContext,
        target: driverB.findOrThrow(['_cell_type']),
        ordinaryOptions: [],
        signal: new AbortController().signal,
      }),
    ).toEqual([]);

    // Provider throwing or timing out falls back silently.
    vi.useFakeTimers();
    try {
      const slowCoord = new ContextualSuggestionCoordinator(null);
      slowCoord.syncContext('https://terms.example/', 'ctx');
      slowCoord.configure(
        checkContextualSuggestionsConfig({
          timeoutMs: 100,
          // A broken provider that never finishes or acknowledges cancellation.
          provider: () => new Promise<null>(() => {}),
          scopes: [
            {
              binding: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION },
              targetPath: ['_cell_type'],
              allowedContextPaths: [['_tissue']],
            },
          ],
        }).normalized,
      );
      const slowPromise = slowCoord.evaluate({
        handlerContext: driverB.handlerContext,
        target: driverB.findOrThrow(['_cell_type']),
        ordinaryOptions: [],
        signal: new AbortController().signal,
      });
      await vi.advanceTimersByTimeAsync(120);
      expect(await slowPromise).toEqual([]);
      slowCoord.dispose();
    } finally {
      vi.useRealTimers();
    }

    coordA.dispose();
    coordB.dispose();
    expect(coordA.isConfigured).toBe(false);
    expect(
      coordA.hasApplicableContext(driverA.handlerContext, driverA.findOrThrow(['_cell_type'])),
    ).toBe(false);
  });

  it('reuses cached exact remote verification within TTL and clears cache on resetArtifact and endpoint change', async () => {
    const driver = new CeeDriver(buildSyntheticTemplate());
    driver.handlerContext.changeControlledValue(driver.findOrThrow(['_tissue']), UBERON_LUNG, 'lung');
    const cellType = driver.findOrThrow(['_cell_type']);
    let clock = 1_000_000;
    const lookup = vi.fn(async (iri: string) => ({ iri, label: 'alveolar macrophage' }));
    const coord = new ContextualSuggestionCoordinator(lookup, null, () => clock);
    coord.syncContext('https://terms.example/', 'ctx');
    coord.configure(
      checkContextualSuggestionsConfig({
        rules: [makeRule({ candidates: [{ iri: CL_MACROPHAGE, score: 1, support: 10 }] })],
      }).normalized,
    );

    const first = await coord.evaluate({
      handlerContext: driver.handlerContext,
      target: cellType,
      ordinaryOptions: [],
      signal: new AbortController().signal,
    });
    expect(first).toHaveLength(1);
    expect(lookup).toHaveBeenCalledTimes(1);

    // Within TTL: served from editor cache with zero new lookups.
    const second = await coord.evaluate({
      handlerContext: driver.handlerContext,
      target: cellType,
      ordinaryOptions: [],
      signal: new AbortController().signal,
    });
    expect(second).toHaveLength(1);
    expect(lookup).toHaveBeenCalledTimes(1);

    // Past floating TTL (60s): revalidates.
    clock += 61_000;
    await coord.evaluate({
      handlerContext: driver.handlerContext,
      target: cellType,
      ordinaryOptions: [],
      signal: new AbortController().signal,
    });
    expect(lookup).toHaveBeenCalledTimes(2);

    // resetArtifact wipes cache.
    coord.resetArtifact();
    await coord.evaluate({
      handlerContext: driver.handlerContext,
      target: cellType,
      ordinaryOptions: [],
      signal: new AbortController().signal,
    });
    expect(lookup).toHaveBeenCalledTimes(3);

    // Endpoint change wipes cache.
    coord.syncContext('https://terms-2.example/', 'ctx');
    await coord.evaluate({
      handlerContext: driver.handlerContext,
      target: cellType,
      ordinaryOptions: [],
      signal: new AbortController().signal,
    });
    expect(lookup).toHaveBeenCalledTimes(4);
    expect(driver.dataContext.templateRepresentation instanceof CedarTemplate).toBe(true);
    expect(cellType.basicInfo.inputType).toBe(InputType.controlled);
    expect(computeContextualBindingDigest({
      templateId: TEMPLATE_ID,
      templateVersion: TEMPLATE_VERSION,
      targetPath: ['_cell_type'],
      targetFieldId: CELL_TYPE_FIELD_ID,
      controlledInfo: cellType.controlledInfo,
    })).toMatch(/^[a-f0-9]{64}$/);
  });

  it('covers config validation, binding/eligibility, semantic-check context filtering, reference provider, and coordinator fail-closed edge cases', async () => {
    // Config validation edge cases across binding, model, scope, candidate, and rule shapes.
    const invalidConfigs: unknown[] = [
      { rules: 'not-an-array' },
      { rules: [null] },
      { rules: [makeRule({ id: '   ' })] },
      { rules: [makeRule({ targetPath: [] })] },
      { rules: [makeRule({ targetFieldId: '' })] },
      { rules: [makeRule({ allowedContextPaths: [] })] },
      { rules: [makeRule({ binding: { templateId: '', templateVersion: '1.0.0' } })] },
      { rules: [makeRule({ binding: { templateId: TEMPLATE_ID, templateVersion: '   ' } })] },
      { rules: [makeRule({ binding: { templateId: TEMPLATE_ID, bindingDigest: '' } })] },
      { rules: [makeRule({ model: { modelId: '', modelVersion: '1', status: 'approved' } })] },
      { rules: [makeRule({ model: { modelId: 'm', modelVersion: '1', status: 'approved', minSupport: 0 } })] },
      { rules: [makeRule({ candidates: [{ iri: CL_TYPE_II, support: -1 }] })] },
      { rules: [makeRule({ candidates: [{ iri: CL_TYPE_II, score: Number.NaN }] })] },
      { rules: [makeRule({ candidates: [{ iri: CL_TYPE_II, reason: 42 as unknown as string }] })] },
      { rules: [makeRule({ when: [{ path: [], iri: UBERON_LUNG }] })] },
      {
        provider: (): null => null,
        scopes: [{ binding: { templateId: TEMPLATE_ID, templateVersion: '1.0.0' }, targetPath: ['_cell_type'], targetFieldId: '', allowedContextPaths: [['_tissue']] }],
      },
      {
        provider: (): null => null,
        scopes: [{ binding: { templateId: TEMPLATE_ID, templateVersion: '1.0.0' }, targetPath: [], allowedContextPaths: [['_tissue']] }],
      },
      {
        provider: (): null => null,
        scopes: [{ binding: { templateId: TEMPLATE_ID, templateVersion: '1.0.0' }, targetPath: ['_cell_type'], allowedContextPaths: [] }],
      },
    ];
    for (const bad of invalidConfigs) {
      expect(checkContextualSuggestionsConfig(bad).normalized).toBeNull();
    }

    // Binding & eligibility edge cases: valueSets, malformed ontology/class/action, raw constraint anomalies, sanitizeLinks.
    const driver = new CeeDriver(buildSyntheticTemplate());
    const cellType = driver.findOrThrow(['_cell_type']);
    const originalControlled = structuredClone(cellType.controlledInfo);
    cellType.controlledInfo.ontologies = [{ acronym: '', uri: '', name: 'Broken' }];
    expect(isTargetFieldEligible(driver.dataContext, cellType)).toBe(false);
    cellType.controlledInfo = structuredClone(originalControlled);
    cellType.controlledInfo.valueSets = [{ name: 'Broken VS', uri: '', vsCollection: '' }];
    expect(isTargetFieldEligible(driver.dataContext, cellType)).toBe(false);
    cellType.controlledInfo = structuredClone(originalControlled);
    cellType.controlledInfo.valueSets = [{ name: 'Pinned VS', uri: 'https://vs.example/1', vsCollection: 'VS', version: { id: '2026' } }];
    expect(isTargetFieldEligible(driver.dataContext, cellType)).toBe(true);
    cellType.controlledInfo.actions = [{ action: 'move', termUri: CL_TYPE_I, source: 'CL', type: 'OntologyClass', to: 1.5 }];
    expect(isTargetFieldEligible(driver.dataContext, cellType)).toBe(false);
    cellType.controlledInfo.actions = [{ action: 'move', termUri: CL_TYPE_I, source: 'CL', type: 'OntologyClass', to: 0 }];
    expect(isTargetFieldEligible(driver.dataContext, cellType)).toBe(true);
    cellType.controlledInfo = structuredClone(originalControlled);

    expect(findLocallyProvableClass({
      ontologies: [], branches: [], valueSets: [], actions: [],
      classes: [{ uri: CL_TYPE_II, label: 'type II fallback', links: { landingPage: 'https://ok.example/t', icon: 'javascript:evil()' } }],
    }, CL_TYPE_II)).toEqual({
      iri: CL_TYPE_II,
      label: 'type II fallback',
      links: { landingPage: 'https://ok.example/t' },
    });
    expect(sanitizeLinks({ landingPage: 'https://[invalid-host' })).toBeUndefined();
    expect(sanitizeLinks([])).toBeUndefined();
    expect(sanitizeLinks({ landingPage: 'https://user:pass@example.org/p' })).toBeUndefined();

    // Sibling context edge cases: failed semantic check ignored, duplicate allowedContextPaths deduped, single-field existing selection collected.
    driver.handlerContext.changeControlledValue(driver.findOrThrow(['_tissue']), UBERON_LUNG, 'lung');
    driver.handlerContext.changeControlledValue(cellType, CL_TYPE_I, 'type I pneumocyte');
    expect(collectExistingSelectionIris(driver.handlerContext, cellType).has(CL_TYPE_I)).toBe(true);
    driver.dataContext.dataQualityReport!.semanticChecks = [
      {
        path: ['_tissue'],
        occurrences: [],
        iri: UBERON_LUNG,
        status: 'failed',
      } as never,
    ];
    const filteredCtx = extractSiblingContext(driver.handlerContext, cellType, [['_tissue'], ['_tissue'], ['_notes']]);
    expect(filteredCtx.values).toEqual([]);
    driver.dataContext.dataQualityReport!.semanticChecks = [];
    driver.handlerContext.changeControlledValue(cellType, null, null);

    // Reference provider edge cases: deriveScopesFromRules filtering, abort, duplicate query path, targetFieldId, tie-breaking, score update.
    const scopes = deriveScopesFromRules([
      makeRule({ id: 'self-ctx', allowedContextPaths: [['_cell_type']] }),
      makeRule({ id: 'when-outside', when: [{ path: ['_other'], iri: UBERON_LUNG }] }),
      makeRule({ id: 'with-field-id', targetFieldId: CELL_TYPE_FIELD_ID }),
    ]);
    expect(scopes).toHaveLength(1);
    expect(scopes[0].targetFieldId).toBe(CELL_TYPE_FIELD_ID);

    const refProvider = createInMemoryContextualProvider([
      makeRule({
        id: 'tie-break-rule',
        targetFieldId: CELL_TYPE_FIELD_ID,
        candidates: [
          { iri: 'http://example.org/invalid space', score: 1, support: 10 },
          { iri: CL_TYPE_II, score: 0.5, support: 10 },
          { iri: CL_TYPE_II, score: 0.8, support: 10 }, // higher score wins dedupe
          { iri: CL_MACROPHAGE, score: 0.8, support: 10 }, // same score -> lexicographical IRI ascending
          { iri: CL_TYPE_I, score: 0.9, support: 2 }, // below support floor
        ],
      }),
    ]);
    const aborted = new AbortController();
    aborted.abort();
    const baseQuery = {
      templateId: TEMPLATE_ID,
      templateVersion: TEMPLATE_VERSION,
      targetPath: ['_cell_type'],
      targetFieldId: CELL_TYPE_FIELD_ID,
      targetBindingDigest: 'd',
      context: [{ path: ['_tissue'], fieldId: null, iri: UBERON_LUNG }],
    };
    expect(refProvider(baseQuery, aborted.signal)).toBeNull();
    expect(refProvider({ ...baseQuery, context: [] }, new AbortController().signal)).toBeNull();
    expect(
      refProvider(
        {
          ...baseQuery,
          context: [
            { path: ['_tissue'], fieldId: null, iri: UBERON_LUNG },
            { path: ['_tissue'], fieldId: null, iri: UBERON_LIVER },
          ],
        },
        new AbortController().signal,
      ),
    ).toBeNull();
    expect(refProvider({ ...baseQuery, targetFieldId: 'https://other.example/f' }, new AbortController().signal)).toBeNull();
    const tied = await refProvider(baseQuery, new AbortController().signal);
    expect(tied?.candidates.map((c) => c.iri)).toEqual([CL_MACROPHAGE, CL_TYPE_II]);

    // Coordinator edge cases: validateProviderResult rejections, negative cache, lookup throws, LRU cap (>200), readOnly, configure(null), syncContext(null), dispose.
    const badResults: unknown[] = [
      null,
      'string',
      [],
      { model: { modelId: 'm', modelVersion: '1', status: 'draft' } },
      { model: { modelId: 'm', modelVersion: '1', status: 'approved' }, binding: { templateId: TEMPLATE_ID, templateVersion: 'wrong' }, targetPath: ['_cell_type'], support: 10, matchedContextPaths: [['_tissue']], candidates: [{ iri: CL_TYPE_II }] },
      { model: { modelId: 'm', modelVersion: '1', status: 'approved' }, binding: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION }, targetPath: ['_other'], support: 10, matchedContextPaths: [['_tissue']], candidates: [{ iri: CL_TYPE_II }] },
      { model: { modelId: 'm', modelVersion: '1', status: 'approved' }, binding: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION }, targetPath: ['_cell_type'], targetFieldId: 'wrong-id', support: 10, matchedContextPaths: [['_tissue']], candidates: [{ iri: CL_TYPE_II }] },
      { model: { modelId: 'm', modelVersion: '1', status: 'approved' }, binding: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION }, targetPath: ['_cell_type'], support: 3, matchedContextPaths: [['_tissue']], candidates: [{ iri: CL_TYPE_II }] },
      { model: { modelId: 'm', modelVersion: '1', status: 'approved' }, binding: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION }, targetPath: ['_cell_type'], support: 10, matchedContextPaths: [], candidates: [{ iri: CL_TYPE_II }] },
      { model: { modelId: 'm', modelVersion: '1', status: 'approved' }, binding: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION }, targetPath: ['_cell_type'], support: 10, matchedContextPaths: [['_unsupplied']], candidates: [{ iri: CL_TYPE_II }] },
      { model: { modelId: 'm', modelVersion: '1', status: 'approved' }, binding: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION }, targetPath: ['_cell_type'], support: 10, matchedContextPaths: [['_tissue']], candidates: [] },
      { model: { modelId: 'm', modelVersion: '1', status: 'approved' }, binding: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION }, targetPath: ['_cell_type'], support: 10, matchedContextPaths: [['_tissue']], candidates: [{ iri: 'not a uri' }, { iri: CL_TYPE_II, support: 2 }] },
    ];
    for (const bad of badResults) {
      const c = new ContextualSuggestionCoordinator(null);
      c.syncContext('https://terms.example/', 'ctx');
      c.configure(
        checkContextualSuggestionsConfig({
          provider: () => bad as never,
          scopes: [{ binding: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION }, targetPath: ['_cell_type'], allowedContextPaths: [['_tissue']] }],
        }).normalized,
      );
      expect(
        await c.evaluate({
          handlerContext: driver.handlerContext,
          target: cellType,
          ordinaryOptions: [{ iri: CL_TYPE_II, label: 'type II pneumocyte' }],
          signal: new AbortController().signal,
        }),
      ).toEqual([]);
    }

    // Negative cache (15s TTL), error not cached, and LRU eviction past 200 entries.
    let nowMs = 50_000;
    let mode: 'null' | 'throw' | 'ok' = 'null';
    const remoteLookup = vi.fn(async (iri: string) => {
      if (mode === 'throw') throw new Error('network down');
      if (mode === 'null') return null;
      return { iri, label: 'resolved ' + iri.slice(-4) };
    });
    const cacheCoord = new ContextualSuggestionCoordinator(remoteLookup, null, () => nowMs);
    cacheCoord.syncContext('https://terms.example/', 'ctx');
    cacheCoord.configure(
      checkContextualSuggestionsConfig({
        rules: [makeRule({ candidates: [{ iri: CL_MACROPHAGE, score: 1, support: 10 }] })],
      }).normalized,
    );
    expect(await cacheCoord.evaluate({ handlerContext: driver.handlerContext, target: cellType, ordinaryOptions: [], signal: new AbortController().signal })).toEqual([]);
    expect(remoteLookup).toHaveBeenCalledTimes(1);
    // Negative cache hit within 15s: no second lookup.
    expect(await cacheCoord.evaluate({ handlerContext: driver.handlerContext, target: cellType, ordinaryOptions: [], signal: new AbortController().signal })).toEqual([]);
    expect(remoteLookup).toHaveBeenCalledTimes(1);
    // Past 15s negative TTL: throws -> returns [] and does NOT cache the error.
    nowMs += 16_000;
    mode = 'throw';
    expect(await cacheCoord.evaluate({ handlerContext: driver.handlerContext, target: cellType, ordinaryOptions: [], signal: new AbortController().signal })).toEqual([]);
    expect(remoteLookup).toHaveBeenCalledTimes(2);
    mode = 'ok';
    const recovered = await cacheCoord.evaluate({ handlerContext: driver.handlerContext, target: cellType, ordinaryOptions: [], signal: new AbortController().signal });
    expect(recovered).toHaveLength(1);
    expect(remoteLookup).toHaveBeenCalledTimes(3);

    // Fill cache past MAX_VERIFICATION_CACHE_ENTRIES (200) to exercise LRU eviction.
    let dynamicIri = 'http://purl.obolibrary.org/obo/CL_0001000';
    const lruCoord = new ContextualSuggestionCoordinator(
      async (iri) => ({ iri, label: 'label-' + iri.slice(-4) }),
      null,
      () => nowMs,
    );
    lruCoord.syncContext('https://terms.example/', 'ctx');
    lruCoord.configure(
      checkContextualSuggestionsConfig({
        provider: () => ({
          model: { modelId: 'm', modelVersion: '1', status: 'approved', minSupport: 5 },
          binding: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION },
          targetPath: ['_cell_type'],
          matchedContextPaths: [['_tissue']],
          support: 10,
          candidates: [{ iri: dynamicIri, score: 1, support: 10 }],
        }),
        scopes: [{ binding: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION }, targetPath: ['_cell_type'], allowedContextPaths: [['_tissue']] }],
      }).normalized,
    );
    for (let i = 0; i < 205; i++) {
      dynamicIri = `http://purl.obolibrary.org/obo/CL_${String(1000 + i).padStart(7, '0')}`;
      const res = await lruCoord.evaluate({
        handlerContext: driver.handlerContext,
        target: cellType,
        ordinaryOptions: [],
        signal: new AbortController().signal,
      });
      expect(res).toHaveLength(1);
    }

    // In-flight resetArtifact aborts active controllers and discards late lookup results.
    const holder: {
      release: ((value: { iri: string; label: string; links?: { landingPage?: string } } | null) => void) | null;
    } = { release: null };
    const inFlightCoord = new ContextualSuggestionCoordinator(
      () =>
        new Promise((resolve) => {
          holder.release = resolve;
        }),
    );
    inFlightCoord.syncContext('https://terms.example/', 'ctx');
    inFlightCoord.configure(
      checkContextualSuggestionsConfig({
        maxConcurrentVerifications: 1,
        rules: [
          makeRule({
            candidates: [
              { iri: CL_MACROPHAGE, score: 1, support: 10 },
              { iri: CL_TYPE_II, score: 0.9, support: 10 },
            ],
          }),
        ],
      }).normalized,
    );
    const inFlightEval = inFlightCoord.evaluate({
      handlerContext: driver.handlerContext,
      target: cellType,
      ordinaryOptions: [],
      signal: new AbortController().signal,
    });
    await Promise.resolve();
    await Promise.resolve();
    inFlightCoord.resetArtifact();
    holder.release?.({
      iri: CL_MACROPHAGE,
      label: 'alveolar macrophage',
      links: { landingPage: 'https://bio.example/cl' },
    });
    expect(await inFlightEval).toEqual([]);

    // Pinned field remote lookup preserves sanitized links and uses 5-minute TTL.
    let pinClock = 100_000;
    const pinnedLookup = vi.fn(async (iri: string) => ({
      iri,
      label: 'alveolar macrophage',
      links: { landingPage: 'https://bio.example/cl', icon: 'javascript:evil()' },
    }));
    const pinnedCoord = new ContextualSuggestionCoordinator(pinnedLookup, null, () => pinClock);
    pinnedCoord.syncContext('https://terms.example/', 'ctx');
    pinnedCoord.configure(
      checkContextualSuggestionsConfig({
        rules: [makeRule({ candidates: [{ iri: CL_MACROPHAGE, score: 1, support: 10 }] })],
      }).normalized,
    );
    const savedControlled = structuredClone(cellType.controlledInfo);
    cellType.controlledInfo.branches = [
      { uri: CL_ROOT, name: 'cell', acronym: 'CL', source: 'CL', version: { id: '2026-01' } },
    ];
    cellType.controlledInfo.classes = [];
    const pinnedResult = await pinnedCoord.evaluate({
      handlerContext: driver.handlerContext,
      target: cellType,
      ordinaryOptions: [],
      signal: new AbortController().signal,
    });
    expect(pinnedResult[0].term.links).toEqual({ landingPage: 'https://bio.example/cl' });
    pinClock += 120_000; // Still inside 5-minute pinned TTL (would expire under 60s floating TTL).
    await pinnedCoord.evaluate({
      handlerContext: driver.handlerContext,
      target: cellType,
      ordinaryOptions: [],
      signal: new AbortController().signal,
    });
    expect(pinnedLookup).toHaveBeenCalledTimes(1);
    cellType.controlledInfo = savedControlled;

    // Binding & context edge guards: missing path, non-object version, empty constraints, missing template, reference provider mismatches.
    expect(extractFieldId(driver.dataContext, ['_nonexistent', '_leaf'])).toBeNull();
    expect(isTargetFieldEligible(driver.dataContext, { ...cellType, controlledInfo: { ontologies: [], branches: [], valueSets: [], classes: [], actions: [] } } as never)).toBe(false);
    expect(
      isTargetFieldEligible(driver.dataContext, {
        ...cellType,
        controlledInfo: {
          ontologies: [{ acronym: 'CL', version: 123 as never }],
          branches: [],
          valueSets: [],
          classes: [],
          actions: [],
        },
      } as never),
    ).toBe(false);
    const emptyTemplateCtx = {
      ...driver.handlerContext,
      dataContext: { ...driver.dataContext, templateRepresentation: null },
    } as never;
    expect(extractSiblingContext(emptyTemplateCtx, cellType, [['_tissue']]).values).toEqual([]);
    const detachedField = { ...cellType, path: ['_missing_parent', '_cell_type'] } as never;
    expect(extractSiblingContext(driver.handlerContext, detachedField, [['_missing_parent', '_tissue']]).values).toEqual([]);

    const mismatchProvider = createInMemoryContextualProvider([
      makeRule({ id: 'wrong-when-value', when: [{ path: ['_tissue'], iri: UBERON_LIVER }] }),
      makeRule({ id: 'when-not-allowed', when: [{ path: ['_other'], iri: UBERON_LUNG }] }),
      makeRule({ id: 'self-allowed', allowedContextPaths: [['_cell_type']] }),
      makeRule({ id: 'empty-when', when: [] }),
      makeRule({ id: 'empty-allowed', allowedContextPaths: [] }),
      makeRule({ id: 'all-low-support-cands', candidates: [{ iri: CL_TYPE_II, score: 1, support: 2 }] }),
    ]);
    expect(await mismatchProvider(baseQuery, new AbortController().signal)).toBeNull();

    // Queued waiter cancellation in ConcurrencyLimiter + readOnlyMode + configure(null) + syncContext(null) + dispose idempotency.
    const abortCtrl = new AbortController();
    const slowCoord = new ContextualSuggestionCoordinator(
      () =>
        new Promise((resolve) => {
          setTimeout(() => resolve(null), 5000);
        }),
    );
    slowCoord.syncContext('https://terms.example/', 'ctx');
    slowCoord.configure(
      checkContextualSuggestionsConfig({
        maxConcurrentVerifications: 1,
        rules: [
          makeRule({
            candidates: [
              { iri: CL_MACROPHAGE, score: 1, support: 10 },
              { iri: CL_TYPE_II, score: 0.9, support: 10 },
            ],
          }),
        ],
      }).normalized,
    );
    const pendingEval = slowCoord.evaluate({
      handlerContext: driver.handlerContext,
      target: cellType,
      ordinaryOptions: [],
      signal: abortCtrl.signal,
    });
    abortCtrl.abort();
    expect(await pendingEval).toEqual([]);

    driver.handlerContext.readOnlyMode = true;
    expect(slowCoord.hasApplicableContext(driver.handlerContext, cellType)).toBe(false);
    expect(
      await slowCoord.evaluate({
        handlerContext: driver.handlerContext,
        target: cellType,
        ordinaryOptions: [],
        signal: new AbortController().signal,
      }),
    ).toEqual([]);
    driver.handlerContext.readOnlyMode = false;

    slowCoord.syncContext(null, null);
    expect(slowCoord.hasApplicableContext(driver.handlerContext, cellType)).toBe(false);
    slowCoord.configure(null);
    expect(slowCoord.isConfigured).toBe(false);
    slowCoord.dispose();
    slowCoord.dispose();
    slowCoord.resetArtifact();
    slowCoord.syncContext('https://terms.example/', 'ctx');
    expect(slowCoord.isConfigured).toBe(false);
  });
});

describe('contextual host boundaries', () => {
  it('requires own object configuration and ignores inherited or scalar values', () => {
    const key = CEE_CONFIG_KEY.contextualSuggestions;
    const rules = checkContextualSuggestionsConfig({ rules: [makeRule()] }).normalized;
    expect(configObject({ [key]: rules }, key)).toBe(rules);
    expect(configObject(Object.create({ [key]: rules }), key)).toBeNull();
    for (const value of [null, 1, 'enabled', [], undefined]) {
      expect(configObject({ [key]: value }, key)).toBeNull();
    }
  });

  it('abandons queued checks at logout and does not reuse a late result after signing in', async () => {
    const driver = new CeeDriver(buildSyntheticTemplate());
    const target = driver.findOrThrow(['_cell_type']);
    driver.handlerContext.changeControlledValue(driver.findOrThrow(['_tissue']), UBERON_LUNG, 'lung');
    const input = { handlerContext: driver.handlerContext, target, ordinaryOptions: [], signal: new AbortController().signal };
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const lookup = vi.fn(async (iri: string) => {
      await blocked;
      return { iri, label: 'Verified' };
    });
    const coordinator = new ContextualSuggestionCoordinator(lookup);
    coordinator.configure(checkContextualSuggestionsConfig({
      rules: [makeRule()],
      maxConcurrentVerifications: 1,
      timeoutMs: 2000,
    }).normalized);
    coordinator.syncContext('https://terminology.example', 'session-a');
    const pending = coordinator.evaluate(input);
    await vi.waitFor(() => expect(lookup).toHaveBeenCalledTimes(1));
    coordinator.syncContext(null, null);
    release();
    expect(await pending).toEqual([]);
    expect(lookup).toHaveBeenCalledTimes(1);
    coordinator.syncContext('https://terminology.example', 'session-b');
    expect((await coordinator.evaluate(input)).map((s) => s.term.iri)).toEqual([CL_TYPE_II, CL_TYPE_I]);
    expect(lookup).toHaveBeenCalledTimes(3);
    coordinator.dispose();
  });

  it('withholds explicit terms on verifier outage even when listed by ordinary search', async () => {
    const driver = new CeeDriver(buildSyntheticTemplate());
    const target = driver.findOrThrow(['_cell_type']);
    driver.handlerContext.changeControlledValue(driver.findOrThrow(['_tissue']), UBERON_LUNG, 'lung');
    const input = {
      handlerContext: driver.handlerContext,
      target,
      ordinaryOptions: [{ iri: CL_EXPLICIT_CLASS, label: 'Saved class' }],
      signal: new AbortController().signal,
    };
    const verify = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(true);
    const config = checkContextualSuggestionsConfig({
      rules: [makeRule({ candidates: [{ iri: CL_EXPLICIT_CLASS, support: 20 }] })],
    }).normalized;
    for (const verifier of [undefined, verify]) {
      const coordinator = new ContextualSuggestionCoordinator(null, null, Date.now, verifier);
      coordinator.configure(config);
      coordinator.syncContext('https://terminology.example', 'session');
      expect(await coordinator.evaluate(input)).toEqual([]);
      if (verifier) {
        expect((await coordinator.evaluate(input))[0].term.iri).toBe(CL_EXPLICIT_CLASS);
        expect(verify).toHaveBeenCalledTimes(2);
      }
      coordinator.dispose();
    }
  });
});
