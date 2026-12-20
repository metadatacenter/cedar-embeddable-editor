import { ModelDrafts } from 'cedar-model-typescript-library';
/**
 * Which findings a form carried into an edited template may keep, and how a finding it may
 * not keep is repaired.
 *
 * `CarriedAnswerValidation` records the findings the reader's old form and a fresh form of
 * the new template already hold, each on the node it names. The carrying passes that
 * evidence to the nodes it builds, and any other finding is unexpected. The carried-answer
 * suites exercise this through whole template edits. These ask it directly about the
 * addresses a report can name, the evidence a copy keeps, and each repair it makes.
 */
import { describe, expect, it } from 'vitest';
import { InstanceDataContainer, InstanceDataStringAtom } from 'cedar-model-typescript-library';
import { ChildSpec, Reader, templateJson } from '@cee/util/carried-answers.testing';
import { CarriedAnswerValidation } from '@cee/util/carried-answer-validation';
import type { CarriedForm } from '@cee/util/carried-answers';
import { deepClone } from '@cee/util/deep-value';
import { InstanceValueNode } from '@cee/util/instance-value-node';
import type { CedarTemplate } from '@cee/models/template/cedar-template.model';
import type { DataQualityReport } from '@cee/models/data-quality-report.model';
import type { InstanceNode, InstanceObject } from '@cee/models/instance-node.model';
import { ValidationCode, ValidationProblem } from '@cee/validation/validation-problem.model';

const reading = (children: readonly ChildSpec[]): Reader => new Reader().open(templateJson(children));

const formOf = (reader: Reader): CarriedForm => ({
  template: reader.coordinator.state.dataContext.templateRepresentation as CedarTemplate,
  instance: reader.coordinator.state.dataContext.instanceFullData!,
});

const rootOf = (form: CarriedForm): InstanceObject => form.instance.dataContainer;

const builderOf = (reader: Reader) => reader.coordinator.state.handlerContext.dataObjectBuilderService;

const finding = (path: string[], code: string, occurrences: number[] = []): ValidationProblem =>
  new ValidationProblem(path, path[path.length - 1], null, code, '', null, occurrences);

const report = (...problems: ValidationProblem[]): DataQualityReport => ({ problems }) as unknown as DataQualityReport;

const literals = (node: InstanceNode | undefined): Array<ReturnType<typeof InstanceValueNode.literal>> =>
  (node as InstanceNode[]).map((entry) => InstanceValueNode.literal(entry));

/** Evidence recorded from a fresh form's report only, as the carrying's second form. */
const freshEvidence = (form: CarriedForm, ...problems: ValidationProblem[]): CarriedAnswerValidation =>
  new CarriedAnswerValidation(form, null, form, report(...problems));

describe('the findings a fresh form already holds', () => {
  const form = () => formOf(reading([{ kind: 'text', key: 'title' }]));

  it('allows a finding the fresh form holds, on the node it names', () => {
    const next = form();
    const short = finding(['title'], ValidationCode.minLength);
    expect(freshEvidence(next, short).unexpected(next, report(short))).toEqual([]);
  });

  it('allows only the code recorded, not another finding on the same node', () => {
    const next = form();
    const long = finding(['title'], ValidationCode.maxLength);
    const validation = freshEvidence(next, finding(['title'], ValidationCode.minLength));
    expect(validation.unexpected(next, report(long))).toEqual([long]);
  });

  it('records nothing from an absent report, and finds nothing unexpected in one', () => {
    const next = form();
    const validation = new CarriedAnswerValidation(next, null, next, null);
    expect(validation.unexpected(next, null)).toEqual([]);
  });

  it('ignores completeness findings, which a carried form may always hold', () => {
    const next = form();
    const missing = finding(['title'], ValidationCode.required);
    expect(new CarriedAnswerValidation(next, null, next, null).unexpected(next, report(missing))).toEqual([]);
  });
});

describe('the addresses a finding can name', () => {
  it('treats a finding at a key the template does not declare as unexpected, recorded or not', () => {
    const next = formOf(reading([{ kind: 'text', key: 'title' }]));
    rootOf(next).setValue('ghost', new InstanceDataStringAtom('x'));
    const stray = finding(['ghost'], ValidationCode.minLength);
    expect(freshEvidence(next, stray).unexpected(next, report(stray))).toEqual([stray]);
  });

  it('treats a finding at a field the instance does not hold as unexpected', () => {
    const next = formOf(reading([{ kind: 'text', key: 'title' }]));
    rootOf(next).removeValue('title');
    const absent = finding(['title'], ValidationCode.minLength);
    expect(freshEvidence(next, absent).unexpected(next, report(absent))).toEqual([absent]);
  });

  it('keeps the evidence of each entry of a list to that entry', () => {
    const reader = reading([{ kind: 'text', key: 'names', multi: true, min: 2 }]);
    const next = formOf(reader);
    const validation = freshEvidence(next, finding(['names'], ValidationCode.minLength, [1]));
    const first = finding(['names'], ValidationCode.minLength, [0]);
    const second = finding(['names'], ValidationCode.minLength, [1]);
    expect(validation.unexpected(next, report(first, second))).toEqual([first]);
  });

  it('finds no node past the last entry of a list, and so repairs nothing there', () => {
    const reader = reading([{ kind: 'text', key: 'names', multi: true, min: 2 }]);
    const next = formOf(reader);
    const past = finding(['names'], ValidationCode.minLength, [5]);
    expect(freshEvidence(next, past).unexpected(next, report(past))).toEqual([past]);
    expect(freshEvidence(next).repair(next, past, builderOf(reader))).toBe(false);
    expect((rootOf(next).values['names'] as InstanceNode[]).length).toBe(2);
  });

  it('finds no node inside a single element that holds a list', () => {
    const next = formOf(reading([{ key: 'person', element: [{ kind: 'text', key: 'name' }] }]));
    rootOf(next).setValue('person', [rootOf(next).values['person']]);
    const inside = finding(['person', 'name'], ValidationCode.minLength, [0]);
    expect(freshEvidence(next, inside).unexpected(next, report(inside))).toEqual([inside]);
  });
});

describe('evidence a copy of a fresh node keeps', () => {
  it('passes the evidence of a field inside an element to the copy of the element', () => {
    const next = formOf(reading([{ key: 'person', element: [{ kind: 'text', key: 'name' }] }]));
    const short = finding(['person', 'name'], ValidationCode.minLength);
    const validation = freshEvidence(next, short);
    const original = rootOf(next).values['person'];
    const copy = deepClone(original);
    validation.copyFresh(original, copy);
    rootOf(next).setValue('person', copy);
    expect(validation.unexpected(next, report(short))).toEqual([]);
  });

  it('passes the evidence of each entry of a list to the same entry of its copy', () => {
    const next = formOf(reading([{ kind: 'text', key: 'names', multi: true, min: 2 }]));
    const second = finding(['names'], ValidationCode.minLength, [1]);
    const validation = freshEvidence(next, second);
    const original = rootOf(next).values['names'];
    const copy = deepClone(original);
    validation.copyFresh(original, copy);
    rootOf(next).setValue('names', copy);
    expect(validation.unexpected(next, report(second))).toEqual([]);
  });

  it('passes only the list’s own evidence when asked not to descend', () => {
    const next = formOf(reading([{ kind: 'text', key: 'names', multi: true, min: 2 }]));
    const second = finding(['names'], ValidationCode.minLength, [1]);
    const tooMany = finding(['names'], ValidationCode.maxItems);
    const validation = freshEvidence(next, second, tooMany);
    const original = rootOf(next).values['names'];
    const copy = deepClone(original);
    validation.copyFresh(original, copy, false);
    rootOf(next).setValue('names', copy);
    expect(validation.unexpected(next, report(second, tooMany))).toEqual([second]);
  });

  it('copies into a shorter list without failing on the entries it lacks', () => {
    const next = formOf(reading([{ kind: 'text', key: 'names', multi: true, min: 3 }]));
    const third = finding(['names'], ValidationCode.minLength, [2]);
    const validation = freshEvidence(next, third);
    const original = rootOf(next).values['names'] as InstanceNode[];
    expect(() => validation.copyFresh(original, deepClone(original).slice(0, 2))).not.toThrow();
  });

  it('copies into an element that lacks one of the fields without failing', () => {
    const next = formOf(reading([{ key: 'person', element: [{ kind: 'text', key: 'name' }] }]));
    const validation = freshEvidence(next, finding(['person', 'name'], ValidationCode.minLength));
    const original = rootOf(next).values['person'] as InstanceObject;
    const copy = deepClone(original);
    copy.removeValue('name');
    expect(() => validation.copyFresh(original, copy)).not.toThrow();
  });
});

describe('repairing a finding the carrying caused', () => {
  const validation = (form: CarriedForm) => new CarriedAnswerValidation(form, null, form, null);

  it('refuses a finding whose address names nothing', () => {
    const reader = reading([{ kind: 'text', key: 'title' }]);
    const form = formOf(reader);
    expect(validation(form).repair(form, finding(['gone'], ValidationCode.minLength), builderOf(reader))).toBe(false);
  });

  it('refuses a template defect outside any element entry it could remove', () => {
    const reader = reading([{ kind: 'text', key: 'title' }]);
    const form = formOf(reader);
    const defect = finding(['title'], ValidationCode.templateConstraint);
    expect(validation(form).repair(form, defect, builderOf(reader))).toBe(false);
  });

  it('refuses a finding about an element, which has no value to replace', () => {
    const reader = reading([{ key: 'people', multi: true, min: 2, element: [{ kind: 'text', key: 'name' }] }]);
    const form = formOf(reader);
    const few = finding(['people'], ValidationCode.minItems);
    expect(validation(form).repair(form, few, builderOf(reader))).toBe(false);
    expect((rootOf(form).values['people'] as InstanceNode[]).length).toBe(2);
  });

  it('replaces a value with the default, whose pattern is still being checked', () => {
    const reader = reading([{ kind: 'text', key: 'code', regex: '^a[b-d]{3}$', minLength: 3, default: 'abcd' }]);
    reader.type(['code'], 'zz');
    const form = formOf(reader);
    expect(validation(form).repair(form, finding(['code'], ValidationCode.minLength), builderOf(reader))).toBe(true);
    expect(reader.value(['code'])).toBe('abcd');
  });

  it('empties a value rather than restore a default the field refuses as structurally wrong', () => {
    const reader = reading([{ kind: 'numeric', key: 'count', numberType: 'xsd:int', maxValue: 10, default: '1.5' }]);
    reader.type(['count'], '20');
    const form = formOf(reader);
    expect(validation(form).repair(form, finding(['count'], ValidationCode.maxValue), builderOf(reader))).toBe(true);
    expect(reader.value(['count'])).toBeNull();
  });

  it('reports no repair where the field already holds what a repair would write', () => {
    const reader = reading([{ kind: 'text', key: 'title', minLength: 3 }]);
    const form = formOf(reader);
    const before = rootOf(form).values['title'];
    expect(validation(form).repair(form, finding(['title'], ValidationCode.minLength), builderOf(reader))).toBe(false);
    expect(rootOf(form).values['title']).toBe(before);
  });

  it('cuts a list past its maximum back to the maximum', () => {
    const reader = reading([{ kind: 'text', key: 'names', multi: true, max: 2 }]);
    const form = formOf(reader);
    rootOf(form).setValue(
      'names',
      ['a', 'b', 'c'].map((name) => new InstanceDataStringAtom(name)),
    );
    expect(validation(form).repair(form, finding(['names'], ValidationCode.maxItems), builderOf(reader))).toBe(true);
    expect(literals(rootOf(form).values['names'])).toEqual(['a', 'b']);
  });

  it('removes each selection the field does not offer, and only those', () => {
    const reader = reading([{ kind: 'checkbox', key: 'colours', options: ['red', 'green'] }]);
    const form = formOf(reader);
    rootOf(form).setValue('colours', [
      new InstanceDataStringAtom('blue'),
      new InstanceDataStringAtom('red'),
      new InstanceDataStringAtom('teal'),
    ]);
    const stray = finding(['colours'], ValidationCode.choiceMembership);
    expect(validation(form).repair(form, stray, builderOf(reader))).toBe(true);
    expect(literals(rootOf(form).values['colours'])).toEqual(['red']);
  });

  it('removes an entry a repair would leave empty while the list keeps its minimum', () => {
    const reader = reading([{ kind: 'text', key: 'names', multi: true, min: 1, minLength: 3 }]);
    reader.type(['names', 0], 'abc').add(['names']).type(['names', 1], 'x');
    const form = formOf(reader);
    const short = finding(['names'], ValidationCode.minLength, [1]);
    expect(validation(form).repair(form, short, builderOf(reader))).toBe(true);
    expect(literals(rootOf(form).values['names'])).toEqual(['abc']);
  });

  it('empties the entry instead of removing it where the list is at its minimum', () => {
    const reader = reading([{ kind: 'text', key: 'names', multi: true, min: 1, minLength: 3 }]);
    reader.type(['names', 0], 'x');
    const form = formOf(reader);
    const short = finding(['names'], ValidationCode.minLength, [0]);
    expect(validation(form).repair(form, short, builderOf(reader))).toBe(true);
    expect(literals(rootOf(form).values['names'])).toEqual([null]);
  });

  it('replaces only the entry the finding names, though another breaks the same rule', () => {
    const reader = reading([{ kind: 'text', key: 'names', multi: true, minLength: 3 }]);
    const form = formOf(reader);
    rootOf(form).setValue('names', [new InstanceDataStringAtom('x'), new InstanceDataStringAtom('y')]);
    const short = finding(['names'], ValidationCode.minLength, [1]);
    expect(validation(form).repair(form, short, builderOf(reader))).toBe(true);
    expect(literals(rootOf(form).values['names'])).toEqual(['x']);
  });

  it('restores the default of the first entry rather than remove it', () => {
    const reader = reading([{ kind: 'text', key: 'names', multi: true, min: 2, minLength: 3, default: 'abcd' }]);
    const form = formOf(reader);
    rootOf(form).setValue(
      'names',
      ['x', 'abc', 'abc'].map((name) => new InstanceDataStringAtom(name)),
    );
    const short = finding(['names'], ValidationCode.minLength, [0]);
    expect(validation(form).repair(form, short, builderOf(reader))).toBe(true);
    expect(literals(rootOf(form).values['names'])).toEqual(['abcd', 'abc', 'abc']);
  });

  it('leaves a selection alone that is wrong for another reason than the finding names', () => {
    const reader = reading([{ kind: 'checkbox', key: 'colours', options: ['red', 'green'] }]);
    const form = formOf(reader);
    const misplaced = ModelDrafts.create(() => new InstanceDataContainer());
    rootOf(form).setValue('colours', [
      misplaced,
      new InstanceDataStringAtom('blue'),
      new InstanceDataStringAtom('red'),
    ]);
    const stray = finding(['colours'], ValidationCode.choiceMembership);
    expect(validation(form).repair(form, stray, builderOf(reader))).toBe(true);
    const held = rootOf(form).values['colours'] as InstanceNode[];
    expect(held[0]).toBe(misplaced);
    expect(literals(held.slice(1))).toEqual(['red']);
  });

  it('reports no repair where the entry already holds what a repair would write', () => {
    const reader = reading([{ kind: 'text', key: 'names', multi: true, min: 1, minLength: 3 }]);
    const form = formOf(reader);
    const short = finding(['names'], ValidationCode.minLength, [0]);
    expect(validation(form).repair(form, short, builderOf(reader))).toBe(false);
    expect(literals(rootOf(form).values['names'])).toEqual([null]);
  });
});
