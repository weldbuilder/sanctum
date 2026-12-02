import { describe, it, expect } from 'vitest';
import { decideAtLoad, layoutFromPreferences, layoutOfferedFromPreferences, shouldGoToPhone, layoutChoiceOffered, PHONE_PATH } from './layout';

describe('the layout choice', () => {
  it('reads ui.layout from the preferences, and anything else is the rooms', () => {
    expect(layoutFromPreferences({ ui: { layout: 'phone' } })).toBe('phone');
    expect(layoutFromPreferences({ ui: { layout: 'rooms' } })).toBe('rooms');
    for (const bad of [null, {}, { ui: {} }, { ui: { layout: 'tablet' } }, { ui: { layout: 3 } }, 'phone']) expect(layoutFromPreferences(bad)).toBe('rooms');
  });

  it('goes to the phone layout only when the server confirmed phone, on a load that began at /, outside a household', () => {
    const base = { layout: 'phone' as const, confirmed: true, enteredAtRoot: true, householdPrefix: '' };
    expect(shouldGoToPhone(base)).toBe(true);
    expect(shouldGoToPhone({ ...base, confirmed: false })).toBe(false);   // a hint is never enough
    expect(shouldGoToPhone({ ...base, layout: 'rooms' })).toBe(false);
    expect(shouldGoToPhone({ ...base, enteredAtRoot: false })).toBe(false); // a deep link is the person asking for that room
    expect(shouldGoToPhone({ ...base, householdPrefix: '/c/ada' })).toBe(false);
  });

  it('cannot loop: rooms to phone to rooms leaves each side with nothing to do', () => {
    // 1. Settings in the rooms app saves phone and opens /p/. The phone app has no redirect at all (packages/phone never reads ui.layout to move).
    // 2. The phone app's "Use the rooms layout" saves rooms and opens /. Now the server says rooms, so the rooms app stays.
    const afterSwitchBack = { layout: 'rooms' as const, confirmed: true, enteredAtRoot: true, householdPrefix: '' };
    expect(shouldGoToPhone(afterSwitchBack)).toBe(false);
    // 3. Even with phone chosen, a load that did not begin at / is left where it is, so a link to a room never bounces.
    expect(shouldGoToPhone({ layout: 'phone', confirmed: true, enteredAtRoot: false, householdPrefix: '' })).toBe(false);
  });

  it('is offered only in single mode, and the phone layout lives at /p/', () => {
    expect(layoutChoiceOffered('')).toBe(true);
    expect(layoutChoiceOffered('/c/ada')).toBe(false);
    expect(PHONE_PATH).toBe('/p/');
  });

  it('a tenant host is never offered the choice and never sent to the phone, whatever the file said before', () => {
    // The server answers rooms and layout_choice:false there; even a body that still says phone is read as rooms.
    const tenantBody = { ui: { layout: 'rooms', layout_choice: false } };
    expect(layoutOfferedFromPreferences(tenantBody)).toBe(false);
    expect(layoutFromPreferences({ ui: { layout: 'phone', layout_choice: false } })).toBe('rooms');
    expect(layoutOfferedFromPreferences({ ui: { layout: 'rooms' } })).toBe(true);
    expect(layoutOfferedFromPreferences(null)).toBe(false);
    expect(layoutChoiceOffered('', false)).toBe(false);
    expect(layoutChoiceOffered('', true)).toBe(true);
    expect(shouldGoToPhone({ layout: layoutFromPreferences({ ui: { layout: 'phone', layout_choice: false } }), confirmed: true, enteredAtRoot: true, householdPrefix: '' })).toBe(false);
  });

  it('only the answer the page was loaded with can send it to the phone: picking Phone later in the session never does', () => {
    expect(decideAtLoad(null, 'phone')).toBe('phone');    // the first answer is the one that counts
    expect(decideAtLoad('rooms', 'phone')).toBe('rooms'); // a later answer (after a pick in Settings) does not change it
    expect(decideAtLoad('phone', 'rooms')).toBe('phone');
  });
});
