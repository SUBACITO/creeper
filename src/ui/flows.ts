// Actions that need an answer from the user before the editor can act.
import type { Editor } from '../application/editor';
import type { Asset } from '../domain/project';
import type { EntityId } from '../domain/scene';
import { ask, askText } from './dialogs';

export async function saveScene(editor: Editor): Promise<boolean> {
  const result = await editor.save();
  if (result !== 'conflict') return result === 'saved';
  const { name, prefab } = editor.state.scene!;
  const choice = await ask(`${prefab ? 'Prefab' : 'Scene'} changed on disk`, `"${name}" was changed outside Creeper after you opened it.`, [
    { value: 'reload', label: 'Discard mine and reload' },
    { value: 'overwrite', label: 'Overwrite file', style: 'danger' },
  ]);
  if (choice === 'overwrite') return (await editor.save({ overwrite: true })) === 'saved';
  if (choice === 'reload') await reopen(editor);
  return false;
}

const reopen = (editor: Editor) => {
  const { name, prefab } = editor.state.scene!;
  return prefab ? editor.openPrefab(name) : editor.openScene(name);
};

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
  const { scene } = editor.state;
  if ((name !== scene?.name || scene.prefab) && await leaveScene(editor)) await editor.openScene(name);
}

export async function editPrefab(editor: Editor, name: string): Promise<void> {
  const { scene } = editor.state;
  if (!(scene?.prefab && scene.name === name) && await leaveScene(editor)) await editor.openPrefab(name);
}

/** Back to the scene that was open before a prefab was. */
export async function leavePrefab(editor: Editor): Promise<void> {
  const { lastScene, scenes } = editor.state;
  const name = lastScene ?? scenes[0];
  if (name) await switchScene(editor, name);
}

export async function makePrefab(editor: Editor, id: EntityId): Promise<void> {
  const entity = editor.state.scene?.entities.get(id);
  if (!entity) return;
  const name = await askText('Create prefab', `${entity.name} and everything inside it become a file you can place many times. Letters, digits, - and _ only.`, 'Name', 'Create', entity.name.replace(/[^\w-]+/g, ''));
  if (name) await editor.createPrefab(id, name);
}

/** Save, build and offer to play the result. */
export async function buildGame(editor: Editor): Promise<void> {
  if (editor.hasUnsavedChanges()) {
    const choice = await ask('Save before building?', `The build uses the files on disk, and "${editor.state.scene!.name}" has unsaved changes.`, [
      { value: 'skip', label: 'Build without them' },
      { value: 'save', label: 'Save and build', style: 'primary' },
    ]);
    if (!choice || (choice === 'save' && !await saveScene(editor))) return;
  }
  const built = await editor.build();
  if (!built) return;
  const choice = await ask('The game is built', `It is in ${built.folder} (${(built.size / 1e6).toFixed(1)} MB) and starts with the scene ${built.scene}. Upload that folder to any web host, such as itch.io or Netlify.${built.server ? ` Its server is in ${built.server}: copy that to a machine with Node.js and run "node server.mjs".` : ''}`, [
    { value: 'copy', label: 'Copy folder path' },
    { value: 'play', label: 'Play it', style: 'primary' },
  ]);
  if (choice === 'copy') await navigator.clipboard.writeText(built.folder);
  if (choice === 'play') window.open(built.url, '_blank', 'noopener');
}

/** Play here and in a second window, each as a player of their own. */
export async function playTogether(editor: Editor): Promise<void> {
  const { project, scene } = editor.state;
  if (!project || !scene || scene.prefab) return;
  if (editor.hasUnsavedChanges()) {
    const choice = await ask('Save before playing together?', `The second player and the server use the files on disk, and "${scene.name}" has unsaved changes.`, [
      { value: 'skip', label: 'Play without them' },
      { value: 'save', label: 'Save and play', style: 'primary' },
    ]);
    if (!choice || (choice === 'save' && !await saveScene(editor))) return;
  }
  const url = `${location.pathname}?play=${encodeURIComponent(scene.name)}#${encodeURIComponent(project.id)}`;
  // A window of its own rather than a tab: a hidden game stands still
  if (!window.open(url, '_blank', 'popup,width=800,height=600')) {
    editor.log('error', 'The browser blocked the window of the second player. Allow pop-ups for this page');
  }
  if (editor.state.play === 'stopped') await editor.play();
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
  if (scene && await leaveScene(editor)) await reopen(editor);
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

export async function removePackage(editor: Editor, name: string): Promise<void> {
  const message = 'Objects that use its models, prefabs or scripts will be missing or stand still. The files move to .creeper/trash in the project.';
  if (await ask(`Remove ${name}?`, message, [{ value: 'remove', label: 'Remove', style: 'danger' }])) await editor.removePackage(name);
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
    ? `Used in: ${usage.join(', ')}. Those objects will be missing or lose their picture or sound in the game. The file moves to .creeper/trash in the project.`
    : "No scene or prefab uses it. The file moves to .creeper/trash in the project.";
  if (await ask(`Delete ${asset.name}?`, message, [{ value: 'delete', label: 'Delete', style: 'danger' }])) await editor.deleteAsset(asset);
}
