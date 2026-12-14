import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from './support/test';
import { BUNDLE_VERSION, expectNoStrayHosts, hermetic } from './support/host';
import { fieldBox } from './support/field-box';
import { WIDTH_INDEPENDENT } from './width-tags';
import type {
  CeeChangeDetail,
  CeeConfig,
  CeeContextualSuggestionRule,
  CeeDataQualityReport,
  CeeJsonObject,
  CeeSaveSnapshot,
} from '../../src/app/cee-public-api';

test.setTimeout(60_000);

const TEMPLATE_ID = 'https://example.org/templates/e2e-biosample';
const TEMPLATE_VERSION = '1.0.0';
const REPEATED_TEMPLATE_ID = 'https://example.org/templates/e2e-repeated-biosample';
const UBERON_LUNG = 'http://purl.obolibrary.org/obo/UBERON_0002048';
const UBERON_LIVER = 'http://purl.obolibrary.org/obo/UBERON_0002107';
const UBERON_KIDNEY = 'http://purl.obolibrary.org/obo/UBERON_0002113';
const CL_ROOT = 'http://purl.obolibrary.org/obo/CL_0000000';
const CL_TYPE_I = 'http://purl.obolibrary.org/obo/CL_0002062';
const CL_TYPE_II = 'http://purl.obolibrary.org/obo/CL_0002063';
const CL_MACROPHAGE = 'http://purl.obolibrary.org/obo/CL_0000583';
const CL_ENDOTHELIAL = 'http://purl.obolibrary.org/obo/CL_0000115';
const CL_FIBROBLAST = 'http://purl.obolibrary.org/obo/CL_0000057';
const CL_HEPATOCYTE = 'http://purl.obolibrary.org/obo/CL_0000182';
const CL_EXCLUDED = 'http://purl.obolibrary.org/obo/CL_0000999';
const CL_OBSOLETE = 'http://purl.obolibrary.org/obo/CL_0000888';
const CL_FOREIGN = 'http://purl.obolibrary.org/obo/FAKE_0000777';

const TERMS_A = 'http://127.0.0.1:4455/mock-terms-a/';
const TERMS_B = 'http://127.0.0.1:4455/mock-terms-b/';

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

interface SearchRequestLog {
  readonly base: string;
  readonly body: Record<string, unknown>;
}

interface MountedEditorRecord {
  readonly editor: HTMLElement & {
    currentMetadata: Record<string, unknown>;
    dataQualityReport: CeeDataQualityReport;
    captureSave(): CeeSaveSnapshot;
  };
  readonly changes: CeeChangeDetail[];
  readonly errors: { label: string; value: unknown }[];
}

type ContextualHostWindow = Window & {
  __contextualHostReady?: boolean;
  __contextualHost?: {
    mountEditor(
      slotId: string,
      options: {
        id: string;
        config: CeeConfig;
        templateObject: Record<string, unknown>;
        instanceObject?: Record<string, unknown>;
      },
    ): Promise<{ id: string }>;
    editors: Record<string, MountedEditorRecord>;
  };
  __providerCalls?: number;
  __providerAborted?: boolean;
  __providerResolved?: boolean;
};

function buildField(id: string, name: string, constraints: Record<string, unknown>): Record<string, unknown> {
  return {
    '@id': id,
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
    title: name,
    description: '',
    _ui: { inputType: 'textfield' },
    _valueConstraints: { requiredValue: false, ...constraints },
    properties: {
      '@type': { type: 'string', format: 'uri' },
      '@id': { type: 'string', format: 'uri' },
      'rdfs:label': { type: ['string', 'null'] },
      'skos:notation': { type: ['string', 'null'] },
    },
    'schema:name': name,
    'schema:description': '',
    'pav:version': '0.0.1',
    'bibo:status': 'bibo:draft',
    'schema:schemaVersion': '1.6.0',
    additionalProperties: false,
    $schema: 'http://json-schema.org/draft-04/schema#',
  };
}

function buildFlatTemplate(options?: { includeExplicitRootClass?: boolean; templateVersion?: string }): CeeJsonObject {
  const ctx = {
    xsd: { type: 'string', format: 'uri', enum: ['http://www.w3.org/2001/XMLSchema#'] },
    pav: { type: 'string', format: 'uri', enum: ['http://purl.org/pav/'] },
    schema: { type: 'string', format: 'uri', enum: ['http://schema.org/'] },
    oslc: { type: 'string', format: 'uri', enum: ['http://open-services.net/ns/core#'] },
    rdfs: { type: 'string', format: 'uri', enum: ['http://www.w3.org/2000/01/rdf-schema#'] },
    skos: { type: 'string', format: 'uri', enum: ['http://www.w3.org/2004/02/skos/core#'] },
    _tissue: { enum: ['https://example.org/p/tissue'] },
    _cell_type: { enum: ['https://example.org/p/cell-type'] },
  };
  return {
    '@id': TEMPLATE_ID,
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
      order: ['_tissue', '_cell_type'],
      propertyLabels: { _tissue: 'Tissue', _cell_type: 'Cell type' },
      propertyDescriptions: {},
    },
    properties: {
      '@context': { type: 'object', properties: ctx },
      '@id': { type: ['string', 'null'], format: 'uri' },
      'schema:isBasedOn': { type: 'string', format: 'uri' },
      'schema:name': { type: 'string' },
      'schema:description': { type: 'string' },
      _tissue: buildField('https://example.org/f/tissue', 'Tissue', {
        ontologies: [{ uri: 'https://data.bioontology.org/ontologies/UBERON', acronym: 'UBERON', name: 'Uberon' }],
        valueSets: [],
        classes: [],
        branches: [],
      }),
      _cell_type: buildField('https://example.org/f/cell-type', 'Cell type', {
        ontologies: [],
        valueSets: [],
        classes: options?.includeExplicitRootClass
          ? [{ uri: CL_ROOT, prefLabel: 'cell', label: 'cell', source: 'CL', type: 'OntologyClass' }]
          : [],
        branches: [{ uri: CL_ROOT, name: 'cell', acronym: 'CL', source: 'Cell Ontology (CL)', maxDepth: 4 }],
        actions: [{ action: 'delete', termUri: CL_EXCLUDED, source: 'CL', type: 'OntologyClass' }],
      }),
    },
    'schema:name': 'Synthetic Biosample',
    'schema:description': '',
    'pav:version': options?.templateVersion ?? TEMPLATE_VERSION,
    'bibo:status': 'bibo:published',
    'schema:schemaVersion': '1.6.0',
    $schema: 'http://json-schema.org/draft-04/schema#',
  } as unknown as CeeJsonObject;
}

function buildFlatInstance(tissue?: { iri: string; label: string }): CeeJsonObject {
  return {
    '@context': {
      rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
      xsd: 'http://www.w3.org/2001/XMLSchema#',
      pav: 'http://purl.org/pav/',
      schema: 'http://schema.org/',
      oslc: 'http://open-services.net/ns/core#',
      skos: 'http://www.w3.org/2004/02/skos/core#',
      _tissue: 'https://example.org/p/tissue',
      _cell_type: 'https://example.org/p/cell-type',
    },
    'schema:isBasedOn': TEMPLATE_ID,
    'schema:name': 'Synthetic Biosample Record',
    'schema:description': '',
    _tissue: tissue ? { '@id': tissue.iri, 'rdfs:label': tissue.label } : {},
    _cell_type: {},
  } as unknown as CeeJsonObject;
}

function buildRepeatedTemplate(): CeeJsonObject {
  const rowContext = {
    xsd: { type: 'string', format: 'uri', enum: ['http://www.w3.org/2001/XMLSchema#'] },
    pav: { type: 'string', format: 'uri', enum: ['http://purl.org/pav/'] },
    schema: { type: 'string', format: 'uri', enum: ['http://schema.org/'] },
    oslc: { type: 'string', format: 'uri', enum: ['http://open-services.net/ns/core#'] },
    rdfs: { type: 'string', format: 'uri', enum: ['http://www.w3.org/2000/01/rdf-schema#'] },
    skos: { type: 'string', format: 'uri', enum: ['http://www.w3.org/2004/02/skos/core#'] },
    _tissue: { enum: ['https://example.org/p/tissue'] },
    _cell_type: { enum: ['https://example.org/p/cell-type'] },
  };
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
      order: ['_tissue', '_cell_type'],
      propertyLabels: { _tissue: 'Tissue', _cell_type: 'Cell type' },
      propertyDescriptions: {},
    },
    properties: {
      '@context': { type: 'object', properties: rowContext },
      '@id': { type: ['string', 'null'], format: 'uri' },
      _tissue: buildField('https://example.org/f/tissue', 'Tissue', {
        ontologies: [{ uri: 'https://data.bioontology.org/ontologies/UBERON', acronym: 'UBERON', name: 'Uberon' }],
        valueSets: [],
        classes: [],
        branches: [],
      }),
      _cell_type: buildField('https://example.org/f/cell-type', 'Cell type', {
        ontologies: [],
        valueSets: [],
        classes: [],
        branches: [{ uri: CL_ROOT, name: 'cell', acronym: 'CL', source: 'Cell Ontology (CL)', maxDepth: 4 }],
      }),
    },
    'schema:name': 'Sample',
    'schema:description': '',
    'pav:version': '1.0.0',
    'bibo:status': 'bibo:published',
    'schema:schemaVersion': '1.6.0',
    $schema: 'http://json-schema.org/draft-04/schema#',
  };
  return {
    '@id': REPEATED_TEMPLATE_ID,
    '@type': 'https://schema.metadatacenter.org/core/Template',
    '@context': {
      xsd: 'http://www.w3.org/2001/XMLSchema#',
      pav: 'http://purl.org/pav/',
      bibo: 'http://purl.org/ontology/bibo/',
      oslc: 'http://open-services.net/ns/core#',
      schema: 'http://schema.org/',
    },
    type: 'object',
    title: 'Repeated Biosample Study',
    description: '',
    _ui: {
      order: ['_samples'],
      propertyLabels: { _samples: 'Samples' },
      propertyDescriptions: {},
    },
    properties: {
      '@context': {
        type: 'object',
        properties: {
          xsd: { type: 'string', format: 'uri', enum: ['http://www.w3.org/2001/XMLSchema#'] },
          pav: { type: 'string', format: 'uri', enum: ['http://purl.org/pav/'] },
          schema: { type: 'string', format: 'uri', enum: ['http://schema.org/'] },
          oslc: { type: 'string', format: 'uri', enum: ['http://open-services.net/ns/core#'] },
          rdfs: { type: 'string', format: 'uri', enum: ['http://www.w3.org/2000/01/rdf-schema#'] },
          skos: { type: 'string', format: 'uri', enum: ['http://www.w3.org/2004/02/skos/core#'] },
          _samples: { enum: ['https://example.org/p/samples'] },
        },
      },
      '@id': { type: ['string', 'null'], format: 'uri' },
      'schema:isBasedOn': { type: 'string', format: 'uri' },
      'schema:name': { type: 'string' },
      'schema:description': { type: 'string' },
      _samples: { type: 'array', minItems: 0, items: sampleElement },
    },
    'schema:name': 'Repeated Biosample Study',
    'schema:description': '',
    'pav:version': TEMPLATE_VERSION,
    'bibo:status': 'bibo:published',
    'schema:schemaVersion': '1.6.0',
    $schema: 'http://json-schema.org/draft-04/schema#',
  } as unknown as CeeJsonObject;
}

function buildRepeatedInstance(): CeeJsonObject {
  const rowCtx = {
    _tissue: 'https://example.org/p/tissue',
    _cell_type: 'https://example.org/p/cell-type',
  };
  return {
    '@context': {
      rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
      xsd: 'http://www.w3.org/2001/XMLSchema#',
      pav: 'http://purl.org/pav/',
      schema: 'http://schema.org/',
      oslc: 'http://open-services.net/ns/core#',
      skos: 'http://www.w3.org/2004/02/skos/core#',
      _samples: 'https://example.org/p/samples',
    },
    'schema:isBasedOn': REPEATED_TEMPLATE_ID,
    'schema:name': 'Repeated Study Record',
    'schema:description': '',
    _samples: [
      { '@context': rowCtx, _tissue: { '@id': UBERON_LUNG, 'rdfs:label': 'lung' }, _cell_type: {} },
      { '@context': rowCtx, _tissue: { '@id': UBERON_LIVER, 'rdfs:label': 'liver' }, _cell_type: {} },
      { '@context': rowCtx, _tissue: {}, _cell_type: {} },
    ],
  } as unknown as CeeJsonObject;
}

interface TerminologyStubOptions {
  readonly failSearchWith503?: boolean;
  readonly longLabels?: boolean;
  readonly emptyCollection?: Record<string, { '@id': string; prefLabel: string; obsolete?: boolean }[]>;
}

async function installTerminologyStub(page: Page, options: TerminologyStubOptions = {}): Promise<SearchRequestLog[]> {
  const requests: SearchRequestLog[] = [];
  const labelFor = (iri: string, base: string): string => {
    if (!options.longLabels) return base;
    return `${base} of specialized synthetic epithelial airway compartment`;
  };
  const exactMap: Record<string, { '@id': string; prefLabel: string; obsolete?: boolean }> = {
    [CL_TYPE_I]: { '@id': CL_TYPE_I, prefLabel: labelFor(CL_TYPE_I, 'type I pneumocyte') },
    [CL_TYPE_II]: { '@id': CL_TYPE_II, prefLabel: labelFor(CL_TYPE_II, 'type II pneumocyte') },
    [CL_MACROPHAGE]: { '@id': CL_MACROPHAGE, prefLabel: labelFor(CL_MACROPHAGE, 'alveolar macrophage') },
    [CL_ENDOTHELIAL]: { '@id': CL_ENDOTHELIAL, prefLabel: labelFor(CL_ENDOTHELIAL, 'endothelial cell') },
    [CL_FIBROBLAST]: { '@id': CL_FIBROBLAST, prefLabel: 'pulmonary fibroblast' },
    [CL_HEPATOCYTE]: { '@id': CL_HEPATOCYTE, prefLabel: 'hepatocyte' },
    [CL_OBSOLETE]: { '@id': CL_OBSOLETE, prefLabel: 'obsolete synthetic cell', obsolete: true },
    [UBERON_LUNG]: { '@id': UBERON_LUNG, prefLabel: 'lung' },
    [UBERON_LIVER]: { '@id': UBERON_LIVER, prefLabel: 'liver' },
    [UBERON_KIDNEY]: { '@id': UBERON_KIDNEY, prefLabel: 'kidney' },
  };

  for (const base of [TERMS_A, TERMS_B]) {
    await page.route(`${base}resources/**`, (route) => route.fulfill({ json: { results: [] } }));
    await page.route(`${base}bioportal/validate-term`, (route) => {
      const { termIri: iri } = route.request().postDataJSON() as { termIri: string };
      return route.fulfill({ json: { iri, status: 'passed', code: 'controlledTermVerified', message: 'Verified' } });
    });
    await page.route(`${base}bioportal/integrated-search`, (route) => {
      const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
      requests.push({ base, body });
      if (options.failSearchWith503) {
        return route.fulfill({ status: 503, json: { error: 'service unavailable' } });
      }
      const inputText = String(body['inputText'] ?? '');
      const constraints = (body['valueConstraints'] ?? {}) as { ontologies?: { acronym?: string }[] };
      const isTissueField = Array.isArray(constraints.ontologies) && constraints.ontologies.length > 0;
      if (isTissueField) {
        const tissueTerms = [exactMap[UBERON_LUNG], exactMap[UBERON_LIVER], exactMap[UBERON_KIDNEY]];
        const filtered = inputText
          ? tissueTerms.filter((t) => t.prefLabel.toLowerCase().includes(inputText.toLowerCase()))
          : tissueTerms;
        return route.fulfill({ json: { collection: filtered } });
      }
      if (inputText === '') {
        const defaults = options.emptyCollection?.[base] ?? [exactMap[CL_TYPE_I], exactMap[CL_TYPE_II]];
        return route.fulfill({ json: { collection: defaults } });
      }
      if (inputText.startsWith('http://') || inputText.startsWith('https://')) {
        const hit = exactMap[inputText];
        return route.fulfill({ json: { collection: hit ? [hit] : [] } });
      }
      const all = [exactMap[CL_TYPE_I], exactMap[CL_TYPE_II], exactMap[CL_MACROPHAGE], exactMap[CL_HEPATOCYTE]];
      const filtered = all.filter((t) => t.prefLabel.toLowerCase().includes(inputText.toLowerCase()));
      return route.fulfill({ json: { collection: filtered } });
    });
  }
  return requests;
}

async function openContextualHost(page: Page): Promise<string[]> {
  const stray = await hermetic(page);
  await page.goto(`/contextual-host.html?b=${BUNDLE_VERSION}`);
  await expect
    .poll(() => page.evaluate(() => (window as ContextualHostWindow).__contextualHostReady === true), {
      timeout: 20_000,
    })
    .toBe(true);
  return stray;
}

async function mountEditor(
  page: Page,
  slotId: 'slot-primary' | 'slot-secondary',
  options: {
    id: string;
    config: CeeConfig;
    templateObject: CeeJsonObject;
    instanceObject?: CeeJsonObject;
  },
): Promise<void> {
  const payload = {
    slot: slotId,
    opts: options as unknown as {
      id: string;
      config: CeeConfig;
      templateObject: Record<string, unknown>;
      instanceObject?: Record<string, unknown>;
    },
  };
  await page.evaluate(async ({ slot, opts }) => {
    await (window as ContextualHostWindow).__contextualHost!.mountEditor(slot, opts);
  }, payload);
}

test.describe('CEE contextual shortlist browser integration', () => {
  test(`disabled baseline keeps flat list, exact order, and single search request ${WIDTH_INDEPENDENT}`, async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const stray = await openContextualHost(page);
    const requests = await installTerminologyStub(page);

    await mountEditor(page, 'slot-primary', {
      id: 'baseline-editor',
      config: { terminologyBaseUrl: TERMS_A },
      templateObject: buildFlatTemplate(),
      instanceObject: buildFlatInstance({ iri: UBERON_LUNG, label: 'lung' }),
    });

    const cellInput = fieldBox(page.locator('#baseline-editor'), 'Cell type');
    await cellInput.click();

    const options = page.locator('#baseline-editor mat-option');
    await expect(options).toHaveCount(2, { timeout: 10_000 });
    expect(await options.allTextContents()).toEqual(['type I pneumocyte', 'type II pneumocyte']);
    await expect(page.locator('#baseline-editor mat-optgroup')).toHaveCount(0);

    // Wait briefly to confirm zero trailing contextual/exact requests fire.
    await page.waitForTimeout(250);
    expect(requests.filter((r) => r.base === TERMS_A)).toHaveLength(1);
    expect(requests[0].body['inputText']).toBe('');
    expect(pageErrors).toEqual([]);
    expectNoStrayHosts(stray);
  });

  test(`verifies top-3 shortlist, explains context, deduplicates ordinary list, rejects unsafe candidates, and isolates context from search requests ${WIDTH_INDEPENDENT}`, async ({
    page,
    browserName,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const stray = await openContextualHost(page);
    const requests = await installTerminologyStub(page);

    const rules: CeeContextualSuggestionRule[] = [
      {
        id: 'lung-cell-types',
        binding: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION },
        model: { modelId: 'bio-model', modelVersion: '1.0.0', status: 'approved', minSupport: 5 },
        targetPath: ['_cell_type'],
        allowedContextPaths: [['_tissue']],
        when: [{ path: ['_tissue'], iri: UBERON_LUNG }],
        support: 42,
        candidates: [
          { iri: CL_ROOT, score: 1.0, support: 42 }, // branch root: rejected on branch-only field
          { iri: CL_EXCLUDED, score: 0.99, support: 40 }, // excluded by delete action
          { iri: CL_OBSOLETE, score: 0.98, support: 39 }, // obsolete on exact lookup
          { iri: CL_FOREIGN, score: 0.97, support: 38 }, // foreign IRI absent from exact lookup
          { iri: CL_TYPE_II, score: 0.95, support: 30 }, // Tier 1 verified (#1)
          { iri: CL_TYPE_II, score: 0.94, support: 30 }, // duplicate candidate
          { iri: CL_MACROPHAGE, score: 0.9, support: 25 }, // Tier 3 verified (#2)
          { iri: CL_ENDOTHELIAL, score: 0.85, support: 20 }, // Tier 3 verified (#3)
          { iri: CL_FIBROBLAST, score: 0.8, support: 15 }, // capped out by max 3
        ],
      },
    ];

    await mountEditor(page, 'slot-primary', {
      id: 'verified-editor',
      config: {
        terminologyBaseUrl: TERMS_A,
        contextualSuggestions: { rules },
      },
      templateObject: buildFlatTemplate(),
      instanceObject: buildFlatInstance({ iri: UBERON_LUNG, label: 'lung' }),
    });

    const editor = page.locator('#verified-editor');
    const cellInput = fieldBox(editor, 'Cell type');
    await cellInput.click();

    const suggestedGroup = editor.locator('mat-optgroup.cee-contextual-group');
    const ordinaryGroup = editor.locator('mat-optgroup.cee-ordinary-group');
    await expect(suggestedGroup).toBeVisible({ timeout: 10_000 });
    await expect(suggestedGroup.locator('mat-option')).toHaveCount(3);

    const suggestedLabels = await suggestedGroup.locator('.cee-contextual-option-label').allTextContents();
    expect(suggestedLabels).toEqual(['type II pneumocyte', 'alveolar macrophage', 'endothelial cell']);

    const explanation = suggestedGroup.locator('.cee-contextual-option-reason').first();
    await expect(explanation).toHaveCSS('font-family', /CEDAR Roboto/);
    await editor.evaluate((el) => {
      (el as HTMLElement).style.setProperty('--cedar-font-size-small', '13px');
    });
    await expect(explanation).toHaveCSS('font-size', '13px');
    await editor.evaluate((el) => (el as HTMLElement).style.removeProperty('--cedar-font-size-small'));
    const reasons = await suggestedGroup.locator('.cee-contextual-option-reason').allTextContents();
    expect(reasons.map((r) => r.trim())).toEqual(['Based on Tissue', 'Based on Tissue', 'Based on Tissue']);
    expect(await suggestedGroup.textContent()).not.toContain('42');
    expect(await suggestedGroup.textContent()).not.toContain('pulmonary fibroblast');
    expect(await suggestedGroup.textContent()).not.toContain('obsolete');

    // Ordinary group deduplicates CL_TYPE_II while keeping CL_TYPE_I intact.
    // On WebKit/Safari, Angular Material appends a visually-hidden "(All options)" suffix for VoiceOver.
    await expect(ordinaryGroup).toBeVisible();
    const expectedOrdinary = browserName === 'webkit' ? ['type I pneumocyte(All options)'] : ['type I pneumocyte'];
    expect((await ordinaryGroup.locator('mat-option').allTextContents()).map((t) => t.trim())).toEqual(
      expectedOrdinary,
    );

    // Exact lookup requests sent to the terminology server must NEVER carry sibling context.
    const exactRequests = requests.filter(
      (r) => typeof r.body['inputText'] === 'string' && String(r.body['inputText']).startsWith('http://'),
    );
    expect(exactRequests.length).toBeGreaterThanOrEqual(2);
    for (const req of exactRequests) {
      const serialized = JSON.stringify(req.body);
      expect(serialized).not.toContain(UBERON_LUNG);
      expect(serialized).not.toContain('lung');
      expect(serialized).not.toContain('_tissue');
    }

    // An explicitly listed root is eligible after the server verifies it.
    await mountEditor(page, 'slot-primary', {
      id: 'explicit-root-editor',
      config: {
        terminologyBaseUrl: TERMS_A,
        contextualSuggestions: {
          rules: [
            {
              id: 'explicit-root-rule',
              binding: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION },
              model: { modelId: 'bio-model', modelVersion: '1.0.0', status: 'approved', minSupport: 5 },
              targetPath: ['_cell_type'],
              allowedContextPaths: [['_tissue']],
              when: [{ path: ['_tissue'], iri: UBERON_LUNG }],
              support: 10,
              candidates: [{ iri: CL_ROOT, score: 1.0, support: 10 }],
            },
          ],
        },
      },
      templateObject: buildFlatTemplate({ includeExplicitRootClass: true }),
      instanceObject: buildFlatInstance({ iri: UBERON_LUNG, label: 'lung' }),
    });
    await fieldBox(page.locator('#explicit-root-editor'), 'Cell type').click();
    await expect(page.locator('#explicit-root-editor mat-optgroup.cee-contextual-group')).toBeVisible({
      timeout: 10_000,
    });
    expect(await page.locator('#explicit-root-editor .cee-contextual-option-label').allTextContents()).toEqual([
      'cell',
    ]);

    // Unrelated context, unapproved model, low support, and stale template release all fail closed silently.
    for (const scenario of [
      {
        name: 'unrelated-context',
        rules,
        instance: buildFlatInstance({ iri: UBERON_KIDNEY, label: 'kidney' }),
        templateVersion: TEMPLATE_VERSION,
      },
      {
        name: 'unapproved-model',
        rules: [
          {
            ...rules[0],
            model: { modelId: 'bio-model', modelVersion: '1.0.0', status: 'draft' as const, minSupport: 5 },
          },
        ],
        instance: buildFlatInstance({ iri: UBERON_LUNG, label: 'lung' }),
        templateVersion: TEMPLATE_VERSION,
      },
      {
        name: 'low-support',
        rules: [{ ...rules[0], support: 4, candidates: [{ iri: CL_TYPE_II, score: 1.0, support: 4 }] }],
        instance: buildFlatInstance({ iri: UBERON_LUNG, label: 'lung' }),
        templateVersion: TEMPLATE_VERSION,
      },
      {
        name: 'stale-release',
        rules,
        instance: buildFlatInstance({ iri: UBERON_LUNG, label: 'lung' }),
        templateVersion: '9.9.9',
      },
    ]) {
      await mountEditor(page, 'slot-primary', {
        id: `closed-${scenario.name}`,
        config: { terminologyBaseUrl: TERMS_A, contextualSuggestions: { rules: scenario.rules } },
        templateObject: buildFlatTemplate({ templateVersion: scenario.templateVersion }),
        instanceObject: scenario.instance,
      });
      const scoped = page.locator(`#closed-${scenario.name}`);
      await fieldBox(scoped, 'Cell type').click();
      await expect(scoped.locator('mat-option')).toHaveCount(2, { timeout: 10_000 });
      await expect(scoped.locator('mat-optgroup')).toHaveCount(0);
    }

    expect(pageErrors).toEqual([]);
    expectNoStrayHosts(stray);
  });

  test(`keyboard Enter never auto-inserts, deliberate ArrowDown+Enter saves normally, Clear restores, and Escape retires ${WIDTH_INDEPENDENT}`, async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const stray = await openContextualHost(page);
    await installTerminologyStub(page);

    const rules: CeeContextualSuggestionRule[] = [
      {
        id: 'lung-rule',
        binding: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION },
        model: { modelId: 'bio-model', modelVersion: '1.0.0', status: 'approved', minSupport: 5 },
        targetPath: ['_cell_type'],
        allowedContextPaths: [['_tissue']],
        when: [{ path: ['_tissue'], iri: UBERON_LUNG }],
        support: 20,
        candidates: [{ iri: CL_TYPE_II, score: 0.95, support: 20 }],
      },
    ];

    await mountEditor(page, 'slot-primary', {
      id: 'keyboard-editor',
      config: { terminologyBaseUrl: TERMS_A, contextualSuggestions: { rules } },
      templateObject: buildFlatTemplate(),
      instanceObject: buildFlatInstance({ iri: UBERON_LUNG, label: 'lung' }),
    });

    const editor = page.locator('#keyboard-editor');
    const cellInput = fieldBox(editor, 'Cell type');
    await cellInput.click();
    await expect(editor.locator('mat-optgroup.cee-contextual-group')).toBeVisible({ timeout: 10_000 });

    // Bare Enter on empty focus MUST NOT auto-insert the first contextual suggestion.
    await page.keyboard.press('Enter');
    await expect(cellInput).toHaveValue('');
    const metaAfterBareEnter = await page.evaluate(
      () => (window as ContextualHostWindow).__contextualHost!.editors['keyboard-editor'].editor.currentMetadata,
    );
    expect(metaAfterBareEnter['_cell_type']).toEqual({});

    // Deliberate ArrowDown + Enter commits the choice through CEE's normal save flow.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(cellInput).toHaveValue('type II pneumocyte', { timeout: 10_000 });

    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as ContextualHostWindow).__contextualHost!.editors['keyboard-editor'].editor.dataQualityReport
              .canSave,
        ),
      )
      .toBe(true);

    const saved = await page.evaluate(() => {
      const record = (window as ContextualHostWindow).__contextualHost!.editors['keyboard-editor'];
      const snapshot = record.editor.captureSave();
      return {
        metadata: record.editor.currentMetadata,
        canSave: record.editor.dataQualityReport.canSave,
        saveMetadata: snapshot.metadata as unknown as Record<string, unknown>,
        changes: record.changes,
      };
    });
    expect(saved.metadata['_cell_type']).toEqual({ '@id': CL_TYPE_II, 'rdfs:label': 'type II pneumocyte' });
    expect(saved.canSave).toBe(true);
    expect(saved.saveMetadata['_cell_type']).toEqual({ '@id': CL_TYPE_II, 'rdfs:label': 'type II pneumocyte' });
    expect(saved.changes.at(-1)?.operation).toBe('valueChanged');
    expect(saved.changes.at(-1)?.path).toEqual(['_cell_type']);

    // Clear the chosen term, re-open the empty field, and confirm contextual suggestions return.
    await editor.getByRole('button', { name: 'Clear', exact: true }).last().click();
    await expect(cellInput).toHaveValue('');
    await cellInput.click();
    await expect(editor.locator('mat-optgroup.cee-contextual-group')).toBeVisible({ timeout: 10_000 });

    // Escape closes the panel and retires contextual suggestions cleanly.
    await page.keyboard.press('Escape');
    await expect(editor.locator('mat-optgroup.cee-contextual-group')).toHaveCount(0);

    expect(pageErrors).toEqual([]);
    expectNoStrayHosts(stray);
  });

  test(`scopes repeated element rows independently and isolates two concurrent editors (hu + en) ${WIDTH_INDEPENDENT}`, async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const stray = await openContextualHost(page);
    const requests = await installTerminologyStub(page, {
      emptyCollection: {
        [TERMS_A]: [
          { '@id': CL_TYPE_I, prefLabel: 'type I pneumocyte' },
          { '@id': CL_TYPE_II, prefLabel: 'type II pneumocyte' },
          { '@id': CL_HEPATOCYTE, prefLabel: 'hepatocyte' },
        ],
        [TERMS_B]: [{ '@id': CL_HEPATOCYTE, prefLabel: 'hepatocyte' }],
      },
    });

    const repeatedRules: CeeContextualSuggestionRule[] = [
      {
        id: 'row-lung',
        binding: { templateId: REPEATED_TEMPLATE_ID, templateVersion: TEMPLATE_VERSION },
        model: { modelId: 'bio-model', modelVersion: '1.0.0', status: 'approved', minSupport: 5 },
        targetPath: ['_samples', '_cell_type'],
        allowedContextPaths: [['_samples', '_tissue']],
        when: [{ path: ['_samples', '_tissue'], iri: UBERON_LUNG }],
        support: 25,
        candidates: [{ iri: CL_TYPE_II, score: 1.0, support: 25 }],
      },
      {
        id: 'row-liver',
        binding: { templateId: REPEATED_TEMPLATE_ID, templateVersion: TEMPLATE_VERSION },
        model: { modelId: 'bio-model', modelVersion: '1.0.0', status: 'approved', minSupport: 5 },
        targetPath: ['_samples', '_cell_type'],
        allowedContextPaths: [['_samples', '_tissue']],
        when: [{ path: ['_samples', '_tissue'], iri: UBERON_LIVER }],
        support: 20,
        candidates: [{ iri: CL_HEPATOCYTE, score: 1.0, support: 20 }],
      },
    ];

    await mountEditor(page, 'slot-primary', {
      id: 'repeated-hu-editor',
      config: {
        terminologyBaseUrl: TERMS_A,
        defaultLanguage: 'hu',
        contextualSuggestions: { rules: repeatedRules },
      },
      templateObject: buildRepeatedTemplate(),
      instanceObject: buildRepeatedInstance(),
    });
    await mountEditor(page, 'slot-secondary', {
      id: 'unconfigured-en-editor',
      config: {
        terminologyBaseUrl: TERMS_B,
        defaultLanguage: 'en',
      },
      templateObject: buildFlatTemplate(),
      instanceObject: buildFlatInstance({ iri: UBERON_LIVER, label: 'liver' }),
    });

    const primary = page.locator('#repeated-hu-editor');
    const secondary = page.locator('#unconfigured-en-editor');
    const pagerChips = primary.locator('app-cedar-multi-pager mat-chip-option');
    await expect(pagerChips).toHaveCount(3);

    // Row 0 (lung) -> Hungarian contextual group with type II pneumocyte.
    await fieldBox(primary, 'Cell type').click();
    await expect(primary.locator('mat-optgroup.cee-contextual-group')).toBeVisible({ timeout: 10_000 });
    expect(await primary.locator('mat-optgroup.cee-contextual-group').textContent()).toContain('Javasolt');
    expect(await primary.locator('mat-optgroup.cee-contextual-group').textContent()).toContain('Ezen alapul: Tissue');
    expect(await primary.locator('.cee-contextual-option-label').allTextContents()).toEqual(['type II pneumocyte']);

    // Switch to Row 1 (liver) -> suggestions switch cleanly to hepatocyte.
    await pagerChips.nth(1).click();
    await fieldBox(primary, 'Cell type').click();
    await expect(primary.locator('.cee-contextual-option-label')).toHaveText(['hepatocyte'], { timeout: 10_000 });

    // Switch to Row 2 (empty Tissue) -> zero cross-row bleed, flat ordinary list.
    await pagerChips.nth(2).click();
    await fieldBox(primary, 'Cell type').click();
    await expect(primary.locator('mat-option')).toHaveCount(3, { timeout: 10_000 });
    await expect(primary.locator('mat-optgroup')).toHaveCount(0);

    // Secondary unconfigured English editor remains completely flat and hits only TERMS_B.
    await fieldBox(secondary, 'Cell type').click();
    await expect(secondary.locator('mat-option')).toHaveText(['hepatocyte'], { timeout: 10_000 });
    await expect(secondary.locator('mat-optgroup')).toHaveCount(0);
    expect(requests.some((r) => r.base === TERMS_B)).toBe(true);

    expect(pageErrors).toEqual([]);
    expectNoStrayHosts(stray);
  });

  test(`slow local provider never blocks ordinary search, aborts on typing, and 503 search degrades cleanly ${WIDTH_INDEPENDENT}`, async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const stray = await openContextualHost(page);
    await installTerminologyStub(page);

    await page.evaluate(
      async ({ baseUrl, template, instance, templateId, templateVersion, candidateIri }) => {
        const host = window as ContextualHostWindow;
        host.__providerCalls = 0;
        host.__providerAborted = false;
        host.__providerResolved = false;

        await host.__contextualHost!.mountEditor('slot-primary', {
          id: 'async-provider-editor',
          config: {
            terminologyBaseUrl: baseUrl,
            contextualSuggestions: {
              scopes: [
                {
                  binding: { templateId, templateVersion },
                  targetPath: ['_cell_type'],
                  allowedContextPaths: [['_tissue']],
                },
              ],
              provider: async (query, signal) => {
                host.__providerCalls = (host.__providerCalls ?? 0) + 1;
                return await new Promise((resolve) => {
                  const timer = setTimeout(() => {
                    host.__providerResolved = true;
                    resolve({
                      binding: { templateId, templateVersion },
                      model: { modelId: 'async-local', modelVersion: '1.0.0', status: 'approved', minSupport: 5 },
                      targetPath: query.targetPath,
                      matchedContextPaths: [['_tissue']],
                      support: 25,
                      candidates: [{ iri: candidateIri, score: 1.0, support: 25 }],
                    });
                  }, 600);
                  signal.addEventListener(
                    'abort',
                    () => {
                      clearTimeout(timer);
                      host.__providerAborted = true;
                      resolve(null);
                    },
                    { once: true },
                  );
                });
              },
            },
          },
          templateObject: template,
          instanceObject: instance,
        });
      },
      {
        baseUrl: TERMS_A,
        template: buildFlatTemplate() as unknown as Record<string, unknown>,
        instance: buildFlatInstance({ iri: UBERON_LUNG, label: 'lung' }) as unknown as Record<string, unknown>,
        templateId: TEMPLATE_ID,
        templateVersion: TEMPLATE_VERSION,
        candidateIri: CL_TYPE_II,
      },
    );

    const editor = page.locator('#async-provider-editor');
    const cellInput = fieldBox(editor, 'Cell type');
    await cellInput.click();

    // Ordinary options render immediately without waiting for the 600ms slow provider.
    await expect(editor.locator('mat-option')).toHaveCount(2, { timeout: 10_000 });
    await expect.poll(() => page.evaluate(() => (window as ContextualHostWindow).__providerCalls)).toBe(1);
    expect(await page.evaluate(() => (window as ContextualHostWindow).__providerResolved)).toBe(false);

    // Typing while the provider is in flight aborts it and discards any late suggestion.
    await cellInput.fill('type I');
    await expect.poll(() => page.evaluate(() => (window as ContextualHostWindow).__providerAborted)).toBe(true);
    await page.waitForTimeout(700);
    await expect(editor.locator('mat-optgroup')).toHaveCount(0);
    await expect(editor.locator('mat-option')).toHaveCount(2);

    // Offline / 503 search failure shows "Search failed", zero contextual suggestions, zero unhandled errors.
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await installTerminologyStub(page, { failSearchWith503: true });
    await mountEditor(page, 'slot-primary', {
      id: 'offline-editor',
      config: {
        terminologyBaseUrl: TERMS_A,
        contextualSuggestions: {
          rules: [
            {
              id: 'offline-rule',
              binding: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION },
              model: { modelId: 'bio-model', modelVersion: '1.0.0', status: 'approved', minSupport: 5 },
              targetPath: ['_cell_type'],
              allowedContextPaths: [['_tissue']],
              when: [{ path: ['_tissue'], iri: UBERON_LUNG }],
              support: 20,
              candidates: [{ iri: CL_TYPE_II, score: 1.0, support: 20 }],
            },
          ],
        },
      },
      templateObject: buildFlatTemplate(),
      instanceObject: buildFlatInstance({ iri: UBERON_LUNG, label: 'lung' }),
    });
    const offlineEditor = page.locator('#offline-editor');
    await fieldBox(offlineEditor, 'Cell type').click();
    await expect(offlineEditor.locator('.lookup-failed')).toBeVisible({ timeout: 10_000 });
    await expect(offlineEditor.locator('mat-optgroup')).toHaveCount(0);

    expect(pageErrors).toEqual([]);
    expectNoStrayHosts(stray);
  });

  test('meets WCAG 2.0/2.1/2.2 A+AA, screen-reader group semantics, and narrow-viewport wrapping without overflow', async ({
    page,
    browserName,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const stray = await openContextualHost(page);
    await installTerminologyStub(page, { longLabels: true });

    const rules: CeeContextualSuggestionRule[] = [
      {
        id: 'a11y-rule',
        binding: { templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION },
        model: { modelId: 'bio-model', modelVersion: '1.0.0', status: 'approved', minSupport: 5 },
        targetPath: ['_cell_type'],
        allowedContextPaths: [['_tissue']],
        when: [{ path: ['_tissue'], iri: UBERON_LUNG }],
        support: 30,
        candidates: [
          { iri: CL_TYPE_II, score: 0.95, support: 30 },
          { iri: CL_MACROPHAGE, score: 0.85, support: 20 },
        ],
      },
    ];

    await mountEditor(page, 'slot-primary', {
      id: 'a11y-editor',
      config: { terminologyBaseUrl: TERMS_A, contextualSuggestions: { rules } },
      templateObject: buildFlatTemplate(),
      instanceObject: buildFlatInstance({ iri: UBERON_LUNG, label: 'lung' }),
    });

    const editor = page.locator('#a11y-editor');
    await fieldBox(editor, 'Cell type').click();
    await expect(editor.locator('mat-optgroup.cee-contextual-group')).toBeVisible({ timeout: 10_000 });
    await expect(editor.locator('mat-optgroup.cee-contextual-group mat-option')).toHaveCount(2);

    // Screen-reader semantics: Chromium & Firefox expose role="group" on mat-optgroup;
    // WebKit uses Angular Material's Safari VoiceOver visually-hidden group suffix on each option.
    const suggestedGroup = editor.locator('mat-optgroup.cee-contextual-group');
    const allOptionsGroup = editor.locator('mat-optgroup.cee-ordinary-group');
    if (browserName === 'webkit') {
      await expect(suggestedGroup.locator('.mat-mdc-optgroup-label')).toHaveText('Suggested');
      await expect(allOptionsGroup.locator('.mat-mdc-optgroup-label')).toHaveText('All options');
      await expect(suggestedGroup.getByRole('option').first()).toContainText('(Suggested)');
    } else {
      await expect(editor.getByRole('group', { name: 'Suggested' })).toBeVisible();
      await expect(editor.getByRole('group', { name: 'All options' })).toBeVisible();
    }

    const firstOptionText = (await suggestedGroup.getByRole('option').first().textContent())
      ?.replace(/\s+/g, ' ')
      .trim();
    expect(firstOptionText).toContain('type II pneumocyte');
    expect(firstOptionText).toContain('— Based on Tissue');
    expect(firstOptionText).not.toMatch(/\b30\b|http:\/\/|</);

    // WCAG 2.0 / 2.1 / 2.2 A + AA automated scan over the open panel.
    const scan = await new AxeBuilder({ page }).withTags(WCAG).withRules(['label-content-name-mismatch']).analyze();
    expect(scan.violations).toEqual([]);

    // Wrapping & overflow check at current viewport and 320px narrow mobile width.
    for (const checkNarrow of [false, true]) {
      if (checkNarrow) {
        await page.setViewportSize({ width: 320, height: 800 });
        await page.waitForTimeout(100);
      }
      const geometry = await editor.evaluate((hostEl) => {
        const root = hostEl.shadowRoot!;
        const panel = root.querySelector('.mat-mdc-autocomplete-panel') as HTMLElement | null;
        const options = [...root.querySelectorAll('mat-optgroup.cee-contextual-group mat-option')].map((el) => {
          const rect = el.getBoundingClientRect();
          return { top: rect.top, bottom: rect.bottom, height: rect.height };
        });
        return {
          hasPanel: panel !== null,
          horizontalOverflow: panel ? panel.scrollWidth - panel.clientWidth : 999,
          options,
        };
      });
      expect(geometry.hasPanel).toBe(true);
      expect(geometry.horizontalOverflow).toBeLessThanOrEqual(1);
      expect(geometry.options.length).toBe(2);
      expect(geometry.options[0].height).toBeGreaterThanOrEqual(28);
      expect(geometry.options[1].top).toBeGreaterThanOrEqual(geometry.options[0].bottom - 1);
    }

    expect(pageErrors).toEqual([]);
    expectNoStrayHosts(stray);
  });
});
