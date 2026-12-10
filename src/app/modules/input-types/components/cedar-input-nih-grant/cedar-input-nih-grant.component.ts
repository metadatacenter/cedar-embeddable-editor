import { AfterViewInit, Component, OnInit, ViewEncapsulation, ChangeDetectionStrategy } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { ComponentDataService } from '../../../shared/service/component-data.service';
import { ActiveComponentRegistryService } from '../../../shared/service/active-component-registry.service';
import { ExternalAuthorityLookupService } from '../../../shared/service/external-authority-lookup.service';
import { AbstractAuthorityInputComponent } from '../authority/abstract-authority-input.component';
import {
  AuthorityDescriptor,
  authorityDescriptorFor,
} from '../../../shared/models/authority/authority-descriptor.model';
import { InputType } from '../../../shared/models/input-type.model';

/** The NIH Grant field; behaviour lives in `AbstractAuthorityInputComponent` and `authority-input.component.html`. */
@Component({
  selector: 'app-cedar-input-nih-grant',
  templateUrl: '../authority/authority-input.component.html',
  encapsulation: ViewEncapsulation.Emulated,
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class CedarInputNihGrantComponent extends AbstractAuthorityInputComponent implements OnInit, AfterViewInit {
  constructor(
    fb: FormBuilder,
    cds: ComponentDataService,
    activeComponentRegistry: ActiveComponentRegistryService,
    lookup: ExternalAuthorityLookupService,
  ) {
    super(fb, cds, activeComponentRegistry, lookup);
  }

  get descriptor(): AuthorityDescriptor {
    return authorityDescriptorFor(InputType.nihGrant)!;
  }
}
