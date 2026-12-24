import { createContext, useContext, useSyncExternalStore } from 'react';
import type { Editor } from '../application/editor';
import type { EditorState } from '../application/editorState';
import type { ModelThumbnails, Viewport } from '../application/ports';

export interface Services {
  readonly editor: Editor;
  readonly viewport: Viewport;
  readonly thumbnails: ModelThumbnails;
}

export const ServicesContext = createContext<Services | null>(null);

export function useServices(): Services {
  const services = useContext(ServicesContext);
  if (!services) throw new Error('ServicesContext is missing');
  return services;
}

/** The selector must return a value held in the state, or a primitive. */
export function useEditorState<T>(selector: (state: EditorState) => T): T {
  const { store } = useServices().editor;
  return useSyncExternalStore(store.subscribe, () => selector(store.getState()));
}
