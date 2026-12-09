/**
 * A plugin's page (its ui/ folder, served at /plugins/<id>/ui/) in a frame, as a room of its own.
 *
 * The page is on this app's own origin and runs with the signed-in person's session, exactly as much trust as the plugin's server
 * code already has (docs/PLUGINS.md). The sandbox therefore does not try to wall it off from the app; it only keeps the page from
 * navigating this one or opening windows. No allow-top-navigation, no allow-popups.
 */
import React from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { BASE } from '../lib/base';
import { pluginPage, type PluginTab } from '../lib/pluginTabs';
import { usePluginTabs } from '../store/pluginTabs';

const PLUGIN_SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-downloads';

export function PluginFrame({ tab }: { tab: PluginTab }) {
  return (
    <iframe
      className="plugin-frame"
      src={`${BASE}${pluginPage(tab.id)}`}
      title={tab.label}
      sandbox={PLUGIN_SANDBOX}
      referrerPolicy="no-referrer"
      style={{ display: 'block', width: '100%', height: '100%', border: 0 }}
    />
  );
}

/** The /plugin/:id route: the frame for an enabled plugin's tab; Home once the list says there is none (turned off, or never there). */
export function PluginRoom() {
  const { id } = useParams();
  const { tabs, loaded } = usePluginTabs();
  const tab = tabs.find((t) => t.id === id);
  if (tab) return <PluginFrame tab={tab} />;
  return loaded ? <Navigate to="/home" replace /> : null;
}
