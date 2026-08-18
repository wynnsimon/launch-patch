import { applyEdits, modify, parse, ParseError } from 'jsonc-parser';

export const DEFAULT_PRESENTATION_GROUP = 'launch-patch';

export interface UpdateResult {
  content: string;
  names: string[];
}

export interface ConfigurationUpdate {
  key: string;
  value: unknown;
}

export interface FieldState {
  displayValue: string;
  mixed: boolean;
  sample: unknown;
}

const formattingOptions = {
  insertSpaces: true,
  tabSize: 2,
  eol: '\n',
};

export function findManagedConfigurations(
  content: string,
  group = DEFAULT_PRESENTATION_GROUP,
): Array<{ index: number; name: string }> {
  const root = parseLaunch(content);
  const configurations = Array.isArray(root.configurations) ? root.configurations : [];
  return configurations.flatMap((item: unknown, index: number) =>
    isRecord(item) &&
    typeof item.name === 'string' &&
    isRecord(item.presentation) &&
    item.presentation.group === group
      ? [{ index, name: item.name }]
      : [],
  );
}

export function getManagedFieldState(
  content: string,
  key: string,
  group = DEFAULT_PRESENTATION_GROUP,
): FieldState {
  const root = parseLaunch(content);
  const configurations = findManagedConfigurations(content, group);
  const launchConfigurations = root.configurations as unknown[] | undefined;
  const values = configurations.map(({ index }) => {
    const configuration = launchConfigurations?.[index];
    return isRecord(configuration) ? configuration[key] : undefined;
  });
  const sample = values.find((value) => value !== undefined);
  const serializedSample = serializeValue(sample);

  return {
    displayValue: displayValue(sample),
    mixed: values.some((value) => serializeValue(value) !== serializedSample),
    sample,
  };
}

export function parseConfigurationValue(input: string, sample: unknown): unknown {
  if (typeof sample === 'string') {
    return input;
  }
  if (typeof sample === 'number') {
    const value = Number(input);
    if (!input.trim() || !Number.isFinite(value)) {
      throw new Error('请输入有效数字');
    }
    return value;
  }
  if (typeof sample === 'boolean') {
    if (input !== 'true' && input !== 'false') {
      throw new Error('请输入 true 或 false');
    }
    return input === 'true';
  }
  if (sample !== undefined) {
    try {
      return JSON.parse(input) as unknown;
    } catch {
      throw new Error('请输入有效 JSON');
    }
  }

  try {
    return JSON.parse(input) as unknown;
  } catch {
    return input;
  }
}

export function updateManagedFields(
  content: string,
  updates: ConfigurationUpdate[],
  group = DEFAULT_PRESENTATION_GROUP,
): UpdateResult {
  const configurations = findManagedConfigurations(content, group);
  let updated = content;
  for (const configuration of configurations) {
    for (const update of updates) {
      updated = applyEdits(
        updated,
        modify(updated, ['configurations', configuration.index, update.key], update.value, {
          formattingOptions,
        }),
      );
    }
  }

  return {
    content: updated,
    names: configurations.map(({ name }) => name),
  };
}

function displayValue(value: unknown): string {
  if (value === undefined) {
    return '';
  }
  return typeof value === 'string' ? value : serializeValue(value) ?? String(value);
}

function serializeValue(value: unknown): string | undefined {
  return JSON.stringify(value);
}

function parseLaunch(content: string): Record<string, unknown> {
  const errors: ParseError[] = [];
  const root: unknown = parse(content, errors, {
    allowTrailingComma: true,
    disallowComments: false,
  });
  if (errors.length > 0 || !isRecord(root)) {
    throw new Error('launch.json 不是有效的 JSONC，未做任何修改');
  }
  if (root.configurations !== undefined && !Array.isArray(root.configurations)) {
    throw new Error('launch.json 的 configurations 必须是数组，未做任何修改');
  }
  return root;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
