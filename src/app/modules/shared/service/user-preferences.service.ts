import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import {
  indexInputPurposeRules,
  isPurposeCompatibleWithInputType,
  resolveInputPurpose,
  type NormalizedInputPurposeRule,
} from '../a11y/input-purpose';
import type { FieldComponent } from '../models/component/field-component.model';
import type { HandlerContext } from '../util/handler-context';

@Injectable({
  providedIn: 'root',
})
export class UserPreferencesService {
  /** Preview hosts keep empty trial fields quiet without changing validation. */
  suppressEmptyFieldErrors = false;
  private _readOnlyMode = new BehaviorSubject<boolean>(false);
  private _inputPurposeRevision = new BehaviorSubject<number>(0);
  private rulesByPath: ReadonlyMap<string, readonly NormalizedInputPurposeRule[]> = new Map();
  private fieldInputPurpose: string | null = null;

  readonly readOnlyMode$ = this._readOnlyMode.asObservable();
  readonly inputPurposesChanged$ = this._inputPurposeRevision.asObservable();

  setReadOnlyMode(value: boolean): void {
    this._readOnlyMode.next(value);
  }

  setInputPurposes(rules: readonly NormalizedInputPurposeRule[]): void {
    this.rulesByPath = indexInputPurposeRules(rules);
    this._inputPurposeRevision.next(this._inputPurposeRevision.value + 1);
  }

  setFieldInputPurpose(token: string | null): void {
    this.fieldInputPurpose = token;
    this._inputPurposeRevision.next(this._inputPurposeRevision.value + 1);
  }

  resolveAutocomplete(component: FieldComponent, handlerContext?: HandlerContext): string {
    if (this._readOnlyMode.value || handlerContext?.readOnlyMode) {
      return 'off';
    }
    if (this.fieldInputPurpose !== null) {
      return isPurposeCompatibleWithInputType(this.fieldInputPurpose, component.basicInfo.inputType)
        ? this.fieldInputPurpose
        : 'off';
    }
    return resolveInputPurpose(this.rulesByPath, component, handlerContext);
  }
}
