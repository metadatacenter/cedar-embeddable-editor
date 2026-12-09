import { AUTHORITY_DESCRIPTORS, EXTERNAL_AUTHORITY_PATH } from '../models/authority/authority-descriptor.model';
import type { ExternalAuthorityLookupService } from '../service/external-authority-lookup.service';
import type { TemplateTrustService } from '../service/template-trust.service';
import type { UserPreferencesService } from '../service/user-preferences.service';
import { baseUrl, CEE_CONFIG_KEY, CeeConfig, configFlag } from './config-reader';

/** What applying the widget configuration settled, for a caller that shows more than widgets. */
export interface WidgetConfigResult {
  readOnlyMode: boolean;
  bridgeBaseUrl: string | null;
}

/**
 * The configuration the field widgets themselves read, applied to the services they
 * read it from.
 *
 * Four settings reach a widget rather than the form around it: where the external
 * authorities are (`bridgeBaseUrl`), whether a template author's rich text is
 * trusted (`trustTemplateRichText`), whether the form is read-only (`readOnlyMode`),
 * and whether empty trial fields stay quiet (`suppressEmptyFieldErrors`). They are
 * applied here because both `<cedar-embeddable-editor>` and `<cedar-embeddable-field>`
 * render widgets and must stay in sync.
 *
 * Everything else a host configures describes the surroundings: the download menu, the
 * expand controls, the template description. Those stay with the editor, which is the
 * only thing that has surroundings.
 */
export class WidgetConfigCoordinator {
  constructor(
    private readonly authorities: ExternalAuthorityLookupService,
    private readonly trust: TemplateTrustService,
    private readonly preferences: UserPreferencesService,
  ) {}

  /**
   * @param currentReadOnly what read-only is now, which an omitted key leaves alone.
   */
  apply(config: CeeConfig, currentReadOnly: boolean): WidgetConfigResult {
    const bridgeBaseUrl = baseUrl(config, CEE_CONFIG_KEY.bridgeBaseUrl);

    // Register every authority's search and details endpoints under `bridgeBaseUrl`.
    // Nothing is registered when no bridge server is configured, so unconfigured
    // lookups fail cleanly instead of issuing relative requests to the host origin.
    if (bridgeBaseUrl !== null) {
      const authorityRoot = bridgeBaseUrl + EXTERNAL_AUTHORITY_PATH;
      for (const descriptor of AUTHORITY_DESCRIPTORS) {
        this.authorities.setEndpoints(
          descriptor.inputType,
          authorityRoot + descriptor.searchPath,
          authorityRoot + descriptor.detailsPath,
        );
      }
    }

    this.trust.setTrustTemplateRichText(configFlag(config, CEE_CONFIG_KEY.trustTemplateRichText, false));

    /*
     * The widgets read read-only from `UserPreferencesService`, and this is what puts
     * it there.
     *
     * It used to travel through the preferences menu: the host's flag was an input on
     * that component, whose setter wrote to the service. So a piece of host
     * configuration reached the form only by passing through a UI control — which is
     * how the control came to be able to override it, and why the menu had to stay
     * instantiated even when configured invisible, or read-only never arrived at all.
     */
    const readOnlyMode = configFlag(config, CEE_CONFIG_KEY.readOnlyMode, currentReadOnly);
    this.preferences.suppressEmptyFieldErrors = configFlag(config, CEE_CONFIG_KEY.suppressEmptyFieldErrors, false);
    this.preferences.setReadOnlyMode(readOnlyMode);

    return { readOnlyMode, bridgeBaseUrl };
  }
}
