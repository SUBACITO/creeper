import { Image } from 'lucide-react';
import type { DragEvent } from 'react';
import { isImage } from '../../domain/project';
import { useEditorState, useServices } from '../services';
import { ASSET_DRAG_TYPE, AssetPicture } from './AssetPicture';

interface Props {
  readonly label: string;
  readonly value: string;
  readonly onChange: (url: string) => void;
}

/** Chooses a picture of the project. Also takes one dragged from the Project panel or from the computer. */
export function ImageField({ label, value, onChange }: Props) {
  const { editor } = useServices();
  const assets = useEditorState((s) => s.assets);
  const images = assets.filter((a) => isImage(a.url));

  const onDrop = async (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const dragged = event.dataTransfer.getData(ASSET_DRAG_TYPE);
    const files = [...event.dataTransfer.files].filter((f) => isImage(f.name)).slice(0, 1);
    const url = dragged || (await editor.importAssets(files))[0]?.url;
    if (url && isImage(url)) onChange(url);
  };

  return (
    <label className="field" onDragOver={(e) => e.preventDefault()} onDrop={(e) => void onDrop(e)}>
      <span className="field-label">{label}</span>
      <span className="image-field">
        <AssetPicture url={value} fallback={<Image size={14} />} />
        <select className="input" value={value} title={value || 'Drop a picture here'} onChange={(e) => onChange(e.target.value)}>
          <option value="">None</option>
          {value && !images.some((a) => a.url === value) && <option value={value}>{value} (not found)</option>}
          {images.map(({ url, name, folder }) => <option key={url} value={url}>{folder ? `${name} (${folder})` : name}</option>)}
        </select>
      </span>
    </label>
  );
}
