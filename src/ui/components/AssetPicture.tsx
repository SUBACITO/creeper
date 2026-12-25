import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useEditorState, useServices } from '../services';

/** What a dragged file of the project carries: its URL. */
export const ASSET_DRAG_TYPE = 'application/x-creeper-asset';
/** Carries the name of a prefab. */
export const PREFAB_DRAG_TYPE = 'application/x-creeper-prefab';

/** Drawn once it scrolls into view. */
export function AssetPicture({ url, fallback }: { url: string; fallback: ReactNode }) {
  const { thumbnails } = useServices();
  const known = useEditorState((s) => s.assets.some((a) => a.url === url));
  const ref = useRef<HTMLSpanElement>(null);
  const [picture, setPicture] = useState<string | null>(null);
  useEffect(() => {
    setPicture(null);
    if (!known) return;
    let active = true;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      void thumbnails.get(url).then((data) => { if (active) setPicture(data); });
    });
    observer.observe(ref.current!);
    return () => { active = false; observer.disconnect(); };
  }, [url, known, thumbnails]);
  return <span ref={ref} className="asset-preview">{picture ? <img src={picture} alt="" draggable={false} /> : fallback}</span>;
}
