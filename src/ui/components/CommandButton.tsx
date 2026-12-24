import type { LucideIcon } from 'lucide-react';
import { COMMANDS, shortcutLabel, type Command, type CommandId } from '../commands';
import { useEditorState, useServices } from '../services';

interface Props {
  readonly command: CommandId;
  readonly icon: LucideIcon;
  readonly active?: boolean;
}

export function CommandButton({ command: id, icon: Icon, active }: Props) {
  const { editor } = useServices();
  const command: Command = COMMANDS[id];
  const enabled = useEditorState((state) => command.enabled?.(state) ?? true);
  const title = command.shortcut ? `${command.label} (${shortcutLabel(command.shortcut)})` : command.label;
  return (
    <button
      type="button"
      className={`icon-button ${active ? 'active' : ''}`}
      title={title}
      aria-label={command.label}
      aria-pressed={active}
      disabled={!enabled}
      onClick={() => command.run(editor)}
    >
      <Icon size={16} />
    </button>
  );
}
