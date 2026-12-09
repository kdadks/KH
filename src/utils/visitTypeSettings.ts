import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../supabaseClient';

export type VisitType = 'clinic' | 'home' | 'online';

export type VisitTypeSettings = Record<VisitType, boolean>;

export const DEFAULT_VISIT_TYPE_SETTINGS: VisitTypeSettings = {
  clinic: false,
  home: true,
  online: true,
};

export const VISIT_TYPE_ORDER: VisitType[] = ['online', 'clinic', 'home'];

export const VISIT_TYPE_META: Record<
  VisitType,
  {
    label: string;
    shortLabel: string;
    icon: string;
    description: string;
    activeBorderClass: string;
  }
> = {
  online: {
    label: 'Online Session',
    shortLabel: 'Online',
    icon: '💻',
    description: 'Virtual consultation',
    activeBorderClass: 'border-blue-500 bg-blue-50 text-blue-700',
  },
  clinic: {
    label: 'Clinic Visit',
    shortLabel: 'Clinic',
    icon: '🏥',
    description: 'In-person at clinic',
    activeBorderClass: 'border-green-500 bg-green-50 text-green-700',
  },
  home: {
    label: 'Home Visit',
    shortLabel: 'Home',
    icon: '🏠',
    description: 'We come to you',
    activeBorderClass: 'border-purple-500 bg-purple-50 text-purple-700',
  },
};

const LOCAL_STORAGE_KEY = 'kh_visit_type_settings_cache';
const SETTINGS_UPDATED_EVENT = 'visitTypeSettingsUpdated';

let cachedSettings: VisitTypeSettings | null = null;
let lastFetchedAt = 0;
const CACHE_TTL_MS = 30_000;

function normalizeSettings(raw: unknown): VisitTypeSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_VISIT_TYPE_SETTINGS };
  }
  const obj = raw as Record<string, unknown>;
  const normalized: VisitTypeSettings = {
    clinic: typeof obj.clinic === 'boolean' ? obj.clinic : DEFAULT_VISIT_TYPE_SETTINGS.clinic,
    home: typeof obj.home === 'boolean' ? obj.home : DEFAULT_VISIT_TYPE_SETTINGS.home,
    online: typeof obj.online === 'boolean' ? obj.online : DEFAULT_VISIT_TYPE_SETTINGS.online,
  };

  // Ensure at least one visit type is always enabled
  if (!normalized.clinic && !normalized.home && !normalized.online) {
    return { ...DEFAULT_VISIT_TYPE_SETTINGS };
  }
  return normalized;
}

export function getDefaultVisitType(settings: VisitTypeSettings): VisitType {
  if (settings.online) return 'online';
  if (settings.home) return 'home';
  if (settings.clinic) return 'clinic';
  return 'online';
}

export function getEnabledVisitTypes(settings: VisitTypeSettings): VisitType[] {
  return VISIT_TYPE_ORDER.filter((vt) => settings[vt]);
}

export async function fetchVisitTypeSettings(forceRefresh = false): Promise<VisitTypeSettings> {
  const now = Date.now();
  if (!forceRefresh && cachedSettings && now - lastFetchedAt < CACHE_TTL_MS) {
    return cachedSettings;
  }

  try {
    const { data, error } = await supabase
      .from('site_settings')
      .select('setting_value')
      .eq('setting_key', 'visit_types')
      .maybeSingle();

    if (!error && data?.setting_value) {
      const normalized = normalizeSettings(data.setting_value);
      cachedSettings = normalized;
      lastFetchedAt = now;
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(normalized));
      } catch {
        // Ignore storage errors
      }
      return normalized;
    }
  } catch (err) {
    console.warn('Could not fetch visit_types from site_settings, using default:', err);
  }

  // Fallback to local cache if DB table is not yet created, otherwise default (clinic: false)
  try {
    const stored = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (stored) {
      const parsed = normalizeSettings(JSON.parse(stored));
      cachedSettings = parsed;
      lastFetchedAt = now;
      return parsed;
    }
  } catch {
    // Ignore storage errors
  }

  cachedSettings = { ...DEFAULT_VISIT_TYPE_SETTINGS };
  lastFetchedAt = now;
  return cachedSettings;
}

export async function updateVisitTypeSettings(
  nextSettings: VisitTypeSettings,
  updatedBy = 'admin'
): Promise<{ success: boolean; settings: VisitTypeSettings; error?: string }> {
  const normalized = normalizeSettings(nextSettings);

  if (!normalized.clinic && !normalized.home && !normalized.online) {
    return {
      success: false,
      settings: cachedSettings || { ...DEFAULT_VISIT_TYPE_SETTINGS },
      error: 'At least one visit type must remain enabled.',
    };
  }

  let persistedToServer = false;
  let serverError: string | undefined;

  // 1. Try Netlify serverless function (uses service role key to bypass RLS)
  try {
    const siteUrl = import.meta.env.VITE_SITE_URL || window.location.origin;
    const functionUrl = `${siteUrl}/.netlify/functions/admin-update-site-settings`;

    const response = await fetch(functionUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        settingKey: 'visit_types',
        settingValue: normalized,
        updatedBy,
      }),
    });

    if (response.ok) {
      const result = await response.json().catch(() => null);
      if (result?.success) {
        persistedToServer = true;
      } else if (result?.error) {
        serverError = result.error;
      }
    }
  } catch (err) {
    console.warn('admin-update-site-settings function unavailable:', err);
  }

  // 2. Fallback: try direct Supabase upsert (works if RLS allows or authenticated)
  if (!persistedToServer) {
    try {
      const { error } = await supabase.from('site_settings').upsert(
        {
          setting_key: 'visit_types',
          setting_value: normalized,
          updated_at: new Date().toISOString(),
          updated_by: updatedBy,
        },
        { onConflict: 'setting_key' }
      );
      if (!error) {
        persistedToServer = true;
      } else {
        serverError = error.message;
      }
    } catch (err: any) {
      serverError = err?.message;
    }
  }

  // Update in-memory cache and localStorage cache & broadcast update event
  cachedSettings = normalized;
  lastFetchedAt = Date.now();
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage errors
  }

  window.dispatchEvent(new CustomEvent<VisitTypeSettings>(SETTINGS_UPDATED_EVENT, { detail: normalized }));

  if (!persistedToServer) {
    console.warn('Visit type settings updated locally; server persistence reported:', serverError);
    return {
      success: true,
      settings: normalized,
      error: serverError
        ? `Saved locally. Run database/create-visit-type-settings.sql in Supabase for cross-device persistence (${serverError}).`
        : undefined,
    };
  }

  return { success: true, settings: normalized };
}

export function useVisitTypeSettings() {
  const [visitTypeSettings, setVisitTypeSettings] = useState<VisitTypeSettings>(
    cachedSettings || { ...DEFAULT_VISIT_TYPE_SETTINGS }
  );
  const [loading, setLoading] = useState<boolean>(!cachedSettings);

  const refresh = useCallback(async (force = true) => {
    setLoading(true);
    const settings = await fetchVisitTypeSettings(force);
    setVisitTypeSettings(settings);
    setLoading(false);
    return settings;
  }, []);

  useEffect(() => {
    let mounted = true;
    fetchVisitTypeSettings(false).then((settings) => {
      if (mounted) {
        setVisitTypeSettings(settings);
        setLoading(false);
      }
    });

    const handleUpdate = (event: Event) => {
      const customEvent = event as CustomEvent<VisitTypeSettings>;
      if (mounted && customEvent.detail) {
        setVisitTypeSettings(customEvent.detail);
      }
    };

    window.addEventListener(SETTINGS_UPDATED_EVENT, handleUpdate);
    return () => {
      mounted = false;
      window.removeEventListener(SETTINGS_UPDATED_EVENT, handleUpdate);
    };
  }, []);

  const enabledVisitTypes = getEnabledVisitTypes(visitTypeSettings);

  const isVisitTypeEnabled = useCallback(
    (vt?: string | null): boolean => {
      if (!vt) return false;
      if (vt === 'clinic' || vt === 'home' || vt === 'online') {
        return visitTypeSettings[vt];
      }
      return true;
    },
    [visitTypeSettings]
  );

  return {
    visitTypeSettings,
    enabledVisitTypes,
    isVisitTypeEnabled,
    defaultVisitType: getDefaultVisitType(visitTypeSettings),
    loading,
    refresh,
  };
}
