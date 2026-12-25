import { useEffect, useRef } from 'react';
import { ServicesContext, useEditorState, type Services } from './services';
import './styles/tokens.css';
import './styles/app.css';

/** Only the game, for one more player beside the editor. */
export function PlayWindow({ services }: { services: Services }) {
  return (
    <ServicesContext value={services}>
      <Game services={services} />
    </ServicesContext>
  );
}

function Game({ services: { viewport } }: { services: Services }) {
  const container = useRef<HTMLDivElement>(null);
  const play = useEditorState((s) => s.play);
  const problem = useEditorState((s) => s.log.findLast((e) => e.level === 'error')?.message);
  useEffect(() => viewport.mount(container.current!), [viewport]);
  return (
    <div className="viewport">
      <div className="viewport-canvas" ref={container} />
      {play !== 'playing' && <p className="viewport-loading" role="status">Starting…</p>}
      {problem && <p className="toast error" role="alert">{problem}</p>}
    </div>
  );
}
