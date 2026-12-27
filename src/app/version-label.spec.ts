import { version } from 'package.json';
import { CEE_VERSION_LABEL, versionLabel } from './version-label';

describe('the version the form shows', () => {
  it('is the version of the package that ships', () => {
    expect(CEE_VERSION_LABEL).toBe(version);
  });

  it('says a local build is one, rather than naming the commit last published', () => {
    expect(versionLabel('2.0.54-dev.20261225.27879333', true)).toBe('2.0.54-local');
    expect(versionLabel('2.0.54-dev.20261225.27879333', false)).toBe('2.0.54-dev.20261225.27879333');
  });
});
