import { signal } from '@angular/core';
import { form } from '@angular/forms/signals';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OperationType } from '../../core/openapi';
import { PasswordGeneratorService } from '../../core/services/password-generator.service';
import { SysinfoState } from '../../core/states/sysinfo.state';
import { BackupState } from '../backup.state';
import GeneralComponent from './general.component';
import { createGeneralForm, NONE_OPTION } from '../models/general-form';

describe('GeneralComponent encryption fields', () => {
  let fixture: ComponentFixture<GeneralComponent>;

  const createFixture = ({
    isNew = false,
    isDraft = false,
    encryption = 'aes',
    operationType = 'Backup',
  }: {
    isNew?: boolean;
    isDraft?: boolean;
    encryption?: string;
    operationType?: OperationType;
  } = {}) => {
    const generalForm = createGeneralForm({
      name: 'Imported backup',
      encryption,
      password: encryption === NONE_OPTION.Key ? '' : 'secret',
      repeatPassword: encryption === NONE_OPTION.Key ? '' : 'secret',
      compression: '',
    });

    TestBed.configureTestingModule({
      imports: [GeneralComponent],
      providers: [
        { provide: Router, useValue: { navigate: vi.fn() } },
        { provide: ActivatedRoute, useValue: { parent: {} } },
        {
          provide: PasswordGeneratorService,
          useValue: { calculatePasswordStrength: vi.fn(() => 4), generate: vi.fn(() => 'generated') },
        },
        { provide: SysinfoState, useValue: { hasSyncMode: signal(true) } },
        {
          provide: BackupState,
          useFactory: () => ({
            generalForm,
            tags: signal<string[]>([]),
            descriptionField: form(signal<string | null>('')),
            generalFormSignal: signal(generalForm.getRawValue()),
            encryptionFieldSignal: signal(encryption),
            operationType: signal(operationType),
            encryptionOptions: signal([NONE_OPTION, { Key: 'aes', DisplayName: 'AES' }]),
            isNew: signal(isNew),
            isDraft: signal(isDraft),
            passphraseMissing: signal(false),
            shouldAutoSave: signal(false),
            submit: vi.fn(),
            exit: vi.fn(),
          }),
        },
      ],
    });

    fixture = TestBed.createComponent(GeneralComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  };

  afterEach(() => {
    fixture?.destroy();
    TestBed.resetTestingModule();
  });

  it('adds and removes tag chips, splits on commas and rejects reserved tags', () => {
    const element = createFixture();
    const input = element.querySelector<HTMLInputElement>('#backupTag')!;
    const press = (key: string) => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      fixture.detectChanges();
    };

    input.value = 'ID=10';
    press('Enter');
    expect(fixture.componentInstance.tags()).toEqual([]);
    expect(input.value).toBe('ID=10');
    expect(element.querySelector('[role="alert"]')).not.toBeNull();

    for (const value of [' Archive ', 'Archive', 'Daily']) {
      input.value = value;
      press('Enter');
    }
    expect(fixture.componentInstance.tags()).toEqual(['Archive', 'Daily']);
    expect(element.querySelector('[role="alert"]')).toBeNull();

    // A typed or pasted comma ends the tag without pressing Enter
    input.value = 'one, two,';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
    expect(fixture.componentInstance.tags()).toEqual(['Archive', 'Daily', 'one', 'two']);
    expect(input.value).toBe('');
    expect(element.querySelectorAll('sh-chip').length).toBe(4);

    // Backspace in the empty field removes the last chip
    press('Backspace');
    expect(fixture.componentInstance.tags()).toEqual(['Archive', 'Daily', 'one']);

    element.querySelector<HTMLButtonElement>('[aria-label="Remove tag Archive"]')!.click();
    expect(fixture.componentInstance.tags()).toEqual(['Daily', 'one']);
  });

  it('shows encryption and password fields for an encrypted import draft', () => {
    const element = createFixture({ isDraft: true });

    expect(element.querySelector('sh-select')).not.toBeNull();
    expect(element.querySelector('#password')).not.toBeNull();
    expect(element.querySelector('#repeatPassword')).not.toBeNull();
    expect(element.textContent).not.toContain('Encrypted backup');
  });

  it('shows the encryption selector without password fields for an unencrypted import draft', () => {
    const element = createFixture({ isDraft: true, encryption: NONE_OPTION.Key });

    expect(element.querySelector('sh-select')).not.toBeNull();
    expect(element.querySelector('#password')).toBeNull();
    expect(element.querySelector('#repeatPassword')).toBeNull();
  });

  it('keeps encryption fields hidden for an existing backup', () => {
    const element = createFixture();

    expect(element.querySelector('sh-select')).toBeNull();
    expect(element.querySelector('#password')).toBeNull();
    expect(element.textContent).toContain('Encrypted backup');
  });

  it('does not label an existing unencrypted backup as encrypted', () => {
    const element = createFixture({ encryption: NONE_OPTION.Key });

    expect(element.querySelector('sh-select')).toBeNull();
    expect(element.textContent).not.toContain('Encrypted backup');
    expect(element.textContent).toContain('Backup is not encrypted');
  });

  it('keeps encryption fields available for a new backup', () => {
    const element = createFixture({ isNew: true });

    expect(element.querySelector('sh-select')).not.toBeNull();
    expect(element.querySelector('#password')).not.toBeNull();
  });

  it('does not show encryption fields for an imported sync job', () => {
    const element = createFixture({ isDraft: true, operationType: 'Sync' });

    expect(element.querySelector('sh-select')).toBeNull();
    expect(element.querySelector('#password')).toBeNull();
    expect(element.textContent).toContain('Synchronization job - files are not encrypted');
  });
});
