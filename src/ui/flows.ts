// Actions that need an answer from the user before the editor can act.
import type { Editor } from '../application/editor';
import type { Asset } from '../domain/project';
import { ask, askText } from './dialogs';

export async function saveScene(editor: Editor): Promise<boolean> {
  const result = await editor.save();
  if (result !== 'conflict') return result === 'saved';
  const { name } = editor.state.scene!;
  const choice = await ask('Scene changed on disk', `"${name}" was changed outside Creeper after you opened it.`, [
    { value: 'reload', label: 'Discard mine and reload' },
    { value: 'overwrite', label: 'Overwrite file', style: 'danger' },
  ]);
  if (choice === 'overwrite') return (await editor.save({ overwrite: true })) === 'saved';
  if (choice === 'reload') await editor.openScene(name);
  return false;
}

/** True when the open document may be replaced. */
async function leaveScene(editor: Editor): Promise<boolean> {
  if (!editor.hasUnsavedChanges()) return true;
  const choice = await ask('Save changes?', `"${editor.state.scene!.name}" has unsaved changes.`, [
    { value: 'discard', label: "Don't save" },
    { value: 'save', label: 'Save', style: 'primary' },
  ]);
  return choice === 'discard' || (choice === 'save' && saveScene(editor));
}

export async function switchScene(editor: Editor, name: string): Promise<void> {
  if (name !== editor.state.scene?.name && await leaveScene(editor)) await editor.openScene(name);
}

export async function closeProject(editor: Editor): Promise<void> {
  if (await leaveScene(editor)) await editor.closeProject();
}

/** Resolves to the name of the scene, if one was made. */
export async function newScene(editor: Editor): Promise<string | null> {
  if (!editor.state.project || !(await leaveScene(editor))) return null;
  const name = await askText('New scene', 'Letters, digits, - and _ only.', 'Name', 'Create');
  return name && await editor.createScene(name) ? name : null;
}

export async function reloadScene(editor: Editor): Promise<void> {
  const { scene } = editor.state;
  if (scene && await leaveScene(editor)) await editor.openScene(scene.name);
}

/** Resolves to the name of the script, if one was made. */
export async function newScript(editor: Editor): Promise<string | null> {
  const name = await askText('New script', 'Start with a capital, e.g. Rotator. It is added to the selected objects.', 'Name', 'Create');
  return name && await editor.createScript(name) ? name : null;
}

export async function newFolder(editor: Editor, parent: string): Promise<void> {
  const name = await askText('New folder', `In ${parent || editor.state.project!.name}.`, 'Name', 'Create');
  if (name) await editor.createFolder(parent, name);
}

export async function deleteAsset(editor: Editor, asset: Asset): Promise<void> {
  let usage: string[];
  try {
    usage = await editor.assetUsage(asset);
  } catch (error) {
    editor.log('error', `Could not check where ${asset.name} is used: ${error instanceof Error ? error.message : error}`);
    return;
  }
  const message = usage.length
    ? `Used in: ${usage.join(', ')}. Those objects will be missing or lose their picture in the game. The file moves to .creeper/trash in the project.`
    : "No scene uses it. The file moves to .creeper/trash in the project.";
  if (await ask(`Delete ${asset.name}?`, message, [{ value: 'delete', label: 'Delete', style: 'danger' }])) await editor.deleteAsset(asset);
}
