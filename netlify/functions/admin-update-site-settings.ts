/**
 * Admin Site Settings Update Function
 * Updates site_settings (e.g., visit_types feature toggles) using service role key
 * Bypasses RLS policies for admin operations
 */

import { createClient } from '@supabase/supabase-js';

interface UpdateSiteSettingsRequest {
  settingKey: string;
  settingValue: Record<string, unknown>;
  updatedBy?: string;
}

export const handler = async (event: any): Promise<any> => {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  };

  try {
    if (event.httpMethod === 'OPTIONS') {
      return { statusCode: 200, headers, body: '' };
    }

    if (event.httpMethod !== 'POST') {
      return {
        statusCode: 405,
        headers,
        body: JSON.stringify({ success: false, error: 'Method not allowed' })
      };
    }

    const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
    const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
      console.error('admin-update-site-settings: Missing Supabase credentials');
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({
          success: false,
          error: 'Server configuration error: Missing Supabase credentials'
        })
      };
    }

    const body: UpdateSiteSettingsRequest = JSON.parse(event.body || '{}');

    if (!body.settingKey || !body.settingValue || typeof body.settingValue !== 'object') {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({
          success: false,
          error: 'settingKey and settingValue are required'
        })
      };
    }

    if (body.settingKey === 'visit_types') {
      const vt = body.settingValue as Record<string, unknown>;
      const hasAtLeastOneEnabled = Boolean(vt.clinic) || Boolean(vt.home) || Boolean(vt.online);
      if (!hasAtLeastOneEnabled) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({
            success: false,
            error: 'At least one visit type must remain enabled'
          })
        };
      }
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

    const { data, error } = await supabase
      .from('site_settings')
      .upsert(
        {
          setting_key: body.settingKey,
          setting_value: body.settingValue,
          updated_at: new Date().toISOString(),
          updated_by: body.updatedBy || 'admin'
        },
        { onConflict: 'setting_key' }
      )
      .select()
      .single();

    if (error) {
      console.error('admin-update-site-settings: Database error', error);
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({
          success: false,
          error: error.message || 'Failed to update site settings'
        })
      };
    }

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ success: true, data })
    };
  } catch (error: any) {
    console.error('admin-update-site-settings: Unexpected error', error);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({
        success: false,
        error: error.message || 'Internal server error'
      })
    };
  }
};
