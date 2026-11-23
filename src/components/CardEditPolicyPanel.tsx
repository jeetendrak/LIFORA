import React from 'react';
import { Lock, Save, Sliders } from 'lucide-react';
import {
  CARD_EDITABLE_ELEMENT_LABELS,
  DEFAULT_CARD_EDIT_POLICY,
  type CardEditPolicyConfig,
} from '../types/lifora';

interface CardEditPolicyPanelProps {
  policy: CardEditPolicyConfig;
  onChange: (next: CardEditPolicyConfig) => void;
  onSave: () => Promise<void> | void;
  saving?: boolean;
}

const ELEMENT_GROUPS: ('Front Elements' | 'Back Elements' | 'Design & Layout')[] = [
  'Front Elements',
  'Back Elements',
  'Design & Layout',
];

export function CardEditPolicyPanel({
  policy,
  onChange,
  onSave,
  saving = false,
}: CardEditPolicyPanelProps) {
  const effectivePolicy: CardEditPolicyConfig = {
    allowUserCardEditing: policy.allowUserCardEditing !== false,
    editableElements: {
      ...DEFAULT_CARD_EDIT_POLICY.editableElements,
      ...(policy.editableElements || {}),
    },
  };

  const setAllElements = (value: boolean) => {
    const nextElements = { ...effectivePolicy.editableElements };
    CARD_EDITABLE_ELEMENT_LABELS.forEach((item) => {
      nextElements[item.key] = value;
    });
    onChange({
      ...effectivePolicy,
      editableElements: nextElements,
    });
  };

  const enabledCount = CARD_EDITABLE_ELEMENT_LABELS.filter(
    (item) => effectivePolicy.editableElements[item.key]
  ).length;

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 max-w-4xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Sliders className="w-4 h-4 text-[#354BFF]" />
            User Card Editing Permissions (Admin / Super Admin Control)
          </h3>
          <p className="text-xs text-slate-500 mt-1">
            Enable or disable customer card editing and choose exactly which Front, Back, and Design elements users may edit directly on their Health ID card.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAllElements(true)}
            className="px-2.5 py-1 text-xs font-semibold text-[#11126B] bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-md"
          >
            Select All Elements
          </button>
          <button
            type="button"
            onClick={() => setAllElements(false)}
            className="px-2.5 py-1 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-md"
          >
            Unselect All Elements
          </button>
        </div>
      </div>

      {/* Master Enable / Disable Checkbox */}
      <label
        className={`flex items-start justify-between gap-3 p-3.5 rounded-xl border cursor-pointer transition-colors ${
          effectivePolicy.allowUserCardEditing
            ? 'bg-emerald-50/60 border-emerald-200'
            : 'bg-rose-50/60 border-rose-200'
        }`}
      >
        <span className="flex items-start gap-2.5 text-xs">
          <input
            type="checkbox"
            checked={effectivePolicy.allowUserCardEditing}
            onChange={(e) =>
              onChange({
                ...effectivePolicy,
                allowUserCardEditing: e.target.checked,
              })
            }
            className="mt-0.5 accent-[#354BFF]"
          />
          <span>
            <strong className="text-slate-900 block">
              Allow Users to Edit Card Details &amp; Customize Card Elements
            </strong>
            <span className="text-slate-600">
              When unchecked, the &ldquo;Edit Card Details&rdquo; editor and photo crop tool are disabled in Customer Card &amp; QR Preview.
            </span>
          </span>
        </span>
        <span
          className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider shrink-0 ${
            effectivePolicy.allowUserCardEditing
              ? 'bg-emerald-100 text-emerald-800'
              : 'bg-rose-100 text-rose-800'
          }`}
        >
          {effectivePolicy.allowUserCardEditing ? 'Enabled' : 'Disabled'}
        </span>
      </label>

      {/* Element-Level Checkboxes */}
      <div className={`space-y-4 ${!effectivePolicy.allowUserCardEditing ? 'opacity-55' : ''}`}>
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-700">
            Editable Card Elements for Customers ({enabledCount} / {CARD_EDITABLE_ELEMENT_LABELS.length} enabled)
          </span>
          {!effectivePolicy.allowUserCardEditing && (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700">
              <Lock className="w-3 h-3" />
              Master card editing switch is currently disabled
            </span>
          )}
        </div>

        {ELEMENT_GROUPS.map((groupName) => {
          const items = CARD_EDITABLE_ELEMENT_LABELS.filter((item) => item.group === groupName);
          return (
            <div key={groupName} className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                {groupName}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                {items.map((item) => {
                  const checked = Boolean(effectivePolicy.editableElements[item.key]);
                  return (
                    <label
                      key={item.key}
                      className={`flex items-center gap-2.5 p-2.5 rounded-lg border cursor-pointer ${
                        checked
                          ? 'bg-indigo-50/40 border-[#354BFF]/40 text-slate-900 font-medium'
                          : 'bg-white border-slate-200 text-slate-600'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          onChange({
                            ...effectivePolicy,
                            editableElements: {
                              ...effectivePolicy.editableElements,
                              [item.key]: e.target.checked,
                            },
                          })
                        }
                        className="accent-[#354BFF]"
                      />
                      <span>{item.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        disabled={saving}
        onClick={() => onSave()}
        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#11126B] hover:bg-[#2826A2] disabled:opacity-50 rounded-lg"
      >
        <Save className="w-3.5 h-3.5" />
        {saving ? 'Saving...' : 'Save Card Editing Controls'}
      </button>
    </div>
  );
}
