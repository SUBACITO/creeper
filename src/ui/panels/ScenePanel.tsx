import { SchemaFields } from '../components/SchemaFields';
import { useEditorState, useServices } from '../services';

export function ScenePanel() {
  const { editor } = useServices();
  const scene = useEditorState((s) => s.scene);
  const project = useEditorState((s) => s.project);
  const settings = Object.entries(project?.settings ?? {});
  if (!scene || !settings.length) return <div className="panel"><p className="empty">This project has no scene settings.</p></div>;
  return (
    <div className="panel scroll">
      {settings.map(([name, schema]) => (
        <section className="section" key={name}>
          <header><h3>{schema.label}</h3></header>
          <SchemaFields schema={schema} data={scene.settings[name]} onChange={(key, value, gesture) => editor.setSettingField(name, key, value, gesture)} />
        </section>
      ))}
    </div>
  );
}
