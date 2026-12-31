import {
  BiboStatus,
  BioportalTermType,
  BranchOperator,
  CedarBuilders,
  CedarReaders,
  CedarWriters,
  ControlledTermBranchBuilder,
  ControlledTermClassBuilder,
  ControlledTermField,
  ControlledTermOntologyBuilder,
  Iri,
  JsonNode,
  Template,
  ValueConstraint,
  ValueConstraintCodedEntry,
  ValueConstraintCodedReference,
  ValueConstraintDatatype,
  ValueConstraintRegistry,
  ValueConstraintResolver,
  YamlSourcePolicy,
} from 'cedar-model-typescript-library';
import { vi } from 'vitest';
import { ModelLibraryTemplateParser } from '../app/modules/shared/factory/model-library-template-parser';
import { YamlTemplateParser } from '../app/modules/shared/factory/yaml-template-parser';
import { FieldComponent } from '../app/modules/shared/models/component/field-component.model';
import { CedarTemplate } from '../app/modules/shared/models/template/cedar-template.model';
import { HandlerContext } from '../app/modules/shared/util/handler-context';

/**
 * Templates holding one controlled-term field, built with the model library so that their JSON and
 * YAML are the library's own. Flat fields state the grouped arrays; a bound field states composed
 * rules, projected from published value constraints.
 */

const OBO = 'http://purl.obolibrary.org/obo/';
const VALUE_CONSTRAINTS = 'https://repo.metadatacenter.org/value-constraints/';
export const COMPOSED_ID = VALUE_CONSTRAINTS + '10000000-0000-4000-8000-000000000003';
export const APPROVED_ID = VALUE_CONSTRAINTS + '10000000-0000-4000-8000-000000000004';
export const WITHDRAWN_ID = VALUE_CONSTRAINTS + '10000000-0000-4000-8000-000000000005';
const FIELD_ID = 'https://repo.metadatacenter.org/template-fields/10000000-0000-4000-8000-000000000008';
const TEMPLATE_ID = 'https://repo.metadatacenter.org/templates/10000000-0000-4000-8000-000000000009';
export const FIELD_KEY = 'cellType';

const cellClass = (code: string, label: string) =>
  new ControlledTermClassBuilder()
    .withSource('CL')
    .withUri(new Iri(OBO + code))
    .withType(BioportalTermType.ONTOLOGY_CLASS)
    .withPrefLabel(label)
    .withLabel(label)
    .build();

const epithelialBranch = (operator: BranchOperator | null = null) =>
  new ControlledTermBranchBuilder()
    .withSource('Cell Ontology')
    .withAcronym('CL')
    .withName('epithelial cell')
    .withUri(new Iri(OBO + 'CL_0000066'))
    .withMaxDepth(0)
    .withOperator(operator)
    .build();

function define(
  id: string,
  version: string,
  values: ValueConstraintCodedEntry[],
  includeInactive = false,
): ValueConstraint {
  const builder = CedarBuilders.valueConstraintBuilder()
    .withAtId(id)
    .withSchemaName('Definition ' + id.slice(-4))
    .withSchemaDescription('A definition a composed field references.')
    .withStatus(BiboStatus.PUBLISHED)
    .withVersion(version)
    .withDatatype(ValueConstraintDatatype.IRI)
    .withIncludeInactive(includeInactive);
  values.forEach((entry) => builder.addValue(entry));
  return builder.build();
}

/** Approved identifiers, which admit inactive terms of their own. */
const approved = () => define(APPROVED_ID, '2.0.0', [cellClass('CL_0000082', 'epithelial cell of lung')], true);
const withdrawn = () => define(WITHDRAWN_ID, '1.1.0', [cellClass('CL_0000099', 'interneuron')]);

/**
 * Approved epithelial cells, and neurons, without the withdrawn identifiers: an intersection of a
 * branch and a reference, a class, and an excluded reference. The field admits inactive terms.
 */
const composed = () =>
  CedarBuilders.valueConstraintBuilder()
    .withAtId(COMPOSED_ID)
    .withSchemaName('Approved epithelial cells')
    .withSchemaDescription('Approved epithelial cells and neurons, without withdrawn identifiers.')
    .withStatus(BiboStatus.PUBLISHED)
    .withVersion('1.0.0')
    .withDatatype(ValueConstraintDatatype.IRI)
    .withIncludeInactive(true)
    .addIntersection(epithelialBranch('descendant-of'), new ValueConstraintCodedReference(APPROVED_ID, '2.0.0'))
    .addClass(cellClass('CL_0000540', 'neuron'))
    .addExcludeReference(WITHDRAWN_ID, '1.1.0')
    .build();

/** Every published definition the composed field depends on, the composed one included. */
export const composedRegistry = (): ValueConstraintRegistry =>
  ValueConstraintResolver.registryFrom([composed(), approved(), withdrawn()]);

const fieldBuilder = () =>
  CedarBuilders.controlledTermFieldBuilder()
    .withAtId(FIELD_ID)
    .withSchemaName('Cell type')
    .withSchemaDescription('The cell type observed.');

/** A flat field constrained by a branch of CL and the whole of DOID. */
export function flatField(includeInactive: boolean, operator: BranchOperator | null = null): ControlledTermField {
  return fieldBuilder()
    .addBranch(epithelialBranch(operator))
    .addOntology(
      new ControlledTermOntologyBuilder()
        .withAcronym('DOID')
        .withName('Human Disease Ontology')
        .withUri(new Iri('https://data.bioontology.org/ontologies/DOID'))
        .build(),
    )
    .withIncludeInactive(includeInactive)
    .build();
}

/** A field bound to the composed definition, with its references resolved. */
export function boundComposedField(): ControlledTermField {
  return fieldBuilder().withBoundValueConstraint(composed(), composedRegistry()).build();
}

export function templateOf(field: ControlledTermField): Template {
  return CedarBuilders.templateBuilder()
    .withAtId(TEMPLATE_ID)
    .withSchemaName('Cells')
    .addChild(field, field.createDeploymentBuilder(FIELD_KEY).withIri('https://example.org/cellType').build())
    .build();
}

export const templateJsonOf = (field: ControlledTermField): JsonNode =>
  structuredClone(CedarWriters.json().getStrict().getTemplateWriter().getAsJsonNode(templateOf(field)));

/** The template's YAML, parsed into the object a host hands CEE, as the library's own YAML reader parses it. */
export const templateYamlOf = (field: ControlledTermField): JsonNode =>
  YamlSourcePolicy.parse(
    CedarWriters.yaml().getStrict().getTemplateWriter().getAsYamlString(templateOf(field)),
  ) as JsonNode;

const handlerContext = () =>
  ({ messageHandlerService: { error: vi.fn(), trace: vi.fn() } }) as unknown as HandlerContext;

const fieldComponentOf = (template: CedarTemplate): FieldComponent =>
  template.children.find((child) => child.name === FIELD_KEY) as FieldComponent;

/** The field component CEE builds from a template that arrived as JSON. */
export function parseJsonField(json: JsonNode): FieldComponent {
  const template = new CedarTemplate();
  new ModelLibraryTemplateParser().parse(json, template, handlerContext());
  return fieldComponentOf(template);
}

/** The field component CEE builds from a template that arrived as YAML. */
export function parseYamlField(yaml: JsonNode): FieldComponent {
  const template = new CedarTemplate();
  new YamlTemplateParser().parse(yaml, template, handlerContext());
  return fieldComponentOf(template);
}

/**
 * The field component CEE builds from a YAML template whose bound field the host resolved first.
 *
 * YAML states a bound field only by its `constraint` reference, which `YamlTemplateParser` refuses
 * unresolved, so this reads the YAML, resolves it against the published definitions and maps the
 * result as the YAML parser does.
 */
export function parseResolvedYamlField(yaml: JsonNode, registry: ValueConstraintRegistry): FieldComponent {
  const read = CedarReaders.yaml().getStrict().getTemplateReader().readFromObject(yaml).template;
  const template = new CedarTemplate();
  ModelLibraryTemplateParser.mapParsedTemplate(ValueConstraintResolver.resolveTemplate(read, registry), template);
  return fieldComponentOf(template);
}
