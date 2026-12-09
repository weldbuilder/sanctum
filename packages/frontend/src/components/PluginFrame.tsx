/**
 * A plugin's page (its ui/ folder, served at /plugins/<id>/ui/) in a frame, as a room of its own.
 *
 * The page is fully trusted: it is on this app's own origin and runs with the signed-in person's session, so it can do anything the person
 * can do in the app (docs/PLUGINS.md says what else it inherits). The sandbox attribute is a tidy default, not a wall: a same-origin
 * page with scripts can reach its parent. The tokens leave out top navigation; popups are allowed so a link a page opens in a new tab works.
 */
import React from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { BASE } from '../lib/base';
import { pluginPage, type PluginTab } from '../lib/pluginTabs';
import { usePluginTabs } from '../store/pluginTabs';

const PLUGIN_SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-downloads allow-popups';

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
