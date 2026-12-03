import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal } from '@angular/core';
import { form, FormField } from '@angular/forms/signals';
import { ShipButton } from '@ship-ui/core/ship-button';
import FileTreeComponent from '../../../../core/components/file-tree/file-tree.component';
import { RemoteDestinationType } from '../../../../core/openapi';
import { NullableTextControl } from '../../../general/nullable-text-control';

@Component({
  selector: 'app-browse-path-dialog',
  imports: [ShipButton, FileTreeComponent, FormField, NullableTextControl],
  templateUrl: './browse-path-dialog.html',
  styleUrl: './browse-path-dialog.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BrowsePathDialog {
  data = input<{
    destinationUrl: string | null;
    backupId: string | null;
    connectionStringId: number | null;
    sourcePrefix?: string | null;
    destinationType?: RemoteDestinationType;
    // The path already set on the destination URL, which the tree is browsed relative to
    basePath?: string | null;
  }>();
  closed = output<string | null>();

  inputForm = form(signal({ path: '' as string | null }));
  path = this.inputForm.path().value;
  destinationUrl = signal<string>('');
  backupId = signal<string>('');
  connectionStringId = signal<number | null>(null);
  sourcePrefix = signal<string | null>(null);
  destinationType = signal<RemoteDestinationType>('Backend');
  isValid = computed(() => !!this.path());

  dataEffect = effect(() => {
    const data = this.data();

    if (data?.destinationUrl) {
      this.destinationUrl.set(data.destinationUrl);
    }
    if (data?.backupId) {
      this.backupId.set(data.backupId);
    }
    if (data?.connectionStringId) {
      this.connectionStringId.set(data.connectionStringId);
    }
    if (data?.sourcePrefix) {
      this.sourcePrefix.set(data.sourcePrefix);
    }
    if (data?.destinationType) {
      this.destinationType.set(data.destinationType);
    }
  });

  submit() {
    this.closed.emit(this.path() || null);
  }
}
