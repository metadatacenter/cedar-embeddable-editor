import { Injectable } from '@angular/core';
import { CedarComponent } from '../models/component/cedar-component.model';
import { MultiElementComponent } from '../models/element/multi-element-component.model';
import { SingleElementComponent } from '../models/element/single-element-component.model';
import { pagesEntries } from '../util/component-location';
import { HandlerContext } from '../util/handler-context';
import { ActiveComponentRegistryService } from './active-component-registry.service';
import { FieldRevealService } from './field-reveal.service';
import { PageBreakPaginatorService } from './page-break-paginator.service';

/** The editor a copy is taken from, and how to have it draw what its state now says. */
export interface PrintSource {
  readonly handlerContext: HandlerContext;
  readonly paginator: PageBreakPaginatorService;
  /** Draw the form as its state now is, before returning. */
  readonly draw: () => void;
}

/**
 * Everything a read-only form holds, laid out for paper.
 *
 * On screen a form shows one page at a time, and one entry of each repeating field or element at a
 * time. Paper has no pager to press, so a print of the screen left out every entry but one. The copy
 * is made by turning the form to each page and each entry in turn and keeping what it draws, so an
 * entry prints exactly as a reader sees it. The form is back where the reader left it before the
 * copy is shown to anyone.
 *
 * An element the reader has closed is copied once, closed.
 *
 * The copy keeps the class names Angular scopes its styles by, so those styles have to outlive the
 * components that brought them. The application module turns off their removal.
 */
@Injectable()
export class PrintCopyService {
  constructor(
    private readonly registry: ActiveComponentRegistryService,
    private readonly reveal: FieldRevealService,
  ) {}

  /** Every page and every entry, in the order the form presents them. */
  copy(source: PrintSource): Node[] {
    const { paginator } = source;
    const shown = paginator.currentPageBreakIndex;
    const copies: Node[] = [];
    for (const page of paginator.allPageIndices()) {
      this.turnTo(page, source);
      for (const component of paginator.getCurrentPage()) {
        copies.push(...this.copyEntries(component, source));
      }
    }
    this.turnTo(shown, source);
    return copies;
  }

  private turnTo(page: number, source: PrintSource): void {
    const { paginator, handlerContext, draw } = source;
    if (paginator.currentPageBreakIndex === page) {
      return;
    }
    paginator.showPage(page);
    // The page's widgets exist only once it is drawn, and take their values after that.
    draw();
    for (const component of paginator.getCurrentPage()) {
      this.registry.updateViewToModel(component, handlerContext);
    }
    draw();
  }

  private copyEntries(component: CedarComponent, source: PrintSource): Node[] {
    const host = this.reveal.hostOf(component);
    if (component.hidden || host === null) {
      return [];
    }
    const { handlerContext } = source;
    const entries =
      pagesEntries(component) && !handlerContext.statesSpecification && !PrintMarkup.isClosed(host)
        ? handlerContext.multiInstanceObjectService.getMultiInstanceInfoForComponent(component)
        : null;
    if (entries === null || entries.currentCount < 2) {
      return [this.copyOf(component, host, source)];
    }
    const shown = entries.currentIndex;
    const showEntry = (index: number): void => {
      if (entries.currentIndex === index) return;
      entries.currentIndex = index;
      this.registry.updateViewToModel(component, handlerContext);
      handlerContext.emitScopeChange(component.path);
      source.draw();
    };
    const copies: Node[] = [];
    for (let index = 0; index < entries.currentCount; index++) {
      showEntry(index);
      const copy = this.copyOf(component, host, source);
      PrintMarkup.stateEntry(copy, index + 1, entries.currentCount);
      copies.push(copy);
    }
    showEntry(shown);
    return copies;
  }

  /** One component as it is drawn now, with every entry of whatever repeats inside it. */
  private copyOf(component: CedarComponent, host: HTMLElement, source: PrintSource): Element {
    const inside = new Map<Node, Node[]>();
    if (component instanceof SingleElementComponent || component instanceof MultiElementComponent) {
      for (const child of component.children) {
        const childHost = this.reveal.hostOf(child);
        if (childHost !== null) {
          inside.set(childHost, this.copyEntries(child, source));
        }
      }
    }
    return PrintMarkup.copy(host, inside) as Element;
  }
}

/** Copying what the form has drawn, without what only a live form can use. */
class PrintMarkup {
  /** What a browser draws from a control's state, which a copy of its markup does not carry. */
  private static readonly TEXT_INPUTS = ['text', 'email', 'tel', 'url', 'number', 'search'];

  static isClosed(host: HTMLElement): boolean {
    const panel = host.querySelector(':scope > mat-accordion > mat-expansion-panel');
    return panel !== null && !panel.classList.contains('mat-expanded');
  }

  /** `node` and all it holds, with each node that `replaced` names given as the copies it maps to. */
  static copy(node: Node, replaced: ReadonlyMap<Node, readonly Node[]>): Node {
    // A choice keeps its value in a box it never shows, and a copy of that box is as hidden.
    if ((node instanceof HTMLTextAreaElement || PrintMarkup.isTextInput(node)) && node.style.display !== 'none') {
      return PrintMarkup.copyText(node);
    }
    const copy = node.cloneNode(false);
    if (node instanceof HTMLInputElement && copy instanceof HTMLInputElement) {
      // A radio button in the copy must not join the live one's group, which would clear the live one.
      copy.removeAttribute('name');
      copy.toggleAttribute('checked', node.checked);
      copy.checked = node.checked;
    }
    for (const child of node.childNodes) {
      // An embedded player prints as an empty box, and a copy of one would load it again.
      if (child instanceof HTMLIFrameElement) continue;
      const copies = replaced.get(child);
      if (copies !== undefined) copy.appendChild(PrintMarkup.fragment(copies));
      else copy.appendChild(PrintMarkup.copy(child, replaced));
    }
    return copy;
  }

  /** The pager's place on paper: which entry this is, out of how many. */
  static stateEntry(copy: Element, entry: number, count: number): void {
    const pager = [...copy.querySelectorAll('app-cedar-multi-pager')].find(
      (candidate) => candidate.closest('app-cedar-component-renderer') === copy,
    );
    const position = document.createElement('span');
    position.className = 'cee-print-entry';
    position.textContent = `${entry} / ${count}`;
    pager?.firstElementChild?.replaceChildren(position);
  }

  private static isTextInput(node: Node): node is HTMLInputElement {
    return node instanceof HTMLInputElement && PrintMarkup.TEXT_INPUTS.includes(node.type);
  }

  /** A box of text as text, which wraps at the paper's width where the box would cut it off. */
  private static copyText(control: HTMLInputElement | HTMLTextAreaElement): HTMLElement {
    const text = document.createElement('div');
    for (const { name, value } of control.attributes) {
      if (name === 'class' || name === 'lang' || name.startsWith('_ng')) text.setAttribute(name, value);
    }
    text.classList.add('cee-print-text');
    text.textContent = control.value;
    return text;
  }

  private static fragment(nodes: readonly Node[]): DocumentFragment {
    const fragment = document.createDocumentFragment();
    fragment.append(...nodes);
    return fragment;
  }
}
