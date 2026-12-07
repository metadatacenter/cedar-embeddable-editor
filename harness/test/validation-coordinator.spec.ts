/**
 * The two decisions `ValidationCoordinator.validate` makes after the report is built.
 *
 * The first: a report built before a document exists must not advertise a valid,
 * saveable instance, whichever half of the document is missing. The second: an
 * instance belongs to a different template only when both the template and the
 * instance name one and the two names differ.
 */
import { describe, expect, it } from 'vitest';
import { DataContext } from '@cee/util/data-context';
import { HandlerContext } from '@cee/util/handler-context';
import { FIELD_KINDS } from '../src/axes';
import { buildTemplate } from '../src/generate';
import { CeeDriver, RecordingMessageHandler } from '../src/driver';
import { instanceWith, literalValue } from '../src/values';

const TEXT = FIELD_KINDS.find((kind) => kind.key === 'text')!;

describe('a report built before a document exists', () => {
  it('is neither valid nor saveable when no template has been set', () => {
    const data = new DataContext();
    new HandlerContext(data, new RecordingMessageHandler()).validation.validate();

    expect(data.dataQualityReport).toMatchObject({ isValid: false, structurallyValid: false, canSave: false });
  });

  it('is neither valid nor saveable when the template has no instance beside it', () => {
    const driver = new CeeDriver(buildTemplate({ name: 'vc_no_instance', children: [{ kind: TEXT, name: 'f' }] }));
    driver.dataContext.instanceFullData = null;
    driver.handlerContext.validation.validate();

    expect(driver.dataContext.dataQualityReport).toMatchObject({
      isValid: false,
      structurallyValid: false,
      canSave: false,
    });
  });
});

describe('an instance of another template', () => {
  it('is reported when the instance names a template other than the one loaded', () => {
    const template = buildTemplate({ name: 'vc_mismatch', children: [{ kind: TEXT, name: 'f' }] });
    const driver = new CeeDriver(template, {
      instance: instanceWith('https://repo.metadatacenter.org/templates/another', { _f: literalValue('x') }),
    });

    expect(driver.qualityReport.problems.map((problem: { code: string }) => problem.code)).toContain(
      'templateMismatch',
    );
  });

  it('is not reported against a template that names itself nowhere', () => {
    const template = buildTemplate({ name: 'vc_unsaved', children: [{ kind: TEXT, name: 'f' }] }) as Record<
      string,
      unknown
    >;
    delete template['@id'];
    const driver = new CeeDriver(template, {
      instance: instanceWith('https://repo.metadatacenter.org/templates/another', { _f: literalValue('x') }),
    });
    expect(driver.representation.isBasedOn).toBeNull();
    expect(driver.instance.schema_isBasedOn.getValue()).toBe('https://repo.metadatacenter.org/templates/another');

    expect(driver.qualityReport.problems.map((problem: { code: string }) => problem.code)).not.toContain(
      'templateMismatch',
    );
  });

  it('reports missingTemplateIdentifier and marks the instance unsaveable and invalid when no schema:isBasedOn is present', () => {
    const template = buildTemplate({ name: 'vc_unsaved_no_instance', children: [{ kind: TEXT, name: 'f' }] }) as Record<
      string,
      unknown
    >;
    delete template['@id'];
    const driver = new CeeDriver(template);
    expect(driver.representation.isBasedOn).toBeNull();
    expect(driver.instance.schema_isBasedOn.getValue()).toBeNull();
    expect(driver.qualityReport.structurallyValid).toBe(false);
    expect(driver.qualityReport.canSave).toBe(false);
    expect(driver.qualityReport.isValid).toBe(false);
    expect(driver.qualityReport.problems).toContainEqual(
      expect.objectContaining({
        code: 'missingTemplateIdentifier',
        path: [],
        category: 'structural',
        blocksSave: true,
        severity: 'error',
      }),
    );
  });
});
