import { Image, Play, Square, Type, Volume2 } from 'lucide-react';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { assetKind } from '../../domain/project';
import { useEditorState, useServices } from '../services';
import { ASSET_DRAG_TYPE, AssetPicture } from './AssetPicture';

interface Props {
  readonly kind: 'image' | 'sound' | 'font';
  readonly label: string;
  readonly value: string;
  readonly onChange: (url: string) => void;
}

const NAMES = { image: 'picture', sound: 'sound', font: 'font' } as const;

/** Chooses a picture, sound or font of the project. Also takes one dragged from the Project panel or from the computer. */
export function AssetField({ kind, label, value, onChange }: Props) {
  const { editor } = useServices();
  const assets = useEditorState((s) => s.assets);
  const fits = (file: string) => assetKind(file) === kind;
  const options = assets.filter((a) => fits(a.url));

  const onDrop = async (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const dragged = event.dataTransfer.getData(ASSET_DRAG_TYPE);
    const files = [...event.dataTransfer.files].filter((f) => fits(f.name)).slice(0, 1);
    const url = dragged || (await editor.importAssets(files))[0]?.url;
    if (url && fits(url)) onChange(url);
  };

  return (
    <div className="field" onDragOver={(e) => e.preventDefault()} onDrop={(e) => void onDrop(e)}>
      <span className="field-label">{label}</span>
      <span className="image-field">
        {kind === 'image' ? <AssetPicture url={value} fallback={<Image size={14} />} />
          : kind === 'sound' ? <ListenButton url={value} /> : <span className="asset-preview"><Type size={14} /></span>}
        <select className="input" aria-label={label} value={value} title={value || `Drop a ${NAMES[kind]} here`} onChange={(e) => onChange(e.target.value)}>
          <option value="">{kind === 'font' ? 'Default' : 'None'}</option>
          {value && !options.some((a) => a.url === value) && <option value={value}>{value} (not found)</option>}
          {options.map(({ url, name, folder }) => <option key={url} value={url}>{folder ? `${name} (${folder})` : name}</option>)}
        </select>
      </span>
    </div>
  );
}

/** Plays a sound of the project, without the game. */
function ListenButton({ url }: { url: string }) {
  const { viewport } = useServices();
  const [playing, setPlaying] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), [url]);
  if (!url) return <span className="asset-preview"><Volume2 size={14} /></span>;
  const toggle = () => {
    if (playing) return stop.current?.();
    setPlaying(true);
    stop.current = viewport.listen(url, () => setPlaying(false));
  };
  return (
    <button type="button" className="icon-button" title={playing ? 'Stop' : 'Listen'} aria-label={playing ? 'Stop the sound' : 'Listen to the sound'} onClick={toggle}>
      {playing ? <Square size={13} /> : <Play size={14} />}
    </button>
  );
}
