import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LayoutChoice } from './LayoutSection';

describe('the layout choice in Settings', () => {
  it('is a pick-one: a radio group with two radios, the current one checked', () => {
    const html = renderToStaticMarkup(<LayoutChoice layout="rooms" saving={false} error={null} onChoose={() => {}} onOpen={() => {}} />);
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('aria-label="Layout"');
    expect((html.match(/type="radio"/g) ?? []).length).toBe(2);
    expect(html).not.toContain('role="switch"');
    expect(html).toMatch(/checked="" value="rooms"/);
    expect(html).not.toMatch(/checked="" value="phone"/);
    expect(html).toContain('Rooms: the painted rooms');
    expect(html).toContain('Phone: a lock screen, a home screen and apps');
  });

  it('marks the phone one when that is the choice', () => {
    const html = renderToStaticMarkup(<LayoutChoice layout="phone" saving={false} error={null} onChoose={() => {}} onOpen={() => {}} />);
    expect(html).toMatch(/checked="" value="phone"/);
    expect(html).not.toMatch(/checked="" value="rooms"/);
  });

  it('picking the phone only picks it: leaving is a button of its own, shown once Phone is chosen and saved', () => {
    const rooms = renderToStaticMarkup(<LayoutChoice layout="rooms" saving={false} error={null} onChoose={() => {}} onOpen={() => {}} />);
    expect(rooms).not.toContain('Open the phone layout');
    const phone = renderToStaticMarkup(<LayoutChoice layout="phone" saving={false} error={null} onChoose={() => {}} onOpen={() => {}} />);
    expect(phone).toMatch(/<button[^>]*>Open the phone layout<\/button>/);
    const saving = renderToStaticMarkup(<LayoutChoice layout="phone" saving error={null} onChoose={() => {}} onOpen={() => {}} />);
    expect(saving).not.toContain('Open the phone layout');
  });

  it('says so when a save did not go through', () => {
    expect(renderToStaticMarkup(<LayoutChoice layout="rooms" saving={false} error="That did not save. Nothing changed." onChoose={vi.fn()} onOpen={vi.fn()} />)).toContain('role="alert"');
  });

  it('uses the skin tokens only: no colour of its own', () => {
    const html = renderToStaticMarkup(<LayoutChoice layout="rooms" saving={false} error={null} onChoose={() => {}} onOpen={() => {}} />);
    const own = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
    const radio = own.split('\n').filter((l) => l.includes('.prefs-radio')).join('\n');
    expect(radio).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
  });
});
