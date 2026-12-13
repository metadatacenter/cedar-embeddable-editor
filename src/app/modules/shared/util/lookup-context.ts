import type { FieldComponent } from '../models/component/field-component.model';
import type { HandlerContext } from './handler-context';

interface LookupQuery {
  query: string | null;
  scope: number;
  revision: number;
}

/** Retire answers on typing, before the debounce. A same-field model assignment
 * advances the revision and can keep the list for a second pick. */
export function retireOptions(previous: LookupQuery, next: LookupQuery): boolean {
  return previous.scope !== next.scope || (previous.revision === next.revision && previous.query !== next.query);
}

/** A suggestion list belongs to one template field and its current occurrence.
 * Value edits in that same place may keep the list for another selection. */
export class LookupContext {
  private context: HandlerContext | undefined;
  private field: FieldComponent | undefined;
  private location: string | undefined;

  changed(context: HandlerContext | undefined, field: FieldComponent | undefined): boolean {
    const location = JSON.stringify(
      field?.path?.map(
        (_, index) =>
          context?.multiInstanceObjectService?.getDataPathNode(field.path.slice(0, index + 1))?.currentIndex ?? null,
      ) ?? [],
    );
    const changed = this.context !== context || this.field !== field || this.location !== location;
    this.context = context;
    this.field = field;
    this.location = location;
    return changed;
  }
}
