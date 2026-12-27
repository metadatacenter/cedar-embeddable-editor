// @vitest-environment jsdom
import { NgZone } from '@angular/core';
import { vi } from 'vitest';
import { PrintCopyService } from './print-copy.service';
import { FieldRevealService } from './field-reveal.service';
import { ActiveComponentRegistryService } from './active-component-registry.service';
import { PageBreakPaginatorService } from './page-break-paginator.service';
import { RenderSchedulerService } from './render-scheduler.service';
import { CedarComponent } from '../models/component/cedar-component.model';
import { MultiElementComponent } from '../models/element/multi-element-component.model';
import { SingleFieldComponent } from '../models/field/single-field-component.model';
import { HandlerContext } from '../util/handler-context';

/**
 * A two-page form drawn as plain markup: `title` on the first page, and on the second the repeating
 * element `_rows`, whose field `answer` holds one of `answers`. Drawing puts the entry on show into
 * the page, as Angular does.
 */
const setup = ({ answers = ['one', 'two', 'three'], closed = false, statesSpecification = false } = {}) => {
  const named = <T extends CedarComponent>(component: T, path: string[]): T => {
    component.name = path[path.length - 1];
    component.path = path;
    return component;
  };
  const title = named(new SingleFieldComponent(), ['title']);
  const answer = named(new SingleFieldComponent(), ['_rows', 'answer']);
  const rows = named(new MultiElementComponent(), ['_rows']);
  rows.children = [answer];
  const secret = named(new SingleFieldComponent(), ['secret']);
  secret.hidden = true;

  const entries = { currentIndex: 1, currentCount: answers.length };
  const emitScopeChange = vi.fn();
  const handlerContext = {
    statesSpecification,
    emitScopeChange,
    multiInstanceObjectService: {
      getMultiInstanceInfoForComponent: (component: CedarComponent) => (component === rows ? entries : null),
    },
  } as unknown as HandlerContext;
  const registry = { updateViewToModel: vi.fn() } as unknown as ActiveComponentRegistryService;
  const scheduler = { schedule: vi.fn() } as unknown as RenderSchedulerService;
  const reveal = new FieldRevealService(registry, scheduler, {} as NgZone);
  const paginator = new PageBreakPaginatorService(registry, handlerContext, scheduler);
  paginator.reset([[title], [rows, secret]]);

  const page = document.createElement('main');
  const place = (component: CedarComponent, markup: string): void => {
    const host = document.createElement('app-cedar-component-renderer');
    host.innerHTML = markup;
    reveal.registerTarget(component, { host, open: () => undefined });
  };
  place(
    title,
    '<input type="text" value="Kind" style="display: none"><input type="radio" name="kind" checked><iframe></iframe><p>Title</p>',
  );
  place(
    rows,
    `<mat-accordion><mat-expansion-panel class="${closed ? '' : 'mat-expanded'}">
      <app-cedar-multi-pager><div><button>1</button></div></app-cedar-multi-pager><section></section>
    </mat-expansion-panel></mat-accordion>`,
  );
  place(answer, '<textarea class="value" lang="hu" _ngcontent-x="" rows="1"></textarea>');
  reveal.hostOf(rows)!.querySelector('section')!.append(reveal.hostOf(answer)!);

  const draw = (): void => {
    page.replaceChildren(...paginator.getCurrentPage().flatMap((component) => reveal.hostOf(component) ?? []));
    reveal.hostOf(answer)!.querySelector('textarea')!.value = answers[entries.currentIndex] ?? '';
  };
  draw();
  const copy = (): HTMLElement => {
    const paper = document.createElement('div');
    paper.append(...new PrintCopyService(registry, reveal).copy({ handlerContext, paginator, draw }));
    return paper;
  };
  return { copy, page, entries, paginator, emitScopeChange, reveal, title };
};

const texts = (paper: HTMLElement, selector: string): Array<string | null> =>
  [...paper.querySelectorAll(selector)].map((node) => node.textContent);

describe('PrintCopyService', () => {
  it('copies every page, and every entry of a repeating element', () => {
    const { copy, page, entries, paginator } = setup();
    const paper = copy();

    expect(texts(paper, 'p')).toEqual(['Title']);
    expect(texts(paper, '.cee-print-text')).toEqual(['one', 'two', 'three']);
    expect(texts(paper, '.cee-print-entry')).toEqual(['1 / 3', '2 / 3', '3 / 3']);
    expect(paper.querySelector('button'), 'nothing on paper can be pressed').toBeNull();
    // The reader is back on the page and the entry they were reading.
    expect(paginator.currentPageBreakIndex).toBe(0);
    expect(entries.currentIndex).toBe(1);
    expect(page.textContent).toContain('Title');
  });

  it('keeps how a value is drawn, and leaves the live controls alone', () => {
    const { copy, page } = setup();
    const paper = copy();
    const value = paper.querySelector('.cee-print-text')!;

    expect(value.classList).toContain('value');
    expect(value.getAttribute('lang')).toBe('hu');
    expect(value.hasAttribute('_ngcontent-x')).toBe(true);
    expect(value.hasAttribute('rows')).toBe(false);
    const radio = paper.querySelector<HTMLInputElement>('input[type="radio"]')!;
    expect(radio.checked).toBe(true);
    expect(radio.name).toBe('');
    expect(paper.querySelector('iframe')).toBeNull();
    expect(page.querySelector<HTMLInputElement>('input[type="radio"]')!.checked).toBe(true);
  });

  it('keeps a control the form hides hidden', () => {
    const paper = setup().copy();
    expect(paper.querySelector<HTMLInputElement>('input[type="text"]')!.style.display).toBe('none');
    expect(texts(paper, '.cee-print-text')).not.toContain('Kind');
  });

  it('copies a closed element once', () => {
    const { copy, emitScopeChange } = setup({ closed: true });
    expect(texts(copy(), 'mat-expansion-panel')).toHaveLength(1);
    expect(emitScopeChange).not.toHaveBeenCalled();
  });

  it('copies one entry of a template, whose entries are all the same', () => {
    const { copy } = setup({ statesSpecification: true });
    expect(texts(copy(), 'mat-expansion-panel')).toHaveLength(1);
  });

  it('copies a single entry without stating which it is', () => {
    const paper = setup({ answers: ['only'] }).copy();
    expect(paper.querySelectorAll('mat-expansion-panel')).toHaveLength(1);
    expect(paper.querySelector('.cee-print-entry')).toBeNull();
  });

  it('leaves out a component that is not on the page', () => {
    const { copy, reveal, title } = setup();
    reveal.unregisterTarget(title, { host: reveal.hostOf(title), open: () => undefined });
    const target = { host: null, open: () => undefined };
    reveal.registerTarget(title, target);
    expect(texts(copy(), 'p')).toEqual([]);
  });
});
