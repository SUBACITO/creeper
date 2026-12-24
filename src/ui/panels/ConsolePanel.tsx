import { useEditorState, useServices } from '../services';

export function ConsolePanel() {
  const { editor } = useServices();
  const log = useEditorState((s) => s.log);
  return (
    <div className="panel">
      <div className="panel-bar"><span className="grow">{log.length === 1 ? '1 message' : `${log.length} messages`}</span><button type="button" className="button" onClick={() => editor.clearLog()}>Clear</button></div>
      <div className="console" role="log">
        {/* Newest first */}
        {log.toReversed().map((entry) => (
          <p key={entry.id} className={entry.level}><time>{entry.time.toLocaleTimeString()}</time>{entry.message}{(entry.count ?? 1) > 1 && <span className="count">{entry.count}</span>}</p>
        ))}
      </div>
    </div>
  );
}
