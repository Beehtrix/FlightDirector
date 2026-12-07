import {
  MAX_MISSION_TEMPLATES,
  MAX_TEMPLATE_NAME,
  MISSION_TEMPLATES,
  type MissionTemplate,
  type Settings,
} from '@fd/shared';
import { useState } from 'react';
import { withTemplate } from './missionRequest';

/**
 * Settings, Missions: the standing instructions every Director gets, and the goal templates the
 * Mission form offers (docs/SPEC.md, Flight Director, step 7): the user's own, and which of the
 * built-in ones show.
 */
export function MissionTemplatesSettings({
  settings,
  onSaveSettings,
}: {
  settings: Settings;
  onSaveSettings: (settings: Settings) => Promise<void> | void;
}) {
  const own = settings.missionTemplates ?? [];
  const hidden = new Set(settings.hiddenMissionTemplates ?? []);
  const [standing, setStanding] = useState(settings.directorInstructions ?? '');
  // The template being written: a new one (index null), or one of the user's own.
  const [editing, setEditing] = useState<{
    index: number | null;
    name: string;
    goal: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = (change: Partial<Settings>) => {
    const next = { ...settings, ...change };
    // Empty lists and text are left out, as the schema wants.
    if (!next.missionTemplates?.length) delete next.missionTemplates;
    if (!next.hiddenMissionTemplates?.length) delete next.hiddenMissionTemplates;
    if (!next.directorInstructions) delete next.directorInstructions;
    void Promise.resolve(onSaveSettings(next)).catch((err: unknown) =>
      setError(err instanceof Error ? err.message : String(err)),
    );
  };

  const saveEditing = () => {
    if (!editing) return;
    const made = withTemplate(own, { name: editing.name, goal: editing.goal }, editing.index);
    if (typeof made === 'string') {
      setError(made);
      return;
    }
    setError(null);
    setEditing(null);
    save({ missionTemplates: made });
  };

  const toggleBuiltIn = (t: Required<MissionTemplate>, show: boolean) => {
    const next = new Set(hidden);
    if (show) next.delete(t.id);
    else next.add(t.id);
    save({ hiddenMissionTemplates: [...next] });
  };

  return (
    <div className="mission-templates-settings">
      <label
        className="settings-field"
        title="Added to every mission's brief, before the mission's own instructions. For rules you always want followed."
      >
        <span>Instructions for every Director</span>
        <textarea
          rows={3}
          value={standing}
          maxLength={4000}
          placeholder="For example: Small commits. Run the tests before every merge. Never change the release scripts."
          onChange={(e) => setStanding(e.target.value)}
          onBlur={() => {
            if (standing.trim() !== (settings.directorInstructions ?? '')) {
              save({ directorInstructions: standing.trim() });
            }
          }}
        />
      </label>

      <h4>Goal templates</h4>
      <p className="muted">
        One click in the Mission form fills the goal with a template; you can still edit it there.
      </p>
      <ul className="template-list">
        {own.map((t, index) => (
          <li key={t.name}>
            <span className="template-name">{t.name}</span>
            <span className="template-goal" title={t.goal}>
              {t.goal}
            </span>
            <button
              type="button"
              title={`Change ${t.name}`}
              onClick={() => {
                setError(null);
                setEditing({ index, name: t.name, goal: t.goal });
              }}
            >
              Edit
            </button>
            <button
              type="button"
              title={`Delete the template ${t.name}`}
              onClick={() => save({ missionTemplates: own.filter((_, i) => i !== index) })}
            >
              Delete
            </button>
          </li>
        ))}
        {MISSION_TEMPLATES.map((t) => (
          <li key={t.id}>
            <label className="template-builtin" title={t.goal}>
              <input
                type="checkbox"
                checked={!hidden.has(t.id)}
                onChange={(e) => toggleBuiltIn(t, e.target.checked)}
              />
              <span className="template-name">{t.name}</span>
            </label>
            <span className="template-goal" title={t.goal}>
              {t.goal}
            </span>
            <span className="muted">built in</span>
          </li>
        ))}
      </ul>
      {editing ? (
        <div className="template-editor">
          <input
            value={editing.name}
            maxLength={MAX_TEMPLATE_NAME}
            aria-label="Template name"
            placeholder="Name on the chip, for example Release prep"
            // biome-ignore lint/a11y/noAutofocus: opened on request, ready to type
            autoFocus
            onChange={(e) => setEditing({ ...editing, name: e.target.value })}
          />
          <textarea
            rows={4}
            value={editing.goal}
            maxLength={8000}
            aria-label="Template goal"
            placeholder="The goal this template fills in"
            onChange={(e) => setEditing({ ...editing, goal: e.target.value })}
          />
          <div className="row">
            <button type="button" className="primary" onClick={saveEditing}>
              Save template
            </button>
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setError(null);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={own.length >= MAX_MISSION_TEMPLATES}
          title="Write a goal you reuse, to pick it with one click when starting a mission"
          onClick={() => {
            setError(null);
            setEditing({ index: null, name: '', goal: '' });
          }}
        >
          Add template
        </button>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
