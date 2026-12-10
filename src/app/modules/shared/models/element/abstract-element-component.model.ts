import { CedarComponent } from '../component/cedar-component.model';
import { ElementComponent } from '../component/element-component.model';
import { LabelInfo } from '../info/label-info.model';

export abstract class AbstractElementComponent implements ElementComponent {
  className = 'AbstractElementComponent';
  name = '';
  path: string[] = [];
  propertyIri: string | null = null;
  children: CedarComponent[] = [];
  labelInfo: LabelInfo = new LabelInfo();
  hidden = false;

  /**
   * The template said `_ui.hidden`, which is permanent.
   *
   * Distinct from `hidden`, which the read-only viewer also writes when a field
   * is empty. One boolean cannot carry both: a template-hidden field holding a
   * value would be un-hidden the moment the empty-field pass ran over it.
   */
  hiddenInTemplate = false;

  /**
   * The property IRI of each child, which is what a CEDAR instance's `@context`
   * block is made of.
   *
   * A name-to-IRI map, and now declared as one. It said `InstanceObject` while a
   * container was a bag of instance nodes, so the builder could write it
   * straight into the tree as the block itself. The block is the writer's to
   * emit; these go on the container as `setIri`.
   */
  contextEntries: Record<string, string> = {};
  private childIndex: Map<string, CedarComponent> | null = null;
  private childIndexSource: CedarComponent[] | null = null;
  private childIndexLength = -1;

  getChildByName(childName: string): CedarComponent | null {
    if (
      this.childIndex === null ||
      this.childIndexSource !== this.children ||
      this.childIndexLength !== this.children.length
    ) {
      const index = new Map<string, CedarComponent>();
      for (const child of this.children) {
        if (!index.has(child.name)) {
          index.set(child.name, child);
        }
      }
      this.childIndex = index;
      this.childIndexSource = this.children;
      this.childIndexLength = this.children.length;
    }
    const found = this.childIndex.get(childName);
    if (found && found.name === childName) {
      return found;
    }
    // Fallback if a caller mutated a child's name or replaced an entry in-place without changing length.
    for (const child of this.children) {
      if (child.name === childName) {
        this.childIndex.set(childName, child);
        return child;
      }
    }
    return null;
  }

  abstract isMulti(): boolean;
  abstract isMultiPage(): boolean;
}
