# CEDAR Embeddable Editor (CEE)

[![Test](https://github.com/metadatacenter/cedar-embeddable-editor/actions/workflows/test.yml/badge.svg?branch=develop)](https://github.com/metadatacenter/cedar-embeddable-editor/actions/workflows/test.yml)

The CEDAR Embeddable Editor (CEE) puts a metadata entry form inside a web
application without anyone hand-writing that form. The host page supplies a
template, and the CEE renders the fields the template calls for, checks what the
user enters against the template's constraints, and returns the finished record
as structured metadata in JSON-LD or YAML.

A template describes the metadata to collect, not the interface that collects it.
It names the fields, their types and cardinalities, which of them repeat, and
which draw their values from a controlled vocabulary or from an identifier
authority such as ORCID or ROR. A platform can therefore adopt or revise a
metadata standard by editing a template rather than by rewriting a form. The
record that comes back preserves those bindings, since a controlled term carries
its IRI beside its label and an authority field carries its persistent
identifier.

Templates follow the model defined by CEDAR, the metadata infrastructure
maintained by the Stanford Division of Computational Medicine. Rendering a form
needs neither a CEDAR account nor a running CEDAR installation. The CEE ships as
a single JavaScript file defining a standard Web Component, so it embeds in a
plain HTML page as readily as in an Angular, React, or Ember application.

## How the Components Fit Together

CEDAR's three embeddable components support different parts of a metadata
workflow:

| Component | Role |
|---|---|
| [CEDAR Embeddable Designer (CED)](https://metadatacenter.readthedocs.io/en/latest/cedar-embeddable-designer/) | Authors templates and reusable elements, defining the fields, structure, constraints, and defaults. Its bundle also includes the standalone Field Designer. |
| [CEDAR Embeddable Term Picker (CETP)](https://metadatacenter.readthedocs.io/en/latest/cedar-embeddable-term-picker/) | Searches vocabularies and selects the constraints and default terms used during template authoring. It can also select ontology properties for a host's own workflow. |
| CEDAR Embeddable Editor (CEE) | Renders a template for metadata entry or read-only display and returns the resulting metadata instance. |

An author uses CED to design a template, with CETP helping bind controlled-term
fields to shared vocabularies. The host stores the template and supplies the
chosen version to CEE, which collects the metadata. CEE also provides the form
preview inside CED, while CEF supplies individual field controls.

For metadata entry alone, the host loads CEE and supplies a template. CEE
performs its own controlled-term lookup through the configured terminology
service; CED and CETP are optional authoring components. The three packages are
loaded separately, and the host owns authentication, storage, and version choices.

To add authoring to an application, start with
[Your First Embedded Designer](https://metadatacenter.readthedocs.io/en/latest/cedar-embeddable-designer/first-designer/).
For a vocabulary-selection interface on its own, see
[Your First Embedded Term Picker](https://metadatacenter.readthedocs.io/en/latest/cedar-embeddable-term-picker/first-picker/).

## Documentation

For consistent compact controls across CEE, CEF and CED, see the
[shared styling guide](STYLING.md).

The [CEDAR Embeddable Editor documentation](https://metadatacenter.readthedocs.io/en/latest/cedar-embeddable-editor/)
covers embedding the component in a page or a framework, configuring it,
controlled terms and external identifiers, validation, appearance, and security.

[Your First Embedded Editor](https://metadatacenter.readthedocs.io/en/latest/cedar-embeddable-editor/first-editor/)
assembles a working page from the bundle, one element, and a template.
[Templates and Metadata](https://metadatacenter.readthedocs.io/en/latest/cedar-embeddable-editor/templates-and-metadata/)
gives the input properties, the output properties, and the change event a host
reads.

For the design rationale, the architecture, and deployments in research
platforms, see [_Author Once, Publish Everywhere: Portable Metadata Authoring
with the CEDAR Embeddable Editor_](https://doi.org/10.5334/dsj-2026-002),
published in the _Data Science Journal_ (2026).

## Installing

Releases are published to npmjs.org as
[`cedar-embeddable-editor`](https://www.npmjs.com/package/cedar-embeddable-editor)
under the `latest` tag, the public stable channel, so an embedder installs the
current release by name:

```shell
npm install cedar-embeddable-editor
```

To see which release that is, without depending on a version copied into a
document that can go stale:

```shell
npm view cedar-embeddable-editor version
```

The package holds `cedar-embeddable-editor.js`, the self-contained bundle, and
`cedar-embeddable-editor.d.ts`, the declarations for the element and its public
API. Copy the bundle to the application's static assets and load it with a
regular `<script>` tag. The bundle loads as a classic script, not as an ES
module.

### Hosts that already supply CEDAR fonts

The default `cedar-embeddable-editor.js` remains self-contained. Hosts that already
register **CEDAR Roboto 400 and 500** can instead load
`cedar-embeddable-editor.host-fonts.js`. Both bundles register CEE and CEF with the
same public API; load only one. The host-font variant retains Material Icons but
omits embedded text fonts. Without the host's font faces, text falls back to the
shared system stack.

Import the token package's `fonts/regular` and `fonts/medium` Sass exports in the
host's global stylesheet before loading the host-font bundle. These exports are
available in the token source; older snapshots can import the corresponding
`fonts/_roboto-400.scss` and `fonts/_roboto-500.scss` partials through a configured
Sass include path. Production builds generate and packaging verifies both bundles,
with a separate SHA-256 manifest for each. Workspace detects whether its installed
CEE package provides the host-font variant; older CEE packages retain standalone
loading until their pin is advanced.

## Embedding

A host page needs the bundle, one `<cedar-embeddable-editor>` element, and a
template:

```html
<cedar-embeddable-editor></cedar-embeddable-editor>

<script src="/assets/cedar-embeddable-editor.js"></script>
<script type="module">
  const template = await (await fetch('/assets/dataset-template.json')).json();

  await customElements.whenDefined('cedar-embeddable-editor');
  const cee = document.querySelector('cedar-embeddable-editor');

  cee.config = {
    terminologyBaseUrl: 'https://terminology.metadatacenter.org/',
    bridgeBaseUrl: 'https://bridge.metadatacenter.org/',
  };

  cee.templateObject = template;
</script>
```

Templates, instances, and configuration are JavaScript objects, so a host assigns
them as properties rather than as attributes. Waiting for
`customElements.whenDefined()` guarantees the element exists. Set `config` before
the form is built, and assign `templateObject` last, which renders it. The two
service URLs are needed only for controlled-term and external-authority lookups.

Read the record back from `currentMetadata` as CEDAR JSON-LD, or from
`currentMetadataYaml` as YAML. The CEE neither submits nor stores it. The host
decides when and where a record is saved. `currentMetadataYaml` is the empty
string when no YAML can be written: while the instance input is rejected, or
while the instance names no template or has no name, as one from an unsaved
template does. `currentMetadata` is likewise the empty object while the instance
input is rejected or the instance names no template. The form from an unsaved
template is shown all the same, so a host that reads an empty `currentMetadata`
as a refusal assigns only a template that has an identifier. For an instance
that names no template, `captureDraft()` and `captureSave()` return `null`.

For recovery across reloads, `captureDraft()` returns a JSON-serializable recovery document
containing the template, accepted metadata and unfinished field input. This is **not** a
server-saveable artifact. A host can give it to `restoreDraft(draft)` on a fresh element;
the method returns `false` without consuming the artifact inputs if the format, version or
input addresses cannot be restored. Restored input participates in ordinary validation.
The host owns storage, account and deployment scoping, retention and fresh permission/revision
checks; restoring a draft grants no write permission. Configure the fresh element normally.

For repository saves, call `captureSave()` immediately before submitting its `metadata`.
If `needsElementIds` is true, read the stored instance after a successful write and verify
that its ETag equals the write's returned ETag. Pass that document to the snapshot's
`acknowledge(stored)` function before permitting another save. This adopts assigned element
IDs without replacing the form, losing newer edits, or confusing reordered occurrences.
The returned metadata is the submitted form with its assigned IDs, suitable for the host's
dirty baseline. If readback or acknowledgement fails, retain the draft and block further
writes until recovery; retrying with unidentified elements can replace their identities.

[Your First Embedded Editor](https://metadatacenter.readthedocs.io/en/latest/cedar-embeddable-editor/first-editor/)
takes the same page apart step by step, and
[Embedding in a Framework](https://metadatacenter.readthedocs.io/en/latest/cedar-embeddable-editor/frameworks/)
covers Angular, React, and Ember.

A dialog host can set `previewMode: true` in either read-only or editable mode
to omit CEE's identity header and use compact, content-sized form spacing. Template
descriptions and page navigation remain available. `readOnlyMode` independently
controls whether values can be edited. Ordinary embeds retain their existing layout. A narrow host can
set `wrapFieldNames: true` to wrap complete field and element names with their required
markers, keeping occurrence ranges and property controls visible. The setting applies in
editable and read-only modes alike. Unlike `previewMode`, it preserves CEE's identity
header. It defaults to `false`. CED's Preview and Workspace's metadata editor and artifact preview set it.

Trial hosts such as Workspace “Try out” and CED’s editable preview set
`suppressEmptyFieldErrors: true`. Clearing a control then hides its error state and
messages even after blur. Nonempty invalid values and incomplete temporal values still
show errors. This affects presentation only: required fields remain invalid in the quality
report. Ordinary metadata editing leaves the option off.

## Validation

Read `dataQualityReport` for the whole instance, including nested and off-screen
occurrences. Each problem has a code, `severity` (`warning` or `error`), a field
`path` and occurrence indices. Pass a field problem to `reveal(problem)` to reach it.
Use `displayMessage` for the localized user-facing explanation; `message` retains
the technical diagnostic for logs or a separate details disclosure. Older component
bundles may omit `displayMessage`.

Each problem also carries a shared `category` and `blocksSave` decision. Structural defects
(including malformed typed values, unnamed attributes, and unsaved templates without an `@id`,
reported as `missingTemplateIdentifier`) block instance saves. Well-formed
values outside declared constraints and incomplete answers are quality warnings and remain
saveable. Use `canSave` for the instance save gate and `isValid` for overall quality;
`structurallyValid` reports the representation separately. For a loaded, settled instance,
every `false` state on `structurallyValid`, `canSave`, or `isValid` is explained by at least
one entry in `problems`. A required
field must be answered in every existing containing element. A repeating field
needs at least one answer within each such element.

The report includes unfinished date/time and attribute-name edits, and `change`
fires when metadata **or the report** changes. Invalid imported field IRIs and
well-shaped numeric, temporal and IRI defaults remain available for correction.
Patterns run in a bounded worker, with the same no-flags, whole-value semantics as Java validation.
While a check is running, `dataQualityReport.pendingValidation` is `true`, `isValid` is `false`,
and no provisional pattern error is displayed. Listen for the composed `validationChange` event
(the detail is the updated report) to refresh a host save gate without treating completion as an
instance edit. CEF's `valueChange` detail carries the same optional `pendingValidation` flag
and announces completion even when the completed result remains invalid. A timeout, resource limit or unavailable worker is a `regexEvaluation` verification finding;
`canSave` remains false while checks are pending. Worker execution needs
`worker-src blob:` in the host CSP. There is no synchronous fallback.

Populated controlled terms and external-authority values are checked on load, default seeding
and edits using the configured services. `semanticChecks` records `passed`, `failed`,
`notChecked` or `unavailable` for each occurrence. Membership uses the exact IRI and complete
version-aware constraints. Missing configuration and service failures never count as success;
those findings affect quality but do not prohibit saving a structurally sound instance.

A template pattern change preserves existing preview answers. If a retained answer fails the new
pattern, the completed report identifies it; a failed or unfinished check never clears the answer
or removes its containing section. Replacing or destroying the editor cancels obsolete checks.

Terminology membership and server-side validation remain the host's responsibility.

## Contextual Suggestions

A host may optionally pass `config.contextualSuggestions` to `<cedar-embeddable-editor>` to surface
up to three verified, explained suggestions inside the existing autocomplete panel when an author
focuses an empty controlled-term field. Leaving the key unset preserves complete legacy behavior
with zero extra work or network requests.

Rules and local providers are bound explicitly to the template `@id` plus its exact `pav:version`
and/or target-field constraint `bindingDigest`, require `model.status === 'approved'`, enforce a
minimum cohort support floor of at least 5 (never displaying raw counts), and read only
already-populated single coded IRIs from declared sibling controlled fields in the same repeated
parent occurrence. Free text, user identifiers, instance bodies, and the target field itself are
never read, persisted, tracked, or sent in terminology requests.

Every candidate is checked against the live field's eligibility, constraints, release pins, branch
depth, delete/move actions, existing selections, and deduplication. CEE uses ordinary empty-focus
options and saved labels where possible, with bounded exact-IRI `bioportal/integrated-search`
lookups for other candidates. Explicit classes also require a positive `bioportal/validate-term`
verdict. Only the configured terminology host receives these requests. They exclude sibling context. Exact branch roots omitted by the
picker, pinned classes absent from their pinned release, deleted or obsolete terms, foreign
identifiers, and unknown constraint semantics fail closed. Suggestions appear on empty focus only,
do not hold up ordinary search or typing, do not auto-insert or change `Enter` until a user
deliberately selects one, and retire immediately on typing, blur, sibling edits, row or template
changes, selection, endpoint or access-context changes, or page departure.

```typescript
import type { CeeConfig, CeeContextualSuggestionRule, CeeJsonObject } from 'cedar-embeddable-editor';

const rules: readonly CeeContextualSuggestionRule[] = [
  {
    id: 'lung-cell-types-v1',
    binding: {
      templateId: 'https://example.org/templates/biosample-demo',
      templateVersion: '1.0.0',
    },
    model: {
      modelId: 'synthetic-cooccurrence',
      modelVersion: '1.0.0',
      status: 'approved',
      minSupport: 5,
    },
    targetPath: ['_samples', '_cell_type'],
    allowedContextPaths: [['_samples', '_tissue']],
    when: [{ path: ['_samples', '_tissue'], iri: 'http://purl.obolibrary.org/obo/UBERON_0002048' }],
    support: 42,
    candidates: [
      { iri: 'http://purl.obolibrary.org/obo/CL_0002063', score: 0.9, support: 24 },
      { iri: 'http://purl.obolibrary.org/obo/CL_0002062', score: 0.7, support: 18 },
    ],
  },
];

export function mountWithContextualSuggestions(template: CeeJsonObject): void {
  const editor = document.querySelector('cedar-embeddable-editor');
  if (!editor) return;
  const config: CeeConfig = {
    terminologyBaseUrl: 'https://terminology.metadatacenter.org/',
    contextualSuggestions: { rules },
  };
  editor.config = config;
  editor.templateObject = template;
}
```

A host that evaluates approved models in memory with its own logic may supply `provider` with
explicit `scopes` instead of `rules`:

```typescript
import type { CeeConfig, CeeContextualSuggestionProvider, CeeContextualProviderScope } from 'cedar-embeddable-editor';

const scopes: readonly CeeContextualProviderScope[] = [
  {
    binding: {
      templateId: 'https://example.org/templates/biosample-demo',
      templateVersion: '1.0.0',
    },
    targetPath: ['_cell_type'],
    allowedContextPaths: [['_tissue']],
  },
];

const provider: CeeContextualSuggestionProvider = (query, signal) => {
  if (signal.aborted) return null;
  const tissue = query.context.find((entry) => entry.path.join('/') === '_tissue');
  if (tissue?.iri !== 'http://purl.obolibrary.org/obo/UBERON_0002048') return null;
  return {
    model: { modelId: 'local-reference', modelVersion: '1.0.0', status: 'approved' },
    binding: { templateId: query.templateId, templateVersion: query.templateVersion ?? undefined },
    targetPath: query.targetPath,
    matchedContextPaths: [['_tissue']],
    support: 25,
    candidates: [{ iri: 'http://purl.obolibrary.org/obo/CL_0002063', score: 1, support: 25 }],
  };
};

export const providerConfig: CeeConfig = {
  terminologyBaseUrl: 'https://terminology.metadatacenter.org/',
  contextualSuggestions: { provider, scopes },
};
```

## Embedding a Single Field

The bundle registers a second element. `<cedar-embeddable-field>` renders one field
from its artifact. In editable mode it supplies the same bare control CEE uses,
so a host such as CED can place it in its own form.

With `config = { readOnlyMode: true }`, CEF owns the full presentation: label,
field type, description, constraints, choices, sources and declared defaults where
present. The type is named by the icon beside the label. A supplied value is shown
read-only. CEE uses the same field presentation, so preview hosts only need to supply
the artifact and their dialog shell.

Set `previewMode: true` with `readOnlyMode: true` when the host supplies the field name
in its own header. CEF then omits its header, and with it the type icon, while
retaining the description and value or specification. A host whose header leaves out
the type, such as the Workspace's preview, also sets `showFieldType: true`.
CEF then states the type above the description, with the icon its header would have
drawn (for example, `Paragraph`). A host whose header already shows the type, as CED's
field cards do, leaves it unset.

A field written on its own is not required, because only a template or an element
requires the field it places. A host that places the field as required sets
`required: true`. CEF then marks the field as CEE marks a required one, and reports an
empty value as missing unless `suppressEmptyFieldErrors` is set. Like every key, it
takes one assignment, so a change of requirement takes a new element. CEF refuses an
artifact that states a requirement or a recommendation itself, as both CEDAR model
libraries do.

Read-only controls have no placeholder text, and fields without constraints draw empty
boxes. Static fields show their content. A standalone page break is described without
creating pagination.

Designing a template is what this is for. An author giving a field a default value
needs somewhere to type it, and the box that collects one has to be the control the
field will actually have: a date picker for a date, a term lookup for a controlled
term, a bounded number box for a number.

```html
<cedar-embeddable-field></cedar-embeddable-field>

<script src="/assets/cedar-embeddable-editor.js"></script>
<script type="module">
  const artifact = await (await fetch('/assets/organism-field.json')).json();

  await customElements.whenDefined('cedar-embeddable-field');
  const field = document.querySelector('cedar-embeddable-field');

  field.config = { terminologyBaseUrl: 'https://terminology.metadatacenter.org/' };
  field.addEventListener('valueChange', (event) => console.log(event.detail.value));

  field.fieldObject = artifact;
</script>
```

A field artifact, not a field model. A host holding a `TemplateField` from the CEDAR
Model TypeScript Library — a designer that just built one, say — writes it out and
assigns the result rather than assigning the object.

Assigning the object costs nothing and looks as though it should work, which is why
this is worth stating. The element's copy of the model library sits inside the CEE
bundle and the host's sits inside its own, so the two hold different classes, and CEE
decides what a field is by identity: `field.cedarFieldType === CedarFieldType.TEXT`,
and `instanceof` in three dozen other places. Every one of those comparisons is false
for an instance built elsewhere, so the field renders as a default rather than
failing. A serialization also survives the two packages pinning different versions of
the model library, which shared objects would not. The editor's `templateObject`
takes an artifact for the same reason.

The value comes back as a discriminated union rather than as text, because the
distinctions are real ones a host has to make again the moment it writes the value
into an artifact: a number is a number, a term is an IRI with a label, and a checkbox
group holds a set.

```typescript
import type { CedarEmbeddableFieldChangeDetail, CedarEmbeddableFieldValue } from 'cedar-embeddable-editor';

declare function recordDefault(value: CedarEmbeddableFieldValue): void;

const field = document.querySelector('cedar-embeddable-field');

field?.addEventListener('valueChange', (event: CustomEvent<CedarEmbeddableFieldChangeDetail>) => {
  const { value, valid } = event.detail;
  if (valid) {
    recordDefault(value);
  }
});
```

`fieldObject` may be reassigned as often as a host likes, and each assignment builds
the control afresh — the field being designed changes type under its author's hand.
`config` takes one assignment, as the editor's does. A value of a kind the field
cannot hold is reported through `eventHandler` and ignored rather than coerced.
Malformed runtime payloads are also rejected, including assignments made before the
field arrives. Accepted values and artifacts are copied; host mutation after an
assignment does not change the editor. Getters and events return detached values.

A numeric value has the shape `{ kind: 'number', value: number | string }`.
Ordinary numbers remain numbers. When converting to a JavaScript number would lose
significant digits, exceed its range, or produce an integer outside its safe range,
CEF returns the exact numeric string instead:
`9007199254740993` and `0.1234567890123456789` retain every digit. Both forms may be
assigned back through `value`. Constraint validity remains a separate result.

Read-only mode guards user mutations in the controller, including late callbacks
and structural edits. Explicit host `value` assignments still work. Controlled-term
and external-authority searches cancel on a new query, a read-only transition, or
widget destruction; an old response cannot overwrite a newer query.

Requiredness and cardinality belong to a field's deployment inside a template, and
this element deploys nothing, so the value it acquires is single and is allowed to be
absent. That is what makes it usable for a default, which is optional by definition. A
field declaring its own default starts out holding it.

`readOnlyMode` is the presentation half of the same element: with a value it shows the
value, and with none it replaces the control with a statement of what the field will
accept, which is what the editor shows for a template nobody has filled in.

## Accessibility responsibilities

CEE's browser gates check its controls, reflow, text spacing and contrast in Chromium, Firefox and
WebKit. They do not certify a template's content or the page embedding it. The current criterion
assessment and manual protocols are in the
[frontend runbook](https://github.com/metadatacenter/cedar-development/blob/develop/ops/FRONTEND-RUNBOOK.md#accessibility-conformance).

A YouTube field embeds the standard player with a title from the field's label or name. CEE reduces
the supplied URL to its video ID; query parameters such as `cc_load_policy` are not forwarded.
Caption availability and accuracy therefore depend on the video. The iframe tests use a stub and
do not verify the real player's captions, description tracks or keyboard behavior.

Before publishing a template with media, its author must review the actual embedded content:

- For prerecorded audio-only or video-only content, provide an equivalent alternative. A static
  rich-text field can hold a transcript or a clearly named link to one.
- For prerecorded synchronized media, check accurate captions, including meaningful sounds and
  speaker identification. An automatic caption track needs review.
- Provide audio description or a complete media alternative for Level A. At Level AA, a text
  transcript alone does not satisfy audio description: the soundtrack must convey the necessary
  visual information, or a described version must be available and identified.
- For live synchronized media, verify live captions. CEE accepts YouTube `/live/` URLs, so live
  captions cannot be dismissed as inapplicable.

Use the [W3C media guidance](https://www.w3.org/WAI/media/av/) and verify playback, caption and
description controls from the keyboard in the deployed embed. A field description is ordinary
text below the player; it is not automatically a caption track or audio description. The default
rich-text sanitizer excludes audio, video and iframe elements. A host enabling
`trustTemplateRichText` accepts responsibility for reviewing the additional markup and media.

CEE currently has **no input-purpose configuration**. Text, email and phone controls use
`autocomplete="off"`; labels and field types do not declare whether an input asks for the current
user's personal details. Consequently, forms collecting information covered by WCAG 1.3.5 cannot
claim that criterion through CEE's current contract. Forms about specimens or other people are
outside that criterion's personal-information scope. Do not enable autofill indiscriminately or
infer personal purpose from a label: an explicit author/host declaration and scoped autocomplete
tokens are needed. See
[Identify Input Purpose](https://www.w3.org/WAI/WCAG22/Understanding/identify-input-purpose.html).

The host also owns document language, page title, navigation and real authentication. Verify native
browser zoom, integrated keyboard order and screen-reader announcements in the complete host
journey; a reduced viewport or a passing axe scan does not settle these.

## Building the Web Component

One command produces the single file an embedder loads. Do not concatenate named
Angular output files manually: their names, locations, and module structure change
when Angular changes builders.

Build the production application, then run the browser suite against the
single-file bundle it produced:

```shell
nvm use
npm run build:production
npm run test:visual:prebuilt
```

Use Node 24.22.1, which `.nvmrc`, `package.json` and CI all specify. The build and
tests use that same version, so the distribution is produced by the toolchain
that exercises it.

Once that exact bundle is green, stage the publishable npm directory from it:

```shell
npm run package:npm:prebuilt
```

For a release candidate, `npm run test:package` performs both operations in one command: it builds
and browser-tests the production bundle, then stages and verifies the package from those exact
tested bytes.

This copies the tested bytes to
`dist-npm/cedar-embeddable-editor/cedar-embeddable-editor.js`, refreshes its
version, README, changelog, and package lock, and records the bundle manifest.
The command fails if the browser bundle is stale or does not match its SHA-256
digest. `npm run check:npm-package` can repeat the byte-for-byte verification
before `npm pack` or `npm publish`.

## Testing

The complete test gate is available from the repository root:

```shell
npm run test:ci
```

It runs, in order:

1. `ng lint` over the sources and the ESLint configuration.
2. A type check of the application and the domain harness, with `strict` on
   throughout.
3. The unit tests, in Node under Vitest.
4. The headless domain harness with V8 coverage, and its per-directory coverage
   floors.
5. A production build, then the Playwright suite against that bundle, in a
   container: the full Chromium baseline at desktop and narrow viewport sizes,
   with functional and accessibility checks running in Chromium, Firefox and WebKit by default. The container
   is what makes a screenshot baseline mean the same thing on a laptop and on CI,
   so the pixel budget is zero — see `visual/run-in-container.sh`.
6. Staging the npm package from the bundle the suite just exercised, which
   checks the raw and gzip size budgets and verifies every staged byte against
   its source.

The domain corpora are checked into `harness/fixtures/`; running the tests does
not require `cedar-artifact-library` or `cedar-test-artifacts` checkouts.

`.github/workflows/test.yml` runs the same gate on every pull request and on
pushes to `main` and `develop`. Nothing is published from CI: releasing is a
separate, manual procedure.

### Auditing what ships

```shell
npm run audit:prod
```

Only runtime dependencies reach the file an embedder downloads, so this audit is
the one that describes the shipped artifact, and it is deliberately not part of
`test:ci` — it can fail on a disclosure rather than on a commit, which would
break an unrelated pull request its author cannot fix.

A root `npm audit` also reports on development tooling that is not shipped to an
embedder. **Never run `npm audit fix --force` here:** it can replace the declared
toolchain with incompatible major versions. Review and update affected
dependencies explicitly instead.

### First-time setup

The CEE resolves `cedar-model-typescript-library` from npmjs.org, so a sibling
checkout is not needed:

```shell
nvm use
npm ci
npm --prefix harness ci
```

The visual suite installs nothing here. It runs inside Playwright's own container,
which carries the browsers it drives, and installs its dependencies there against a
named volume — so it needs Docker running and no `playwright install` of its own.

The CEE uses Angular 22.2 and Node 24.22.1. `.nvmrc`, the package `engines` field and
CI specify the Node version.

The application bundle and the visual fixture generator each install the model
library directly from npmjs.org:

```json
"cedar-model-typescript-library": "<version>"
```

Keep the version in the root and `visual/` manifests, and both lockfiles, in
sync. The production bundle imports the root copy while the browser fixtures are
generated with the visual copy, so a mismatch means the tests and the artifact
are using different model contracts. The harness declares no separate copy; it
resolves the root installation.

### Focused test commands

Use these when working on one layer:

```shell
npm run test:unit:ci          # Vitest unit tests, one run
npm run test:unit:coverage    # unit tests with coverage report
npm run test:domain           # Vitest domain harness
npm run test:domain:coverage  # domain harness with coverage report
npm run test:bundle-size      # exact raw and gzip budgets for the shipped bundle
npm run test:visual           # production build, fixture preparation, Playwright
```

`npm test` runs the unit tests once, and `npm run test:watch` keeps them running
for interactive development. Use `npm run test:ci` for a complete verification.

The unit tests run in Node and do not use `TestBed` or Angular's JIT compiler.
Browser behavior belongs in the Playwright suite under `visual/`, which tests the
shipped bundle rather than the sources.

## Running the Standalone Application

The CEE also runs on its own, outside any host page, which shows a change to the
sources immediately in a browser.

### Clone the repository

Clone this repository onto a local directory of your choice:

```shell
git clone https://github.com/metadatacenter/cedar-embeddable-editor.git
```

### Edit configuration

Open the standalone application's configuration file, `src/app/app.component.dev.ts`.
This minimal configuration enables lookups through the public CEDAR services:

```typescript
import type { CeeConfig } from 'cedar-embeddable-editor';

const ceeConfig: CeeConfig = {
  terminologyBaseUrl: 'https://terminology.metadatacenter.org/',
  bridgeBaseUrl: 'https://bridge.metadatacenter.org/',
};
```

For a different CEDAR deployment, replace both URLs with its service URLs. See
the [configuration documentation](https://metadatacenter.readthedocs.io/en/latest/cedar-embeddable-editor/configuration/)
for all available settings.

### Build the project and start the server

1. Navigate to the CEE directory:

   ```shell
   cd <...>/<clone directory>/cedar-embeddable-editor/
   ```

2. Run these commands:

   ```shell
   npm install
   ng serve
   ```

3. In your browser, navigate to `http://localhost:4400/`. The app will
   automatically reload if you change any of the source files.

The host lifecycle matrix in
`src/app/modules/shared/components/wrapper-lifecycle-matrix.spec.ts` crosses three input
arrival orders, host mutation, one or two simultaneous numeric/lookup wrapper pairs,
ordinary/large-integer/precise-decimal values, initial/late/no read-only state,
and superseded lookup success/error/completion (324 cases). It runs in `npm test`
with real wrappers, artifact coordination, controllers and lookup streams; rendering
and HTTP are substituted. The Angular coordinator suite separately verifies rendered
controls, simultaneous wrappers, host events and malformed assignments.

### Coordinated host build

The package also includes `integration.mjs`, an AOT-compiled ES module with host fonts and external
Angular, RxJS, translation and model dependencies. It is an input to a coordinated Angular application
build, not a script to load directly in a browser. `integration-manifest.json` records its digest and
exact runtime versions (including the model content digest); the host must verify those identities
before combining components. The Template Designer demonstrates this build.

The default package entry, standalone script, host-fonts script and public element APIs are unchanged.
Standalone consumers do not need to install Angular or change their embedding code.
