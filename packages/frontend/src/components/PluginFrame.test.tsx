import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PluginFrame } from './PluginFrame';

const tab = { id: 'pad', label: 'Pad' };

describe('PluginFrame', () => {
  it('is one frame on the plugin\'s page, locked as far as a same-origin page allows', () => {
    const html = renderToStaticMarkup(<PluginFrame tab={tab} />);
    expect(html.match(/<iframe/g)).toHaveLength(1);
    expect(html).toMatch(/src="[^"]*\/plugins\/pad\/ui\/"/);
    expect(html).toContain('referrerPolicy="no-referrer"');
    expect(html).toContain('sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups"');
  });
});
