import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { GlobalSettingsContextService } from './global-settings-context.service';
import { ResourceDescriptionService } from './resource-description.service';
import { ControlledInfo } from '../models/info/controlled-info.model';
import { BatchResourceDescriptionRequest, ConstraintReference } from '../models/terminology-resource';
import { SharedModule } from '../shared.module';
import { InputTypesModule } from '../../input-types/input-types.module';
import { SingleFieldComponent } from '../models/field/single-field-component.model';
import { InputType } from '../models/input-type.model';
import { UserPreferencesService } from './user-preferences.service';
import { HandlerContext } from '../util/handler-context';
import { CedarSpecBoxComponent } from '../components/cedar-spec-box/cedar-spec-box.component';
import { CedarInputControlledComponent } from '../../input-types/components/cedar-input-controlled/cedar-input-controlled.component';

describe('resource descriptions on reopening', () => {
  const ref: ConstraintReference = {
    type: 'valueSet',
    sourceSystem: 'unknown-provider',
    sourceAcronym: 'FUTURE',
    sourceIri: 'urn:source:future',
    termBaseIri: 'urn:set:1',
    version: { id: 'pinned-hash' },
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SharedModule, InputTypesModule],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService()],
    }).compileComponents();
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', {
      Spec: {
        TermKind: { branch: 'branch', valueSet: 'value set', class: 'class', ontology: 'ontology' },
        TermIn: 'of the {{container}}',
      },
      Generic: { OpenAuthorityPage: 'Open {{authority}}' },
    });
    translate.use('en');
  });

  afterEach(() => {
    TestBed.inject(ResourceDescriptionService).dispose();
    TestBed.inject(HttpTestingController).verify();
  });

  it('uses a stored explicit class landing page without needing a lookup', () => {
    TestBed.inject(GlobalSettingsContextService).terminologyBaseUrl = 'https://terms.example/';
    const links = { landingPage: 'https://example.org/term', icon: 'https://example.org/icon.svg' };
    const controlled = Object.assign(new ControlledInfo(), { classes: [{ uri: 'urn:term:1', links }] });
    const service = TestBed.inject(ResourceDescriptionService);
    expect(service.termLink(controlled, 'urn:term:1')).toEqual(links);
    service.flush();
    TestBed.inject(HttpTestingController).expectNone(
      (req) => req.url.endsWith('/resources/describe') || req.url.endsWith('/resources/description'),
    );
  });

  it('renders without a request when the host has no terminology endpoint', () => {
    const service = TestBed.inject(ResourceDescriptionService);
    expect(service.describe(ref)).toBeNull();
    service.flush();
    TestBed.inject(HttpTestingController).expectNone(
      (req) => req.url.endsWith('/resources/describe') || req.url.endsWith('/resources/description'),
    );
  });

  it('coalesces duplicate references including reordered object keys, preserves the pin, and reuses the descriptor', () => {
    TestBed.inject(GlobalSettingsContextService).terminologyBaseUrl = 'https://terms.example/';
    const service = TestBed.inject(ResourceDescriptionService);
    const reordered = {
      version: { id: 'pinned-hash' },
      termBaseIri: 'urn:set:1',
      sourceIri: 'urn:source:future',
      sourceAcronym: 'FUTURE',
      sourceSystem: 'unknown-provider',
      type: 'valueSet',
    } as ConstraintReference;

    expect(service.describe(ref)).toBeNull();
    expect(service.describe(reordered)).toBeNull();
    service.flush();

    const request = TestBed.inject(HttpTestingController).expectOne((req) => req.url.endsWith('/resources/describe'));
    expect(request.request.method).toBe('POST');
    const body = request.request.body as BatchResourceDescriptionRequest;
    expect(body.items).toHaveLength(1);
    expect(body.items[0].reference).toEqual(ref);
    const description = {
      constraint: ref,
      links: { landingPage: 'https://future.example/one' },
    };
    request.flush({ results: [{ key: body.items[0].key, description }] });
    expect(service.describe(ref)).toEqual(description);
    expect(service.describe(reordered)).toEqual(description);
    service.flush();
    TestBed.inject(HttpTestingController).expectNone((req) => req.url.endsWith('/resources/describe'));
  });

  it('keeps a missing version unavailable and never issues a request for latest', () => {
    TestBed.inject(GlobalSettingsContextService).terminologyBaseUrl = 'https://terms.example/';
    const service = TestBed.inject(ResourceDescriptionService);
    service.describe(ref);
    service.flush();
    const req = TestBed.inject(HttpTestingController).expectOne((r) => r.url.endsWith('/resources/describe'));
    const item = (req.request.body as BatchResourceDescriptionRequest).items[0];
    expect((item.reference.version as { id: string }).id).toBe('pinned-hash');
    req.flush({
      results: [{ key: item.key, error: { statusCode: 404, status: 'NOT_FOUND', message: 'Version not held' } }],
    });
    expect(service.describe(ref)).toBeNull();
    service.flush();
    TestBed.inject(HttpTestingController).expectNone(
      (r) => r.url.endsWith('/resources/describe') || r.url.endsWith('/resources/description'),
    );
  });

  it('settles 600 visible references in 6 bounded batches without a render loop', () => {
    TestBed.inject(GlobalSettingsContextService).terminologyBaseUrl = 'https://terms.example/';
    const service = TestBed.inject(ResourceDescriptionService);
    const controller = TestBed.inject(HttpTestingController);
    const refs: ConstraintReference[] = Array.from({ length: 600 }, (_, i) => ({
      type: 'class',
      sourceAcronym: 'ONT',
      termIri: `https://example.org/term/${i}`,
    }));

    // A view reads every reference on screen again whenever a batch arrives.
    const render = () => refs.filter((each) => service.describe(each) === null).length;
    render();
    service.flush();

    let posts = 0;
    for (let round = 0; round < 10; round++) {
      const pending = controller.match((req) => req.url.endsWith('/resources/describe'));
      if (pending.length === 0) break;
      for (const request of pending) {
        posts++;
        const items = (request.request.body as BatchResourceDescriptionRequest).items;
        expect(items.length).toBeLessThanOrEqual(100);
        request.flush({
          results: items.map((item) => ({
            key: item.key,
            description: { constraint: item.reference, links: { landingPage: 'https://example.org/page' } },
          })),
        });
        render();
      }
    }

    expect(posts).toBe(6);
    expect(render()).toBe(0);
    service.flush();
    controller.expectNone(
      (req) => req.url.endsWith('/resources/describe') || req.url.endsWith('/resources/description'),
    );
  });

  it('tolerates a failed batch lookup without a request loop or single-route storm', () => {
    TestBed.inject(GlobalSettingsContextService).terminologyBaseUrl = 'https://terms.example/';
    const service = TestBed.inject(ResourceDescriptionService);
    service.describe(ref);
    service.flush();
    TestBed.inject(HttpTestingController)
      .expectOne((req) => req.url.endsWith('/resources/describe'))
      .flush({}, { status: 503, statusText: 'Unavailable' });
    expect(service.describe(ref)).toBeNull();
    service.flush();
    TestBed.inject(HttpTestingController).expectNone(
      (req) => req.url.endsWith('/resources/describe') || req.url.endsWith('/resources/description'),
    );
  });

  it('falls back cleanly to POST /resources/description on an older server returning 404, and never on 401/403', () => {
    TestBed.inject(GlobalSettingsContextService).terminologyBaseUrl = 'https://legacy.example/';
    const service = TestBed.inject(ResourceDescriptionService);
    const controller = TestBed.inject(HttpTestingController);
    const refA: ConstraintReference = { type: 'class', sourceAcronym: 'DOID', termIri: 'urn:a' };
    const refB: ConstraintReference = { type: 'class', sourceAcronym: 'DOID', termIri: 'urn:b' };

    service.describe(refA);
    service.describe(refB);
    service.flush();

    controller
      .expectOne((r) => r.url.endsWith('/resources/describe'))
      .flush({}, { status: 404, statusText: 'Not Found' });
    const singles = controller.match((r) => r.url.endsWith('/resources/description'));
    expect(singles).toHaveLength(2);
    for (const s of singles) {
      s.flush({ constraint: s.request.body, links: { landingPage: 'https://legacy.example/ok' } });
    }
    expect(service.describe(refA)?.links?.landingPage).toBe('https://legacy.example/ok');
    expect(service.describe(refB)?.links?.landingPage).toBe('https://legacy.example/ok');

    // Switch to a gated server returning 403: must NOT fall back to /resources/description
    TestBed.inject(GlobalSettingsContextService).terminologyBaseUrl = 'https://gated.example/';
    expect(service.describe(refA)).toBeNull();
    service.flush();
    controller
      .expectOne('https://gated.example/resources/describe')
      .flush({}, { status: 403, statusText: 'Forbidden' });
    controller.expectNone('https://gated.example/resources/description');
  });

  it('drops the links of the previous access context from every view when a render is first to notice the change', () => {
    const settings = TestBed.inject(GlobalSettingsContextService);
    settings.terminologyBaseUrl = 'https://terms.example/';
    settings.accessContext = 'session-a';
    const service = TestBed.inject(ResourceDescriptionService);
    const controller = TestBed.inject(HttpTestingController);
    const makeField = () => {
      const field = new SingleFieldComponent();
      field.basicInfo.inputType = InputType.controlled;
      Object.assign(field.controlledInfo, {
        branches: [
          {
            sourceSystem: 'bioportal',
            acronym: 'DOID',
            version: { id: 'doid-v1' },
            uri: 'http://purl.obolibrary.org/obo/DOID_4',
            name: 'disease',
          },
        ],
      });
      return field;
    };
    const fixtures = [0, 1].map(() => {
      const fixture = TestBed.createComponent(CedarSpecBoxComponent);
      fixture.componentRef.setInput('fieldToDescribe', makeField());
      fixture.detectChanges();
      return fixture;
    });
    const detectAll = () => fixtures.forEach((fixture) => fixture.detectChanges());
    const links = () =>
      fixtures.map((fixture) => (fixture.nativeElement as HTMLElement).querySelector<HTMLAnchorElement>('a')?.href);
    const answer = (landingPage: string) => {
      service.flush();
      const request = controller.expectOne((req) => req.url.endsWith('/resources/describe'));
      const items = (request.request.body as BatchResourceDescriptionRequest).items;
      request.flush({
        results: items.map((item) => ({
          key: item.key,
          description: { constraint: item.reference, links: { landingPage } },
        })),
      });
      detectAll();
    };
    answer('https://example.org/session-a');
    expect(links()).toEqual(['https://example.org/session-a', 'https://example.org/session-a']);

    // Only the first view has a reason of its own to render again.
    settings.accessContext = 'session-b';
    fixtures[0].componentRef.setInput('fieldToDescribe', makeField());
    detectAll();
    expect(links()).toEqual([undefined, undefined]);
    answer('https://example.org/session-b');
    expect(links()).toEqual(['https://example.org/session-b', 'https://example.org/session-b']);
  });

  it('reopens a populated synthetic multi-field form in one batch while showing stored text immediately', async () => {
    TestBed.inject(GlobalSettingsContextService).terminologyBaseUrl = 'https://terms.example/';
    TestBed.inject(UserPreferencesService).setReadOnlyMode(true);
    const service = TestBed.inject(ResourceDescriptionService);
    const controller = TestBed.inject(HttpTestingController);

    // Build 12 real rendered components representing a reopened populated form:
    // - 6 populated controlled inputs (2 EPA PFAS union chemicals, 2 DOID v1 terms, 1 embedded class link, 1 ambiguous term)
    // - 6 read-only spec boxes sharing DOID v1/v2 branches & EPA Method 533/537.1 value sets
    const epa533Uri = 'https://cdxapps.epa.gov/oms-substance-registry-services/substance-list-details/477';
    const epa537Uri = 'https://cdxapps.epa.gov/oms-substance-registry-services/substance-list-details/475';
    const doidBranchUri = 'http://purl.obolibrary.org/obo/DOID_4';

    const makeField = (constraints: Partial<ControlledInfo>) => {
      const f = new SingleFieldComponent();
      f.basicInfo.inputType = InputType.controlled;
      Object.assign(f.controlledInfo, constraints);
      return f;
    };

    const epaUnionConstraints: Partial<ControlledInfo> = {
      valueSets: [
        { sourceSystem: 'epa', vsCollection: 'EPA-PFAS', uri: epa533Uri, name: 'PFAS Method 533' },
        { sourceSystem: 'epa', vsCollection: 'EPA-PFAS', uri: epa537Uri, name: 'PFAS Method 537.1' },
      ],
    };
    const doidV1Constraints: Partial<ControlledInfo> = {
      branches: [
        { sourceSystem: 'bioportal', acronym: 'DOID', version: { id: 'doid-v1' }, uri: doidBranchUri, name: 'disease' },
      ],
    };
    const doidV2Constraints: Partial<ControlledInfo> = {
      branches: [
        { sourceSystem: 'bioportal', acronym: 'DOID', version: { id: 'doid-v2' }, uri: doidBranchUri, name: 'disease' },
      ],
    };
    const embeddedConstraints: Partial<ControlledInfo> = {
      classes: [
        {
          sourceSystem: 'bioportal',
          source: 'OBI',
          uri: 'http://purl.obolibrary.org/obo/OBI_0000070',
          prefLabel: 'assay',
          links: { landingPage: 'https://embedded.example/OBI_0000070' },
        },
      ],
    };
    const ambiguousConstraints: Partial<ControlledInfo> = {
      branches: [
        { sourceSystem: 'bioportal', acronym: 'DOID', version: { id: 'doid-v1' }, uri: doidBranchUri, name: 'disease' },
        { sourceSystem: 'bioportal', acronym: 'DOID', version: { id: 'doid-v2' }, uri: doidBranchUri, name: 'disease' },
      ],
    };

    const specFixtures = [
      makeField(epaUnionConstraints),
      makeField(epaUnionConstraints),
      makeField(doidV1Constraints),
      makeField(doidV1Constraints),
      makeField(doidV2Constraints),
      makeField(embeddedConstraints),
    ].map((field) => {
      const fixture = TestBed.createComponent(CedarSpecBoxComponent);
      fixture.componentInstance.fieldToDescribe = field;
      fixture.detectChanges();
      return fixture;
    });

    const inputConfigs: [Partial<ControlledInfo>, { iri: string; label: string }][] = [
      [epaUnionConstraints, { iri: 'https://comptox.epa.gov/dashboard/chemical/details/DTXSID8031865', label: 'PFOA' }],
      [epaUnionConstraints, { iri: 'https://comptox.epa.gov/dashboard/chemical/details/DTXSID3031864', label: 'PFOS' }],
      [doidV1Constraints, { iri: 'http://purl.obolibrary.org/obo/DOID_9351', label: 'diabetes mellitus' }],
      [doidV1Constraints, { iri: 'http://purl.obolibrary.org/obo/DOID_9351', label: 'diabetes mellitus' }],
      [embeddedConstraints, { iri: 'http://purl.obolibrary.org/obo/OBI_0000070', label: 'assay' }],
      [ambiguousConstraints, { iri: 'http://purl.obolibrary.org/obo/DOID_2841', label: 'asthma' }],
    ];

    const inputFixtures = inputConfigs.map(([constraints, value]) => {
      const fixture = TestBed.createComponent(CedarInputControlledComponent);
      fixture.componentInstance.componentToRender = makeField(constraints);
      fixture.componentInstance.handlerContext = { statesSpecification: false } as HandlerContext;
      fixture.detectChanges();
      fixture.componentInstance.setCurrentValue(value);
      fixture.detectChanges();
      return fixture;
    });

    // Stored text is visible IMMEDIATELY before any HTTP response arrives
    expect((inputFixtures[0].nativeElement as HTMLElement).textContent).toContain('PFOA');
    expect((inputFixtures[2].nativeElement as HTMLElement).textContent).toContain('diabetes mellitus');
    expect((inputFixtures[5].nativeElement as HTMLElement).textContent).toContain('asthma');
    expect((specFixtures[0].nativeElement as HTMLElement).textContent).toContain('PFAS Method 533');
    expect((specFixtures[0].nativeElement as HTMLElement).textContent).toContain('PFAS Method 537.1');
    // Embedded link already rendered with zero network wait
    expect((specFixtures[5].nativeElement as HTMLElement).querySelector('a')?.href).toBe(
      'https://embedded.example/OBI_0000070',
    );
    expect(
      (inputFixtures[4].nativeElement as HTMLElement).querySelector('a[href="https://embedded.example/OBI_0000070"]'),
    ).not.toBeNull();

    // Flush the single coalesced batch: 11 non-embedded, non-ambiguous visible link slots deduplicate into 7 unique refs in 1 POST
    service.flush();
    const batchReq = controller.expectOne((r) => r.url.endsWith('/resources/describe'));
    controller.expectNone((r) => r.url.endsWith('/resources/description'));
    const items = (batchReq.request.body as BatchResourceDescriptionRequest).items;
    expect(items).toHaveLength(7);

    batchReq.flush({
      results: items.map((item) => {
        const ref = item.reference;
        const href =
          ref.sourceSystem === 'epa'
            ? ref.type === 'class'
              ? ref.termIri
              : ref.type === 'valueSet'
                ? ref.termBaseIri
                : 'https://epa.example/'
            : `https://bioportal.bioontology.org/ontologies/${ref.sourceAcronym}/${
                typeof ref.version === 'object' ? ref.version.id : 'latest'
              }?iri=${encodeURIComponent(ref.type === 'class' ? ref.termIri : ref.type === 'branch' ? ref.termBaseIri : '')}`;
        return { key: item.key, description: { constraint: ref, links: { landingPage: href } } };
      }),
    });

    for (const fixture of [...specFixtures, ...inputFixtures]) {
      await fixture.whenStable();
      fixture.detectChanges();
    }

    // Verify all resolved links match exact pins and separate union pages
    const epaSpecAnchors = [
      ...(specFixtures[0].nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>('a'),
    ].map((a) => a.href);
    expect(epaSpecAnchors).toEqual([epa533Uri, epa537Uri]);
    expect((specFixtures[2].nativeElement as HTMLElement).querySelector<HTMLAnchorElement>('a')?.href).toContain(
      '/doid-v1?',
    );
    expect((specFixtures[4].nativeElement as HTMLElement).querySelector<HTMLAnchorElement>('a')?.href).toContain(
      '/doid-v2?',
    );
    expect(
      (inputFixtures[0].nativeElement as HTMLElement).querySelector<HTMLAnchorElement>(
        'a[href="https://comptox.epa.gov/dashboard/chemical/details/DTXSID8031865"]',
      ),
    ).not.toBeNull();
    expect(
      (inputFixtures[2].nativeElement as HTMLElement).querySelector<HTMLAnchorElement>('a[href*="/doid-v1?"]'),
    ).not.toBeNull();
    // Ambiguous field retains stored text and does NOT get a guessed authority link
    expect((inputFixtures[5].nativeElement as HTMLElement).textContent).toContain('asthma');
    expect(
      (inputFixtures[5].nativeElement as HTMLElement).querySelector('a[href*="bioportal.bioontology.org"]'),
    ).toBeNull();
  });
});
