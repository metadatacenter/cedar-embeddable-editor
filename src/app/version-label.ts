import { version } from 'package.json';

/** Set by the `build:production` script when the local reactor builds the working tree. */
declare const CEDAR_LOCAL_BUILD: boolean | undefined;

/**
 * The version as the form's header shows it. `package.json` carries the version last published, whose
 * date and commit are not those of the working tree a local build ships, so a local build says it is one.
 */
export function versionLabel(published: string, local: boolean): string {
  return local ? `${published.split('-')[0]}-local` : published;
}

export const CEE_VERSION_LABEL = versionLabel(version, typeof CEDAR_LOCAL_BUILD !== 'undefined' && CEDAR_LOCAL_BUILD);
