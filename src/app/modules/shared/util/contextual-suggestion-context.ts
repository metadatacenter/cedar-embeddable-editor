import { FieldComponent } from '../models/component/field-component.model';
import { AbstractFieldComponent } from '../models/field/abstract-field-component.model';
import { MultiFieldComponent } from '../models/field/multi-field-component.model';
import { InputType } from '../models/input-type.model';
import { isInstanceArray, isInstanceObject } from '../models/instance-node.model';
import { validAbsoluteFieldIri } from '../validation/absolute-iri';
import { componentsAlong, occurrencesOnScreen } from './component-location';
import { HandlerContext } from './handler-context';
import { InstanceValueNode } from './instance-value-node';
import { pathKey } from './problem-index';
import { extractFieldId, pathsEqual } from './contextual-suggestion-binding';
import { ContextualContextValue } from './contextual-suggestion.model';

export interface ExtractedSiblingContext {
  /** Unambiguous single coded IRIs from allowed controlled sibling fields in the same parent occurrence. */
  readonly values: readonly ContextualContextValue[];
  /** Sibling components keyed by canonical `pathKey`, used solely to build safe localized reasons. */
  readonly siblingComponents: ReadonlyMap<string, FieldComponent>;
  /** Paths ignored because the sibling held multiple/ambiguous entries. */
  readonly ambiguousPaths: ReadonlySet<string>;
}

/**
 * True only when `candidatePath` names a distinct sibling inside the exact same
 * enclosing parent container as `targetPath`. Never allows the target field to act
 * as its own predictor, nor cross-container/ancestor/descendant paths.
 */
export function isAllowedSiblingPath(targetPath: readonly string[], candidatePath: readonly string[]): boolean {
  if (targetPath.length === 0 || candidatePath.length !== targetPath.length) return false;
  if (pathsEqual(targetPath, candidatePath)) return false;
  for (let i = 0; i < targetPath.length - 1; i++) {
    if (targetPath[i] !== candidatePath[i]) return false;
  }
  return true;
}

const isFieldComponent = (value: unknown): value is FieldComponent => value instanceof AbstractFieldComponent;

/**
 * Extract ONLY unambiguous coded IRIs from allowed controlled sibling fields in the
 * exact same repeated parent occurrence.
 *
 * Guarantees:
 * - Never reads the target field as its own predictor.
 * - Never reads non-controlled fields (free text, ORCID/user IDs, emails, numbers, etc.).
 * - Never reads sibling values from other rows/occurrences of a repeating element.
 * - Ignores empty, malformed, semantically failed, or multi-valued/ambiguous siblings.
 * - Never includes labels, free text, user IDs, or instance bodies in returned values.
 */
export function extractSiblingContext(
  handlerContext: HandlerContext,
  target: FieldComponent,
  allowedContextPaths: readonly (readonly string[])[],
): ExtractedSiblingContext {
  const values: ContextualContextValue[] = [];
  const siblingComponents = new Map<string, FieldComponent>();
  const ambiguousPaths = new Set<string>();

  const template = handlerContext.dataContext.templateRepresentation;
  if (!template) {
    return { values, siblingComponents, ambiguousPaths };
  }

  const parentPath = target.path.slice(0, -1);
  if (parentPath.length > 0) {
    const parentChain = componentsAlong(template, parentPath);
    if (!parentChain) {
      return { values, siblingComponents, ambiguousPaths };
    }
    const parentOccurrences = occurrencesOnScreen(parentChain, handlerContext.multiInstanceObjectService);
    if (parentOccurrences.some((index) => index < 0)) {
      return { values, siblingComponents, ambiguousPaths };
    }
  }

  const parentNode = handlerContext.getParentDataObjectNodeByPath(target.path);
  if (!isInstanceObject(parentNode)) {
    return { values, siblingComponents, ambiguousPaths };
  }

  const targetChain = componentsAlong(template, target.path);
  const parentOccurrences = targetChain
    ? occurrencesOnScreen(targetChain.slice(0, -1), handlerContext.multiInstanceObjectService)
    : [];

  const seenKeys = new Set<string>();
  for (const rawPath of allowedContextPaths) {
    if (!isAllowedSiblingPath(target.path, rawPath)) continue;
    const key = pathKey(rawPath);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    const chain = componentsAlong(template, rawPath);
    const sibling = chain?.at(-1);
    if (!sibling || !isFieldComponent(sibling)) continue;
    if (sibling.basicInfo?.inputType !== InputType.controlled) continue;
    if (sibling.hidden || sibling.hiddenInTemplate) continue;

    const fieldName = rawPath[rawPath.length - 1];
    const rawValue = parentNode.values[fieldName];
    if (rawValue === undefined || rawValue === null) continue;

    let iri: string;
    if (sibling instanceof MultiFieldComponent || isInstanceArray(rawValue)) {
      if (!isInstanceArray(rawValue)) continue;
      const populated = rawValue.filter((entry) => InstanceValueNode.holdsValue(entry));
      if (populated.length === 0) continue;
      if (populated.length > 1) {
        ambiguousPaths.add(key);
        continue;
      }
      const candidateIri = InstanceValueNode.iri(populated[0]);
      if (!candidateIri || !validAbsoluteFieldIri(candidateIri)) continue;
      iri = candidateIri;
    } else {
      const candidateIri = InstanceValueNode.iri(rawValue);
      if (!candidateIri || !validAbsoluteFieldIri(candidateIri)) continue;
      iri = candidateIri;
    }

    if (hasFailedSemanticCheck(handlerContext, rawPath, parentOccurrences, iri)) {
      continue;
    }

    siblingComponents.set(key, sibling);
    values.push({
      path: [...rawPath],
      fieldId: extractFieldId(handlerContext.dataContext, rawPath),
      iri,
    });
  }

  return { values, siblingComponents, ambiguousPaths };
}

function hasFailedSemanticCheck(
  handlerContext: HandlerContext,
  siblingPath: readonly string[],
  parentOccurrences: readonly number[],
  iri: string,
): boolean {
  const report = handlerContext.dataContext.dataQualityReport;
  if (!report?.semanticChecks?.length) return false;
  const siblingKey = pathKey(siblingPath);
  return report.semanticChecks.some(
    (check) =>
      check.status === 'failed' &&
      check.iri === iri &&
      pathKey(check.path) === siblingKey &&
      parentOccurrences.every((index, pos) => check.occurrences[pos] === index),
  );
}

/**
 * Collect all coded IRIs already selected in the target field within the current
 * parent occurrence (including sibling entries of a multi-instance controlled field)
 * so suggestions never duplicate an existing selection.
 */
export function collectExistingSelectionIris(
  handlerContext: HandlerContext,
  target: FieldComponent,
): ReadonlySet<string> {
  const existing = new Set<string>();
  const node = handlerContext.getDataObjectNodeByPath(target.path);
  if (isInstanceArray(node)) {
    for (const entry of node) {
      const iri = InstanceValueNode.iri(entry);
      if (iri && validAbsoluteFieldIri(iri)) {
        existing.add(iri);
      }
    }
  } else {
    const iri = InstanceValueNode.iri(node);
    if (iri && validAbsoluteFieldIri(iri)) {
      existing.add(iri);
    }
  }
  return existing;
}
