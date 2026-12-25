import { Injectable } from '@angular/core';
import { Observable, of, throwError } from 'rxjs';
import { IntegratedSearchResponse } from '../models/rest/integrated-search/integrated-search-response';
import { IntegratedSearchRequest } from '../models/rest/integrated-search/integrated-search-request';
import { FieldComponent } from '../models/component/field-component.model';
import { AuthorityTerm } from '../models/authority/authority-search-response.model';
import { HttpClient } from '@angular/common/http';
import { MessageHandlerService } from './message-handler.service';
import { catchError, map, shareReplay, timeout } from 'rxjs/operators';
import { TermVersion } from 'cedar-model-typescript-library';
import { waitWhenRateLimited } from './rate-limit-http';
import { statedNotation, statedProvenance, termVersion } from '../util/term-capture';

/**
 * The terminology server's search route, under whatever base a host names.
 *
 * CEE's, in the way the authority descriptors' paths are: it is how the
 * terminology server is addressed, and a host free to move it could only move it
 * somewhere nothing answers. It reached CEE inside `terminologyIntegratedSearchUrl`
 * for as long as that key took the endpoint whole, which put this string in four
 * deployment configs.
 */
export const INTEGRATED_SEARCH_PATH = 'bioportal/integrated-search';

/**
 * The terminology server's route naming the release it currently serves for a source. CEE asks it
 * only when a chosen term arrived without the release that answered.
 */
export const CURRENT_VERSION_PATH = 'versions/current';

@Injectable({
  providedIn: 'root',
})
export class ControlledFieldDataService {
  private integratedSearchUrl: string | null = null;
  private currentVersionUrl: string | null = null;
  private readonly currentVersions = new Map<string, Observable<TermVersion | null>>();
  private reportedUnconfigured = false;

  constructor(
    private http: HttpClient,
    private messageHandlerService: MessageHandlerService,
  ) {}

  setIntegratedSearchUrl(integratedSearchUrl: string): void {
    this.integratedSearchUrl = integratedSearchUrl;
  }

  setCurrentVersionUrl(currentVersionUrl: string): void {
    if (currentVersionUrl !== this.currentVersionUrl) this.currentVersions.clear();
    this.currentVersionUrl = currentVersionUrl;
  }

  /**
   * The release the terminology server currently serves for a term's source, or null when it cannot
   * say.
   *
   * Asked once per source and remembered, answer or not. Every failure reads as null: the route
   * requires a signed-in user, answers 404 for a source served only by BioPortal, and the term is
   * already saved without a version, which is what an unknown release is recorded as.
   */
  currentVersion(sourceSystem: string, sourceAcronym: string): Observable<TermVersion | null> {
    if (this.currentVersionUrl === null) return of(null);
    const key = JSON.stringify([this.currentVersionUrl, sourceSystem, sourceAcronym]);
    let answer = this.currentVersions.get(key);
    if (answer === undefined) {
      answer = this.http
        .get<unknown>(this.currentVersionUrl, {
          params: { source_acronym: sourceAcronym, source_system: sourceSystem },
        })
        .pipe(
          timeout(30_000),
          map((response) => termVersion(response)),
          catchError(() => of(null)),
          shareReplay(1),
        );
      this.currentVersions.set(key, answer);
    }
    return answer;
  }

  /**
   * The terms the terminology server offers for what the user typed.
   *
   * The conversion from the server's document happens here rather than in the
   * widget, which is the boundary CEE's model of a term stops at: past this
   * point a result is an `AuthorityTerm`, the same as one from ORCID or ROR, and
   * nothing knows how the terminology server spelled its keys.
   */
  getData(val: string, component: FieldComponent): Observable<AuthorityTerm[]> {
    const postData = new IntegratedSearchRequest();
    postData.inputText = val;
    postData.valueConstraints.branches = component.controlledInfo.branches;
    postData.valueConstraints.classes = component.controlledInfo.classes;
    postData.valueConstraints.ontologies = component.controlledInfo.ontologies;
    postData.valueConstraints.valueSets = component.controlledInfo.valueSets;
    // The arrangements too. Without them the endpoint has no way to know which values
    // the author excluded, so every deleted term stayed selectable and a custom order
    // was lost — the field's own specification, dropped between the template and the
    // search that is supposed to honour it.
    postData.valueConstraints.actions = component.controlledInfo.actions;
    // The optional keys are set only when they say something. The endpoint rejects a key it does not
    // declare, and a flat field's request keeps the exact shape it had before these keys existed.
    const { includeInactive, values, exclude } = component.controlledInfo;
    if (includeInactive === true) {
      postData.valueConstraints.includeInactive = true;
    }
    // A composed field's rules, forwarded verbatim: intersections and references with their resolved
    // snapshots are evaluated by the terminology server, not here.
    if (values?.length) {
      postData.valueConstraints.values = values;
    }
    if (exclude?.length) {
      postData.valueConstraints.exclude = exclude;
    }
    // Widgets already debounce keystrokes; send directly with a bounded timeout.
    const searchUrl = this.integratedSearchUrl;
    if (searchUrl === null) {
      // Report the missing host setting and let the widget show its lookup-failure row.
      this.reportUnconfigured();
      return throwError(() => new Error('terminologyBaseUrl is not configured'));
    }
    return this.http.post<IntegratedSearchResponse>(searchUrl, postData).pipe(
      waitWhenRateLimited(30_000),
      timeout(30_000),
      map((response) => this.toTerms(response, val)),
    );
  }

  /**
   * Say once that controlled-term search is off, and why.
   *
   * Once per editor, not once per keystroke: a form of controlled fields would
   * otherwise report this on every character typed into any of them.
   */
  private reportUnconfigured(): void {
    if (this.reportedUnconfigured) {
      return;
    }
    this.reportedUnconfigured = true;
    this.messageHandlerService.error(
      'CEDAR Embeddable Editor: controlled-term search is off, because "terminologyBaseUrl" is not configured. ' +
        'Set it to the CEDAR terminology server, ending in a slash.',
    );
  }

  /** A malformed success must reach the widget's failure handler. Only a real empty page means no hits. */
  private toTerms(response: IntegratedSearchResponse | null, query: string): AuthorityTerm[] {
    if (!Array.isArray(response?.collection)) throw new Error('Invalid terminology search collection');
    const identifier = query.trim().toLowerCase();
    return response.collection.map((item) => {
      if (
        typeof item?.['@id'] !== 'string' ||
        !item['@id'].trim() ||
        (item.prefLabel != null && typeof item.prefLabel !== 'string') ||
        (item.matchedSynonyms != null &&
          (!Array.isArray(item.matchedSynonyms) || item.matchedSynonyms.some((name) => typeof name !== 'string')))
      ) {
        throw new Error('Invalid terminology search result');
      }
      const iri = item['@id'];
      let matchedNames = item.matchedSynonyms;
      if (
        identifier &&
        !matchedNames?.some((name) => name.toLowerCase() === identifier) &&
        (matchesIdentifier(iri, identifier) || (typeof item.id === 'string' && matchesIdentifier(item.id, identifier)))
      ) {
        matchedNames = [...(matchedNames ?? []), query];
      }
      const notation = statedNotation(item.notation);
      const provenance = statedProvenance(item);
      return {
        iri,
        label: item.prefLabel ?? '',
        ...(item.links ? { links: item.links } : {}),
        ...(matchedNames ? { matchedNames } : {}),
        ...(notation !== undefined ? { notation } : {}),
        ...(provenance !== undefined ? { provenance } : {}),
        ...(typeof item.source === 'string' && item.source.trim() !== '' ? { sourceAcronym: item.source } : {}),
      };
    });
  }
}

/** Integrated search does not include an identifier hit in matchedSynonyms.
 * Accept exact local IDs and compact forms of /NCBITAXON/9606 and /obo/NCBITaxon_9606. */
function matchesIdentifier(value: string, query: string): boolean {
  const id = value.toLowerCase();
  if (id === query) return true;
  const parts = id.split(/[/#]/);
  const local = parts.at(-1) ?? '';
  if (local === query || (parts.length > 1 && parts.at(-2) + ':' + local === query)) return true;
  const split = local.indexOf('_');
  return split > 0 && (local.slice(split + 1) === query || local.replace('_', ':') === query);
}
