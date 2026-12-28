import { Component, inject, Input, ViewEncapsulation, ChangeDetectionStrategy } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { ComponentDataService } from '../../../shared/service/component-data.service';
import { CedarUIDirective } from '../../../shared/models/ui/cedar-ui-component.model';
import { ActiveComponentRegistryService } from '../../../shared/service/active-component-registry.service';
import { HandlerContext } from '../../../shared/util/handler-context';
import { StaticFieldComponent } from '../../../shared/models/static/static-field-component.model';
import { resolveStaticImageView, StaticImageView } from './static-image-view';
import { resolveStaticImageSize, StaticImageSize } from './static-image-size';

@Component({
  selector: 'app-cedar-static-image',
  templateUrl: './cedar-static-image.component.html',
  styleUrls: ['./cedar-static-image.component.scss'],
  encapsulation: ViewEncapsulation.Emulated,
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class CedarStaticImageComponent extends CedarUIDirective {
  component!: StaticFieldComponent;
  @Input({ required: true }) handlerContext!: HandlerContext;

  // The state before a field is set is not "neither", which the union forbids and
  // was what this held: it is the same as a field with no URL, which
  // `staticImageView` already has an answer for. Nothing renders it either way —
  // `componentToRender` runs before the first change detection.
  view: StaticImageView = { src: null, error: { key: 'StaticContent.ImageNoUrl' } };
  /**
   * What `_ui._size` asked for, or nulls. Null means the attribute is left off
   * and the image renders at its own size — see `resolveStaticImageSize`.
   */
  size: StaticImageSize = { width: null, height: null };
  private readonly translateService = inject(TranslateService, { optional: true });
  private loadFailed = false;

  constructor(
    public cds: ComponentDataService,
    private activeComponentRegistry: ActiveComponentRegistryService,
  ) {
    super();
  }

  @Input({ required: true }) set componentToRender(componentToRender: StaticFieldComponent) {
    this.component = componentToRender;
    // A new field is a new URL: whatever the last one did to the browser says
    // nothing about this one.
    this.loadFailed = false;
    this.refreshView();
    this.activeComponentRegistry.registerComponent(this.component, this);
  }

  /**
   * The image is decorative only when the template gives nothing to say about
   * it. Falling back through the label and the field name keeps an empty
   * `schema:description` from emitting `alt=""`, which browsers and screen
   * readers both take as a deliberate "ignore this".
   */
  get altText(): string {
    return this.authoredAltText ?? (this.translateService?.instant('FieldType.image') || 'Image');
  }

  /** The alternative text's language, which is the template's where the template wrote the text. */
  get altTextLanguage(): string | null {
    return this.authoredAltText === null ? null : this.textLanguage;
  }

  private get authoredAltText(): string | null {
    const fallbackName = this.component?.labelInfo?.label === '' ? null : this.component?.name;
    return (
      this.component?.labelInfo?.description ||
      this.component?.labelInfo?.label ||
      this.component?.labelInfo?.preferredLabel ||
      fallbackName ||
      null
    );
  }

  onImageError(): void {
    this.loadFailed = true;
    this.refreshView();
  }

  private refreshView(): void {
    this.view = resolveStaticImageView(this.component?.contentInfo?.content, this.loadFailed);
    this.size = resolveStaticImageSize(this.component?.contentInfo?.width, this.component?.contentInfo?.height);
  }

  setCurrentValue(_currentValue: unknown): void {
    // DO NOTHING
  }
}
