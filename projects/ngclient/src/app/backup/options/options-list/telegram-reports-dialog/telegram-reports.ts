import { SettingInputDto } from '../../../../core/openapi';
import { optionKey } from '../email-reports-dialog/email-reports';

export const TELEGRAM_OPTIONS = {
  botId: 'send-telegram-bot-id',
  apiKey: 'send-telegram-api-key',
  chat: 'send-telegram-channel-id',
  topic: 'send-telegram-topid-id',
  level: 'send-telegram-level',
  anyOperation: 'send-telegram-any-operation',
  operations: 'send-telegram-operations',
} as const;

export function splitBotToken(value: string) {
  const separator = value.indexOf(':');
  if (separator < 0) return null;
  const botId = value.slice(0, separator).trim();
  const apiKey = value.slice(separator + 1).trim();
  return botId && apiKey ? { botId, apiKey } : null;
}

export function joinBotToken(botId?: string, apiKey?: string) {
  return botId || apiKey ? `${botId ?? ''}:${apiKey ?? ''}` : '';
}

export function readTelegramOptions(settings: ReadonlyArray<{ Name?: string | null; Value?: unknown }> = []) {
  return Object.fromEntries(
    settings
      .map(({ Name, Value }) => [optionKey(Name), String(Value ?? '')])
      .filter(([name]) => name.startsWith('send-telegram-'))
  ) as Record<string, string>;
}

export function applyTelegramOptions(settings: SettingInputDto[], values: Record<string, string>) {
  const known = new Set(settings.map(({ Name }) => optionKey(Name)));
  return [
    ...settings.flatMap((setting) => {
      const name = optionKey(setting.Name);
      if (!Object.hasOwn(values, name)) return [setting];
      return values[name] ? [{ ...setting, Value: values[name] }] : [];
    }),
    ...Object.entries(values).flatMap(([Name, Value]) => (!known.has(Name) && Value ? [{ Name, Value }] : [])),
  ];
}
