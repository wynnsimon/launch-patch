import * as vscode from 'vscode';
import {
  ConfigurationUpdate,
  DEFAULT_PRESENTATION_GROUP,
  FieldState,
  findManagedConfigurations,
  getManagedFieldState,
  parseConfigurationValue,
  updateManagedFields,
} from './config';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('launchPatch.updateFields', updateLaunchConfigurations),
  );
}

export function deactivate(): void {}

async function updateLaunchConfigurations(): Promise<void> {
  const folder = await selectWorkspaceFolder();
  if (!folder) {
    return;
  }

  const group = vscode.workspace
    .getConfiguration('launchPatch', folder.uri)
    .get<string>('presentationGroup', DEFAULT_PRESENTATION_GROUP);
  const keys = [
    ...new Set(
      vscode.workspace
        .getConfiguration('launchPatch', folder.uri)
        .get<string[]>('keys', ['hostName'])
        .map((key) => key.trim())
        .filter(Boolean),
    ),
  ];
  if (!group.trim()) {
    await vscode.window.showErrorMessage('LaunchPatch 的标识分组不能为空');
    return;
  }
  if (keys.length === 0) {
    await vscode.window.showErrorMessage('LaunchPatch 的修改键不能为空');
    return;
  }

  const launchUri = vscode.Uri.joinPath(folder.uri, '.vscode', 'launch.json');

  try {
    const content = await readLaunchFile(launchUri);
    if (content === undefined) {
      await vscode.window.showWarningMessage('当前根目录中没有 .vscode/launch.json');
      return;
    }

    if (findManagedConfigurations(content, group).length === 0) {
      const action = await vscode.window.showWarningMessage(
        `没有找到 presentation.group 为 ${group} 的启动配置`,
        '打开配置',
      );
      if (action === '打开配置') {
        await openExtensionSettings(folder, group, keys);
      }
      return;
    }

    const updates: ConfigurationUpdate[] = [];
    for (const [index, key] of keys.entries()) {
      const state = getManagedFieldState(content, key, group);
      const inputResult = await showFieldInput(key, index, keys.length, state);
      if (!inputResult) {
        return;
      }
      if (inputResult.action === 'configure') {
        await openExtensionSettings(folder, group, keys);
        return;
      }
      if (inputResult.changed) {
        updates.push({ key, value: inputResult.value });
      }
    }

    if (updates.length === 0) {
      return;
    }

    const result = updateManagedFields(content, updates, group);
    await vscode.workspace.fs.writeFile(launchUri, encoder.encode(result.content));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await vscode.window.showErrorMessage(message);
  }
}

async function showFieldInput(
  key: string,
  index: number,
  total: number,
  state: FieldState,
): Promise<
  | { action: 'configure' }
  | { action: 'submit'; changed: boolean; value: unknown }
  | undefined
> {
  const input = vscode.window.createInputBox();
  const configureButton: vscode.QuickInputButton = {
    iconPath: new vscode.ThemeIcon('gear'),
    tooltip: '配置标识分组和修改键',
  };
  input.title = `更新 ${key}（${index + 1}/${total}）`;
  input.prompt = state.mixed
    ? '匹配配置的当前值不一致；直接 Enter 将分别保留原值'
    : '直接 Enter 保留当前值，输入新值后批量修改';
  input.value = state.displayValue;
  input.valueSelection = [0, state.displayValue.length];
  input.placeholder = `输入 ${key} 的新值`;
  input.ignoreFocusOut = false;
  input.buttons = [configureButton];

  const result = await new Promise<
    | { action: 'configure' }
    | { action: 'submit'; changed: boolean; value: unknown }
    | undefined
  >((resolve) => {
    let settled = false;
    let changed = false;
    const finish = (
      value:
        | { action: 'configure' }
        | { action: 'submit'; changed: boolean; value: unknown }
        | undefined,
    ): void => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(value);
      input.hide();
    };

    input.onDidChangeValue((value) => {
      changed = true;
      try {
        parseConfigurationValue(value, state.sample);
        input.validationMessage = undefined;
      } catch (error) {
        input.validationMessage = error instanceof Error ? error.message : String(error);
      }
    });
    input.onDidAccept(() => {
      try {
        finish({
          action: 'submit',
          changed,
          value: parseConfigurationValue(input.value, state.sample),
        });
      } catch (error) {
        input.validationMessage = error instanceof Error ? error.message : String(error);
      }
    });
    input.onDidTriggerButton(() => finish({ action: 'configure' }));
    input.onDidHide(() => finish(undefined));
    input.show();
  });

  input.dispose();
  return result;
}

async function openExtensionSettings(
  folder: vscode.WorkspaceFolder,
  currentGroup: string,
  currentKeys: string[],
): Promise<void> {
  const configuration = vscode.workspace.getConfiguration('launchPatch', folder.uri);
  if (configuration.inspect<string>('presentationGroup')?.workspaceFolderValue === undefined) {
    await configuration.update(
      'presentationGroup',
      currentGroup,
      vscode.ConfigurationTarget.WorkspaceFolder,
    );
  }
  if (configuration.inspect<string[]>('keys')?.workspaceFolderValue === undefined) {
    await configuration.update('keys', currentKeys, vscode.ConfigurationTarget.WorkspaceFolder);
  }

  const settingsUri = vscode.Uri.joinPath(folder.uri, '.vscode', 'settings.json');
  const document = await vscode.workspace.openTextDocument(settingsUri);
  const editor = await vscode.window.showTextDocument(document);
  const offset = document.getText().indexOf('"launchPatch.presentationGroup"');
  if (offset >= 0) {
    const position = document.positionAt(offset);
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(new vscode.Range(position, position));
  }
}

async function readLaunchFile(uri: vscode.Uri): Promise<string | undefined> {
  try {
    return decoder.decode(await vscode.workspace.fs.readFile(uri));
  } catch (error) {
    if (error instanceof vscode.FileSystemError && error.code === 'FileNotFound') {
      return undefined;
    }
    throw error;
  }
}

async function selectWorkspaceFolder(): Promise<vscode.WorkspaceFolder | undefined> {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders?.length) {
    await vscode.window.showErrorMessage('请先打开一个项目文件夹');
    return undefined;
  }
  if (folders.length === 1) {
    return folders[0];
  }

  const activeFolder = vscode.window.activeTextEditor
    ? vscode.workspace.getWorkspaceFolder(vscode.window.activeTextEditor.document.uri)
    : undefined;
  if (activeFolder) {
    return activeFolder;
  }

  const picked = await vscode.window.showQuickPick(
    folders.map((folder) => ({ label: folder.name, description: folder.uri.fsPath, folder })),
    { placeHolder: '选择要写入配置的工作区根目录', ignoreFocusOut: false },
  );
  return picked?.folder;
}
