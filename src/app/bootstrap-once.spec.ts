import { bootstrapCedarEditorOnce, CedarEditorBootstrapState, resolveCspNonce } from './bootstrap-once';

describe('bootstrapCedarEditorOnce', () => {
  it('starts only one bootstrap while the custom element is being registered', () => {
    const state: CedarEditorBootstrapState = {};
    const pending = new Promise<void>(() => undefined);
    let bootstrapCount = 0;

    const bootstrap = () => {
      bootstrapCount++;
      return pending;
    };

    bootstrapCedarEditorOnce(state, bootstrap, () => undefined);
    bootstrapCedarEditorOnce(state, bootstrap, () => undefined);

    expect(bootstrapCount).toBe(1);
    expect(state.cedarEmbeddableEditorBootstrap).toBe(pending);
  });

  it('skips bootstrap when the element is already defined', () => {
    const state: CedarEditorBootstrapState = {};
    let bootstrapCount = 0;

    bootstrapCedarEditorOnce(
      state,
      () => {
        bootstrapCount++;
        return Promise.resolve();
      },
      () => undefined,
      () => true,
    );

    expect(bootstrapCount).toBe(0);
    expect(state.cedarEmbeddableEditorBootstrap).toBeUndefined();
  });

  it('reports a bootstrap failure without opening a second bootstrap slot', async () => {
    const state: CedarEditorBootstrapState = {};
    const failure = new Error('bootstrap failed');
    const rejected = Promise.reject(failure);
    let reported: unknown;

    bootstrapCedarEditorOnce(
      state,
      () => rejected,
      (error) => {
        reported = error;
      },
    );
    await rejected.catch(() => undefined);

    expect(reported).toBe(failure);
    expect(state.cedarEmbeddableEditorBootstrap).toBe(rejected);
  });
});

describe('resolveCspNonce', () => {
  it('checks ngCspNonce, meta[name=csp-nonce], and script nonce in order', () => {
    const makeDoc = (bodyAttr: string | null, childAttr: string | null, metaContent: string | null) =>
      ({
        body: {
          getAttribute: (name: string) => (name === 'ngCspNonce' ? bodyAttr : null),
          querySelector: () => (childAttr ? { getAttribute: () => childAttr } : null),
        },
        querySelector: () => (metaContent ? { getAttribute: () => metaContent } : null),
      }) as unknown as Document;

    expect(resolveCspNonce(makeDoc('body-n', 'child-n', 'meta-n'), 'script-n')).toBe('body-n');
    expect(resolveCspNonce(makeDoc(null, 'child-n', 'meta-n'), 'script-n')).toBe('child-n');
    expect(resolveCspNonce(makeDoc(null, null, 'meta-n'), 'script-n')).toBe('meta-n');
    expect(resolveCspNonce(makeDoc(null, null, null), ' script-n ')).toBe('script-n');
    expect(resolveCspNonce(makeDoc(null, null, null), '   ')).toBeNull();
  });
});
