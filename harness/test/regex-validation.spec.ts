import { afterEach, describe, expect, it, vi } from 'vitest';
import { Observable } from 'rxjs';
import { CedarBuilders, RegexChecks, RegexPolicy } from 'cedar-model-typescript-library';
import { FIELD_KINDS, FieldKind } from '../src/axes';
import { carriedValue } from '@cee/util/carried-value';
import { FieldComponent } from '@cee/models/component/field-component.model';
import { CedarValidators } from '@cee/validation/cedar-validators';
import { ValidationProblem } from '@cee/validation/validation-problem.model';
import { CeeDriver } from '../src/driver';
import { buildTemplate } from '../src/generate';

const patternField = (regex: string): FieldKind => ({
  ...FIELD_KINDS.find((kind) => kind.key === 'text')!,
  make: () => CedarBuilders.textFieldBuilder(),
  configure: (builder) => (regex ? builder.withRegex(regex) : builder),
});
const editor = (regex: string) => {
  const kind = patternField(regex);
  return { kind, driver: new CeeDriver(buildTemplate({ name: 'Patterns', children: [{ kind, name: 'f' }] })) };
};
afterEach(() => vi.restoreAllMocks());

describe('bounded pattern validation', () => {
  it('reports pending separately, resolves the whole value, and notifies without a mutation', async () => {
    const { driver, kind } = editor('[A-Z]+');
    const validated = vi.fn();
    const edited = vi.fn();
    driver.handlerContext.setValidationListener(validated);
    driver.handlerContext.setMutationListener(edited);
    driver.setValue(['_f'], kind, 'aABC');
    expect(driver.qualityReport.pendingValidation).toBe(true);
    expect(driver.qualityReport.isValid).toBe(false);
    expect(driver.qualityReport.problems).toEqual([]);
    const mutations = edited.mock.calls.length;
    await driver.settled();
    expect(driver.qualityReport.problems.map((problem: ValidationProblem) => problem.code)).toEqual(['regex']);
    expect(driver.qualityReport.pendingValidation).toBeUndefined();
    expect(validated).toHaveBeenCalled();
    expect(edited).toHaveBeenCalledTimes(mutations);
    driver.setValue(['_f'], kind, 'ABC');
    await driver.settled();
    expect(driver.qualityReport.isValid).toBe(true);
  });

  it('bounds a pathological pattern and recovers on a newer value without losing either input', async () => {
    const { driver, kind } = editor('(a+)+');
    const value = 'a'.repeat(80) + '!';
    driver.setValue(['_f'], kind, value);
    await driver.settled();
    expect(driver.qualityReport.problems).toContainEqual(expect.objectContaining({ code: 'regexEvaluation' }));
    expect(driver.emitted._f).toMatchObject({ '@value': value });
    driver.setValue(['_f'], kind, 'aa');
    await driver.settled();
    expect(driver.qualityReport.isValid).toBe(true);
    expect(driver.emitted._f).toMatchObject({ '@value': 'aa' });
  });

  it('cancels obsolete values and does not report a stale mismatch', async () => {
    const { driver, kind } = editor('[A-Z]+');
    driver.setValue(['_f'], kind, 'wrong');
    driver.setValue(['_f'], kind, 'RIGHT');
    await driver.settled();
    expect(driver.qualityReport.isValid).toBe(true);
    expect(driver.qualityReport.problems).toEqual([]);
  });

  it('fails closed when a check could not run and retains the entered answer', async () => {
    vi.spyOn(RegexPolicy.prototype, 'evaluate').mockResolvedValue('unavailable');
    const { driver, kind } = editor('[A-Z]+');
    driver.setValue(['_f'], kind, 'ABC');
    await driver.settled();
    expect(driver.qualityReport.isValid).toBe(false);
    expect(driver.qualityReport.problems).toContainEqual(expect.objectContaining({ code: 'regexEvaluation' }));
    expect(driver.emitted._f).toMatchObject({ '@value': 'ABC' });
  });

  it('retains an answer when a completed worker failure is available during carrying', async () => {
    const before = editor('');
    const after = editor('(a+)+');
    before.driver.setValue(['_f'], before.kind, 'a'.repeat(80) + '!');
    const source = before.driver.findOrThrow(['_f']) as FieldComponent;
    const target = after.driver.findOrThrow(['_f']) as FieldComponent;
    const answer = before.driver.handlerContext.getCurrentValueNode(source)!;
    const result = await RegexChecks.validate(() => carriedValue(source, target, answer));
    expect(result).toEqual(answer);
    expect(result).not.toBe(answer);
  });

  it('disposal cancels completion notifications', async () => {
    const { driver, kind } = editor('(a+)+');
    const completed = vi.fn();
    driver.handlerContext.setValidationListener(completed);
    driver.setValue(['_f'], kind, 'a'.repeat(80) + '!');
    driver.handlerContext.validation.dispose();
    await driver.settled();
    expect(completed).not.toHaveBeenCalled();
  });
});

describe('the pattern check a widget waits for', () => {
  type Validated = Parameters<ReturnType<typeof CedarValidators.forComponent>>[0];
  type Lifetime = NonNullable<Parameters<typeof CedarValidators.regexForComponent>[2]>;
  const componentWith = (regex: string) => editor(regex).driver.findOrThrow(['_f']) as FieldComponent;

  /** Run the check on one value and keep everything it tells Angular. */
  const start = (value: string, lifetime?: Lifetime) => {
    const changed = vi.fn();
    const validate = CedarValidators.regexForComponent(componentWith('[A-Z]+'), changed, lifetime);
    if (validate === null) throw new Error('A field with a pattern has a pattern check.');
    const answers: unknown[] = [];
    const completed = vi.fn();
    const result = validate({ value } as Validated) as Observable<unknown>;
    const subscription = result.subscribe({ next: (answer) => answers.push(answer), complete: completed });
    return { answers, changed, completed, subscription };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

  it('is absent from a field with no pattern', () => {
    expect(CedarValidators.regexForComponent(componentWith(''))).toBeNull();
  });

  it('answers once, when the verdict is in, and says so', async () => {
    const check = start('lower');
    expect(check.answers).toEqual([]);
    expect(check.changed).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(check.completed).toHaveBeenCalledOnce());
    expect(check.answers).toEqual([expect.objectContaining({ regex: expect.anything() })]);
    expect(check.changed).toHaveBeenCalledOnce();

    const accepted = start('UPPER');
    await vi.waitFor(() => expect(accepted.completed).toHaveBeenCalledOnce());
    expect(accepted.answers).toEqual([null]);
  });

  it('answers nothing after the value it was checking has changed', async () => {
    const check = start('lower');
    check.subscription.unsubscribe();
    await settle();
    expect(check.answers).toEqual([]);
    expect(check.changed).not.toHaveBeenCalled();
  });

  it('ends without an answer when its widget is destroyed, and lets go of the widget otherwise', async () => {
    let destroy = () => {};
    const unregister = vi.fn();
    const lifetime = {
      onDestroy: (callback: () => void) => {
        destroy = callback;
        return unregister;
      },
    } as unknown as Lifetime;
    const destroyed = start('lower', lifetime);
    destroy();
    expect(destroyed.completed).toHaveBeenCalledOnce();
    await settle();
    expect(destroyed.answers).toEqual([]);
    expect(destroyed.changed).not.toHaveBeenCalled();

    unregister.mockClear();
    const finished = start('lower', lifetime);
    await vi.waitFor(() => expect(finished.completed).toHaveBeenCalledOnce());
    expect(unregister).toHaveBeenCalledOnce();
  });
});

describe('a pattern whose own check could not run', () => {
  const component = () => editor('[A-Z]+').driver.findOrThrow(['_f']) as FieldComponent;
  type Validated = Parameters<ReturnType<typeof CedarValidators.forComponent>>[0];
  const codes = (value: string, verdict: ReturnType<typeof RegexChecks.inspect>) => {
    vi.spyOn(RegexChecks, 'inspect').mockImplementation((_pattern, checked) =>
      checked === null || checked === undefined ? 'unavailable' : verdict,
    );
    const errors = CedarValidators.forComponent(component())({ value } as Validated);
    return errors === null ? null : Object.keys(errors);
  };
  afterEach(() => vi.restoreAllMocks());

  it('is not reported once the value has a definite verdict', () => {
    expect(codes('ABC', 'match')).toBeNull();
    expect(codes('abc', 'mismatch')).toEqual(['regex', 'pattern']);
  });

  it('is reported while the value has none, or while there is no value', () => {
    expect(codes('ABC', 'pending')).toEqual(['regexEvaluation']);
    expect(codes('ABC', 'unavailable')).toEqual(['regexEvaluation']);
    expect(codes('', 'match')).toEqual(['regexEvaluation']);
  });
});
