import { ModelDrafts, ModelCopies } from 'cedar-model-typescript-library';
import { TextPolicy } from 'cedar-model-typescript-library';
import {
  CedarReaders,
  InstanceDataAttributeValueField,
  InstanceDataAttributeValueFieldName,
  InstanceDataAtomType,
  InstanceDataContainer,
  InstanceDataEmptyAtom,
  InstanceDataLinkAtom,
  InstanceDataControlledAtom,
  JsonTemplateInstanceReader,
  TemplateInstance,
  JsonNode,
  ValidationFinding,
  ValidationPolicy,
} from 'cedar-model-typescript-library';
import { validAbsoluteIri } from '../validation/absolute-iri';
import { InstanceObject, InstanceNode, childOf, isInstanceObject } from '../models/instance-node.model';

/**
 * Take in an instance a host page handed us.
 *
 * The mirror of `InstanceSerializer`, and the other half of the same argument.
 * An instance arriving from outside is a CEDAR artifact, so what one *is* — and
 * which part of it is a value and which part is the envelope wrapped around it
 * — is the model's business, not CEE's.
 *
 * CEE used to answer that itself: clone the document twice, then walk one copy
 * deleting nine envelope keys wherever it found them, guessing from an untyped
 * object which nodes were values to be left alone. The guess was made by
 * counting keys, and it destroyed data — a controlled term or a link carrying a
 * `@type`, which is ordinary JSON-LD, has too many keys and had its `@id`
 * deleted, so the field showed empty and saving wrote the loss back.
 *
 * Here the document is read once, by the library, which classifies every node
 * while parsing and records the answer in the node's type. One classified node
 * needs an editing projection: the reader packs an attribute-value field's names
 * and sibling values into `InstanceDataAttributeValueField`, while CEE's pager
 * edits those names as occurrences. `makeAttributeValuesEditable` unpacks that
 * typed node into typed name slots and sibling atoms; it does not inspect JSON.
 *
 * `full` is the parsed `TemplateInstance` and `extract` is its `dataContainer`
 * (the instance without its envelope).
 */
export class InstanceDeserializer {
  private static readonly readErrors = new WeakMap<object, Array<{ finding: ValidationFinding; suffix: string[] }>>();

  /** Reader defects follow the affected node until that value is actually replaced. */
  static structuralFindings(instance: TemplateInstance): ValidationFinding[] {
    const findings: ValidationFinding[] = [];
    const visit = (node: InstanceNode, path: (string | number)[]) => {
      if (node === null || typeof node !== 'object') return;
      for (const entry of this.readErrors.get(node) ?? [])
        findings.push({ ...entry.finding, path: ValidationPolicy.pointer([...path, ...entry.suffix]) });
      if (Array.isArray(node)) node.forEach((child, index) => visit(child, [...path, index]));
      else if (isInstanceObject(node))
        Object.entries(node.values).forEach(([key, child]) => visit(child, [...path, key]));
    };
    visit(instance.dataContainer, []);
    return findings;
  }
  /**
   * Read an injected instance into the two trees CEE edits.
   *
   * `report`, when given, is told about anything the read threw away. Optional
   * because several callers only want the trees, and because a reader that
   * *can* report is the point — a silent discard is the thing being fixed.
   */
  static read(
    instanceJson: object,
    report?: (message: string) => void,
  ): { full: TemplateInstance; extract: InstanceObject } {
    const rejectedIris: Array<{ path: (string | number)[]; iri: string }> = [];
    const compatibleInstance = InstanceDeserializer.canonicalizeLegacyOccurrenceIds(instanceJson, rejectedIris);
    const read = CedarReaders.json()
      .getFebruary2024()
      .getTemplateInstanceReader()
      .readFromObject(compatibleInstance as JsonNode);
    const instance = ModelDrafts.copyOf(read.instance);

    InstanceDeserializer.makeAttributeValuesEditable(instance.dataContainer);
    for (const finding of read.parsingResult
      .getValidationReport()
      .findings.filter((entry) => entry.category === 'structural')) {
      const parts = finding.path
        .slice(1)
        .split('/')
        .map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'));
      let anchor: InstanceNode = instance.dataContainer;
      let consumed = 0;
      for (const part of parts) {
        const child = childOf(anchor, Array.isArray(anchor) ? Number(part) : part);
        if (child === null || typeof child !== 'object') break;
        anchor = child;
        consumed++;
      }
      if (anchor !== null && typeof anchor === 'object') {
        const previous = this.readErrors.get(anchor) ?? [];
        this.readErrors.set(anchor, [...previous, { finding, suffix: parts.slice(consumed) }]);
      }
    }
    // The strict reader may reject field IRIs before CEE can display an editable error.
    // Restore exactly those values on the typed atoms; envelope identifiers stay strict.
    for (const rejected of rejectedIris) {
      let parent: InstanceDataAtomType = instance.dataContainer;
      for (const step of rejected.path.slice(0, -1)) {
        parent = Array.isArray(parent)
          ? parent[Number(step)]
          : parent instanceof InstanceDataContainer
            ? parent.values[String(step)]
            : null;
        if (parent === null || parent === undefined) break;
      }
      const key = rejected.path.at(-1)!;
      const node = Array.isArray(parent)
        ? parent[Number(key)]
        : parent instanceof InstanceDataContainer
          ? parent.values[String(key)]
          : null;
      if (node instanceof InstanceDataLinkAtom || node instanceof InstanceDataControlledAtom) {
        const parsed =
          node instanceof InstanceDataControlledAtom
            ? InstanceDataControlledAtom.fromParsedNode(rejected.iri, node.label, node.type)
            : InstanceDataLinkAtom.fromParsedNode(rejected.iri, node.type);
        const restored = ModelCopies.withChanges(parsed, {
          language: node.language,
          preferredLabel: node.preferredLabel,
          notation: node.notation,
          typeList: node.typeList,
          sourceSystem: node.sourceSystem,
          sourceIri: node.sourceIri,
          version: node.version,
        });
        if (Array.isArray(parent)) parent[Number(key)] = restored;
        else if (parent instanceof InstanceDataContainer) parent.setValue(String(key), restored);
      }
    }

    if (report) {
      InstanceDeserializer.reportDiscarded(instance.dataContainer, [], report);
    }

    return { full: instance, extract: instance.dataContainer };
  }

  /**
   * Translate the one invalid identifier spelling old CEDAR instances need in
   * order to reach the repository repair boundary.
   *
   * Production once stored an element occurrence waiting for identity as
   * `"@id": ""`. The model reader correctly refuses an empty IRI, but that
   * refusal also prevents CEE from opening the artifact and writing the
   * canonical `null` that asks the server to assign one. Link and controlled-
   * term values also carry `@id`, and their domain identifiers must never be
   * minted or cleared by this compatibility path. The decision is delegated to
   * the model reader's public value-node classifier, so this adapter does not
   * grow a second account of the wire shapes.
   *
   * Clone while walking. A host owns the object it handed CEE, and loading it
   * must not repair the caller's copy as a side effect.
   */
  private static canonicalizeLegacyOccurrenceIds(
    instanceJson: object,
    rejectedIris: Array<{ path: (string | number)[]; iri: string }>,
  ): object {
    const visit = (node: unknown, documentRoot: boolean, path: (string | number)[]): unknown => {
      if (Array.isArray(node)) {
        return node.map((entry, index) => visit(entry, false, [...path, index]));
      }
      if (node === null || typeof node !== 'object') {
        return node;
      }

      const source = node as Record<string, unknown>;
      const copy: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(source)) {
        copy[key] = visit(value, false, [...path, key]);
      }

      if (
        !documentRoot &&
        !JsonTemplateInstanceReader.isValueNode(source as JsonNode) &&
        typeof source['@id'] === 'string' &&
        TextPolicy.isBlank(source['@id'])
      ) {
        copy['@id'] = null;
      }
      if (
        !documentRoot &&
        JsonTemplateInstanceReader.isValueNode(source as JsonNode) &&
        typeof source['@id'] === 'string' &&
        !validAbsoluteIri(source['@id'])
      ) {
        rejectedIris.push({ path, iri: source['@id'] });
        copy['@id'] = 'urn:cedar:unreadable-field-iri';
      }
      return copy;
    };

    return visit(instanceJson, true, []) as object;
  }

  /**
   * Convert the reader's packed attribute-value node into CEE's editable shape.
   *
   * The wire form is a list of names plus one sibling value per name. The model
   * reader pairs those halves into `InstanceDataAttributeValueField`, which is a
   * useful read model but is not a list: treating it as one crashed the pager on
   * the first change-detection pass after a host saved and re-injected an
   * instance. CEE creates and edits the equivalent typed list shape itself, so
   * loaded instances are brought to that same shape once, at the input boundary.
   */
  private static makeAttributeValuesEditable(container: InstanceDataContainer): void {
    for (const key of Object.keys(container.values)) {
      const node = container.values[key];

      if (node instanceof InstanceDataAttributeValueField) {
        const names = Object.keys(node.values);
        container.setValue(
          key,
          names.map((name) => new InstanceDataAttributeValueFieldName(name)),
        );
        for (const name of names) {
          container.setValue(name, node.values[name]);
        }
        continue;
      }

      if (Array.isArray(node)) {
        node.forEach((item) => {
          if (item instanceof InstanceDataContainer) {
            InstanceDeserializer.makeAttributeValuesEditable(item);
          }
        });
      } else if (node instanceof InstanceDataContainer) {
        InstanceDeserializer.makeAttributeValuesEditable(node);
      }
    }
  }

  /**
   * Tell the caller about content the read could not make a value out of.
   *
   * A CEDAR value is a literal or an IRI. `{"rdfs:label": "Some Term"}` is
   * neither — a label with nothing to label — so the library reads it as empty,
   * and the field shows blank. That much is correct. Doing it in silence was
   * not: a host page could inject a half-written controlled term, get an empty
   * field back, and have no way to find out why.
   *
   * The library now keeps what it dropped on the atom, which is what makes this
   * possible without CEE re-inspecting the JSON it just handed over.
   */
  private static reportDiscarded(
    container: InstanceDataContainer,
    parentPath: string[],
    report: (message: string) => void,
  ): void {
    for (const key of Object.keys(container.values)) {
      const path = [...parentPath, key];
      InstanceDeserializer.reportNode(container.values[key], path, report);
    }
  }

  private static reportNode(node: InstanceDataAtomType, path: string[], report: (message: string) => void): void {
    if (Array.isArray(node)) {
      (node as InstanceDataAtomType[]).forEach((item, i) =>
        InstanceDeserializer.reportNode(item, [...path.slice(0, -1), `${path[path.length - 1]}[${i}]`], report),
      );
      return;
    }
    if (node instanceof InstanceDataContainer) {
      InstanceDeserializer.reportDiscarded(node, path, report);
      return;
    }
    if (node instanceof InstanceDataEmptyAtom && node.hasDiscardedContent()) {
      report(
        `The instance has no usable value for "${path.join(' > ')}": ${JSON.stringify(node.discarded)} is neither a ` +
          'literal nor an IRI, so the field is empty. A label with no @id names no term.',
      );
    }
  }
}
