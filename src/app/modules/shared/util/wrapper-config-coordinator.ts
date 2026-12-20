import { TranslateLoader, TranslateService } from '@ngx-translate/core';
import { CEE_CONFIG_KEY, CeeConfig, baseUrl, configFlag, configText } from './config-reader';
import { CEE_CONFIG_SCHEMA, checkCeeConfig, ExpectedConfigType } from './config-validation';
import {
  ControlledFieldDataService,
  CURRENT_VERSION_PATH,
  INTEGRATED_SEARCH_PATH,
} from '../service/controlled-field-data.service';
import { GlobalSettingsContextService } from '../service/global-settings-context.service';
import { MessageHandlerService } from '../service/message-handler.service';
import { HandlerContext } from './handler-context';

/** Host configuration and language initialization, kept out of artifact intake. */
export class WrapperConfigCoordinator {
  private configured = false;
  private defaultLanguage = GlobalSettingsContextService.DEFAULT_LANGUAGE;
  private fallbackLanguage = GlobalSettingsContextService.DEFAULT_LANGUAGE;
  private _config: CeeConfig | null = null;

  constructor(
    private readonly controlledFields: ControlledFieldDataService,
    private readonly messages: MessageHandlerService,
    private readonly translate: TranslateService,
    private readonly loader: TranslateLoader,
    private readonly globals: GlobalSettingsContextService,
    private readonly schema: Readonly<Record<string, ExpectedConfigType>> = CEE_CONFIG_SCHEMA,
  ) {}

  get config(): CeeConfig | null {
    return this._config;
  }

  get hasConfiguration(): boolean {
    return this.configured;
  }

  accept(value: CeeConfig): boolean {
    if (this.configured) {
      this.messages.error(
        'CEDAR Embeddable Editor: "config" ignored, because the editor is already configured. Configuration ' +
          'takes one assignment; create a new editor element to configure it differently.',
      );
      return false;
    }
    this.messages.trace('CEDAR Embeddable Editor config set to:' + this.describeConfigForTrace(value));
    const { problems, usable } = checkCeeConfig(value, this.schema);
    problems.forEach((problem) => this.messages.error(problem));
    if (usable === null) {
      return false;
    }
    this._config = usable;
    this.configured = true;
    return true;
  }

  apply(handlerContext: HandlerContext): void {
    const previousPathPrefix = this.globals.languageMapPathPrefix;
    const languagesLoadedBefore = [...this.translate.getLangs()];
    const config = this._config ?? {};

    const terminologyBaseUrl = baseUrl(config, CEE_CONFIG_KEY.terminologyBaseUrl);
    this.globals.terminologyBaseUrl = terminologyBaseUrl;
    handlerContext.validation.configureSemantic(terminologyBaseUrl, baseUrl(config, CEE_CONFIG_KEY.bridgeBaseUrl));
    if (terminologyBaseUrl !== null) {
      this.controlledFields.setIntegratedSearchUrl(terminologyBaseUrl + INTEGRATED_SEARCH_PATH);
      this.controlledFields.setCurrentVersionUrl(terminologyBaseUrl + CURRENT_VERSION_PATH);
    }
    if (Object.hasOwn(config, CEE_CONFIG_KEY.languageMapPathPrefix)) {
      this.globals.languageMapPathPrefix = baseUrl(config, CEE_CONFIG_KEY.languageMapPathPrefix);
    }
    if (Object.hasOwn(config, CEE_CONFIG_KEY.fallbackLanguage)) {
      this.fallbackLanguage = configText(config, CEE_CONFIG_KEY.fallbackLanguage, this.fallbackLanguage);
    } else {
      this.messages.traceGroup(
        'language',
        '"fallbackLanguage" not set, using default: "' + this.fallbackLanguage + '"',
      );
    }
    if (Object.hasOwn(config, CEE_CONFIG_KEY.defaultLanguage)) {
      this.defaultLanguage = configText(config, CEE_CONFIG_KEY.defaultLanguage, this.defaultLanguage);
    } else {
      this.messages.traceGroup('language', '"defaultLanguage" not set, using default: "' + this.defaultLanguage + '"');
    }
    if (configFlag(config, CEE_CONFIG_KEY.readOnlyMode, false)) {
      handlerContext.enableReadOnlyMode();
    }
    this.translate.setFallbackLang(this.fallbackLanguage);
    this.translate.use(this.defaultLanguage);
    this.reloadLanguageMapsIfSourceMoved(previousPathPrefix, languagesLoadedBefore);
  }

  private reloadLanguageMapsIfSourceMoved(previousPathPrefix: string | null, languagesLoadedBefore: string[]): void {
    if (this.globals.languageMapPathPrefix === previousPathPrefix) {
      return;
    }
    // The map from the new source replaces the stored one in a single write, which
    // announces the replacement once. `reloadLang` would delete the stored map before
    // fetching, and from ngx-translate 18.1 that deletion announces an empty map, so
    // every rendered label would read nothing until the fetch returned.
    languagesLoadedBefore.forEach((language) =>
      this.loader.getTranslation(language).subscribe((map) => this.translate.setTranslation(language, map)),
    );
  }

  private describeConfigForTrace(value: unknown): string {
    try {
      return JSON.stringify(value, (_key, entry) => (typeof entry === 'function' ? '[function]' : entry));
    } catch {
      return '[unserializable config]';
    }
  }
}
