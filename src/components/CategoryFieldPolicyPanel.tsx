import React, { useState } from 'react';
import { Layers, Plus, RotateCcw, Save } from 'lucide-react';
import {
  DEFAULT_CATEGORY_FIELD_CONFIGS,
  PROFILE_CATEGORY_OPTIONS,
  type CategoryFieldDefinition,
  type CategoryFieldInputType,
  type ProfileCategory,
} from '../types/lifora';

interface CategoryFieldPolicyPanelProps {
  configs: Partial<Record<ProfileCategory, CategoryFieldDefinition[]>> | undefined;
  onChange: (nextConfigs: Record<ProfileCategory, CategoryFieldDefinition[]>) => void;
  onSave: () => Promise<void> | void;
  saving?: boolean;
}

export function CategoryFieldPolicyPanel({
  configs,
  onChange,
  onSave,
  saving = false,
}: CategoryFieldPolicyPanelProps) {
  const [selectedCat, setSelectedCat] = useState<ProfileCategory>('adult');
  const [newKey, setNewKey] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newType, setNewType] = useState<CategoryFieldInputType>('text');

  const resolvedMap: Record<ProfileCategory, CategoryFieldDefinition[]> = {
    adult: configs?.adult?.length ? configs.adult : DEFAULT_CATEGORY_FIELD_CONFIGS.adult,
    kid: configs?.kid?.length ? configs.kid : DEFAULT_CATEGORY_FIELD_CONFIGS.kid,
    pet: configs?.pet?.length ? configs.pet : DEFAULT_CATEGORY_FIELD_CONFIGS.pet,
    helmet: configs?.helmet?.length ? configs.helmet : DEFAULT_CATEGORY_FIELD_CONFIGS.helmet,
  };

  const fields = [...resolvedMap[selectedCat]].sort((a, b) => (a.order || 0) - (b.order || 0));

  const updateCategoryFields = (nextFields: CategoryFieldDefinition[]) => {
    onChange({
      ...resolvedMap,
      [selectedCat]: nextFields,
    });
  };

  const handleFieldPatch = (key: string, patch: Partial<CategoryFieldDefinition>) => {
    updateCategoryFields(
      fields.map((f) => (f.key === key ? { ...f, ...patch } : f))
    );
  };

  const handleAddField = () => {
    const cleanLabel = newLabel.trim();
    const rawKey = (newKey.trim() || cleanLabel)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (!cleanLabel || !rawKey) return;
    if (fields.some((f) => f.key === rawKey)) return;

    const nextField: CategoryFieldDefinition = {
      key: rawKey,
      label: cleanLabel,
      type: newType,
      required: false,
      visible: true,
      order: (fields[fields.length - 1]?.order || fields.length) + 1,
      publicVisibleDefault: true,
    };
    updateCategoryFields([...fields, nextField]);
    setNewKey('');
    setNewLabel('');
    setNewType('text');
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 max-w-4xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#354BFF]" />
            Category Field Configuration (Adult / Kid / Pet / Helmet)
          </h3>
          <p className="text-xs text-slate-500 mt-1">
            Configure visible, mandatory, and public-by-default fields independently for each of the four active profile categories, or add custom category fields without code changes.
          </p>
        </div>
        <button
          type="button"
          onClick={() => updateCategoryFields([...DEFAULT_CATEGORY_FIELD_CONFIGS[selectedCat]])}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Reset {selectedCat.toUpperCase()} Defaults
        </button>
      </div>

      {/* Category Switcher Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-100 pb-3">
        {PROFILE_CATEGORY_OPTIONS.map((opt) => {
          const active = selectedCat === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setSelectedCat(opt.id)}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                active
                  ? 'bg-[#11126B] text-white border-[#11126B]'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {opt.label} ({resolvedMap[opt.id].length})
            </button>
          );
        })}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 text-slate-500">
            <tr>
              <th className="py-2 pr-3">Field Label</th>
              <th className="py-2 pr-3">Key</th>
              <th className="py-2 pr-3">Input Type</th>
              <th className="py-2 pr-3 text-center">Visible</th>
              <th className="py-2 pr-3 text-center">Mandatory</th>
              <th className="py-2 pr-3 text-center">Public Default</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {fields.map((field) => (
              <tr key={field.key}>
                <td className="py-2 pr-3">
                  <input
                    type="text"
                    value={field.label}
                    onChange={(e) => handleFieldPatch(field.key, { label: e.target.value })}
                    className="w-full min-w-[160px] border border-slate-300 rounded-md px-2 py-1 text-xs font-medium bg-white"
                  />
                </td>
                <td className="py-2 pr-3 font-mono text-[11px] text-slate-500">{field.key}</td>
                <td className="py-2 pr-3">
                  <select
                    value={field.type}
                    onChange={(e) =>
                      handleFieldPatch(field.key, {
                        type: e.target.value as CategoryFieldInputType,
                      })
                    }
                    className="border border-slate-300 rounded-md px-2 py-1 text-xs bg-white"
                  >
                    <option value="text">Text</option>
                    <option value="tel">Phone</option>
                    <option value="email">Email</option>
                    <option value="date">Date</option>
                    <option value="select">Dropdown</option>
                    <option value="textarea">Long Text</option>
                  </select>
                </td>
                <td className="py-2 pr-3 text-center">
                  <input
                    type="checkbox"
                    checked={field.visible !== false}
                    onChange={(e) => handleFieldPatch(field.key, { visible: e.target.checked })}
                    className="accent-[#354BFF]"
                  />
                </td>
                <td className="py-2 pr-3 text-center">
                  <input
                    type="checkbox"
                    checked={Boolean(field.required)}
                    onChange={(e) => handleFieldPatch(field.key, { required: e.target.checked })}
                    className="accent-red-600"
                  />
                </td>
                <td className="py-2 pr-3 text-center">
                  <input
                    type="checkbox"
                    checked={field.publicVisibleDefault !== false}
                    onChange={(e) =>
                      handleFieldPatch(field.key, { publicVisibleDefault: e.target.checked })
                    }
                    className="accent-emerald-600"
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Add Custom Field Row */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
        <p className="text-[11px] font-bold text-slate-700 uppercase tracking-wide">
          Add Custom Field for {PROFILE_CATEGORY_OPTIONS.find((c) => c.id === selectedCat)?.label}
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
          <input
            type="text"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder="Field Label (e.g. Blood Sugar Unit)"
            className="sm:col-span-2 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white"
          />
          <select
            value={newType}
            onChange={(e) => setNewType(e.target.value as CategoryFieldInputType)}
            className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white"
          >
            <option value="text">Text</option>
            <option value="tel">Phone</option>
            <option value="date">Date</option>
            <option value="textarea">Long Text</option>
          </select>
          <button
            type="button"
            disabled={!newLabel.trim()}
            onClick={handleAddField}
            className="inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#11126B] bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 border border-indigo-200 rounded-lg"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Field
          </button>
        </div>
      </div>

      <button
        type="button"
        disabled={saving}
        onClick={onSave}
        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#11126B] hover:bg-[#2826A2] disabled:opacity-50 rounded-lg"
      >
        <Save className="w-3.5 h-3.5" />
        {saving ? 'Saving Category Fields...' : 'Save Category Field Configuration'}
      </button>
    </div>
  );
}
